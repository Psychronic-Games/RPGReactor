const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const nwRuntime = require('./nw-runtime-utils');
const { phrase, render } = require('./build-phrases.cjs');

const REPOSITORY = 'nwjs-ffmpeg-prebuilt/nwjs-ffmpeg-prebuilt';
const NOTICE_NAME = 'RPG_REACTOR_CODEC_NOTICE.txt';
const LICENSE_NAME = 'FFmpeg-LGPL-2.1.txt';
const PROVENANCE = {
    '0.107.0': {
        buildCommit: '44c5d44e78c457149c8bee98aeca9a7bb1d5659c',
        ffmpegCommit: 'e18f48eba6b367ac68b9c477ae6cbe224e36b031',
    },
    // The release's tag commit, and the ffmpeg_revision in Chromium 157.0.8103.39's DEPS, which the
    // prebuilt's workflow builds from and names in the release notes (checked 2026-11-17).
    '0.120.0': {
        buildCommit: 'b73b2a97a3eafeaffd5207590784c325504c469b',
        ffmpegCommit: '5c85ff666b3434d9323b83437f910ad8431ab7c9',
    },
    // The same tag commit, and the ffmpeg_revision in Chromium 159.0.8154.59's DEPS (checked 2026-12-27).
    '0.122.0': {
        buildCommit: 'b73b2a97a3eafeaffd5207590784c325504c469b',
        ffmpegCommit: '50888952b9399d6f95316f19916d1a8ba31765d5',
    },
};

function provenance(version) {
    const record = PROVENANCE[version];
    if (!record) return null;
    return {
        buildCommit: record.buildCommit,
        buildSource: `https://github.com/${REPOSITORY}/tree/${record.buildCommit}`,
        buildScript: `https://github.com/${REPOSITORY}/blob/${record.buildCommit}/build.sh`,
        ffmpegCommit: record.ffmpegCommit,
        ffmpegSource: `https://chromium.googlesource.com/chromium/third_party/ffmpeg/+archive/${record.ffmpegCommit}.tar.gz`,
    };
}

function codecNotice(metadata) {
    const source = metadata.provenance;
    return [
        'RPG Reactor Proprietary Media Codec Notice',
        '',
        `This NW.js ${metadata.version} runtime includes a third-party FFmpeg binary`,
        'with H.264/AAC support from:',
        `https://github.com/${REPOSITORY}`,
        '',
        `Release asset: ${metadata.asset.name}`,
        `Archive SHA-256: ${metadata.expectedHash}`,
        `Archive hash trusted: ${metadata.hashTrusted === true}`,
        '',
        'License: GNU Lesser General Public License v2.1 or later',
        `Complete license text: ${LICENSE_NAME}`,
        ...(source ? [
            `Build scripts commit: ${source.buildCommit}`,
            `Build scripts: ${source.buildSource}`,
            `Build script with source modification: ${source.buildScript}`,
            `FFmpeg source commit: ${source.ffmpegCommit}`,
            `Exact FFmpeg source archive: ${source.ffmpegSource}`,
        ] : [
            'Build and corresponding-source provenance was not recorded for this developer build.',
        ]),
        '',
        'H.264/AVC and AAC may be covered by patents or licensing programs in',
        'some jurisdictions. Distribution of this binary does not grant patent',
        'rights. Review the applicable FFmpeg source license and obtain legal',
        'advice for your jurisdiction and distribution model.',
        ''
    ].join('\n');
}

