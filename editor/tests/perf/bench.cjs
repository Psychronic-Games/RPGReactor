#!/usr/bin/env node
"use strict";
/**
 * The 3D benchmark: what one picture of the 3D world costs the main thread and the graphics card at each fixed
 * Graphics Quality, standing at fixed places of the Demo. The same on every machine (Windows, Linux); not part of
 * `npm test`. One game at a time, on a copy of the Demo, closed at the end.
 *
 *   node editor/tests/perf/bench.cjs [--maps=5,81,57;8,60,60;1,22,25] [--settings=low,medium,high]
 *        [--walk] [--seconds=4] [--rounds=3] [--toggle=Reactor3D.GeometryDetail.enabled] [--values=4,1] [--angle=gl|d3d11|d3d11on12|vulkan]
 *        [--capped] [--arrive=25] [--label=text] [--json=<file>] [--no-prepare] [--delete-copy] [--cache=<dir>]
 *
 * What it prints, per map and quality (medians of the rounds; the turns go round the qualities, not one after another):
 *   main ms    the main thread's work for one picture of the world
 *   card ms    the graphics card's time for one picture (the game's own clock; "-" where the card has no timer)
 *   allows     pictures a second the slower of the two allows: the figure to hold against a target
 *   pictures   pictures a second actually drawn (the game updates 60 times a second, so about 60 at most)
 *   gap 95     the gap between two pictures that 95 in 100 were under, ms
 *
 * --walk: the player walks a square of eight tiles a side for the whole run (the view moves, the party follows):
 * what play costs. Without it the player stands still, which is the least a place costs. --settings may name "auto":
 * the game's own automatic quality, as most players have it (the levels it stood on are printed).
 *
 * --project=<folder>: a project of template/ in place of the Demo (copied to bench-<folder>), e.g. "MZ Map Set".
 *
 * --probe=<name> [--probe-args=<json>]: evaluates tests/perf/probes/<name>.js on each map in place of the benchmark
 * and prints what it returns (`globalThis.__probeArgs` is the json): the same launch, copy and cleanup for a one-off
 * measurement.
 *
 * --crowd[=<json>]: villagers in view first (probes/crowd-setup.js): a Character Builder crowd and a light one on the
 * same cells ({"forge":"Actors/Conscript","light":"Actors/Captain_Carol_Everson_Reduced","count":12,"walk":false}),
 * one shown at a time: with --toggle=BenchCrowd.forge the two are measured against each other in one session.
 * --crowd=street spreads them 6 to 16 tiles out, --crowd=huddle 2 to 7 (the default). --toggle=BenchCrowd.levels
 * turns the character distance levels of 2026-12-06 (bodies with face shapes, cut-out hair, far soft hair) off and on.
 * --cpuprofile[=<seconds>] with --crowd: the browser's CPU sampler, crowd shown and hidden by turns, at the first of
 * --settings: the functions whose time a crowd adds, in ms of the main thread a second (`--light`: Carol's crowd).
 *
 * --toggle=<switch>: the switch is set true and false by turns at each quality, in one session. This is how a change
 * with a switch is measured (--values=a,b: two values of a setting that is a number, in place of true and false): two sessions differ by up to a third on the same scene, two turns of one session do not.
 *
 * The copy (the Demo mirrored, the runtime as it stands in runtime/ laid over it, no saves) and the browser profile
 * live in a cache folder, never in a temp folder that may be RAM: %LOCALAPPDATA%\rr-tests on Windows, ~/.cache/rr-tests
 * elsewhere (--cache). The profile is deleted at the end. The copy is kept and only what changed is copied next time
 * (770 MB); --delete-copy removes it. Uncapped unless --capped: the browser's vsync and the game's frame limit off.
 * --angle: the graphics backend; by default the one this machine's own record chose on Windows, else the browser's.
 * On Linux give it the display the other tools use (tests/perf/headless-display.sh).
 */
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");

