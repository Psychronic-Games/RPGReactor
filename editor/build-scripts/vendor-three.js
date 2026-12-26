#!/usr/bin/env node
/**
 * Bundle the pinned Three.js ES modules into the offline classic script used by
 * both the editor and games. Since r187, upstream's CommonJS entry delegates to
 * ESM and cannot be wrapped directly. esbuild is a build-time dependency only.
 *
 * Run through codex-check:
 *   node editor/build-scripts/vendor-three.js [--check]
 * Then sync the canonical runtime to bundled projects with sync-runtime.cjs.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const editorRoot = path.resolve(__dirname, '..');
const outputPath = path.resolve(editorRoot, '../runtime/libs/three.js');
const webgpuOutputPath = path.resolve(editorRoot, '../runtime/libs/three_webgpu.js');

function bundleThree() {
    const manifestPath = path.join(editorRoot, 'node_modules/three/package.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const revision = manifest.version.split('.')[1];
    const banner = `/**
 * Three.js r${revision} (npm three@${manifest.version}) — MIT.
 * Copyright 2010-2026 Three.js Authors. See THIRD_PARTY_NOTICES.md.
 *
 * GENERATED FILE — do not edit. Regenerate with:
 *   node editor/build-scripts/vendor-three.js
 *
 * The pinned upstream ES modules are bundled by esbuild into a self-contained
 * classic script. Editor and game pages share this offline global THREE API.
 */
(function (root) {`;
    const result = require('esbuild').buildSync({
        absWorkingDir: editorRoot,
        entryPoints: ['node_modules/three/' + manifest.module.replace(/^\.\//, '')],
        bundle: true,
        platform: 'browser',
        format: 'iife',
        globalName: 'THREE',
        target: 'es2022',
        legalComments: 'inline',
        minify: false,
        keepNames: true,
        write: false,
        metafile: true,
        banner: { js: banner },
        footer: { js: "    root.THREE = { ...THREE };\n})(typeof globalThis !== 'undefined' ? globalThis : window);" }
    });
    if (Object.values(result.metafile.outputs).some(o => o.imports.length)) {
        throw new Error('Three.js browser bundle must not have external imports');
    }
    return { version: manifest.version, contents: result.outputFiles[0].contents };
}

function bundleThreeWebGPU() {
    const manifestPath = path.join(editorRoot, 'node_modules/three/package.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const revision = manifest.version.split('.')[1];
    const banner = `/**
 * Three.js r${revision} WebGPU + TSL (npm three@${manifest.version}) — MIT.
 * Copyright 2010-2026 Three.js Authors. See THIRD_PARTY_NOTICES.md.
 *
 * GENERATED FILE — do not edit. Regenerate with:
 *   node editor/build-scripts/vendor-three.js
 *
 * Bundled from three/webgpu and three/tsl for the WebGPU renderer path.
 * Loaded on demand when WebGPU is selected; WebGL2 continues to use three.js.
 */
(function (root) {`;
    const result = require('esbuild').buildSync({
        absWorkingDir: editorRoot,
        stdin: {
            contents: [
                "import { PMREMGenerator as WebGPUPMREMGenerator } from 'three/webgpu';",
                "import { PMREMGenerator as WebGLPMREMGenerator } from 'three';",
                "export * from 'three/webgpu';",
                "export { WebGLRenderer, WebGLCubeRenderTarget, WebGL3DRenderTarget, WebGLArrayRenderTarget, WebGLUtils, ShaderLib, ShaderChunk, UniformsLib, UniformsUtils } from 'three';",
                "export { WebGLPMREMGenerator, WebGPUPMREMGenerator };",
                "export class PMREMGenerator { constructor(renderer) { return renderer && renderer.isWebGPURenderer ? new WebGPUPMREMGenerator(renderer) : new WebGLPMREMGenerator(renderer); } }",
                "export * as TSL from 'three/tsl';"
            ].join('\n') + '\n',
            resolveDir: editorRoot,
            loader: 'js'
        },
        bundle: true,
        platform: 'browser',
        format: 'iife',
        globalName: 'THREE',
        target: 'es2022',
        legalComments: 'inline',
        minifyWhitespace: true,
        minifySyntax: true,
        keepNames: true,
        write: false,
        metafile: true,
        banner: { js: banner },
        footer: { js: "    root.THREE = { ...THREE };\n    root.THREE_TSL = THREE.TSL;\n})(typeof globalThis !== 'undefined' ? globalThis : window);" }
    });
    if (Object.values(result.metafile.outputs).some(o => o.imports.length)) {
        throw new Error('Three.js WebGPU browser bundle must not have external imports');
    }
    return { version: manifest.version, contents: result.outputFiles[0].contents };
}

function main() {
    const { version, contents } = bundleThree();
    const webgpu = bundleThreeWebGPU();
    if (process.argv.includes('--check')) {
        let stale = false;
        if (!fs.existsSync(outputPath) || !fs.readFileSync(outputPath).equals(Buffer.from(contents))) {
            console.error('runtime/libs/three.js is stale; regenerate the pinned browser bundle.');
            stale = true;
        }
        if (!fs.existsSync(webgpuOutputPath) || !fs.readFileSync(webgpuOutputPath).equals(Buffer.from(webgpu.contents))) {
            console.error('runtime/libs/three_webgpu.js is stale; regenerate the pinned browser bundle.');
            stale = true;
        }
        if (stale) process.exitCode = 1;
        else console.log(`Three.js ${version} WebGL & WebGPU browser bundles are current.`);
        return;
    }
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, contents);
    fs.writeFileSync(webgpuOutputPath, webgpu.contents);
    console.log(`Wrote runtime/libs/three.js (${Math.round(contents.length / 1024)} KB) and runtime/libs/three_webgpu.js (${Math.round(webgpu.contents.length / 1024)} KB) from three@${version}`);
}
if (require.main === module) main();
module.exports = { bundleThree, bundleThreeWebGPU };
