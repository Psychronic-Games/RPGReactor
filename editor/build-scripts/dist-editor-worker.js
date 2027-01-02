/**
 * Editor Distribution Worker — runs in a worker_threads Worker.
 * Packages the RPG Reactor editor for distribution.
 * Follows the same pattern as build-worker.js (game builds).
 */
const { workerData, parentPort, threadId } = require('worker_threads');
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
// Asked for by name: an NW.js worker thread has no global `URL` (a runtime download that was redirected threw on it).
const { URL } = require('url');
const os = require('os');
const https = require('https');
const { execFileSync } = require('child_process');
const iconHelpers = require('./icon-helpers');
const nwRuntime = require('./nw-runtime-utils');
const nwCodec = require('./nw-codec-utils');
const appImage = require('./appimage-utils');
const nativeDownload = require('./native-download');
const nativeRelease = require('./native-release.cjs');
const webFileIndex = require('./web-file-index.cjs');
const webPack = require('./web-pack.cjs');
const unusedAssets = require('./unused-assets.cjs');
const { copyWebForgeAssets } = require('./web-forge-assets.cjs');
const { fetchForgeModels } = require('./fetch-forge-models.cjs');
const ForgeModels = require('../src/forge/ForgeModels.js');
const { phrase, isPhrase, render, pick } = require('./build-phrases.cjs');

// ── Logging ──────────────────────────────────────────────────────────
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
    appRoot,         // editor install directory
    platforms,       // ['linux', 'win', 'osx']
    packageType,     // 'platform', 'universal', or 'minimal'
    edition,         // 'normal' or 'sdk'
    nwVersion: requestedNwVersion,
    nwVersionPolicy = 'exact',
    editorNwVersion = requestedNwVersion,
    editorExecPath,
    outputDir,       // where to write archives
    stageOnly = false,
    includeProprietaryCodecs = false,
    createLinuxAppImage = false,
    packWebFiles = false,   // the Web build's project goes into a few archives (web-pack.cjs)
    webRemoteUrl = '',      // the Web package is one page showing the editor from this address (web-remote.cjs)
    unusedFiles = 'web',    // the bundled Demo leaves out files its game never uses: 'off', 'web' (the Web build) or 'all'
    appImageToolPath,
    appImageRuntimePath,
    releaseBuild = false,
    releaseHashManifestPath,
    nativeSigning = { mode: 'unsigned' },
    allowBundledRuntime = true,
    includeDemo = true,     // false: the desktop package leaves out the Demo (new projects start blank)
    includeModels = null,   // the Forge model packs to ship (ids); null: all. One left out is downloaded by its tool on first use
    downloadNwOnLaunch = true, // Minimal only. false: no NW.js and no download; the user puts NW.js beside the editor
} = workerData;
// A package without the Demo says so in its file names.
const demoSuffix = includeDemo ? '' : '-no-demo';
const shippablePacks = ForgeModels.PACKS.filter(p => p.ship !== false);
const shippedModels = Array.isArray(includeModels) ? shippablePacks.filter(p => includeModels.includes(p.id)) : shippablePacks;
const leftOutModels = shippablePacks.filter(p => !shippedModels.includes(p)); // its tool downloads it on first use
let nwVersion = requestedNwVersion;
let nwVersionResolved = false;

const cacheCandidates = nwRuntime.cacheDirectories(appRoot);
const codecCacheCandidates = nwCodec.cacheDirectories(appRoot);
const createdArtifacts = new Set();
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

// ── Editor version from package.json ────────────────────────────────
const editorPkg = JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8'));
const appVersion = editorPkg.version || '0.0.0';

// ── Files/dirs to include (whitelist) ───────────────────────────────
const INCLUDE_DIRS = ['src', 'css', 'images', 'libs', 'build-scripts', 'changelog'];
const INCLUDE_REPOSITORY_DIRS = [path.join('template', 'Demo')];
const INCLUDE_FILES = [
    'index.html', 'media-surface-panel.html', 'event-editor-panel.html', 'database-panel.html', 'forge-panel.html', 'plugin-manager-panel.html', 'audio-player-panel.html', 'package.json', 'package-lock.json',
    'CHANGELOG.md', 'README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md',
];

// ── File copying helpers ────────────────────────────────────────────
function copyDirRecursive(src, dest, skip = null, relBase = '') {
    fs.mkdirSync(dest, { recursive: true });
    const entries = fs.readdirSync(src, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
        const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
        if (skip && skip(rel, entry)) continue;
        const s = path.join(src, entry.name);
        const d = path.join(dest, entry.name);
        if (entry.isDirectory()) {
            copyDirRecursive(s, d, skip, rel);
        } else if (entry.isSymbolicLink()) {
            fs.symlinkSync(fs.readlinkSync(s), d);
        } else {
            fs.copyFileSync(s, d);
        }
    }
}

/** Transient/cache files inside a bundled Demo project that never belong in a shipped editor package. */
function isTransientTemplateEntry(relPath, entry) {
    const normalized = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (normalized === '.rpgreactor.lock') return true;
    if (normalized === 'save' || normalized.startsWith('save/')) return true;
    if (normalized === 'reactor-builder' || normalized.startsWith('reactor-builder/')) return true;
    if (normalized === 'forge/voiceover_studio/revoice' || normalized.startsWith('forge/voiceover_studio/revoice/')) return true;
    if (normalized === 'forge/voiceover_studio/recordings' || normalized.startsWith('forge/voiceover_studio/recordings/')) return true;
    if (/^forge\/voiceover_studio\/take-[^/]+\.(?:wav|ogg|mp3|flac)$/i.test(normalized)) return true;
    if (normalized === 'forge/music_generator/takes' || normalized.startsWith('forge/music_generator/takes/')) return true;
    if (normalized === 'forge/music_generator/audio' || normalized.startsWith('forge/music_generator/audio/')) return true;
    if (/^data\/Test_.*\.json$/.test(normalized)) return true;
    return false;
}

/** Non-runtime demo/example/site/test directories inside staged node_modules packages. */
function isNonRuntimeNodeModuleEntry(relPath, entry) {
    const normalized = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (/^(?:demo|demos|example|examples|site|test|tests|__tests__|docs)(?:\/|$)/i.test(normalized)) return true;
    return false;
}

function dependencyPath(packageName) {
    const candidates = [
        path.join(appRoot, 'node_modules', packageName),
        path.join(appRoot, '..', 'node_modules', packageName),
    ];
    return candidates.find(candidate => fs.existsSync(path.join(candidate, 'package.json'))) || null;
}

// ── Download helper ─────────────────────────────────────────────────
const DOWNLOAD_IDLE_TIMEOUT_MS = 180000;
const DOWNLOAD_MAX_ATTEMPTS = 3;