const option = (name, fallback) => { const p = `--${name}=`; const a = process.argv.slice(2).find(v => v.startsWith(p)); return a ? a.slice(p.length) : fallback; };
const flag = name => process.argv.slice(2).includes(`--${name}`);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const editorRoot = path.resolve(__dirname, "..", ".."), repoRoot = path.resolve(editorRoot, "..");
const CACHE = path.resolve(option("cache", process.platform === "win32" && process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "rr-tests") : path.join(os.homedir(), ".cache", "rr-tests")));
// --project=<a folder of template/>: that project in place of the Demo (its own copy, bench-<name>).
const PROJECT = option("project", "Demo");
const COPY = path.join(CACHE, "bench-" + PROJECT.replace(/[^A-Za-z0-9_-]+/g, "_")), PORT = Number(option("port", 9447));
const platformRoot = { win32: "nwjs-win", darwin: "nwjs-mac" }[process.platform] || "nwjs-linux";
const NW = path.join(path.resolve(option("nw-root", process.env.NWJS_SDK_ROOT || path.join(repoRoot, platformRoot))), process.platform === "win32" ? "nw.exe" : "nw");
const MAPS = option("maps", "5,81,57;8,60,60;1,22,25").split(";").map(m => m.split(",").map(Number)).filter(m => m.length === 3 && m.every(Number.isFinite));
const NAMES = { 5: "North Haven", 8: "Forest Road", 1: "Reactor Room" };
const ARGS = { settings: option("settings", "low,medium,high").split(",").filter(Boolean), seconds: Number(option("seconds", 4)), rounds: Number(option("rounds", 3)), settle: Number(option("settle", 3)), toggle: option("toggle", ""), walk: flag("walk"),
    values: option("values", "") ? option("values", "").split(",").map(v => v === "true" ? true : v === "false" ? false : Number(v)) : null };

/** `to` made the same as `from`, copying only what differs (size or time); `skip` names are left alone at the top. */
function mirror(from, to, skip, top = true) {
    fs.mkdirSync(to, { recursive: true });
    let copied = 0;
    const want = new Set();
    for (const e of fs.readdirSync(from, { withFileTypes: true })) {
        if (top && skip.includes(e.name)) continue;
        want.add(e.name);
        const a = path.join(from, e.name), b = path.join(to, e.name);
        if (e.isDirectory()) { copied += mirror(a, b, skip, false); continue; }
        const s = fs.statSync(a); let d = null; try { d = fs.statSync(b); } catch (error) { /* new */ }
        if (d && d.isFile() && d.size === s.size && Math.abs(d.mtimeMs - s.mtimeMs) < 2000) continue;
        fs.copyFileSync(a, b); fs.utimesSync(b, s.atime, s.mtime); copied++;
    }
    for (const e of fs.readdirSync(to, { withFileTypes: true })) if (!want.has(e.name) && !(top && skip.includes(e.name))) fs.rmSync(path.join(to, e.name), { recursive: true, force: true });
    return copied;
}

function prepare() {
    const copied = mirror(path.join(repoRoot, "template", PROJECT), COPY, ["save"]);
    // The runtime as it stands in runtime/; the project keeps its own plugin list.
    let laid = 0;
    const lay = (dir, to) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) { fs.mkdirSync(path.join(to, e.name), { recursive: true }); lay(path.join(dir, e.name), path.join(to, e.name)); continue; }
        if (e.name === "reactor_plugins.js") continue;
        const a = fs.readFileSync(path.join(dir, e.name)); let b = null; try { b = fs.readFileSync(path.join(to, e.name)); } catch (error) { /* new */ }
        if (!b || !a.equals(b)) { fs.writeFileSync(path.join(to, e.name), a); laid++; }
    } };
    lay(path.join(repoRoot, "runtime"), path.join(COPY, "js"));
    // The copy names no backend and starts itself on none: the run's own --angle is the one used.
    const pkgFile = path.join(COPY, "package.json"), pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"));
    pkg["chromium-args"] = String(pkg["chromium-args"] || "").split(/\s+/).filter(a => a && !/^--use-angle=/.test(a)).join(" ");
    pkg.reactorAngle = "default"; fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 4));
    try { const sysFile = path.join(COPY, "data", "System.json"), system = JSON.parse(fs.readFileSync(sysFile, "utf8"));
        if (system.advanced && system.advanced.graphicsBackend && system.advanced.graphicsBackend !== "auto") { system.advanced.graphicsBackend = "auto"; fs.writeFileSync(sysFile, JSON.stringify(system)); } }
    catch (error) { console.log("System.json not neutralized: " + error.message); }
    console.log(`copy ${COPY}: ${copied} files copied, ${laid} runtime files laid over`);
}

