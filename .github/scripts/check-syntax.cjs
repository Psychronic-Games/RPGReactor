#!/usr/bin/env node
'use strict';

/**
 * Syntax-check tracked JavaScript files (.js, .cjs).
 *
 * Fast path parses each file in-process with V8's vm.compileFunction using the
 * same CommonJS parameters Node's module loader uses (including top-level
 * return, without string-wrapping vulnerabilities). Any file that fails the
 * fast pass (for example ES modules using import/export or an actual syntax
 * error) is verified through `node --check` so ESM syntax passes cleanly and
 * real syntax errors print Node's exact diagnostic.
 */
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '..', '..');
const CJS_PARAMS = ['exports', 'require', 'module', '__filename', '__dirname'];

function stripBomAndShebang(source) {
    let text = source.charCodeAt(0) === 0xFEFF ? source.slice(1) : source;
    if (text.startsWith('#!')) {
        const nl = text.indexOf('\n');
        text = nl < 0 ? '' : text.slice(nl);
    }
    return text;
}

function fastCheckFile(fullPath) {
    const source = stripBomAndShebang(fs.readFileSync(fullPath, 'utf8'));
    vm.compileFunction(source, CJS_PARAMS, { filename: fullPath });
}

function checkFiles(files, root = repoRoot, { stdio = 'inherit' } = {}) {
    let fallbackCount = 0;
    for (const file of files) {
        const fullPath = path.isAbsolute(file) ? file : path.join(root, file);
        try {
            fastCheckFile(fullPath);
        } catch (_err) {
            fallbackCount++;
            execFileSync(process.execPath, ['--check', fullPath], { stdio });
        }
    }
    return { checked: files.length, fallbacks: fallbackCount };
}

function trackedJsFiles(root = repoRoot) {
    const output = execFileSync('git', [
        'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '*.js', '*.cjs',
    ], {
        cwd: root,
        encoding: 'buffer',
    });
    return output.toString('utf8').split('\0')
        .filter(Boolean)
        .filter(file => fs.existsSync(path.join(root, file)));
}

if (require.main === module) {
    const files = trackedJsFiles(repoRoot);
    const { checked } = checkFiles(files, repoRoot);
    process.stdout.write(`Syntax checked ${checked} source JavaScript files.\n`);
}

module.exports = { stripBomAndShebang, fastCheckFile, checkFiles, trackedJsFiles };