function downloadFile(url, destPath, progressBase, progressSpan, requestOptions = {}) {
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
                        if (total > 0) {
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

async function installProprietaryCodec(platform, runtimeRoot, pBase, pSpan) {
    await ensureNwVersion();
    logInfo(phrase('  Installing third-party FFmpeg codec for NW.js {version} ({platform}-x64)...', { version: nwVersion, platform }));
    const acquired = await nwCodec.acquireArchive({
        version: nwVersion,
        platform,
        arch: 'x64',
        cacheDirectories: codecCacheCandidates,
        download: (url, destination) => downloadFile(url, destination, pBase, pSpan),
        onWarning: logWarn,
        releaseBuild: true,
        hashManifest: getReleaseHashManifest(true),
    });
    const temp = path.join(os.tmpdir(), `rpgreactor-codec-${process.pid}-${threadId}-${Date.now()}`);
    try {
        const binary = nwCodec.extractBinary(acquired.archivePath, platform, temp, acquired.expectedHash);
        const destination = nwCodec.installBinary(binary, runtimeRoot, platform, acquired);
        logGood(phrase('  Proprietary codec installed: {path}', { path: destination }));
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

// ── NW.js runtime helpers ───────────────────────────────────────────
const BUNDLED_DIRS = {
    linux: [path.join(appRoot, 'nwjs-linux'), path.join(appRoot, '..', 'nwjs-linux')].find(candidate => fs.existsSync(candidate)),
    win:   [path.join(appRoot, 'nwjs-win'), path.join(appRoot, '..', 'nwjs-win')].find(candidate => fs.existsSync(candidate)),
    osx:   [path.join(appRoot, 'nwjs-mac'), path.join(appRoot, '..', 'nwjs-mac')].find(candidate => fs.existsSync(candidate)),
};

const DIR_NAMES = { linux: 'nwjs-linux', win: 'nwjs-win', osx: 'nwjs-mac' };

function nwjsArchiveName(platform) {
    return nwRuntime.archiveName(nwVersion, platform, edition);
}

function nwjsInnerDir(platform) {
    const prefix = edition === 'sdk' ? 'nwjs-sdk' : 'nwjs';
    return `${prefix}-v${nwVersion}-${platform === 'win' ? 'win' : platform}-x64`;
}

async function acquireRuntime(platform, targetDir, pBase, pSpan, flat) {
    const dirName = DIR_NAMES[platform];
    const nestedBundledDir = BUNDLED_DIRS[platform];
    const flatBundledDir = nestedBundledDir ? null : nwRuntime.packagedFlatRuntime(editorExecPath, platform);
    const bundledDir = nestedBundledDir || flatBundledDir;
    const destDir = flat ? targetDir : path.join(targetDir, dirName);
    await ensureNwVersion();

    // Unmarked legacy bundles are the runtime used to launch this editor.
    // Reuse them only when version and edition match the explicit request.
    const bundledIsSdk = bundledDir && (
        fs.existsSync(path.join(bundledDir, 'nwjc')) ||
        fs.existsSync(path.join(bundledDir, 'nwjc.exe')) ||
        fs.existsSync(path.join(bundledDir, 'chromedriver')) ||
        fs.existsSync(path.join(bundledDir, 'chromedriver.exe'))
    );
    const bundledArchitecture = bundledDir
        ? nwRuntime.detectRuntimeArchitecture(bundledDir, platform)
        : null;
    let bundledMarker = null;
    if (bundledDir) {
        try {
            bundledMarker = JSON.parse(fs.readFileSync(path.join(bundledDir, '.rpg-reactor-nw-runtime.json'), 'utf8'));
            bundledMarker.version = nwRuntime.normalizeVersion(bundledMarker.version);
        } catch { bundledMarker = null; }
    }
    const hostPlatform = process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'osx' : 'linux';
    const markerMatches = bundledMarker &&
        bundledMarker.version === nwVersion &&
        bundledMarker.platform === platform && bundledMarker.arch === 'x64' &&
        bundledMarker.edition === edition &&
        (bundledArchitecture === 'x64' || bundledArchitecture === 'universal');
    const unmarkedHostMatches = !bundledMarker && platform === hostPlatform &&
        nwVersion === nwRuntime.normalizeVersion(editorNwVersion) &&
        bundledIsSdk === (edition === 'sdk') &&
        (bundledArchitecture === 'x64' || bundledArchitecture === 'universal');
    // An unchecked package must start from an official runtime. Bundled runtimes may
    // already contain the codec overlay used by the running editor.
    const bundledMatches = includeProprietaryCodecs && allowBundledRuntime && bundledDir && fs.existsSync(bundledDir) &&
        (markerMatches || unmarkedHostMatches);

    // Tier 1: matching bundled local runtime
    if (bundledMatches) {
        logInfo(phrase('  Using bundled runtime: {folder}', { folder: `${dirName}/` }));
        if (flatBundledDir) nwRuntime.copyPackagedFlatRuntime(flatBundledDir, destDir);
        else copyDirRecursive(bundledDir, destDir);
        nwRuntime.writeRuntimeMarker(destDir, { version: nwVersion, edition, platform, arch: 'x64' });
        return destDir;
    }
    if (bundledDir && fs.existsSync(bundledDir)) {
        logDim(phrase('  Ignoring bundled {folder} because its version, edition, or executable architecture does not match (detected {arch}).',
            { folder: `${dirName}/`, arch: bundledArchitecture || phrase('unknown') }));
    }

    // Tier 2: cached archive
    const archiveName = nwjsArchiveName(platform);
    const trustedHash = releaseBuild
        ? nwRuntime.trustedArchiveHash(getReleaseHashManifest(), 'nwjs', archiveName)
        : null;
    let cachedPath = trustedHash
        ? nwRuntime.findVerifiedCachedFile(cacheCandidates, archiveName, trustedHash, logWarn)
        : nwRuntime.findCachedFile(cacheCandidates, archiveName);
    if (!releaseBuild) {
        logWarn(phrase('  Developer build: {file} is not authenticated by a trusted hash manifest.', { file: archiveName }));
    }

    if (!cachedPath) {
        const downloadCacheDir = nwRuntime.writableCacheDirectory(cacheCandidates);
        cachedPath = path.join(downloadCacheDir, archiveName);
        // Tier 3: download
        const url = `https://dl.nwjs.io/v${nwVersion}/${archiveName}`;
        logInfo(phrase('  Downloading NW.js for {platform}...', { platform }));
        logDim(`  ${url}`);
        await downloadFile(url, cachedPath, pBase, pSpan * 0.7);
        if (trustedHash) {
            try {
                nwRuntime.verifyArchiveHash(cachedPath, trustedHash, `NW.js runtime ${archiveName}`);
            } catch (error) {
                fs.rmSync(cachedPath, { force: true });
                throw error;
            }
        }
        logGood(phrase('  Download complete.'));
    } else {
        logInfo(phrase('  Using cached runtime: {path}', { path: cachedPath }));
    }

    // Extract
    logInfo(phrase('  Extracting...'));
    const extractDir = path.join(os.tmpdir(), `rpgreactor-nw-extract-${process.pid}-${threadId}-${Date.now()}`);
    fs.mkdirSync(extractDir, { recursive: true });

    try {
        nwRuntime.extractArchive(cachedPath, extractDir);

        // The archive has an inner directory — move it with the canonical name
        const innerDir = path.join(extractDir, nwjsInnerDir(platform));
        const source = fs.existsSync(innerDir) ? innerDir
            : path.join(extractDir, fs.readdirSync(extractDir)[0]);
        nwRuntime.assertRuntimeArchitecture(source, platform, 'x64');
        copyDirRecursive(source, destDir);
        nwRuntime.writeRuntimeMarker(destDir, { version: nwVersion, edition, platform, arch: 'x64' });
        logGood(phrase('  Installed runtime: {folder}', { folder: flat ? phrase('(flat)') : dirName + '/' }));
    } finally {
        fs.rmSync(extractDir, { recursive: true, force: true });
    }
    return destDir;
}

// ── Archive creation ────────────────────────────────────────────────
/**
 * Every entry of a folder about to be archived: one date (`when`), and readable by everyone. A file only its owner
 * could read (the 0.99.8.3 Demo's MonitorArm FBX was -rw-------) kept that mode in the zip, and the web server it
 * was unpacked on answered 403 for it: the web editor showed every placed arm as a missing model.
 */
function normalizeArchiveEntries(root, when = new Date('2000-01-01T00:00:00.000Z')) {
    const timestamp = when;
    const visit = target => {
        const stats = fs.lstatSync(target);
        if (stats.isDirectory()) {
            for (const entry of fs.readdirSync(target).sort()) visit(path.join(target, entry));
        }
        if (!stats.isSymbolicLink() && process.platform !== 'win32') {
            // Read for all; a folder, or a file its owner may run, also opened (run) by all.
            const mode = stats.mode & 0o7777;
            const wanted = mode | (stats.isDirectory() || (mode & 0o100) ? 0o755 : 0o644);
            if (wanted !== mode) fs.chmodSync(target, wanted);
        }
        if (stats.isSymbolicLink() && fs.lutimesSync) fs.lutimesSync(target, timestamp, timestamp);
        else if (!stats.isSymbolicLink()) fs.utimesSync(target, timestamp, timestamp);
    };
    visit(root);
}

/** Chromium locale packs needed for RPG Reactor's 18 supported editor languages (drops 40+ unused locales and .pak.info). */
const KEEP_NW_LOCALE_PAKS = new Set([
    'en-US.pak', 'en-GB.pak', 'ar.pak', 'de.pak', 'el.pak', 'es.pak', 'es-419.pak',
    'fr.pak', 'id.pak', 'it.pak', 'ja.pak', 'ko.pak', 'pl.pak', 'pt-BR.pak',
    'pt-PT.pak', 'ru.pak', 'th.pak', 'tr.pak', 'vi.pak', 'zh-CN.pak', 'zh-TW.pak',
]);

function pruneUnusedNwLocales(appDir) {
    const localesDir = path.join(appDir, 'locales');
    if (!fs.existsSync(localesDir)) return;
    let removed = 0;
    for (const entry of fs.readdirSync(localesDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        if (!KEEP_NW_LOCALE_PAKS.has(entry.name)) {
            fs.rmSync(path.join(localesDir, entry.name), { force: true });
            removed++;
        }
    }
    if (removed > 0) logDim(`  Pruned ${removed} unused Chromium locale files from locales/.`);
}

function createArchive(archiveName, sourceDir, innerDirName, preserveSymlinks) {
    const outPath = path.join(outputDir, archiveName);
    logInfo(phrase('Creating archive: {file}', { file: archiveName }));

    // zip UPDATES an existing archive in place, so a rebuild into a reused
    // output directory would keep files deleted since the last build (and
    // the checksum step would bless them). Always start from scratch.
    if (fs.existsSync(outPath)) fs.rmSync(outPath, { force: true });
    normalizeArchiveEntries(path.join(sourceDir, innerDirName));
    if (archiveName.endsWith('.tar.gz')) {
        execFileSync('tar', ['czf', outPath, '-C', sourceDir, innerDirName], {
            env: { ...process.env, TZ: 'UTC' }, stdio: 'pipe'
        });
    } else if (process.platform === 'win32') {
        execFileSync('tar', ['-a', '-c', '-f', outPath, '-C', sourceDir, innerDirName], {
            env: { ...process.env, TZ: 'UTC' }, stdio: 'pipe'
        });
    } else {
        const flags = preserveSymlinks ? '-9qryX' : '-9qrX';
        execFileSync('zip', [flags, outPath, innerDirName], {
            cwd: sourceDir, env: { ...process.env, TZ: 'UTC' }, stdio: 'pipe'
        });
    }

    const stats = fs.statSync(outPath);
    const sizeMB = (stats.size / 1048576).toFixed(1);
    createdArtifacts.add(outPath);
    logGood(phrase('Created: {file} ({mb} MB)', { file: archiveName, mb: sizeMB }));
}

/**
 * Native Windows cannot create files named after DOS devices (aux|con|nul|prn,
 * com1-9, lpt1-9, with or without extension) or names carrying <>:"|?* or a
 * trailing dot/space. A payload holding one dies during NW's self-extraction
 * with no window and no error — a stray `data/nul` shipped that way in every
 * Windows package since 0.95.0. Refuse loudly at build time instead.
 */
function assertWindowsSafeNames(dir, offenders = [], base = dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const name = entry.name;
        if (/^(aux|con|nul|prn|com[1-9]|lpt[1-9])(\..*)?$/i.test(name)
            || /[<>:"|?*]/.test(name) || /[. ]$/.test(name)) {
            offenders.push(path.relative(base, path.join(dir, name)));
        }
        if (entry.isDirectory()) assertWindowsSafeNames(path.join(dir, name), offenders, base);
    }
    if (dir === base && offenders.length) {
        throw new Error('Windows cannot extract these file names; rename or delete them:\n  '
            + offenders.slice(0, 10).join('\n  '));
    }
    return offenders;
}

function createNwPackage(sourceDir, destPath) {
    assertWindowsSafeNames(sourceDir);
    if (fs.existsSync(destPath)) fs.rmSync(destPath, { force: true });
    normalizeArchiveEntries(sourceDir);
    if (process.platform === 'win32') {
        execFileSync('tar', ['-a', '-c', '-f', destPath, '-C', sourceDir, '.'], {
            env: { ...process.env, TZ: 'UTC' }, stdio: 'pipe'
        });
    } else {
        execFileSync('zip', ['-9qrX', destPath, '.'], {
            cwd: sourceDir, env: { ...process.env, TZ: 'UTC' }, stdio: 'pipe'
        });
    }
}

/**
 * A zip of `sourceDir` holding only its files: no entry per folder. Browser
 * storefronts count every entry against their cap (itch: 1000), folders
 * included, and unzipping makes the folders from the files' paths anyway.
 *
 * The editor's own files come first and the bundled project's last
 * (`flatZipOrder`): a web panel's Extract that stops partway through a large
 * archive (Virtualmin's, on the 720 MB 0.99.8.2 web zip) then leaves out some
 * of the sample project, not the page's own css/, images/ and libs/, which
 * the folder's order had put after the project.
 */
/**
 * When the web package's files say they last changed: the time of the commit it is built from. A web server sends
 * that as Last-Modified (and builds its ETag on it); at one fixed date, 2000-01-01, every version's files looked
 * decades old and unchanged, a browser that had been there kept serving its old copies (the 0.99.8.2 Shuttle
 * missing from Open Road: Lake in a browser that had opened 0.99.7), and a changed file of the same size kept its
 * ETag. Two builds of one commit still agree byte for byte.
 */
function webPackageTime() {
    try {
        const seconds = Number(execFileSync('git', ['log', '-1', '--format=%ct'], { cwd: appRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
        if (seconds > 0) return new Date(seconds * 1000);
    } catch (error) { /* not a checkout: the fixed date */ }
    return new Date('2000-01-01T00:00:00.000Z');
}

function flatZipOrder(sourceDir) {
    const files = walkWebFiles(sourceDir).filter(entry => entry.type === 'file').map(entry => entry.path);
    const project = path => path === 'project' || path.startsWith('project/');
    return files.filter(file => !project(file)).concat(files.filter(project));
}

function createFlatZip(sourceDir, destPath) {
    assertWindowsSafeNames(sourceDir);
    if (fs.existsSync(destPath)) fs.rmSync(destPath, { force: true });
    normalizeArchiveEntries(sourceDir, webPackageTime());
    const order = flatZipOrder(sourceDir);
    if (process.platform === 'win32') {
        const list = destPath + '.files';
        fs.writeFileSync(list, order.join('\n') + '\n');
        try {
            execFileSync('tar', ['-a', '-c', '-f', destPath, '-C', sourceDir, '--no-recursion', '-T', list], {
                env: { ...process.env, TZ: 'UTC' }, stdio: 'pipe'
            });
        } finally { fs.rmSync(list, { force: true }); }
    } else {
        execFileSync('zip', ['-qXD', destPath, '-@'], {
            cwd: sourceDir, env: { ...process.env, TZ: 'UTC' }, input: order.join('\n') + '\n', stdio: ['pipe', 'pipe', 'pipe']
        });
    }
}

function appendPackageToExecutable(exePath, packagePath) {
    fs.appendFileSync(exePath, fs.readFileSync(packagePath));
}

function prepareMacAppBundleForEditor(appBundle, appSourceDir) {
    const contentsDir = path.join(appBundle, 'Contents');
    const resourcesDir = path.join(contentsDir, 'Resources');
    const appNwPath = path.join(resourcesDir, 'app.nw');
    const plistPath = path.join(contentsDir, 'Info.plist');

    // macOS NW.js expects the app payload in Contents/Resources/app.nw.
    if (fs.existsSync(appNwPath)) fs.rmSync(appNwPath, { recursive: true, force: true });
    copyDirRecursive(appSourceDir, appNwPath);

    if (!fs.existsSync(plistPath)) throw new Error('NW.js macOS bundle has no Info.plist.');
    nativeRelease.updateMacMetadata(appBundle, appVersion);
}

function copyMacRuntimeResourcesForPlaytest(src, dest, relBase) {
    fs.mkdirSync(dest, { recursive: true });
    const entries = fs.readdirSync(src, { withFileTypes: true });

    for (const entry of entries) {
        const relPath = path.join(relBase, entry.name);
        if (relPath === 'app.nw' || relPath === 'playtest-runtime') {
            continue;
        }

        const s = path.join(src, entry.name);
        const d = path.join(dest, entry.name);
        if (entry.isDirectory()) {
            copyMacRuntimeResourcesForPlaytest(s, d, relPath);
        } else if (entry.isSymbolicLink()) {
            fs.symlinkSync(fs.readlinkSync(s), d);
        } else {
            fs.copyFileSync(s, d);
        }
    }
}

function installMacPlaytestRuntime(appBundle) {
    const contentsDir = path.join(appBundle, 'Contents');
    const macOsDir = path.join(contentsDir, 'MacOS');
    const resourcesDir = path.join(contentsDir, 'Resources');
    const playtestRoot = path.join(resourcesDir, 'playtest-runtime');
    const playtestApp = path.join(playtestRoot, 'nwjs.app');
    const playtestContents = path.join(playtestApp, 'Contents');
    const playtestMacOs = path.join(playtestContents, 'MacOS');
    const playtestResources = path.join(playtestContents, 'Resources');

    fs.rmSync(playtestRoot, { recursive: true, force: true });
    fs.mkdirSync(playtestMacOs, { recursive: true });

    for (const file of ['Info.plist', 'PkgInfo']) {
        const src = path.join(contentsDir, file);
        if (fs.existsSync(src)) {
            fs.copyFileSync(src, path.join(playtestContents, file));
        }
    }

    const outerExecutable = path.join(macOsDir, 'nwjs');
    const playtestExecutable = path.join(playtestMacOs, 'nwjs');
    fs.copyFileSync(outerExecutable, playtestExecutable);
    fs.chmodSync(playtestExecutable, '755');

    fs.symlinkSync('../../../../Frameworks', path.join(playtestContents, 'Frameworks'), 'dir');
    copyMacRuntimeResourcesForPlaytest(resourcesDir, playtestResources, '');

    const plistPath = path.join(playtestContents, 'Info.plist');
    if (fs.existsSync(plistPath)) {
        nativeRelease.updateMacMetadata(
            playtestApp,
            appVersion,
            `${nativeRelease.MACOS_BUNDLE_ID}.playtest`,
            'RPG Reactor Playtest'
        );
    }
}

function pruneMacRuntimeSidecars(appDir) {
    for (const entry of fs.readdirSync(appDir)) {
        if (entry !== 'nwjs.app' && entry !== 'rpg-reactor-codec.json'
            && entry !== nwCodec.NOTICE_NAME && entry !== nwCodec.LICENSE_NAME
            && entry !== '.rpg-reactor-nw-runtime.json') {
            fs.rmSync(path.join(appDir, entry), { recursive: true, force: true });
        }
    }
}

function writeWindowsFramelessPackageConfig(stageRoot) {
    const packagePath = path.join(stageRoot, 'package.json');
    if (!fs.existsSync(packagePath)) return null;

    const original = fs.readFileSync(packagePath, 'utf8');
    const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
    pkg.main = 'index.html?rrFrameless=1';
    if (typeof pkg['chromium-args'] === 'string') {
        pkg['chromium-args'] = pkg['chromium-args']
            .split(/\s+/)
            .filter(arg => arg && !arg.startsWith('--enable-logging'))
            .join(' ');
    }
    pkg.window = pkg.window || {};
    pkg.window.frame = false;
    pkg.window.toolbar = false;
    pkg.window.position = 'center';
    fs.writeFileSync(packagePath, JSON.stringify(pkg, null, 2));
    return original;
}

// ── Bootstrap launchers for minimal packages ────────────────────────
function writeBootstrapLaunchers(dest) {
    logInfo(phrase('Writing bootstrap launchers (download-on-demand)...'));
    const prefix = edition === 'sdk' ? 'nwjs-sdk' : 'nwjs';
    const hashFor = platform => {
        const name = nwRuntime.archiveName(nwVersion, platform, edition);
        return releaseBuild
            ? nwRuntime.trustedArchiveHash(getReleaseHashManifest(), 'nwjs', name)
            : '';
    };
    const linuxHash = hashFor('linux');
    const winHash = hashFor('win');
    const macHash = hashFor('osx');
    if (!releaseBuild) logWarn(phrase('  Developer minimal package: bootstrap downloads are not authenticated.'));

    // Linux
    const linuxLauncher = `#!/bin/bash
# RPG Reactor Launcher — downloads NW.js runtime on first run
SCRIPT_DIR="$( cd "$( dirname "\${BASH_SOURCE[0]}" )" && pwd )"
cd "$SCRIPT_DIR"

NW_VERSION="${nwVersion}"
NW_ARCHIVE="${prefix}-v\${NW_VERSION}-linux-x64.tar.gz"
NW_URL="https://dl.nwjs.io/v\${NW_VERSION}/\${NW_ARCHIVE}"
NW_DIR="nwjs-linux"
NW_SHA256="${linuxHash}"

if [ ! -f "$NW_DIR/nw" ]; then
    echo "First run — downloading NW.js runtime v\${NW_VERSION}..."
    echo "This only happens once."
    echo ""
    if command -v curl >/dev/null 2>&1; then
        curl -L --progress-bar -o "$NW_ARCHIVE" "$NW_URL"
    elif command -v wget >/dev/null 2>&1; then
        wget --show-progress -q -O "$NW_ARCHIVE" "$NW_URL"
    else
        echo "ERROR: curl or wget required. Install one and try again."
        exit 1
    fi
    if [ -n "$NW_SHA256" ]; then
        ACTUAL_SHA256="$(sha256sum "$NW_ARCHIVE" 2>/dev/null | cut -d' ' -f1)"
        [ "$ACTUAL_SHA256" = "$NW_SHA256" ] || { echo "ERROR: NW.js SHA-256 verification failed."; rm -f "$NW_ARCHIVE"; exit 1; }
    else
        echo "WARNING: Developer package has no trusted NW.js hash."
    fi
    tar -tzf "$NW_ARCHIVE" > "$NW_ARCHIVE.list" || exit 1
    while IFS= read -r ENTRY; do
        case "$ENTRY" in /*|[A-Za-z]:/*|../*|*/../*|*/..) echo "ERROR: Unsafe archive path: $ENTRY"; rm -f "$NW_ARCHIVE.list"; exit 1;; esac
    done < "$NW_ARCHIVE.list"
    rm -f "$NW_ARCHIVE.list"
    echo "Extracting..."
    tar -xzf "$NW_ARCHIVE"
    INNER_DIR="$(tar -tzf "$NW_ARCHIVE" | head -1 | cut -d/ -f1)"
    [ "$INNER_DIR" != "$NW_DIR" ] && [ -d "$INNER_DIR" ] && mv "$INNER_DIR" "$NW_DIR"
    rm -f "$NW_ARCHIVE"
    echo "Runtime installed successfully."
    echo ""
fi

# Desktop integration
if [ ! -f "$HOME/.local/share/applications/rpg-reactor.desktop" ] || [ ! -f "$HOME/.local/share/icons/hicolor/1024x1024/apps/rpg-reactor.png" ]; then
    mkdir -p "$HOME/.local/share/applications" "$HOME/.local/share/icons/hicolor/1024x1024/apps"
    cp "$SCRIPT_DIR/images/icon.png" "$HOME/.local/share/icons/hicolor/1024x1024/apps/rpg-reactor.png"
    printf '[Desktop Entry]\\nVersion=1.0\\nType=Application\\nName=RPG Reactor\\nComment=Open-source RPG game engine\\nExec="%s/RPGReactor.sh"\\nIcon=%s/.local/share/icons/hicolor/1024x1024/apps/rpg-reactor.png\\nTerminal=false\\nCategories=Development;Game;\\nStartupWMClass=rpg-reactor\\n' "$SCRIPT_DIR" "$HOME" > "$HOME/.local/share/applications/rpg-reactor.desktop"
    update-desktop-database "$HOME/.local/share/applications" 2>/dev/null || true
    gtk-update-icon-cache "$HOME/.local/share/icons/hicolor" 2>/dev/null || true
fi

export WINDOW_ICON="$SCRIPT_DIR/images/icon.png"
export BAMF_DESKTOP_FILE_HINT="$HOME/.local/share/applications/rpg-reactor.desktop"
./nwjs-linux/nw . --icon="$SCRIPT_DIR/images/icon.png" --class=rpg-reactor
`;
    fs.writeFileSync(path.join(dest, 'RPGReactor.sh'), linuxLauncher);
    fs.chmodSync(path.join(dest, 'RPGReactor.sh'), '755');

    // Windows
    const winLauncher = `@echo off\r
REM RPG Reactor Launcher — downloads NW.js runtime on first run\r
cd /d "%~dp0"\r
set NW_VERSION=${nwVersion}\r
set NW_ARCHIVE=${prefix}-v%NW_VERSION%-win-x64.zip\r
set NW_URL=https://dl.nwjs.io/v%NW_VERSION%/%NW_ARCHIVE%\r
set NW_DIR=nwjs-win\r
if not exist "%NW_DIR%\\nw.exe" (\r
    echo First run — downloading NW.js runtime v%NW_VERSION%...\r
    echo This only happens once.\r
    echo.\r
    echo Downloading...\r
    powershell -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri '%NW_URL%' -OutFile '%NW_ARCHIVE%'"\r
    if not exist "%NW_ARCHIVE%" (\r
        echo ERROR: Download failed.\r
        pause\r
        exit /b 1\r
    )\r
    echo Extracting...\r
    powershell -Command "Expand-Archive -Path '%NW_ARCHIVE%' -DestinationPath '.' -Force"\r
    for /d %%D in (${prefix}-v%NW_VERSION%-win-x64) do (\r
        if not "%%D"=="%NW_DIR%" ren "%%D" "%NW_DIR%"\r
    )\r
    del /q "%NW_ARCHIVE%"\r
    echo Runtime installed successfully.\r
    echo.\r
)\r
start "" "%NW_DIR%\\nw.exe" .\r
`;
    const windowsPreflight = winHash ? [
        `    powershell -NoProfile -Command "if ((Get-FileHash -Algorithm SHA256 '%NW_ARCHIVE%').Hash.ToLower() -ne '${winHash}') { exit 1 }"`,
        '    if errorlevel 1 (',
        '        echo ERROR: NW.js SHA-256 verification failed.',
        '        del /q "%NW_ARCHIVE%"',
        '        exit /b 1',
        '    )',
    ] : [
        '    echo WARNING: Developer package has no trusted NW.js hash.',
    ];
    windowsPreflight.push(
        '    powershell -NoProfile -Command "$root=[IO.Path]::GetFullPath(\'.\'); Add-Type -AssemblyName System.IO.Compression.FileSystem; $z=[IO.Compression.ZipFile]::OpenRead(\'%NW_ARCHIVE%\'); try { foreach($e in $z.Entries) { $p=[IO.Path]::GetFullPath((Join-Path $root $e.FullName)); if(-not $p.StartsWith($root+[IO.Path]::DirectorySeparatorChar)) { throw (\'Unsafe archive path: \'+$e.FullName) } } } finally { $z.Dispose() }"',
        '    if errorlevel 1 exit /b 1'
    );
    const winNewline = winLauncher.includes('\r\n') ? '\r\n' : '\n';
    const extractionMarker = `    echo Extracting...${winNewline}`;
    const verifiedWinLauncher = winLauncher.replace(
        extractionMarker,
        `${windowsPreflight.join(winNewline)}${winNewline}${extractionMarker}`);
    if (verifiedWinLauncher === winLauncher) {
        throw new Error('Could not install the Windows bootstrap archive verification preflight.');
    }
    fs.writeFileSync(path.join(dest, 'RPGReactor.bat'), verifiedWinLauncher);

    // macOS
    const macLauncher = `#!/bin/bash
# RPG Reactor Launcher for macOS — downloads NW.js runtime on first run
SCRIPT_DIR="$( cd "$( dirname "\${BASH_SOURCE[0]}" )" && pwd )"
cd "$SCRIPT_DIR"

NW_VERSION="${nwVersion}"
NW_ARCHIVE="${prefix}-v\${NW_VERSION}-osx-x64.zip"
NW_URL="https://dl.nwjs.io/v\${NW_VERSION}/\${NW_ARCHIVE}"
NW_DIR="nwjs-mac"
NW_SHA256="${macHash}"

if [ ! -d "$NW_DIR/nwjs.app" ]; then
    echo "First run — downloading NW.js runtime v\${NW_VERSION}..."
    echo "This only happens once."
    echo ""
    curl -L --progress-bar -o "$NW_ARCHIVE" "$NW_URL"
    if [ ! -f "$NW_ARCHIVE" ]; then
        echo "ERROR: Download failed."
        exit 1
    fi
    if [ -n "$NW_SHA256" ]; then
        ACTUAL_SHA256="$(shasum -a 256 "$NW_ARCHIVE" | cut -d' ' -f1)"
        [ "$ACTUAL_SHA256" = "$NW_SHA256" ] || { echo "ERROR: NW.js SHA-256 verification failed."; rm -f "$NW_ARCHIVE"; exit 1; }
    else
        echo "WARNING: Developer package has no trusted NW.js hash."
    fi
    unzip -Z1 "$NW_ARCHIVE" > "$NW_ARCHIVE.list" || exit 1
    while IFS= read -r ENTRY; do
        case "$ENTRY" in /*|[A-Za-z]:/*|../*|*/../*|*/..) echo "ERROR: Unsafe archive path: $ENTRY"; rm -f "$NW_ARCHIVE.list"; exit 1;; esac
    done < "$NW_ARCHIVE.list"
    rm -f "$NW_ARCHIVE.list"
    echo "Extracting..."
    unzip -q "$NW_ARCHIVE"
    INNER_DIR="$(unzip -l "$NW_ARCHIVE" | awk '/\\/$/ {print $NF; exit}' | cut -d/ -f1)"
    [ "$INNER_DIR" != "$NW_DIR" ] && [ -d "$INNER_DIR" ] && mv "$INNER_DIR" "$NW_DIR"
    rm -f "$NW_ARCHIVE"
    echo "Runtime installed successfully."
    echo ""
fi

./nwjs-mac/nwjs.app/Contents/MacOS/nwjs .
`;
    fs.writeFileSync(path.join(dest, 'RPGReactor.command'), macLauncher);
    fs.chmodSync(path.join(dest, 'RPGReactor.command'), '755');

    logGood(phrase('Bootstrap launchers written.'));
}

// ── Launchers for a package without NW.js, which the user downloads ─
/** Each launcher starts the NW.js in its folder beside the editor; without one it says which to get and where. */
function writeOwnNwLaunchers(dest) {
    logInfo(phrase('Writing launchers (NW.js not included; nothing is downloaded)...'));
    const prefix = edition === 'sdk' ? 'nwjs-sdk' : 'nwjs';
    const archive = platform => `${prefix}-v${nwVersion}-${platform}-x64.${platform === 'linux' ? 'tar.gz' : 'zip'}`;
    const link = platform => `https://dl.nwjs.io/v${nwVersion}/${archive(platform)}`;
    fs.writeFileSync(path.join(dest, 'NWJS.txt'), [
        'RPG Reactor runs on NW.js, which this package does not include.',
        '',
        `1. Download NW.js ${nwVersion}${edition === 'sdk' ? ' (SDK)' : ''} for your system (64-bit):`,
        `     Windows: ${link('win')}`,
        `     Linux:   ${link('linux')}`,
        `     macOS:   ${link('osx')}`,
        '   Other versions may not work: this editor was built and tested with this one.',
        '2. Unpack it here, beside this file, and rename the folder it makes:',
        '     Windows: nwjs-win   (nw.exe is then nwjs-win\\nw.exe)',
        '     Linux:   nwjs-linux (nwjs-linux/nw)',
        '     macOS:   nwjs-mac   (nwjs-mac/nwjs.app)',
        '3. Start RPG Reactor with RPGReactor.bat (Windows), RPGReactor.sh (Linux) or RPGReactor.command (macOS).',
        '',
    ].join('\n').replace(/\n/g, '\r\n'));
    const missing = (folder, platform) => [
        `NW.js was not found in ${folder}.`,
        `Download NW.js ${nwVersion} from ${link(platform)}`,
        `and unpack it here as the folder ${folder}. NWJS.txt has the steps.`,
    ];
    const shell = (folder, executable, platform, run) => [
        '#!/bin/bash',
        '# RPG Reactor launcher: starts the NW.js beside the editor (NWJS.txt says which to get).',
        'cd "$(dirname "${BASH_SOURCE[0]}")"',
        `if [ ! -e "${executable}" ]; then`,
        ...missing(folder, platform).map(line => `    echo "${line}"`),
        '    exit 1',
        'fi',
        run,
        '',
    ].join('\n');
    fs.writeFileSync(path.join(dest, 'RPGReactor.sh'), shell('nwjs-linux', 'nwjs-linux/nw', 'linux',
        './nwjs-linux/nw . --icon="$PWD/images/icon.png" --class=rpg-reactor'));
    fs.chmodSync(path.join(dest, 'RPGReactor.sh'), '755');
    fs.writeFileSync(path.join(dest, 'RPGReactor.command'), shell('nwjs-mac', 'nwjs-mac/nwjs.app', 'osx',
        './nwjs-mac/nwjs.app/Contents/MacOS/nwjs .'));
    fs.chmodSync(path.join(dest, 'RPGReactor.command'), '755');
    fs.writeFileSync(path.join(dest, 'RPGReactor.bat'), [
        '@echo off',
        'cd /d "%~dp0"',
        'if not exist "nwjs-win\\nw.exe" (',
        ...missing('nwjs-win', 'win').map(line => `    echo ${line}`),
        '    pause',
        '    exit /b 1',
        ')',
        'start "" "nwjs-win\\nw.exe" .',
        '',
    ].join('\r\n'));
    logGood(phrase('Launchers and NWJS.txt written (NW.js {version}).', { version: nwVersion }));
}

/**
 * A package without the Demo still imports RPG Maker MV/MZ projects: the importer takes the system pictures,
 * fonts and effects skeleton-shared.json names from the Demo (src/legacy/EditorPaths.js). Those alone are
 * staged as template/ImportFiles (186 files, 5.6 MB in 0.99.8).
 */
function stageImportFiles(stageRoot) {
    const shared = JSON.parse(fs.readFileSync(path.join(appRoot, 'src', 'legacy', 'skeleton-shared.json'), 'utf8'));
    // From the Demo, or from a package that was itself built without it.
    const demo = ['Demo', 'ImportFiles'].flatMap(name => [path.join(appRoot, 'template', name), path.join(appRoot, '..', 'template', name)])
        .find(candidate => fs.existsSync(path.join(candidate, ...shared.demo[0].split('/'))));
    if (!demo) throw new Error('template/Demo/ is required for the import files.');
    const destination = path.join(stageRoot, 'template', 'ImportFiles');
    for (const rel of shared.demo) {
        const to = path.join(destination, ...rel.split('/'));
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(path.join(demo, ...rel.split('/')), to);
    }
    logInfo(phrase('Staged {count} files the MV/MZ importer needs from the Demo.', { count: shared.demo.length }));
}

// ── SHA256 checksums ────────────────────────────────────────────────
function generateChecksums() {
    logInfo(phrase('Generating checksums...'));
    const files = [...createdArtifacts]
        .filter(file => fs.existsSync(file))
        .sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
    if (files.length === 0) return;

    const lines = [];
    for (const file of files) {
        const hash = crypto.createHash('sha256')
            .update(fs.readFileSync(file)).digest('hex');
        lines.push(`${hash}  ${path.basename(file)}`);
    }
    fs.writeFileSync(path.join(outputDir, 'SHA256SUMS.txt'), lines.join('\n') + '\n');
    logGood(phrase('{file} written.', { file: 'SHA256SUMS.txt' }));
}

function copyWebProject(source, destination, relativePath = '') {
    fs.mkdirSync(destination, { recursive: true });
    for (const entry of fs.readdirSync(source, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name))) {
        const relative = relativePath ? `${relativePath}/${entry.name}` : entry.name;
        const normalized = relative.replace(/\\/g, '/');
        if (normalized === '.rpgreactor.lock' || normalized === 'data/nul' ||
            normalized === 'save' || normalized.startsWith('save/') ||
            normalized === 'js/BACKUP' || normalized.startsWith('js/BACKUP/') ||
            normalized === 'Backup' || normalized.startsWith('Backup/')) {
            continue;
        }
        const sourcePath = path.join(source, entry.name);
        const destinationPath = path.join(destination, entry.name);
        if (entry.isDirectory()) copyWebProject(sourcePath, destinationPath, normalized);
        else if (entry.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(sourcePath), destinationPath);
        else fs.copyFileSync(sourcePath, destinationPath);
    }
}

/**
 * The bundled web project without what its game never uses (unused-assets.cjs): library stock the Demo
 * keeps for later (music, fogs, models, effect textures), plugin files the plugin list never names, and a
 * playtest's Test_ data. Browser-game storefronts cap an upload's files and size; the desktop packages
 * keep the whole library unless the build asks for them to be trimmed too (unusedFiles 'all').
 */
function trimWebProject(projectRoot, log, leaveOutUnused = true) {
    // A playtest's battle and event test data: written afresh before every test.
    const dataRoot = path.join(projectRoot, 'data');
    for (const file of fs.readdirSync(dataRoot)) if (/^Test_.*\.json$/i.test(file)) fs.rmSync(path.join(dataRoot, file));
    if (!leaveOutUnused) return;
    const analysis = unusedAssets.analyze(projectRoot);
    const removed = unusedAssets.prune(projectRoot, analysis);
    log(phrase('Left out {count} unused files ({mb} MB) from the bundled web project.', { count: removed, mb: (analysis.unusedBytes / 1048576).toFixed(1) }));
}

/** The project's own files among js/reactor_*.js: its game plugin list and its editor plugin list (EditorPlugins.js). */
const STARTER_OWN_LISTS = ['reactor_plugins.js', 'reactor_editor_plugins.js'];

function refreshStarterRuntime(runtimeRoot, projectRoot) {
    const jsRoot = path.join(projectRoot, 'js');
    const kept = new Map();
    for (const name of STARTER_OWN_LISTS) {
        const file = path.join(jsRoot, name);
        if (fs.existsSync(file)) kept.set(name, fs.readFileSync(file));
    }
    if (!kept.has('reactor_plugins.js')) kept.set('reactor_plugins.js', Buffer.from('var $plugins = [];\n'));

    for (const entry of fs.readdirSync(jsRoot, { withFileTypes: true })) {
        if ((entry.isFile() && /^reactor_.*\.js$/.test(entry.name)) || entry.name === 'libs') {
            fs.rmSync(path.join(jsRoot, entry.name), { recursive: true, force: true });
        }
    }
    copyDirRecursive(runtimeRoot, jsRoot);
    for (const [name, data] of kept) fs.writeFileSync(path.join(jsRoot, name), data);
}

function prepareBundledStarter(stageRoot) {
    const destination = path.join(stageRoot, 'template', 'Demo');
    const runtimeRoot = path.join(stageRoot, 'runtime');
    const metadataPath = path.join(destination, 'project.rpgreactor');
    const systemPath = path.join(destination, 'data', 'System.json');
    if (!fs.existsSync(metadataPath) || !fs.existsSync(systemPath)) {
        throw new Error('The bundled template/Demo project is incomplete.');
    }
    const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
    const systemData = JSON.parse(fs.readFileSync(systemPath, 'utf8'));
    if (metadata.name !== 'Reactor One' || systemData.gameTitle !== 'Reactor One') {
        throw new Error('The bundled template/Demo project must be Reactor One.');
    }

    // Keep the authored project intact while refreshing the Reactor engine.
    // The Demo's plugin configuration is preserved by refreshStarterRuntime.
    refreshStarterRuntime(runtimeRoot, destination);
    return destination;
}

function patchWebProject(projectRoot) {
    const pluginPath = path.join(projectRoot, 'js', 'plugins', 'PSYCHRONIC_MegaSkillTreesMZ.js');
    if (!fs.existsSync(pluginPath)) return;
    const source = fs.readFileSync(pluginPath, 'utf8');
    const marker = '    function loadSkillTreesData() {\n';
    if (!source.includes(marker)) {
        throw new Error('Could not apply the browser fallback for PSYCHRONIC_MegaSkillTreesMZ.');
    }
    fs.writeFileSync(pluginPath, source.replace(marker, [
        marker.trimEnd(),
        "        if (typeof require !== 'function') {",
        '            skillTreesData = [];',
        '            return;',
        '        }',
    ].join('\n') + '\n'));
}

function walkWebFiles(root) {
    const files = [];
    const visit = (directory, relative = '') => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })
            .sort((a, b) => a.name.localeCompare(b.name))) {
            const entryRelative = relative ? `${relative}/${entry.name}` : entry.name;
            const fullPath = path.join(directory, entry.name);
            if (entry.isDirectory()) {
                files.push({ path: entryRelative, type: 'directory', size: 0 });
                visit(fullPath, entryRelative);
            } else {
                files.push({ path: entryRelative, type: 'file', size: fs.statSync(fullPath).size });
            }
        }
    };
    visit(root);
    return files;
}

function buildWeb(stageRoot, stagingDir) {
    const templateRoot = path.join(stageRoot, 'template', 'Demo');
    if (!fs.existsSync(path.join(templateRoot, 'project.rpgreactor'))) {
        throw new Error('Web build requires the bundled Demo starter, but it was not staged.');
    }
    const projectMetadata = JSON.parse(fs.readFileSync(path.join(templateRoot, 'project.rpgreactor'), 'utf8'));
    const systemData = JSON.parse(fs.readFileSync(path.join(templateRoot, 'data', 'System.json'), 'utf8'));
    if (projectMetadata.name !== 'Reactor One' || systemData.gameTitle !== 'Reactor One') {
        throw new Error('Web build starter is not the bundled Reactor One Demo.');
    }

    const webRoot = path.join(stagingDir, 'pkg-web');
    fs.mkdirSync(webRoot, { recursive: true });
    copyDirRecursive(path.join(stageRoot, 'css'), path.join(webRoot, 'css'));
    copyDirRecursive(path.join(stageRoot, 'images'), path.join(webRoot, 'images'));
    // The store page's art, not the app's.
    fs.rmSync(path.join(webRoot, 'images', 'rpg-reactor-itch.png'), { force: true });
    copyDirRecursive(path.join(stageRoot, 'libs'), path.join(webRoot, 'libs'));
    fs.copyFileSync(path.join(stageRoot, 'THIRD_PARTY_NOTICES.md'), path.join(webRoot, 'THIRD_PARTY_NOTICES.md'));
    fs.copyFileSync(path.join(stageRoot, 'LICENSE'), path.join(webRoot, 'LICENSE'));
    fs.copyFileSync(path.join(stageRoot, 'runtime', 'libs', 'pixi.js'), path.join(webRoot, 'libs', 'pixi.js'));
    copyWebProject(templateRoot, path.join(webRoot, 'project'));
    trimWebProject(path.join(webRoot, 'project'), log, unusedFiles !== 'off');
    refreshStarterRuntime(path.join(stageRoot, 'runtime'), path.join(webRoot, 'project'));
    patchWebProject(path.join(webRoot, 'project'));
    // The playtest runs the project in a browser, which corrects filename casing from this index.
    webFileIndex.writeWebFileIndex(path.join(webRoot, 'project'));

    copyWebForgeAssets(stageRoot, webRoot);

    const sourceHtml = fs.readFileSync(path.join(stageRoot, 'index.html'), 'utf8');
    const scriptPattern = /<script\s+src="(src\/[^"]+)"\s*><\/script>/g;
    const sourceScripts = [...sourceHtml.matchAll(scriptPattern)].map(match => match[1]);
    const bundleScripts = sourceScripts.filter(source => source !== 'src/main.js' && !source.startsWith('src/web/'));
    // Desktop poses read this library from disk; the web page must define it before CharacterPoses.
    bundleScripts.splice(bundleScripts.indexOf('src/forge/Character3D/CharacterPoses.js'), 0, 'runtime/reactor_3d_motions.js');
    const bundle = bundleScripts.map(source => {
        const contents = fs.readFileSync(path.join(stageRoot, source), 'utf8');
        return `${contents}\n//# sourceURL=${source}\n`;
    }).join('\n');
    fs.mkdirSync(path.join(webRoot, 'web'), { recursive: true });
    fs.writeFileSync(path.join(webRoot, 'web', 'editor.bundle.js'), bundle);
    fs.copyFileSync(path.join(stageRoot, 'src', 'main.js'), path.join(webRoot, 'web', 'main.js'));
    for (const file of ['WebHost.js', 'WebBootstrap.js']) {
        fs.copyFileSync(path.join(stageRoot, 'src', 'web', file), path.join(webRoot, 'web', file));
    }
    fs.copyFileSync(path.join(stageRoot, 'src', 'web', 'service-worker.js'), path.join(webRoot, 'service-worker.js'));
    // An Apache host (the editor's own VPS) asks the browser to check every file with it on each visit: a new upload
    // is seen at once, and an unchanged file answers 304 and is not downloaded again. Other hosts ignore the file;
    // the service worker asks the same (service-worker.js).
    fs.writeFileSync(path.join(webRoot, '.htaccess'), [
        '# RPG Reactor Web: the browser checks each file with this server on every visit, so a new version is used at once.',
        '<IfModule mod_headers.c>',
        '    Header set Cache-Control "no-cache"',
        '</IfModule>',
        ''
    ].join('\n'));

    let webHtml = sourceHtml.replace(scriptPattern, '');
    // Browsers cannot list the images directory; bake the available splash art into the page.
    const splashFolder = path.join(webRoot, 'images', 'splash');
    const splashImages = !fs.existsSync(splashFolder) ? [] : fs.readdirSync(splashFolder, { withFileTypes: true })
        .filter(entry => entry.isFile() && /\.(png|jpe?g|webp)$/i.test(entry.name) && !entry.name.startsWith('.'))
        .map(entry => 'splash/' + entry.name).sort();
    webHtml = webHtml.replace(/data-splash-images="[^"]*"/, `data-splash-images="${splashImages.join(',')}"`);
    webHtml = webHtml.replace('</head>', [
        '    <script src="libs/pixi.js"></script>',
        '    <script src="libs/gif.js"></script>',
        '</head>',
    ].join('\n'));
    webHtml = webHtml.replace('<!-- Main orchestrator -->', [
        '<!-- Browser host and ordered editor bundle -->',
        '<script src="web/WebHost.js"></script>',
        '<script src="web/editor.bundle.js"></script>',
        '<script src="web/WebBootstrap.js"></script>',
    ].join('\n    '));
    fs.writeFileSync(path.join(webRoot, 'index.html'), webHtml);

    const projectRoot = path.join(webRoot, 'project');
    const projectFiles = walkWebFiles(projectRoot);
    const mutable = {};
    for (const entry of projectFiles) {
        if (entry.type !== 'file') continue;
        // (With the files the editor edits, the one runtime script it reads at once for its own use: the vehicle
        // rules behind Database › Vehicles and a map's starting vehicles, and the ground materials' settings. A browser
        // has no synchronous disk.)
        if (/^(?:data\/.*\.json|3d\/.*\.json|project\.rpgreactor|package\.json|js\/(?:reactor_plugins|plugins|reactor_3d_vehicles)\.js|img\/materials\/.*\.json)$/.test(entry.path)) {
            mutable[entry.path] = fs.readFileSync(path.join(projectRoot, entry.path), 'utf8');
        }
    }
    fs.writeFileSync(path.join(webRoot, 'web', 'project-manifest.json'), JSON.stringify({
        editorVersion: appVersion,
        projectName: 'Reactor One',
        files: projectFiles,
        mutable,
        // The project's files are in packs: the page cannot read them without its service worker.
        packed: !!packWebFiles,
    }));
    if (packWebFiles) {
        // After the manifest and the file index, which name the files as the editor and the game ask for them.
        logInfo(phrase('Packing the project into archives...'));
        const packed = webPack.packFolder(projectRoot);
        if (packed) logGood(webPack.describePhrase(packed));
        const workerPath = path.join(webRoot, 'service-worker.js');
        fs.writeFileSync(workerPath, `${webPack.readerSource()}\n${fs.readFileSync(workerPath, 'utf8')}`);
    }

    const outputFiles = walkWebFiles(webRoot).filter(entry => entry.type === 'file');
    const archiveName = `RPGReactor-v${appVersion}-web.zip`;
    const outputPath = path.join(outputDir, archiveName);
    logInfo(phrase('Creating web archive: {file}', { file: archiveName }));
    createFlatZip(webRoot, outputPath);
    createdArtifacts.add(outputPath);
    logGood(phrase('Created: {file} ({mb} MB, {count} files)', { file: archiveName, mb: (fs.statSync(outputPath).size / 1048576).toFixed(1), count: outputFiles.length }));
    // File count and extracted size are a storefront's rules, not the
    // build's: warn, never block.
    if (outputFiles.length > 1000) {
        log(phrase('Warning: {count} files — some browser-game storefronts reject uploads over 1000 files.', { count: outputFiles.length }), '#ffcc00');
    }
    const extractedBytes = outputFiles.reduce((sum, entry) =>
        sum + fs.statSync(path.join(webRoot, entry.path)).size, 0);
    const extractedMb = extractedBytes / 1048576;
    logInfo(phrase('Extracted size: {mb} MB', { mb: extractedMb.toFixed(0) }));
    if (extractedMb > 500) {
        log(phrase('Warning: {mb} MB extracted — some browser-game storefronts reject uploads over 500 MB extracted.', { mb: extractedMb.toFixed(0) }), '#ffcc00');
    }
}

// ── Main build ──────────────────────────────────────────────────────
(async () => {
    logBlue('========================================');
    logBlue(phrase('RPG Reactor — Editor Distribution'));
    logBlue('========================================');
    progress(0, phrase('Starting...'));

    logInfo(phrase('Version: {version}', { version: appVersion }));
    logInfo(phrase('Package type: {type}', { type: packageType }));
    logInfo(phrase('Edition: {edition}', { edition }));
    logInfo(nwVersionPolicy === 'exact'
        ? phrase('NW.js version policy: {policy} ({version})', { policy: nwVersionPolicy, version: requestedNwVersion })
        : phrase('NW.js version policy: {policy}', { policy: nwVersionPolicy }));
    logInfo(phrase('Third-party proprietary codec: {state}', { state: enabledWord(includeProprietaryCodecs) }));
    logInfo(phrase('Linux AppImage: {state}', { state: enabledWord(createLinuxAppImage) }));
    logInfo(phrase('Demo project: {state}', { state: phrase(includeDemo ? 'included' : 'left out') }));
    if (packageType === 'minimal') logInfo(phrase('NW.js: {state}', { state: phrase(downloadNwOnLaunch ? 'downloaded on first launch' : 'not included; the user downloads it') }));
    logInfo(phrase('Platform(s): {platforms}', { platforms: platforms.join(', ') }));
    logInfo(phrase('Output: {path}', { path: outputDir }));
    logInfo('');

    fs.mkdirSync(outputDir, { recursive: true });
    // A checksum file is a statement about this run only. Never retain one
    // from a reused output directory while a new build is in progress.
    fs.rmSync(path.join(outputDir, 'SHA256SUMS.txt'), { force: true });

    // ── Stage editor files ──────────────────────────────────────────
    const stagingNonce = `${process.pid}-${threadId}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const stagingDir = path.join(os.tmpdir(), `rpgreactor-editor-dist-${stagingNonce}`);
    const stageRoot = path.join(stagingDir, 'RPGReactor');
    // A stage-only run hands its copy to the caller; every other run, and any
    // run that fails (while staging too), removes it.
    let keepStaging = false;
    try {
    logInfo(phrase('Staging editor files...'));
    progress(2, phrase('Staging editor files...'));

    // The Forge's model packs are not in git: those this package ships are fetched into libs/ (and the others
    // left out after the copy below; their tools download them on first use).
    if (shippedModels.length) {
        try {
            const got = await fetchForgeModels(shippedModels.map(p => p.id), { log: () => {} });
            if (got.files) logInfo(phrase('Forge models: {count} files downloaded ({mb} MB)', { count: got.files, mb: (got.bytes / 1048576).toFixed(1) }));
        } catch (error) {
            logWarn(phrase('Forge models not included ({error}). Their tools will download them on first use.', { error: error.message }));
        }
    }
    for (const pack of leftOutModels) logInfo(phrase('Left out: {name}, downloaded by its tool on first use', { name: phrase(pack.name) }));

    // Skip unshipped model packs and local per-platform native engines during the copy so huge local caches
    // (e.g. libs/kokoro/model) are never copied to staging only to be deleted right afterward.
    const excludedStageDirs = new Set([
        ...leftOutModels.map(pack => path.relative(appRoot, ForgeModels.shippedDir(pack, appRoot)).replace(/\\/g, '/')),
        ...ForgeModels.PACKS.filter(p => p.ship === false).map(pack => path.relative(appRoot, ForgeModels.shippedDir(pack, appRoot)).replace(/\\/g, '/'))
    ]);

    // Copy whitelisted top-level directories
    for (const dir of INCLUDE_DIRS) {
        const src = path.join(appRoot, dir);
        if (fs.existsSync(src)) {
            copyDirRecursive(src, path.join(stageRoot, dir), (rel, entry) => {
                const fullRel = `${dir}/${rel}`;
                if (excludedStageDirs.has(fullRel)) return true;
                if (entry.isDirectory() && /^libs\/audiocpp\/[^/]+$/.test(fullRel) && entry.name !== 'web') return true;
                return false;
            });
        }
    }
    for (const pack of leftOutModels) fs.rmSync(ForgeModels.shippedDir(pack, stageRoot), { recursive: true, force: true });
    // Packs never shipped (the music models: gigabytes; per-platform engines): always downloaded by their tool.
    for (const pack of ForgeModels.PACKS.filter(p => p.ship === false)) fs.rmSync(ForgeModels.shippedDir(pack, stageRoot), { recursive: true, force: true });
    // Native engines built here for testing (libs/audiocpp/<platform>) go too; the browser engine (web/) ships.
    for (const name of fs.existsSync(path.join(stageRoot, 'libs', 'audiocpp')) ? fs.readdirSync(path.join(stageRoot, 'libs', 'audiocpp')) : []) {
        if (name !== 'web' && fs.statSync(path.join(stageRoot, 'libs', 'audiocpp', name)).isDirectory()) fs.rmSync(path.join(stageRoot, 'libs', 'audiocpp', name), { recursive: true, force: true });
    }

    // The repository-scoped authored Demo accompanies every editor package,
    // including the Web archive, unless the package is asked to leave it out.
    if (!includeDemo && packageType === 'web') throw new Error('The Web package plays the Demo and cannot leave it out.');
    if (!includeDemo) stageImportFiles(stageRoot);
    for (const dir of includeDemo ? INCLUDE_REPOSITORY_DIRS : []) {
        const candidates = [path.join(appRoot, dir), path.join(appRoot, '..', dir)];
        const src = candidates.find(candidate => fs.existsSync(candidate));
        if (!src) throw new Error(`${dir}/ is required for distribution staging. This copy of RPG Reactor has no Demo project: untick Include the Demo project.`);
        copyDirRecursive(src, path.join(stageRoot, dir), isTransientTemplateEntry);
        // Safety net: strip any lock file, playtest saves, playtest character-builder runtime,
        // Battle Test snapshots, or Voiceover Studio reference WAV cache.
        fs.rmSync(path.join(stageRoot, dir, '.rpgreactor.lock'), { force: true });
        fs.rmSync(path.join(stageRoot, dir, 'save'), { recursive: true, force: true });
        fs.rmSync(path.join(stageRoot, dir, 'reactor-builder'), { recursive: true, force: true });
        fs.rmSync(path.join(stageRoot, dir, 'forge', 'voiceover_studio', 'revoice'), { recursive: true, force: true });
        fs.rmSync(path.join(stageRoot, dir, 'forge', 'voiceover_studio', 'recordings'), { recursive: true, force: true });
        fs.rmSync(path.join(stageRoot, dir, 'forge', 'music_generator', 'takes'), { recursive: true, force: true });
        fs.rmSync(path.join(stageRoot, dir, 'forge', 'music_generator', 'audio'), { recursive: true, force: true });
        const stagedDataDir = path.join(stageRoot, dir, 'data');
        if (fs.existsSync(stagedDataDir)) {
            for (const name of fs.readdirSync(stagedDataDir)) {
                if (/^Test_.*\.json$/.test(name)) fs.rmSync(path.join(stagedDataDir, name), { force: true });
            }
        }
        if (unusedFiles === 'all') {
            const analysis = unusedAssets.analyze(src);
            const removed = unusedAssets.prune(path.join(stageRoot, dir), analysis);
            log(phrase('Left out {count} unused files ({mb} MB) from the bundled {project} project.',
                { count: removed, mb: (analysis.unusedBytes / 1048576).toFixed(1), project: path.basename(dir) }));
        }
    }

    // Copy whitelisted top-level files
    for (const file of INCLUDE_FILES) {
        const candidates = [path.join(appRoot, file), path.join(appRoot, '..', file)];
        const src = candidates.find(candidate => fs.existsSync(candidate));
        if (src) {
            fs.copyFileSync(src, path.join(stageRoot, file));
        }
    }
    // Storefront promo image is never loaded by the desktop or web editor UI.
    fs.rmSync(path.join(stageRoot, 'images', 'rpg-reactor-itch.png'), { force: true });

    // NW.js derives the Chromium user-data directory from the manifest's
    // `name`, and Chromium migrates a profile forward ONLY: one run of a
    // newer-Chromium build upgrades the on-disk schema, and every
    // older-runtime build after it dies on a fatal CHECK during profile
    // init — exit code 0, no window, and it works on every clean test
    // machine (the 0.98.4 Windows report). Scope the shipped profile to
    // the runtime so builds never share one; the repository manifest keeps
    // plain `rpg-reactor`, and every user-visible surface already reads
    // name_for_display / window.title instead.
    await ensureNwVersion();
    const shippedRuntime = JSON.parse(fs.readFileSync(
        path.join(appRoot, 'build-scripts', 'shipped-runtime.json'), 'utf8'));
    const versionParts = value => String(value).split('.').map(part => parseInt(part, 10) || 0);
    const olderThan = (a, b) => {
        const left = versionParts(a), right = versionParts(b);
        for (let i = 0; i < 3; i++) {
            if ((left[i] || 0) < (right[i] || 0)) return true;
            if ((left[i] || 0) > (right[i] || 0)) return false;
        }
        return false;
    };
    // A stage-only run (tests, dry inspection) may pin any version; only a
    // build that will actually ship enforces the floor.
    if (!stageOnly && olderThan(nwVersion, shippedRuntime.nwVersion)
        && process.env.RPGREACTOR_ALLOW_RUNTIME_DOWNGRADE !== '1') {
        throw new Error(`NW.js ${nwVersion} is older than the newest version ever shipped `
            + `(${shippedRuntime.nwVersion}). A runtime downgrade bricks the profile of every `
            + `user who ran the newer build: Chromium never migrates a profile backwards. `
            + `Set RPGREACTOR_ALLOW_RUNTIME_DOWNGRADE=1 only if you understand this.`);
    }
    {
        const manifestPath = path.join(stageRoot, 'package.json');
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        // Scoped to the release AND the runtime: a brand-new profile every
        // version, so no stale-profile state of any kind can ever eat a
        // launch. Editor preferences re-seed once per release until the
        // file-backed settings store lands; a launch that always works
        // beats a remembered window size.
        const profileKey = String(nwVersion).split('.').slice(0, 2).join('');
        manifest.name = `rpg-reactor-${appVersion}-nw${profileKey}`;
        if (!manifest.name_for_display) manifest.name_for_display = 'RPG Reactor';
        fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
        logInfo(phrase('Profile-scoped manifest name: {name}', { name: manifest.name }));
    }

    // Full node_modules trees are intentionally excluded from editor
    // distributions. Stage only what the shipped code requires at run time:
    // the Forge's GIF encoder/decoder closure, the PNG optimiser, and pngjs
    // for the legacy project importers.
    const gifJsPath = dependencyPath('gif.js');
    const gifuctPath = dependencyPath('gifuct-js');
    const schemaParserPath = dependencyPath('js-binary-schema-parser');
    const oxipngPath = dependencyPath(path.join('@jsquash', 'oxipng'));
    const wasmFeatureDetectPath = dependencyPath('wasm-feature-detect');
    const pngjsPath = dependencyPath('pngjs');
    if (!gifJsPath || !gifuctPath || !schemaParserPath || !oxipngPath || !wasmFeatureDetectPath || !pngjsPath) {
        throw new Error('Editor runtime dependencies are missing. Run npm ci before packaging the editor.');
    }
    fs.mkdirSync(path.join(stageRoot, 'libs'), { recursive: true });
    fs.copyFileSync(path.join(gifJsPath, 'dist', 'gif.js'), path.join(stageRoot, 'libs', 'gif.js'));
    fs.copyFileSync(path.join(gifJsPath, 'dist', 'gif.worker.js'), path.join(stageRoot, 'libs', 'gif.worker.js'));
    copyDirRecursive(gifJsPath, path.join(stageRoot, 'node_modules', 'gif.js'), isNonRuntimeNodeModuleEntry);
    copyDirRecursive(gifuctPath, path.join(stageRoot, 'node_modules', 'gifuct-js'), isNonRuntimeNodeModuleEntry);
    copyDirRecursive(schemaParserPath, path.join(stageRoot, 'node_modules', 'js-binary-schema-parser'), isNonRuntimeNodeModuleEntry);
    copyDirRecursive(oxipngPath, path.join(stageRoot, 'node_modules', '@jsquash', 'oxipng'), isNonRuntimeNodeModuleEntry);
    copyDirRecursive(wasmFeatureDetectPath, path.join(stageRoot, 'node_modules', 'wasm-feature-detect'), isNonRuntimeNodeModuleEntry);
    copyDirRecursive(pngjsPath, path.join(stageRoot, 'node_modules', 'pngjs'), isNonRuntimeNodeModuleEntry);
    // Steam (src/steam/SteamBridge.js): the Node-API addon and Valve's steam_api library for each desktop system,
    // loaded only when Steam starts the editor. Not the Windows import library (.lib), which only a compiler reads.
    const steamworksPath = dependencyPath('steamworks.js');
    if (!steamworksPath) throw new Error('Editor runtime dependencies are missing. Run npm ci before packaging the editor.');
    copyDirRecursive(steamworksPath, path.join(stageRoot, 'node_modules', 'steamworks.js'), isNonRuntimeNodeModuleEntry);
    fs.rmSync(path.join(stageRoot, 'node_modules', 'steamworks.js', 'dist', 'win64', 'steam_api64.lib'), { force: true });
    // The npm Windows addon stops NW.js the moment it loads; ours finds Node-API in node.dll (build-scripts/steamworks-nw).
    fs.copyFileSync(path.join(__dirname, 'steamworks-nw', 'steamworksjs.win32-x64-msvc.node'),
        path.join(stageRoot, 'node_modules', 'steamworks.js', 'dist', 'win64', 'steamworksjs.win32-x64-msvc.node'));

    // Copy runtime corescript used for newly created projects.
    const runtimeCandidates = [
        path.join(appRoot, 'runtime'),
        path.join(appRoot, '..', 'runtime'),
    ];
    const runtimeSrc = runtimeCandidates.find(candidate => fs.existsSync(path.join(candidate, 'reactor_main.js')));
    if (runtimeSrc) {
        const requiredRuntimeFiles = [
            'reactor_main.js', 'reactor_json.js', 'reactor_core.js', 'reactor_core_display.js', 'reactor_core_io.js', 'reactor_target_flash.js', 'reactor_features.js', 'reactor_3d.js', 'reactor_3d_lighting.js', 'reactor_3d_models.js', 'reactor_3d_effects.js', 'reactor_3d_world.js', 'reactor_3d_speech.js', 'reactor_3d_foliage.js', 'reactor_3d_doors.js', 'reactor_3d_surround.js', 'reactor_3d_vehicles.js', 'reactor_3d_rider.js', 'reactor_3d_particles.js', 'reactor_3d_webgpu.js', 'reactor_managers.js', 'reactor_text.js',
            'reactor_objects.js', 'reactor_objects_actions.js', 'reactor_objects_battlers.js', 'reactor_objects_map.js', 'reactor_objects_interpreter.js', 'reactor_objects_followers.js', 'reactor_objects_legacy.js',
            'reactor_hdr_overlay.js', 'reactor_scenes.js', 'reactor_sprites.js', 'reactor_picture_extensions.js', 'reactor_screen_fx.js',
            'reactor_media_surfaces.js', 'reactor_quests.js', 'reactor_steam.js', 'reactor_image_layers.js', 'reactor_controls.js', 'reactor_physics.js', 'reactor_rig_motions.js',
            'reactor_battle_data.js', 'reactor_battle_room.js', 'reactor_battle_presentation.js', 'reactor_battle_events.js', 'reactor_enemy_foresight.js', 'reactor_hit_animations.js', 'reactor_hit_frames.js', 'reactor_battle_feed.js', 'reactor_damage_breakdown.js', 'reactor_fight_look.js', 'reactor_fight.js', 'reactor_fight_flow.js', 'reactor_fight_tactical.js', 'reactor_fight_stage.js', 'reactor_fight_camera.js', 'reactor_fight_action.js', 'reactor_fight_menu.js', 'reactor_fight_classic.js', 'reactor_speaker_face.js', 'reactor_character_creator.js', 'reactor_online.js', 'reactor_online_ui.js', 'reactor_online_voice.js', 'reactor_online_party.js', 'reactor_online_battle.js', 'reactor_online_classic.js', 'reactor_online_action.js', 'reactor_vehicles.js', 'reactor_vehicles_drive.js', 'reactor_vehicles_feel.js', 'reactor_vehicles_mount.js', 'reactor_vehicles_combat.js',
            'reactor_windows.js', 'reactor_ui_victory.js', 'reactor_ui_fight.js', 'reactor_ui_action.js', 'reactor_ui.js', 'reactor_mv_compat.js', 'reactor_plugins.js',
            path.join('libs', 'pixi.js'), path.join('libs', 'pixi_compat.js'),
            path.join('libs', 'pako.min.js'), path.join('libs', 'lz-string.js'), path.join('libs', 'localforage.min.js'),
            path.join('libs', 'effekseer.min.js'), path.join('libs', 'effekseer.wasm'),
            path.join('libs', 'vorbisdecoder.js'),
        ];
        const missing = requiredRuntimeFiles.filter(file => !fs.existsSync(path.join(runtimeSrc, file)));
        if (missing.length) throw new Error(`Runtime is incomplete: ${missing.join(', ')}`);
        copyDirRecursive(runtimeSrc, path.join(stageRoot, 'runtime'));
    } else {
        throw new Error('runtime/ not found; editor packages must include the project runtime');
    }

    if (includeDemo) prepareBundledStarter(stageRoot);
    else logInfo(phrase('Left out the Demo project: new projects start from the blank project.'));

    // Count staged files
    let fileCount = 0;
    function countFiles(dir) {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            if (e.isDirectory()) countFiles(path.join(dir, e.name));
            else fileCount++;
        }
    }
    countFiles(stageRoot);
    logGood(phrase('Staged {count} files.', { count: fileCount }));
    progress(10, phrase('Staging complete'));
    logInfo('');

    if (stageOnly) {
        keepStaging = true;
        parentPort.postMessage({ type: 'staged', stageRoot });
        return;
    }

    // ── Build packages ──────────────────────────────────────────────
        if (packageType === 'minimal' && includeProprietaryCodecs) {
            throw new Error('Third-party codec bundling is not available for minimal editor packages.');
        }
        if (createLinuxAppImage &&
            (packageType !== 'platform' || !platforms.includes('linux') || !appImage.supportsHost())) {
            throw new Error('Linux AppImage requires a platform-specific Linux build on a Linux x86_64 host.');
        }
        if (packageType === 'web' && webRemoteUrl) {
            // One page that shows the editor from where it is hosted, under the Web package's own name.
            logBlue(phrase('--- Building browser editor (played from a server) ---'));
            progress(60, phrase('Writing the page...'));
            const archiveName = `RPGReactor-v${appVersion}-web.zip`;
            const made = require('./web-remote.cjs').writeRemoteBuild(path.join(stagingDir, 'web-remote'), { url: webRemoteUrl, title: 'RPG Reactor', zip: path.join(outputDir, archiveName) });
            createdArtifacts.add(made.zip);
            logGood(phrase('Created: {file} (one page, {bytes} bytes: it shows the editor from {address})', { file: archiveName, bytes: made.bytes, address: made.address }));
            if (/^http:\/\//i.test(made.address)) log(phrase('Warning: this address is not https. A store page served over https will refuse to show it.'), '#ffcc00');
            progress(90, phrase('Web build complete'));
            logInfo('');
        } else if (packageType === 'web') {
            logBlue(phrase('--- Building browser editor ---'));
            progress(30, phrase('Bundling browser editor...'));
            buildWeb(stageRoot, stagingDir);
            progress(90, phrase('Web build complete'));
            logInfo('');
        } else if (packageType === 'platform') {
            const share = 80 / platforms.length;
            for (let i = 0; i < platforms.length; i++) {
                const plat = platforms[i];
                const pBase = 10 + i * share;
                const platLabel = phrase(plat === 'win' ? 'Windows' : plat === 'osx' ? 'macOS' : 'Linux');
                logBlue(phrase('--- Building platform package: {platform} ---', { platform: platLabel }));
                progress(Math.round(pBase), phrase('Building {platform}...', { platform: platLabel }));

                const pkgDir = path.join(stagingDir, `pkg-${plat}`);
                const appDir = path.join(pkgDir, 'RPGReactor');

                // Copy NW.js runtime flat to the platform package.
                logInfo(phrase('Acquiring NW.js runtime...'));
                const runtimeDir = await acquireRuntime(plat, appDir, pBase, share * 0.6, true);
                if (includeProprietaryCodecs) {
                    await installProprietaryCodec(plat, runtimeDir, pBase + share * 0.6, 0);
                }
                if (plat === 'osx') {
                    pruneMacRuntimeSidecars(appDir);
                }

                // Package editor files for platform-specific launch handling.
                logInfo(phrase('Copying editor files...'));
                progress(Math.round(pBase + share * 0.6), phrase('Copying editor files...'));

                const executablePackage = path.join(pkgDir, 'editor-package.nw');
                if (plat === 'osx') {
                    // macOS app payload is copied into the branded .app bundle
                    // during finalization below.
                } else if (plat === 'win' || plat === 'linux') {
                    pruneUnusedNwLocales(appDir);
                    // Keep nw.exe/nw clean for playtest. The editor payload is
                    // appended to the branded executable instead of placed in
                    // package.nw, because package.nw contaminates sibling NW
                    // launches and makes playtest reload the editor.
                    const originalPackageJson = plat === 'win' ? writeWindowsFramelessPackageConfig(stageRoot) : null;
                    try {
                        createNwPackage(stageRoot, executablePackage);
                    } finally {
                        if (originalPackageJson !== null) {
                            fs.writeFileSync(path.join(stageRoot, 'package.json'), originalPackageJson);
                        }
                    }
                } else {
                    copyDirRecursive(stageRoot, path.join(appDir, 'package.nw'));
                }

                // Keep legal notices readable without extracting the payload
                // appended to the branded executable.
                fs.copyFileSync(path.join(stageRoot, 'THIRD_PARTY_NOTICES.md'), path.join(appDir, 'THIRD_PARTY_NOTICES.md'));
                fs.copyFileSync(path.join(stageRoot, 'LICENSE'), path.join(appDir, 'LICENSE'));

                // Rename executable
                logInfo(phrase('Renaming executable...'));
                progress(Math.round(pBase + share * 0.85), phrase('Finalizing...'));

                if (plat === 'linux') {
                    const oldExe = path.join(appDir, 'nw');
                    const newExe = path.join(appDir, 'RPGReactor');
                    if (fs.existsSync(oldExe)) {
                        fs.copyFileSync(oldExe, newExe);
                        appendPackageToExecutable(newExe, executablePackage);
                        fs.chmodSync(newExe, '755');
                        logInfo(phrase('  Executable: {file}', { file: 'RPGReactor' }));
                        logInfo(phrase('  Playtest runtime: {file}', { file: 'nw' }));
                    }
                    // Simple launcher script
                    fs.writeFileSync(path.join(appDir, 'RPGReactor.sh'), [
                        '#!/bin/bash',
                        'cd "$(dirname "${BASH_SOURCE[0]}")"',
                        './RPGReactor',
                        '',
                    ].join('\n'));
                    fs.chmodSync(path.join(appDir, 'RPGReactor.sh'), '755');
                    logInfo(phrase('  Launcher: {file}', { file: 'RPGReactor.sh' }));
                } else if (plat === 'win') {
                    const oldExe = path.join(appDir, 'nw.exe');
                    const newExe = path.join(appDir, 'RPG Reactor.exe');
                    if (fs.existsSync(oldExe)) {
                        fs.copyFileSync(oldExe, newExe);
                        if (releaseBuild) {
                            const reseditPath = dependencyPath('resedit');
                            if (!reseditPath) throw new Error('resedit is required to set Windows release metadata.');
                            await nativeRelease.updateWindowsMetadata(newExe, appVersion, reseditPath);
                        }
                        appendPackageToExecutable(newExe, executablePackage);
                        logInfo(phrase('  Executable: {file}', { file: 'RPG Reactor.exe' }));
                        logInfo(phrase('  Playtest runtime: {file}', { file: 'nw.exe' }));
                    }
                    // A silent no-launch on Windows (SmartScreen, Smart App
                    // Control, Defender) is undiagnosable without output.
                    // Ship a debug launcher that captures the exit code and
                    // a log, so "it doesn't start" always comes with data.
                    fs.writeFileSync(path.join(appDir, 'Launch with log.bat'), [
                        '@echo off',
                        'cd /d "%~dp0"',
                        'echo Launching RPG Reactor with logging...',
                        '"RPG Reactor.exe" --enable-logging=stderr 2> "%TEMP%\\RPGReactor-launch.log"',
                        'echo Exit code: %ERRORLEVEL%',
                        'echo Log saved to: %TEMP%\\RPGReactor-launch.log',
                        'echo If no window appeared, check Windows Security -^> Protection history,',
                        'echo and App ^& browser control -^> Smart App Control.',
                        'pause',
                        '',
                    ].join('\r\n'));
                    logInfo(phrase('  Debug launcher: {file}', { file: 'Launch with log.bat' }));
                } else if (plat === 'osx') {
                    const oldApp = path.join(appDir, 'nwjs.app');
                    const newApp = path.join(appDir, 'RPG Reactor.app');
                    if (fs.existsSync(oldApp)) {
                        prepareMacAppBundleForEditor(oldApp, stageRoot);
                        installMacPlaytestRuntime(oldApp);
                        fs.renameSync(oldApp, newApp);
                        logInfo(phrase('  App bundle: {file}', { file: 'RPG Reactor.app' }));
                        logInfo(phrase('  Playtest runtime: {file}', { file: 'RPG Reactor.app/Contents/Resources/playtest-runtime/nwjs.app' }));
                    }
                }

                // ── Replace icon ────────────────────────────────
                const editorIconPng = path.join(stageRoot, 'images', 'icon.png');
                if (fs.existsSync(editorIconPng)) {
                    const iconPng = fs.readFileSync(editorIconPng);

                    if (plat === 'osx') {
                        const appBundle = path.join(appDir, 'RPG Reactor.app');
                        if (fs.existsSync(appBundle)) {
                            iconHelpers.replaceAppIcon(appBundle, iconPng, logInfo);
                        }
                    } else if (plat === 'win') {
                        const exePath = path.join(appDir, 'RPG Reactor.exe');
                        if (fs.existsSync(exePath)) {
                            const icoPath = path.join(stageRoot, 'images', 'icon.ico');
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
                    logDim(phrase('  No images/icon.png found — using default NW.js icon'));
                }

                if (plat === 'win') {
                    const exePath = path.join(appDir, 'RPG Reactor.exe');
                    if (nativeSigning.mode === 'signed') {
                        logInfo(phrase('Signing and verifying Windows executable...'));
                        nativeRelease.signAndVerifyWindows(exePath);
                        logGood(phrase('  Authenticode signature verified.'));
                    } else {
                        logWarn(phrase('  Release candidate is explicitly unsigned (Windows).'));
                    }
                } else if (plat === 'osx') {
                    const appBundle = path.join(appDir, 'RPG Reactor.app');
                    if (nativeSigning.mode === 'signed') {
                        logInfo(phrase('Signing, notarizing, stapling, and verifying macOS app...'));
                        nativeRelease.signNotarizeAndVerifyMac(appBundle);
                        logGood(phrase('  macOS signature and notarization ticket verified.'));
                    } else {
                        logWarn(phrase('  Release candidate is explicitly unsigned (macOS).'));
                    }
                }

                // Archive
                const archLabel = plat === 'win' ? 'win-x64' : plat === 'osx' ? 'osx-x64' : 'linux-x64';
                createArchive(`RPGReactor-v${appVersion}-${archLabel}${demoSuffix}.zip`, pkgDir, 'RPGReactor', plat !== 'win');

                if (plat === 'linux' && createLinuxAppImage) {
                    const outputPath = path.join(outputDir, `RPGReactor-v${appVersion}-linux-x64${demoSuffix}.AppImage`);
                    logInfo(phrase('Creating Linux AppImage...'));
                    progress(Math.round(pBase + share * 0.9), phrase('Creating Linux AppImage...'));
                    const result = await appImage.createAppImage({
                        sourceDir: appDir,
                        outputPath,
                        executable: 'RPGReactor',
                        displayName: 'RPG Reactor',
                        appId: 'rpg-reactor',
                        iconPath: editorIconPng,
                        version: appVersion,
                        comment: 'Open-source RPG game engine',
                        categories: 'Development;Game;',
                        startupWMClass: 'rpg-reactor',
                        cacheDirectories: appImage.cacheDirectories(appRoot),
                        download: (url, destination, detail) => downloadFile(
                            url,
                            destination,
                            Math.round(pBase + share * 0.9),
                            Math.max(1, Math.round(share * 0.1)),
                            detail),
                        onWarning: logWarn,
                        toolPath: appImageToolPath,
                        runtimePath: appImageRuntimePath,
                    });
                    createdArtifacts.add(result.outputPath);
                    logGood(phrase('Created: {file}', { file: path.basename(result.outputPath) }));
                    logDim(`  SHA-256: ${result.sha256}`);
                }

                // Clean up per-platform dir
                fs.rmSync(pkgDir, { recursive: true, force: true });

                progress(Math.round(pBase + share), phrase('{platform} complete', { platform: platLabel }));
                logInfo('');
            }

        } else if (packageType === 'universal') {
            logBlue(phrase('--- Building universal package ---'));
            assertWindowsSafeNames(stageRoot);
            const pkgDir = path.join(stagingDir, 'pkg-universal');
            const appDir = path.join(pkgDir, 'RPGReactor');
            copyDirRecursive(stageRoot, appDir);

            const platList = ['linux', 'win', 'osx'];
            for (let i = 0; i < platList.length; i++) {
                progress(Math.round(10 + (i / platList.length) * 70), phrase('Acquiring {platform} runtime...', { platform: platList[i] }));
                const runtimeDir = await acquireRuntime(platList[i], appDir, 10 + i * 23, 23, false);
                if (includeProprietaryCodecs) {
                    await installProprietaryCodec(platList[i], runtimeDir, 10 + i * 23 + 16, 0);
                }
            }

            // Write clean distribution launchers
            logInfo(phrase('Writing distribution launchers...'));

            fs.writeFileSync(path.join(appDir, 'RPGReactor.sh'), [
                '#!/bin/bash',
                'cd "$(dirname "${BASH_SOURCE[0]}")"',
                './nwjs-linux/nw . "$@"',
                '',
            ].join('\n'));
            fs.chmodSync(path.join(appDir, 'RPGReactor.sh'), '755');
            logInfo('  RPGReactor.sh');

            fs.writeFileSync(path.join(appDir, 'RPGReactor.bat'),
                // The machine's graphics backend, from the note the editor leaves (editor/RPGReactor.bat has the same lines).
                '@echo off\r\ncd /d "%~dp0"\r\nset "RR_ANGLE="\r\nset "RR_ANGLE_ARGS="\r\n'
                + 'if exist "%LOCALAPPDATA%\\RPGReactor\\editor-angle.txt" set /p RR_ANGLE=<"%LOCALAPPDATA%\\RPGReactor\\editor-angle.txt"\r\n'
                + 'if /i "%RR_ANGLE%"=="gl" set "RR_ANGLE_ARGS=--use-angle=gl --rr-editor-angle=gl"\r\n'
                + 'if /i "%RR_ANGLE%"=="d3d11on12" set "RR_ANGLE_ARGS=--use-angle=d3d11on12 --rr-editor-angle=d3d11on12"\r\n'
                + 'if /i "%RR_ANGLE%"=="vulkan" set "RR_ANGLE_ARGS=--use-angle=vulkan --disable-direct-composition --disable-angle-features=supportsGraphicsPipelineLibrary,supportsSwapchainMaintenance1 --rr-editor-angle=vulkan"\r\n'
                + 'start "" "nwjs-win\\nw.exe" . %RR_ANGLE_ARGS% %*\r\n');
            logInfo('  RPGReactor.bat');

            fs.writeFileSync(path.join(appDir, 'RPGReactor.command'), [
                '#!/bin/bash',
                'cd "$(dirname "${BASH_SOURCE[0]}")"',
                './nwjs-mac/nwjs.app/Contents/MacOS/nwjs . "$@"',
                '',
            ].join('\n'));
            fs.chmodSync(path.join(appDir, 'RPGReactor.command'), '755');
            logInfo('  RPGReactor.command');

            createArchive(`RPGReactor-v${appVersion}-universal${demoSuffix}.zip`, pkgDir, 'RPGReactor');
            fs.rmSync(pkgDir, { recursive: true, force: true });
            logInfo('');

        } else if (packageType === 'minimal') {
            logBlue(phrase('--- Building minimal package ---'));
            const pkgDir = path.join(stagingDir, 'pkg-minimal');
            copyDirRecursive(stageRoot, path.join(pkgDir, 'RPGReactor'));

            // Launchers that fetch NW.js on first run, or ones that use the NW.js the user put beside the editor.
            await ensureNwVersion();
            if (downloadNwOnLaunch) writeBootstrapLaunchers(path.join(pkgDir, 'RPGReactor'));
            else writeOwnNwLaunchers(path.join(pkgDir, 'RPGReactor'));

            createArchive(`RPGReactor-v${appVersion}-${downloadNwOnLaunch ? 'minimal' : 'no-nwjs'}${demoSuffix}.zip`, pkgDir, 'RPGReactor');
            fs.rmSync(pkgDir, { recursive: true, force: true });
            logInfo('');
        }

        // ── Checksums ───────────────────────────────────────────────
        progress(92, phrase('Generating checksums...'));
        generateChecksums();

        progress(100, phrase('Build complete!'));
        logBlue('========================================');
        logGood(phrase('Editor distribution build complete!'));
        logBlue('========================================');
        logInfo(phrase('Output: {path}', { path: outputDir }));

    } finally {
        if (!keepStaging) {
            logDim(phrase('Cleaning up staging...'));
            try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
        }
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