/** The backend this machine's own record chose (Windows), else "" (the browser's own). */
function recordedAngle() {
    try { const file = path.join(process.env.LOCALAPPDATA || "", "RPGReactor", "graphics-backend.json"), j = JSON.parse(fs.readFileSync(file, "utf8")), g = j.gpus && j.gpus[j.last];
        return g && typeof g.choice === "string" ? g.choice : ""; } catch (error) { return ""; }
}

async function connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error("could not connect")); });
    let id = 0; const waiting = new Map();
    ws.onmessage = event => { const m = JSON.parse(event.data); const w = m.id && waiting.get(m.id); if (!w) return; waiting.delete(m.id); m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result); };
    return { send: (method, params = {}) => new Promise((resolve, reject) => { const n = ++id; waiting.set(n, { resolve, reject }); ws.send(JSON.stringify({ id: n, method, params })); }), close: () => ws.close() };
}
async function page() {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
    const target = list.find(t => t.type === "page" && !/devtools/.test(t.url));
    if (!target) throw new Error("no page");
    return connect(target.webSocketDebuggerUrl);
}
async function evaluate(p, expression) {
    const r = await p.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error("page: " + String(r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text).slice(0, 600));
    return r.result.value;
}
function killProfile(profile) {
    try {
        if (process.platform === "win32") execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
            `Get-CimInstance Win32_Process -Filter "Name='nw.exe'" | Where-Object { $_.CommandLine -like '*${profile.replace(/'/g, "''")}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`], { stdio: "ignore", timeout: 20000 });
        else execFileSync("pkill", ["-f", profile], { stdio: "ignore", timeout: 20000 });
    } catch (error) { /* none left */ }
}