function cacheDirectories(appRoot) {
    const userBase = process.platform === 'win32'
        ? (process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
        : process.platform === 'darwin'
            ? path.join(os.homedir(), 'Library', 'Caches')
            : (process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'));
    return [...new Set([
        path.resolve(appRoot, '.nw-codec-cache'),
        path.resolve(appRoot, '..', '.nw-codec-cache'),
        path.join(userBase, 'rpg-reactor', 'nwjs-codecs'),
    ])];
}

function assetName(version, platform, arch = 'x64') {
    return `${nwRuntime.normalizeVersion(version)}-${platform}-${arch}.zip`;
}

function binaryName(platform) {
    if (platform === 'win') return 'ffmpeg.dll';
    if (platform === 'osx') return 'libffmpeg.dylib';
    return 'libffmpeg.so';
}

function sha256(filePath) {
    const hash = crypto.createHash('sha256');
    hash.update(fs.readFileSync(filePath));
    return hash.digest('hex');
}

function sha256Buffer(buffer) {
    return crypto.createHash('sha256').update(buffer).digest('hex');
}

function archiveIsValid(archivePath, platform) {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rpg-reactor-codec-check-'));
    try {
        extractBinary(archivePath, platform, temp);
        return true;
    } catch {
        return false;
    } finally {
        fs.rmSync(temp, { recursive: true, force: true });
    }
}

async function acquireArchive(options) {
    const version = nwRuntime.normalizeVersion(options.version);
    const directories = options.cacheDirectories;
    const name = assetName(version, options.platform, options.arch);
    const url = `https://github.com/${REPOSITORY}/releases/download/${version}/${name}`;
    const asset = { name, browser_download_url: url };
    const releaseBuild = options.releaseBuild !== false;
    const trustedHash = releaseBuild
        ? nwRuntime.trustedArchiveHash(options.hashManifest, 'codecs', name)
        : null;
    let archivePath = trustedHash
        ? nwRuntime.findVerifiedCachedFile(directories, name, trustedHash, options.onWarning)
        : nwRuntime.findCachedFile(directories, name);
    if (!releaseBuild && options.onWarning) {
        const line = phrase('Developer build: {file} is structurally checked but is not authenticated by a trusted hash manifest.', { file: name });
        options.onWarning(render(line), line);
    }
    if (!trustedHash && archivePath && !archiveIsValid(archivePath, options.platform)) {
        if (options.onWarning) {
            const line = phrase('Discarding corrupt cached codec: {path}', { path: archivePath });
            options.onWarning(render(line), line);
        }
        fs.rmSync(archivePath, { force: true });
        archivePath = null;
    }
    if (!archivePath) {
        if (!options.download) throw new Error(`FFmpeg codec ${name} is not cached.`);
        const directory = nwRuntime.writableCacheDirectory(directories);
        archivePath = path.join(directory, name);
        try {
            await options.download(url, archivePath);
        } catch (error) {
            fs.rmSync(archivePath, { force: true });
            throw new Error(`FFmpeg codec for NW.js ${version} (${options.platform}-x64) could not be downloaded: ${error.message}`);
        }
        if (trustedHash) {
            try {
                nwRuntime.verifyArchiveHash(archivePath, trustedHash, `FFmpeg codec ${name}`);
            } catch (error) {
                fs.rmSync(archivePath, { force: true });
                throw error;
            }
        }
        if (!archiveIsValid(archivePath, options.platform)) {
            fs.rmSync(archivePath, { force: true });
            throw new Error(`Downloaded FFmpeg codec ${name} failed archive validation.`);
        }
    }
    return {
        archivePath,
        asset,
        version,
        expectedHash: trustedHash || sha256(archivePath),
        hashTrusted: Boolean(trustedHash),
        provenance: provenance(version),
    };
}

function extractBinary(archivePath, platform, tempRoot, expectedHash) {
    const expected = binaryName(platform);
    const archive = fs.readFileSync(archivePath);
    if (expectedHash) {
        const actualHash = sha256Buffer(archive);
        if (actualHash !== expectedHash) {
            throw new Error(`FFmpeg codec ${path.basename(archivePath)} changed after verification: ` +
                `expected ${expectedHash}, got ${actualHash}.`);
        }
    }
    let eocd = -1;
    for (let i = archive.length - 22; i >= Math.max(0, archive.length - 65557); i--) {
        if (archive.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Invalid FFmpeg codec ZIP: end record not found.');
    const entryCount = archive.readUInt16LE(eocd + 10);
    const centralOffset = archive.readUInt32LE(eocd + 16);
    if (entryCount !== 1 || archive.readUInt32LE(centralOffset) !== 0x02014b50) {
        throw new Error(`Unexpected FFmpeg codec archive contents: expected one ${expected} file.`);
    }
    const flags = archive.readUInt16LE(centralOffset + 8);
    const method = archive.readUInt16LE(centralOffset + 10);
    const compressedSize = archive.readUInt32LE(centralOffset + 20);
    const uncompressedSize = archive.readUInt32LE(centralOffset + 24);
    const nameLength = archive.readUInt16LE(centralOffset + 28);
    const localOffset = archive.readUInt32LE(centralOffset + 42);
    const name = archive.subarray(centralOffset + 46, centralOffset + 46 + nameLength).toString('utf8');
    if (name !== expected || (flags & 1) !== 0 || ![0, 8].includes(method)) {
        throw new Error(`Unexpected FFmpeg codec archive contents: ${name || '(empty)'}.`);
    }
    if (archive.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('Invalid FFmpeg codec ZIP local header.');
    const localNameLength = archive.readUInt16LE(localOffset + 26);
    const localExtraLength = archive.readUInt16LE(localOffset + 28);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = archive.subarray(dataOffset, dataOffset + compressedSize);
    const data = method === 0 ? compressed : zlib.inflateRawSync(compressed);
    if (data.length !== uncompressedSize) throw new Error('FFmpeg codec ZIP size verification failed.');
    fs.mkdirSync(tempRoot, { recursive: true });
    const binary = path.join(tempRoot, expected);
    fs.writeFileSync(binary, data);
    return binary;
}

function macCodecDestination(runtimeRoot) {
    const app = fs.readdirSync(runtimeRoot).find(name => name.endsWith('.app'));
    if (!app) throw new Error('NW.js macOS app bundle not found for codec installation.');
    const versions = path.join(runtimeRoot, app, 'Contents', 'Frameworks', 'nwjs Framework.framework', 'Versions');
    const current = path.join(versions, 'Current');
    if (fs.existsSync(current)) return path.join(fs.realpathSync(current), 'libffmpeg.dylib');
    const versionDir = fs.readdirSync(versions, { withFileTypes: true }).find(entry => entry.isDirectory());
    if (!versionDir) throw new Error('NW.js macOS framework version directory not found.');
    return path.join(versions, versionDir.name, 'libffmpeg.dylib');
}

function installBinary(binaryPath, runtimeRoot, platform, metadata) {
    const destination = platform === 'win'
        ? path.join(runtimeRoot, 'ffmpeg.dll')
        : platform === 'linux'
            ? path.join(runtimeRoot, 'lib', 'libffmpeg.so')
            : macCodecDestination(runtimeRoot);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    const binaryHash = sha256(binaryPath);
    fs.copyFileSync(binaryPath, destination);
    const installedHash = sha256(destination);
    if (installedHash !== binaryHash) throw new Error('Installed FFmpeg codec failed verification.');
    const noticePath = path.join(runtimeRoot, NOTICE_NAME);
    fs.writeFileSync(noticePath, codecNotice(metadata));
    fs.copyFileSync(path.join(__dirname, 'licenses', LICENSE_NAME), path.join(runtimeRoot, LICENSE_NAME));
    fs.writeFileSync(path.join(runtimeRoot, 'rpg-reactor-codec.json'), JSON.stringify({
        schema: 1,
        source: `https://github.com/${REPOSITORY}`,
        nwVersion: metadata.version,
        platform,
        arch: 'x64',
        asset: metadata.asset.name,
        archiveSha256: metadata.expectedHash,
        archiveHashTrusted: metadata.hashTrusted === true,
        binarySha256: installedHash,
        notice: NOTICE_NAME,
        license: LICENSE_NAME,
        licenseId: 'LGPL-2.1-or-later',
        provenance: metadata.provenance || null,
    }, null, 2));
    return destination;
}

module.exports = {
    REPOSITORY,
    NOTICE_NAME,
    LICENSE_NAME,
    PROVENANCE,
    codecNotice,
    provenance,
    cacheDirectories,
    assetName,
    binaryName,
    sha256,
    acquireArchive,
    extractBinary,
    installBinary,
    macCodecDestination,
};
