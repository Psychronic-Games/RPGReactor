#!/usr/bin/env node
'use strict';
// Takes the engines a "Build audio engine" run made (.github/workflows/build-audio-engine.yml), writes the editor's
// download list for each platform (libs/audiocpp/engine-<platform>.json) and copies the files to the rpgreactor.org
// mirror the editor downloads them from.
//
//   node editor/build-scripts/publish-audio-engine.cjs --run=<run id> [--version=v0.9.8] [--mirror=<site models folder>]
//   node editor/build-scripts/publish-audio-engine.cjs --from=<folder of downloaded artifacts> ...
//
// --models=<the run's families, comma separated> goes into the list as `families`: the editor offers a model only where
// its family is there (AudioEngine.js, Engine.builds). --lists=<folder> writes the lists there instead of the editor's
// own, for files that are not on the mirror yet: the editor's list may only name what can be downloaded.
// Without --mirror the lists are written and the files left in the download folder.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const args = Object.fromEntries(process.argv.slice(2).map(a => a.replace(/^--/, '').split(/=(.*)/s).slice(0, 2)));
const editor = path.join(__dirname, '..');
const version = args.version || 'v0.9.8';
const families = (args.models || 'ace_step,stable_audio,omnivoice,yue2').split(',').map(s => s.trim()).filter(Boolean);
const lists = args.lists || path.join(editor, 'libs', 'audiocpp');
const from = args.from || path.join(process.env.XDG_CACHE_HOME || path.join(require('os').homedir(), '.cache'), 'rr-music', `engine-run-${args.run}`);
if (!args.from && !args.run) { console.error('Give --run=<id> or --from=<folder>.'); process.exit(2); }
if (args.run && !fs.existsSync(from)) {
    execFileSync('gh', ['run', 'download', String(args.run), '--dir', from, '--pattern', 'audio-engine-*'], { stdio: 'inherit', cwd: path.join(editor, '..') });
}

const BUILDS = { 'linux-x64': 'Vulkan', 'win32-x64': 'Vulkan', 'darwin-arm64': 'Metal', 'darwin-x64': 'processor only' };
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
for (const dir of fs.readdirSync(from).filter(d => d.startsWith('audio-engine-'))) {
    const platform = dir.replace('audio-engine-', ''), folder = path.join(from, dir);
    if (!BUILDS[platform]) { console.warn(`skipped ${dir}: not a platform the editor knows`); continue; }
    const commit = fs.readFileSync(path.join(folder, 'audiocpp-commit.txt'), 'utf8').trim();
    const names = fs.readdirSync(folder).filter(n => n !== 'audiocpp-commit.txt').sort();
    const files = names.map(name => {
        const file = path.join(folder, name), entry = { path: name, size: fs.statSync(file).size, sha256: sha256(file) };
        if (/^audiocpp_server(\.exe)?$/.test(name)) entry.executable = true;
        return entry;
    });
    if (!files.some(f => f.executable)) throw new Error(`${dir}: no audiocpp_server`);
    const manifest = { engine: 'audio.cpp', version, commit, build: `${BUILDS[platform]}, families ${families.join(', ')}; stripped`, families, files };
    fs.writeFileSync(path.join(lists, `engine-${platform}.json`), JSON.stringify(manifest, null, 1) + '\n');
    console.log(`engine-${platform}.json: ${files.length} file(s), ${(files.reduce((s, f) => s + f.size, 0) / 1048576).toFixed(1)} MB, ${version}-${commit}`);
    if (args.mirror) {
        const target = path.join(args.mirror, 'audiocpp-engine', `${version}-${commit}`, platform);
        fs.mkdirSync(target, { recursive: true });
        for (const f of files) {
            fs.copyFileSync(path.join(folder, f.path), path.join(target, f.path));
            if (sha256(path.join(target, f.path)) !== f.sha256) throw new Error(`${platform}/${f.path}: the mirror copy differs`);
        }
        console.log(`  mirrored to ${target}`);
    }
}