/** One game on one map: opened, measured, closed. */
async function runMap(map, angle) {
    const profile = path.join(CACHE, "profiles", "bench" + Date.now());
    fs.mkdirSync(profile, { recursive: true });
    fs.rmSync(path.join(COPY, "save"), { recursive: true, force: true });
    const args = [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, "--mute-audio", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", ...(angle ? [`--use-angle=${angle}`] : []),
        ...(flag("capped") ? [] : ["--disable-gpu-vsync", "--disable-frame-rate-limit"]), ".", "test"];
    const child = spawn(NW, args, { cwd: COPY, stdio: "ignore", detached: true });
    child.unref();
    let p = null;
    try {
        for (let i = 0; i < 120 && !p; i++) { await sleep(500); try { p = await page(); } catch (error) { /* not up yet */ } }
        if (!p) throw new Error("the game's page did not appear");
        // An unfocused game pauses itself.
        await p.send("Emulation.setFocusEmulationEnabled", { enabled: true });
        const t0 = Date.now();
        for (;;) { let ready = false; try { ready = await evaluate(p, "Boolean(window.SceneManager && SceneManager._scene && !(SceneManager._scene instanceof Scene_Boot) && Graphics.width > 0)"); } catch (error) { /* loading */ }
            if (ready) break; if (Date.now() - t0 > 120000) throw new Error("no title"); await sleep(250); }
        // The window is on the machine's own screen: a key, a click or a gamepad there walked the player off and opened a
        // menu in the middle of a run (2026-12-17). Only the bench plays.
        await evaluate(p, `(() => { for (const type of ["keydown", "keyup", "mousedown", "mousemove", "mouseup", "wheel", "touchstart", "touchmove", "touchend", "pointerdown", "pointermove", "pointerup"]) window.addEventListener(type, e => e.stopImmediatePropagation(), true); navigator.getGamepads = () => []; return true; })()`);
        await sleep(1500);
        await evaluate(p, `(() => { ${flag("capped") ? "" : "Graphics.FrameLimit.enabled = false;"} DataManager.setupNewGame(); $gamePlayer.reserveTransfer(${map.join(", ")}, 2, 0); SceneManager.goto(Scene_Map); return true; })()`);
        // The map, its models and their distance levels arrive; then the measuring.
        await sleep(Number(option("arrive", 25)) * 1000);
        await evaluate(p, `(async () => { const D = Reactor3D.GeometryDetail, from = Date.now(); while (D && !D._failed && (D._busy || D._queue.length) && Date.now() - from < 120000) await new Promise(r => setTimeout(r, 250)); return true; })()`);
        const probe = option("probe", ""), shot = option("shot", "");
        // --shot=<file.png>: the page's picture once the probe has run (the map's number is added to the name).
        const picture = async () => { if (!shot) return; const r = await p.send("Page.captureScreenshot", { format: "png" }); const file = path.resolve(shot.replace(/\.png$/i, "") + "-map" + map[0] + ".png"); fs.writeFileSync(file, Buffer.from(r.data, "base64")); console.log("picture " + file); };
        // --crowd[=<json>]: villagers placed in view first (probes/crowd-setup.js), a Builder crowd and a light one
        // on the same cells; measure them against each other with --toggle=BenchCrowd.forge.
        let crowd = null;
        if (option("crowd", "") || flag("crowd")) {
            // Presets that need no JSON on a command line: "street" (spread 6 to 16 tiles out), "huddle" (2 to 7).
            const presets = { street: '{"from":6,"radius":16,"count":12}', huddle: '{"from":2,"radius":7,"count":12}' };
            const given = option("crowd", "");
            crowd = await evaluate(p, `globalThis.__crowdArgs = ${presets[given] || given || "{}"};\n` + fs.readFileSync(path.join(__dirname, "probes", "crowd-setup.js"), "utf8"));
            console.log("crowd " + JSON.stringify(crowd));
        }
        // --cpuprofile[=<seconds>] (after --crowd): the browser's CPU sampler with the crowd shown and hidden, turn
        // about at --settings' first quality, and the functions whose time the crowd adds, ms of main thread a second.
        if (option("cpuprofile", "") || flag("cpuprofile")) return { probe: "cpuprofile", value: await cpuCompare(p, Number(option("cpuprofile", "")) || 5) };
        if (probe) { const value = await evaluate(p, `globalThis.__probeArgs = ${option("probe-args", "{}")};\n` + fs.readFileSync(path.join(__dirname, "probes", probe + ".js"), "utf8")); await picture(); return { probe, value }; }
        if (shot) { await picture(); }
        if (false) return { probe, value: await evaluate(p, `globalThis.__probeArgs = ${option("probe-args", "{}")};\n` + fs.readFileSync(path.join(__dirname, "probes", probe + ".js"), "utf8")) };
        return await evaluate(p, `globalThis.__benchArgs = ${JSON.stringify(ARGS)};\n` + fs.readFileSync(path.join(__dirname, "probes", "bench.js"), "utf8"));
    } finally {
        try { if (p) await Promise.race([p.send("Browser.close").catch(() => {}), sleep(3000)]); } catch (error) { /* gone */ }
        try { if (p) p.close(); } catch (error) { /* gone */ }
        await sleep(2500); killProfile(profile); await sleep(800);
        try { fs.rmSync(profile, { recursive: true, force: true }); } catch (error) { console.log("profile not removed: " + error.message); }
    }
}

