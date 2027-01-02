"use strict";
/**
 * Engine-level architectural guardrails for RPG Reactor.
 *
 * These tests enforce universal runtime invariants across all maps, GPU tiers,
 * vehicles, characters, and transitions so future features cannot silently
 * reintroduce shader-compile floods, synchronous crossing lockups, broken GLSL
 * feature combinations, or multi-subsystem main-thread frame spikes.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const repoRoot = path.resolve(__dirname, "..", "..");
const runtimeDir = path.join(repoRoot, "runtime");
const THREE = require("./helpers/three.cjs");
globalThis.THREE = THREE;
const Reactor3D = require(path.join(runtimeDir, "reactor_3d.js"));
require(path.join(runtimeDir, "reactor_3d_lighting.js"));
require(path.join(runtimeDir, "reactor_3d_models.js"));
require(path.join(runtimeDir, "reactor_3d_world.js"));
require(path.join(runtimeDir, "reactor_3d_surround.js"));
require(path.join(runtimeDir, "reactor_3d_effects.js"));

test("Source invariant: every gameplay shader compile in runtime/reactor_3d*.js is gated by ShaderWarmup", () => {
    const files = fs.readdirSync(runtimeDir).filter(f => /^reactor_3d.*\.js$/.test(f));
    const violations = [];
    for (const file of files) {
        const text = fs.readFileSync(path.join(runtimeDir, file), "utf8");
        const lines = text.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const trimmed = line.trim();
            if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;
            // (WebGPU's compileAsync builds off the main thread: the freeze this guards against is WebGL's.)
            if (file === "reactor_3d_webgpu.js" && /\bcompileAsync\s*\(/.test(line)) continue;
            if (!/\bcompileGuarded\s*\(|\brenderer\.compile(?:Async)?\s*\(/.test(line)) continue;
            // Inspect surrounding context (-24..+6 lines) for an explicit ShaderWarmup gate or documented exempt context
            const ctx = lines.slice(Math.max(0, i - 24), Math.min(lines.length, i + 6)).join("\n");
            const isWarmupInternal = (file === "reactor_3d.js" && /\bcompileGuarded\s*\(renderer,\s*object,\s*camera,\s*scene\)\s*\{|start\s*\(renderer,\s*material/.test(ctx))
                || (file === "reactor_3d_webgpu.js" && /\b(?:wavePs|this\._inFlight|this\._compilingPipes|this\._rt1x1|WGPU\.Shadows\._target)\b/.test(ctx));
            const isGated = /\bcanStart\s*\(|\bShaderWarmup\.track\s*\(|\bW\.track\s*\(|ShaderWarmup\.supported\(renderer\)\)\s*return\b/.test(ctx);
            const isExemptInitOrBake = /\b(?:colourScene|bake\.compiling|editor|preview|standIn)\b/i.test(ctx)
                && !/\bpassHide\b|\bGeometryDetail\b/.test(ctx);
            const isPreviewRenderer = file === "reactor_3d_models.js" && /preview|thumbnail|portrait/i.test(lines.slice(Math.max(0, i - 35), i + 1).join("\n"));
            if (!isWarmupInternal && !isGated && !isExemptInitOrBake && !isPreviewRenderer) {
                violations.push(`${file}:${i + 1}: ${trimmed}`);
            }
        }
    }
    assert.deepEqual(violations, [], "Uncapped gameplay shader compile(s) found — gate with ShaderWarmup.canStart:\n" + violations.join("\n"));
});

test("Source invariant: no WebGL2-illegal textureGather or unpaced sync XHR in runtime/reactor_3d*.js", () => {
    const files = fs.readdirSync(runtimeDir).filter(f => /^reactor_3d.*\.js$/.test(f));
    for (const file of files) {
        const text = fs.readFileSync(path.join(runtimeDir, file), "utf8");
        assert.doesNotMatch(text, /\btextureGather\s*\(/, `${file} must stay WebGL2 (GLSL ES 3.00) compatible (no textureGather)`);
        assert.doesNotMatch(text, /\.open\s*\(\s*["'](?:GET|POST)["']\s*,[^,\n]+,\s*false\s*\)/, `${file} must not issue synchronous XHR`);
    }
    // SharpUpscale GLSL ES 3.00 conversion replaces every gl_FragColor assignment
    for (const mode of Object.keys(Reactor3D.SharpUpscale.FRAGMENT || {})) {
        const src = Reactor3D.SharpUpscale.FRAGMENT[mode].join("\n").replace(/gl_FragColor = ([^;]+);/g, "finalColor = ($1) * uColor;");
        assert.doesNotMatch(src, /\bgl_FragColor\b/, `SharpUpscale.${mode} must convert every gl_FragColor for PIXI GLSL 3.00`);
    }
});

test("Combinatorial shader invariant: every mapShaderFeatures combination produces valid GLSL and zero cross-border cache drift", () => {
    const prevMap = globalThis.$dataMap;
    const prevWeak = Reactor3D.isWeakGpu;
    const prevTier = Reactor3D.tier;
    try {
        // 1. Exhaustive symbol-consistency matrix across all map & GPU configurations
        const configs = [
            { name: "standalone dry indoor 0 lights", map: { reactor3d: { lights: [] } } },
            { name: "standalone dry outdoor 1 local light", map: { reactor3d: { lights: [{ type: "sun" }, { type: "point" }] } } },
            { name: "standalone dry outdoor 12 local lights", map: { reactor3d: { lights: [{ type: "sun" }, ...Array(12).fill({ type: "point" })] } } },
            { name: "standalone glowing water 1 light", map: { reactor3d: { lights: [{ type: "sun" }, { type: "point" }], water: [{ glow: 1 }] } } },
            { name: "connected neighbor dry", map: { reactor3d: { lights: [{ type: "sun" }], surround: { neighbors: { east: { map: 12 } } } } } },
            { name: "connected level lake", map: { reactor3d: { lights: [{ type: "sun" }], water: [{ glow: 1 }], surround: { levels: { below: { map: 1 } } } } } },
            { name: "connected portal opening", map: { reactor3d: { lights: [], surround: { openings: [{ id: "o1", to: { map: 5 } }] } } } }
        ];
        for (const isWeak of [false, true]) {
            Reactor3D.isWeakGpu = () => isWeak;
            Reactor3D.tier = () => (isWeak ? "weak" : "full");
            for (const cfg of configs) {
                globalThis.$dataMap = cfg.map;
                Reactor3D._mapShaderMeta = null;
                const feat = Reactor3D.mapShaderFeatures({});
                if (feat.lightVolume) {
                    assert.equal(feat.lightGrid, true, `${cfg.name} (weak=${isWeak}): lightVolume requires lightGrid`);
                }
                let glsl = Reactor3D.lightGlsl(true, isWeak ? 1 : 5, feat.sunOnlyShadow);
                if (feat.lightGrid || feat.lightVolume) glsl = Reactor3D.LightGrid.gridGlsl(glsl);
                if (feat.lightVolume) {
                    glsl = Reactor3D.LightVolume.glsl(glsl);
                    assert.match(glsl, /vec3 rrLitBy\b/, `${cfg.name} (weak=${isWeak}): LightVolume must declare rrLitBy`);
                    assert.match(glsl, /vec3 rrWaterShone\b/, `${cfg.name} (weak=${isWeak}): LightVolume must declare rrWaterShone`);
                }
                if (feat.sunOnlyShadow) {
                    assert.match(glsl, /rrSunShadowAt\(/, `${cfg.name}: sunOnlyShadow must keep sun shadow`);
                    assert.doesNotMatch(glsl, /rrShadowAt\(/, `${cfg.name}: sunOnlyShadow omits 6-face point shadow`);
                }
            }
        }

        // 2. Seamless-world shader identity invariant:
        //    Connected maps (border neighbors, vertical levels, portal openings) must produce IDENTICAL
        //    mapShaderFeatures() on both full and weak tiers so crossing never invalidates customProgramCacheKey().
        const connectedMaps = [
            { reactor3d: { lights: [{ type: "point" }], surround: { levels: { above: { map: 12 } } } } },
            { reactor3d: { lights: [{ type: "sun" }, { type: "point" }], water: [{ glow: 1 }], surround: { neighbors: { west: { map: 11 } }, levels: { below: { map: 1 } } } } },
            { reactor3d: { lights: [{ type: "sun" }], surround: { neighbors: { east: { map: 12 }, west: { map: 10 } } } } },
            { reactor3d: { lights: [], surround: { openings: [{ id: "p1", to: { map: 1 } }] } } }
        ];
        for (const isWeak of [false, true]) {
            Reactor3D.isWeakGpu = () => isWeak;
            Reactor3D.tier = () => (isWeak ? "weak" : "full");
            let baseline = null;
            for (const m of connectedMaps) {
                globalThis.$dataMap = m;
                Reactor3D._mapShaderMeta = null;
                const sig = JSON.stringify(Reactor3D.mapShaderFeatures({}));
                if (baseline === null) baseline = sig;
                else assert.equal(sig, baseline, `Connected maps must share identical shader features (weak=${isWeak})`);
            }
        }

        // 3. Full-tier GPU keeps canonical features across standalone & connected maps alike (smooth teleports/warps/battles)
        Reactor3D.isWeakGpu = () => false;
        Reactor3D.tier = () => "full";
        globalThis.$dataMap = { reactor3d: { lights: [] } };
        Reactor3D._mapShaderMeta = null;
        const fullStandalone = JSON.stringify(Reactor3D.mapShaderFeatures({}));
        globalThis.$dataMap = connectedMaps[1];
        Reactor3D._mapShaderMeta = null;
        const fullConnected = JSON.stringify(Reactor3D.mapShaderFeatures({}));
        assert.equal(fullStandalone, fullConnected, "Full tier keeps uniform shader features across standalone and connected maps");
    } finally {
        globalThis.$dataMap = prevMap;
        Reactor3D.isWeakGpu = prevWeak;
        Reactor3D.tier = prevTier;
        Reactor3D._mapShaderMeta = null;
    }
});

test("ShaderWarmup foundation: centralized canStart priority gate and automatic customProgramCacheKey mismatch detection", () => {
    const W = Reactor3D.ShaderWarmup;
    const prevHidden = W.lastHidden;
    const prevUnseen = W.unseenUntil;
    const prevStarted = W._startedThisFrame;
    try {
        const fakeR = {
            extensions: { has: n => n === "KHR_parallel_shader_compile" },
            compileAsync() {},
            properties: {
                _m: new Map(),
                get(k) { let v = this._m.get(k); if (!v) this._m.set(k, v = {}); return v; }
            },
            info: { programs: [] },
            compile(mesh) {
                const s = new Set();
                for (const m of [].concat(mesh.material)) {
                    const p = { ready: false, isReady() { return this.ready; } };
                    this.properties.get(m).currentProgram = p;
                    this.info.programs.push(p);
                    s.add(m);
                }
                return s;
            }
        };
        const now = performance.now();
        W.unseenUntil = 0;
        W._startedThisFrame = 0;
        // Secondary compiles (reflections, LODs, warmAhead) yield whenever main-pass meshes are still hidden
        W.lastHidden = 5;
        assert.equal(W.canStart(fakeR, { priority: "secondary", started: 0, liveCap: 1, now }), false, "secondary yields while main meshes are hidden");
        assert.equal(W.canStart(fakeR, { priority: "main", now }), true, "main pass proceeds while meshes are hidden");
        assert.equal(W.canStart(fakeR, { priority: "urgent", now }), true, "urgent sentinel always proceeds");
        W.lastHidden = 0;
        assert.equal(W.canStart(fakeR, { priority: "secondary", started: 0, liveCap: 1, now }), true, "secondary allowed once main meshes settle");
        assert.equal(W.canStart(fakeR, { priority: "secondary", started: 1, liveCap: 1, now }), false, "secondary respects liveCap");

        // Automatic customProgramCacheKey drift detection: even if a future feature mutates customProgramCacheKey()
        // without changing material.version, ShaderWarmup catches it and routes through recompile() seamlessly.
        let suffix = "|v1";
        const mat = new THREE.MeshBasicMaterial();
        mat.customProgramCacheKey = () => "future-feature" + suffix;
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(), mat);
        const scene = new THREE.Scene();
        scene.add(mesh);
        const oldProg = { ready: true, __rrUniformsRead: true, isReady() { return true; } };
        const props = fakeR.properties.get(mat);
        props.currentProgram = oldProg;
        props.__version = mat.version;
        mat.__rrSeen = now;
        assert.equal(W.hide(fakeR, scene, {}), null, "initial draw is warm");
        assert.equal(mat.__rrWarmKey, "future-feature|v1");

        // Now simulate a future feature changing customProgramCacheKey() without touching material.version
        suffix = "|v2";
        const beforeProgs = fakeR.info.programs.length;
        // Force a non-settled scan (as happens on map/scene/shadow change or settled stride)
        W.forgotten++;
        const hidden = W.hide(fakeR, scene, {});
        assert.equal(hidden, null, "already-seen material stays visible with its old program while recompiling");
        assert.ok(fakeR.info.programs.length > beforeProgs, "ShaderWarmup detected customProgramCacheKey drift and started async recompile");
        assert.equal(props.currentProgram, oldProg, "old program stays bound until new program finishes");
        // Clean up async recompile poll
        for (const p of fakeR.info.programs) p.ready = true;
    } finally {
        W.lastHidden = prevHidden;
        W.unseenUntil = prevUnseen;
        W._startedThisFrame = prevStarted;
    }
});

test("FrameBudget foundation: caps combined multi-subsystem work per frame and guarantees starvation-free progress", () => {
    const FB = Reactor3D.FrameBudget;
    const prevGraphics = globalThis.Graphics;
    const prevUnseen = Reactor3D.ShaderWarmup.unseenUntil;
    try {
        Reactor3D.ShaderWarmup.unseenUntil = 0;
        globalThis.Graphics = { refreshCount: 100, frameCount: 100 };
        assert.equal(FB.canRun("neighbors"), true);
        FB.spend("neighbors", FB.cap() + 1);
        // Same frame: another subsystem should defer so work does not stack into a hitch
        assert.equal(FB.canRun("stillParts"), false, "second subsystem defers once frame budget is exhausted");
        // Advance frames while budget stays busy: starvation guard guarantees forward progress within STARVE_FRAMES
        for (let step = 1; step <= FB.STARVE_FRAMES; step++) {
            globalThis.Graphics.refreshCount = 100 + step;
            FB.spend("neighbors", FB.cap() + 1);
            const allowed = FB.canRun("stillParts");
            if (step < FB.STARVE_FRAMES) assert.equal(allowed, false);
            else assert.equal(allowed, true, "starvation guard guarantees forward progress after STARVE_FRAMES deferrals");
        }
        // Behind dark loading screen, cap expands to UNSEEN_MS
        Reactor3D.ShaderWarmup.unseenUntil = performance.now() + 5000;
        assert.equal(FB.cap(), FB.UNSEEN_MS);
    } finally {
        globalThis.Graphics = prevGraphics;
        Reactor3D.ShaderWarmup.unseenUntil = prevUnseen;
        FB._frame = -1;
        FB._spent = 0;
    }
});