/** Self time by function, per world picture, crowd shown against hidden (BenchCrowd.shown), two turns each. */
async function cpuCompare(p, seconds) {
    // --light: Carol's crowd (the light one) in place of the Builder's.
    await evaluate(p, `(() => { ConfigManager.graphicsQuality = ${JSON.stringify(ARGS.settings[0] || "low")}; BenchCrowd.forge = ${!flag("light")}; return true; })()`);
    await p.send("Profiler.enable");
    await p.send("Profiler.setSamplingInterval", { interval: 250 });
    const totals = { true: new Map(), false: new Map() }, frames = { true: 0, false: 0 };
    for (const shown of [true, false, true, false]) {
        await evaluate(p, `(() => { BenchCrowd.shown = ${shown}; return true; })()`);
        await sleep(3000);
        const before = await evaluate(p, "Graphics.worldFrameCount || 0");
        await p.send("Profiler.start");
        await sleep(seconds * 1000);
        const { profile } = await p.send("Profiler.stop");
        frames[shown] += (await evaluate(p, "Graphics.worldFrameCount || 0")) - before;
        // Self time of each node: its samples times the interval.
        const dt = new Map(); for (let i = 0; i < profile.samples.length; i++) dt.set(profile.samples[i], (dt.get(profile.samples[i]) || 0) + (profile.timeDeltas[i] || 0));
        for (const node of profile.nodes) {
            const f = node.callFrame, key = (f.functionName || "(anonymous)") + " " + (f.url || "").split("/").pop() + ":" + (f.lineNumber + 1);
            const us = dt.get(node.id) || 0; if (!us || f.functionName === "(idle)") continue;
            totals[shown].set(key, (totals[shown].get(key) || 0) + us);
        }
    }
    await evaluate(p, "(() => { BenchCrowd.shown = true; return true; })()");
    // Per second of play (main-thread ms each second): a crowd's work is mostly per game update (60 a second), which an
    // uncapped fast machine spreads over many pictures. `pictures` says how many were drawn.
    const span = seconds * 2;
    const per = (shown, key) => (totals[shown].get(key) || 0) / 1000 / span;
    const keys = new Set([...totals.true.keys(), ...totals.false.keys()]);
    const rows = [...keys].map(key => ({ fn: key, shownMs: +per(true, key).toFixed(3), hiddenMs: +per(false, key).toFixed(3), addedMs: +(per(true, key) - per(false, key)).toFixed(3) }))
        .sort((a, b) => b.addedMs - a.addedMs);
    const sum = shown => [...totals[shown].values()].reduce((a, b) => a + b, 0) / 1000 / span;
    return { quality: ARGS.settings[0] || "low", unit: "ms of main thread a second", pictures: frames, totalShownMs: +sum(true).toFixed(1), totalHiddenMs: +sum(false).toFixed(1), top: rows.slice(0, 30) };
}

const cell = (v, n) => String(v === null || v === undefined ? "-" : v).padStart(n);
function print(result) {
    console.log(`\n${NAMES[result.map] || "map " + result.map} (map ${result.map} at ${result.at.join(",")})`);
    console.log("  quality" + (result.toggle ? "  switch" : "") + "   levels  size  main ms   card ms  allows  pictures  gap 95  draws   main range     card range");
    for (const row of result.summary) console.log("  " + row.setting.padEnd(7) + (result.toggle ? ("  " + String(row.on === true ? "on" : row.on === false ? "off" : row.on)).padEnd(8) : "") + cell(row.levels, 9) + cell(row.scale, 6) + cell(row.mainMs, 9) + cell(row.cardMs, 10)
        + cell(row.allows, 8) + cell(row.pictures, 10) + cell(row.gap95, 8) + cell(row.drawsPerPicture, 7) + cell(row.mainRange ? row.mainRange.join("-") : "-", 15) + cell(row.cardRange ? row.cardRange.join("-") : "-", 15));
}

(async () => {
    if (!MAPS.length) throw new Error("no maps");
    if (!flag("no-prepare")) prepare();
    const angle = option("angle", recordedAngle()), results = [];
    for (const map of MAPS) {
        const result = await runMap(map, angle);
        if (result.probe) { console.log(JSON.stringify(result.value, null, 1)); results.push(result.value); continue; }
        if (result.error) console.log("page error: " + result.error);
        if (!results.length) console.log(`runtime ${result.revision} | ${result.gpu} | ${result.backend} | tier ${result.tier} | ${result.canvas.join("x")} | ${result.vsync ? "capped (vsync)" : "uncapped"}`
            + ` | ${ARGS.rounds} rounds of ${ARGS.seconds} s${ARGS.toggle ? " | switch " + ARGS.toggle : ""}${result.walk ? " | walking" : " | standing"}${result.cardClock ? "" : " | no card timer"}`);
        print(result); results.push(result);
    }
    const out = option("json", "");
    if (out) { fs.writeFileSync(path.resolve(out), JSON.stringify({ when: new Date().toISOString(), label: option("label", ""), host: os.hostname(), cpu: (os.cpus()[0] || {}).model, angle, capped: flag("capped"), results }, null, 1)); console.log("\nwritten " + path.resolve(out)); }
    if (flag("delete-copy")) fs.rmSync(COPY, { recursive: true, force: true });
})().then(() => process.exit(0), e => { console.error(String(e && e.stack || e)); process.exit(1); });
