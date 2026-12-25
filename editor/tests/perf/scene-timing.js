// Times a game's start, map changes, menus and drawing. For a COPY of a game: it plays by itself and quits. Loaded by index.html BEFORE reactor_main.js.
// Reads r2-run.json: {name, full, bootOnly, variant:{}, profileBoot, profileMenus, maps:[[id,x,y],...], changes, menus, rounds, seconds}. Writes <name>.json, then quits.
// <name>.trail.txt always holds the last step begun, so a run that stops answering names the place;
// <name>.alive.txt is written once a second while timers run, with the scene and what it may be waiting for.
// variant: old (both switches off), snapOff or readOff (one of them), savesOff or decodeOff (background saves or picture unpacking off), noTimer (no graphics card timing), noRead (plugin sources not checked), ahead (trial): see trials().
(() => {
    const isNw = typeof nw !== "undefined", fs = isNw ? require("fs") : null, dir = isNw ? process.cwd() : "";
    const cfg = window.R2_RUN || JSON.parse(fs.readFileSync(dir + "/r2-run.json", "utf8").replace(/^\uFEFF/, ""));
    const V = cfg.variant || {}, now = () => performance.now(), r1 = v => Math.round(v * 10) / 10;
    const out = { name: cfg.name, revision: '', variant: V, origin: performance.timeOrigin, early: r1(now()), boot: {}, maps: [], menus: [], gpu: [], errors: [] };
    window.addEventListener("error", e => out.errors.push(String(e.error && e.error.stack || e.message).slice(0, 300)));
    window.addEventListener("unhandledrejection", e => out.errors.push("promise: " + String(e.reason && e.reason.stack || e.reason).slice(0, 300)));
    const save = () => { window.R2_RESULT = out; if (fs) fs.writeFileSync(dir + "/" + cfg.name + ".json", JSON.stringify(out, null, 1)); };
    const mark = k => { if (!(k in out.boot)) out.boot[k] = r1(now()); };
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const until = async (ask, ms = 40000) => { const t = now(); while (!ask()) { if (now() - t > ms) throw Error("waited too long: " + ask); await wait(4); } };
    // The last steps begun, written over each other: what is still there after a freeze is where it happened.
    let trail = null, beats = 0, asked = ""; const steps = [];
    const step = text => { if (!fs) return; if (trail === null) trail = fs.openSync(dir + "/" + cfg.name + ".trail.txt", "w"); steps.push(Math.round(now()) + " " + text); if (steps.length > 12) steps.shift(); fs.writeSync(trail, ("frame " + beats + ", " + asked + "\n" + steps.join("\n")).slice(0, 1400).padEnd(1400) + "\n", 0); };
    const told = (o, n, label) => { const f = o && o[n]; if (typeof f !== "function") return; o[n] = function() { step(label + " begins"); const r = f.apply(this, arguments); step(label + " done"); return r; }; };
    // Time and count of a few functions, while `tally` is set.
    let tally = null, frames = null;
    const count = (o, n, label) => { const f = o && o[n]; if (typeof f !== "function") return; o[n] = function() { if (!tally) return f.apply(this, arguments); const t = now(); try { return f.apply(this, arguments); } finally { const c = tally[label] = tally[label] || [0, 0]; c[0] += now() - t; c[1]++; } }; };
    // CPU profile from inside the game.
    let prof = null;
    const startProf = () => { if (!isNw) return; try { prof = require("v8").startCpuProfile({ sampleInterval: 0.25, maxBufferSize: 4000000 }); } catch (e) { out.errors.push("profile: " + e); } };
    const stopProf = async name => { if (!prof) return; const p = await prof.stop(); prof = null; fs.writeFileSync(dir + "/" + cfg.name + "-" + name + ".cpuprofile", typeof p === "string" ? p : JSON.stringify(p)); };
    if (cfg.profileBoot) startProf();
    // Boot marks, and the plugin files' second reading.
    let read = 0, reads = 0;
    document.addEventListener("load", e => {
        if (!e.target || e.target.tagName !== "SCRIPT") return;
        if (window.PluginManager && PluginManager.setup && !PluginManager.__r2) {
            PluginManager.__r2 = true;
            const own = PluginManager.ownThree;
            if (own && own.scriptUrl) {
                if (V.old || V.readOff) own.READ_FROM_DISK = false;
                const f = own.scriptUrl; own.scriptUrl = function() { const t = now(); try { return V.noRead ? null : f.apply(this, arguments); } finally { read += now() - t; reads++; } };
            }
            const o = PluginManager.setup; PluginManager.setup = function() { mark("engineScripts"); const r = o.apply(this, arguments); mark("pluginsAsked"); return r; };
        }
        if (window.SceneManager && SceneManager.run && !SceneManager.__r2) { SceneManager.__r2 = true; const o = SceneManager.run; SceneManager.run = function() { mark("sceneRun"); return o.apply(this, arguments); }; }
    }, true);
    window.addEventListener("load", () => mark("windowLoad"));
    const watch = () => {
        try {
            const s = SceneManager._scene, n = s && s.constructor.name;
            if (n === "Scene_Boot") { mark("bootScene"); if (DataManager.isDatabaseLoaded()) mark("database"); }
            if (/Title|Splash/.test(n || "")) { mark("titleMade"); if (s.isStarted()) { mark("titleStarted"); begin(); return; } }
        } catch (e) { /* not there yet */ }
        setTimeout(watch, 2);
    };
    watch();
    const S = () => SceneManager._scene, started = K => S() instanceof K && S().isStarted() && !SceneManager.isSceneChanging();
    const quiet = () => { $gameMap._interpreter.clear(); $gameMap._events.forEach(e => { if (e && e._trigger >= 3) e.erase(); }); };
    const top = t => Object.entries(t).filter(([, v]) => v[0] >= 0.3).sort((a, b) => b[1][0] - a[1][0]).map(([k, v]) => k + " " + r1(v[0]) + "/" + v[1]).join(", ");
    // old: the engine's two switches off (plugins read by request, snapshots copied to a canvas).
    // ahead: a trial, the next map's pictures are asked for as the fade out begins, and unpacked by the worker meanwhile.
    function trials() {
        if (V.old || V.snapOff) Bitmap.SNAP_ON_CARD = false;
        if (V.savesOff) StorageManager.BACKGROUND_SAVES = false;
        if (V.decodeOff) Bitmap.BACKGROUND_DECODE = false;
        if (V.ahead) {
            const st = Scene_Map.prototype.stop, waits = Bitmap._sceneWaitsForPictures; let early = 0;
            Bitmap._sceneWaitsForPictures = function() { return early > 0 || waits.apply(this, arguments); };
            const want = d => { const t = $dataTilesets[d.tilesetId], L = []; if (t) for (const n of t.tilesetNames) if (n) L.push(ImageManager.loadTileset(n)); if (d.parallaxName) L.push(ImageManager.loadParallax(d.parallaxName)); for (const e of d.events) if (e) for (const p of e.pages) if (p.image.characterName) L.push(ImageManager.loadCharacter(p.image.characterName)); return L; };
            Scene_Map.prototype.stop = function() {
                const r = st.apply(this, arguments);
                if ($gamePlayer.isTransferring() && SceneManager.isNextScene(Scene_Map)) { const x = new XMLHttpRequest(), t = now(); x.open("GET", "data/Map%1.json".format($gamePlayer.newMapId().padZero(3))); x.overrideMimeType("application/json"); x.onload = () => { const L = new Set(want(JSON.parse(x.responseText))); early++; let left = L.size; const done = () => { if (--left <= 0) { early--; if (out.maps) out.aheadMs = (out.aheadMs || []).concat(r1(now() - t)); } }; if (!left) early--; for (const b of L) b.addLoadListener(done); setTimeout(() => { if (left > 0) { left = 0; early = 0; } }, 3000); }; x.send(); }
                return r;
            };
        }
    }
    function hooks() {
        const P = WebGL2RenderingContext.prototype, C = CanvasRenderingContext2D.prototype;
        for (const n of ["texImage2D", "texSubImage2D", "readPixels", "linkProgram", "getProgramParameter", "getUniformLocation", "compileShader"]) count(P, n, "gl." + n);
        for (const n of ["fillText", "strokeText", "measureText", "drawImage", "getImageData", "clearRect"]) count(C, n, "ctx." + n);
        count(Bitmap, "snap", "Bitmap.snap"); count(SceneManager, "changeScene", "changeScene"); count(Graphics.app, "render", "render"); count(JsonEx, "stringify", "JsonEx.stringify");
        const T = Graphics.app.ticker; let t0 = 0, last = 0;
        T.add(() => { t0 = now(); beats++; if (tally) step("frame"); }, null, 1000);
        T.add(() => { const t = now(); if (frames) frames.push([last ? t0 - last : 0, t - t0]); last = t0; if (tally) step("frame done"); }, null, -1000);
        // The graphics card's own time for one drawing of the game.
        const gl = Graphics.app.renderer.gl, X = gl && gl.getExtension("EXT_disjoint_timer_query_webgl2"), draw = Graphics.app.render, open = [];
        out.timer = !!X;
        const info = gl.getExtension("WEBGL_debug_renderer_info"); out.card = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "";
        hooks.gpu = null;
        Graphics.app.render = function() {
            while (open.length && gl.getQueryParameter(open[0], gl.QUERY_RESULT_AVAILABLE)) { const o = open.shift(); if (hooks.gpu && !gl.getParameter(X.GPU_DISJOINT_EXT)) hooks.gpu.push(gl.getQueryParameter(o, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(o); }
            if (!hooks.gpu || !X || V.noTimer || open.length > 30) return draw.apply(this, arguments);
            const q = gl.createQuery(); let on = false; try { gl.beginQuery(X.TIME_ELAPSED_EXT, q); on = true; } catch (e) { /* another is open */ }
            const r = draw.apply(this, arguments); if (on) { gl.endQuery(X.TIME_ELAPSED_EXT); open.push(q); }
            return r;
        };
        told(Bitmap, "snap", "snapshot"); told(SceneManager, "changeScene", "scene change"); told(Graphics.app, "render", "drawing"); told(StorageManager, "_startPendingSave", "background save"); told(StorageManager, "placeLocalSave", "placing a save");
    }
    const dist = l => { const s = l.slice().sort((a, b) => a - b), q = f => s.length ? r1(s[Math.min(s.length - 1, Math.floor(f * s.length))] * 10) / 10 : null; return { n: s.length, med: q(.5), p95: q(.95), max: q(1) }; };
    const rec = async (name, ms) => { frames = []; hooks.gpu = []; await wait(ms); const f = frames.slice(1), g = hooks.gpu; frames = null; hooks.gpu = null; const c = Graphics.app.canvas; out.gpu.push({ name, canvas: c.width + "x" + c.height, screen: innerWidth + "x" + innerHeight, frame: dist(f.map(x => x[0])), work: dist(f.map(x => x[1])), card: dist(g) }); save(); };
    // One scene change, from asking to standing, with its longest frames and where their time went.
    async function change(list, name, ask) {
        const old = S(); tally = {}; frames = []; asked = name + " asked at " + Math.round(now()); step("asked"); const t0 = now(); ask();
        await until(() => S() && S() !== old && S().isStarted() && !SceneManager.isSceneChanging()); const ready = now() - t0;
        await wait(450); const f = frames, t = tally; frames = tally = null;
        const o = { name, ready: Math.round(ready), work: f.map(x => x[1]).sort((a, b) => b - a).slice(0, 3).map(r1), gap: f.map(x => x[0]).sort((a, b) => b - a).slice(0, 2).map(r1), parts: top(t) };
        list.push(o); return o;
    }
    async function begin() {
        out.revision = globalThis.RPG_REACTOR_RUNTIME_REVISION; out.boot.sourceReads = [r1(read), reads]; await wait(300);
        try {
            if (cfg.profileBoot) await stopProf("boot");
            save(); if (cfg.bootOnly) return;
            await wait(1500); trials(); hooks();
            setInterval(() => {
                if (!fs) return;
                const s = S(), next = SceneManager._nextScene, open = []; let ready = "";
                for (const [url, b] of Object.entries(ImageManager._cache || {})) if (b && !b.isReady()) open.push(url + " " + b._loadingState);
                try { ready = s && s.isReady(); } catch (e) { ready = String(e); }
                fs.writeFileSync(dir + "/" + cfg.name + ".alive.txt", JSON.stringify({ at: Math.round(now()), frame: beats, asked, scene: s && s.constructor.name, started: s && s.isStarted(), ready, next: next && next.constructor.name, saves: (StorageManager._pendingSaves || []).length, decode: Bitmap.decodeStats, open: open.slice(0, 20) }));
            }, 1000);
            if (cfg.full && isNw) { Graphics._requestFullScreen ? Graphics._requestFullScreen() : nw.Window.get().enterFullscreen(); await wait(2500); }
            await rec("title", 2000);
            // Map changes, by stage: fade out, scene made, map read, pictures there, started.
            const stage = {}; let sm = null; const at = k => { if (sm && !(k in sm)) sm[k] = Math.round(now() - sm.t0); };
            const cr = Scene_Map.prototype.create, ol = Scene_Map.prototype.onMapLoaded, st = Scene_Map.prototype.start;
            Scene_Map.prototype.create = function() { at("faded"); return cr.apply(this, arguments); };
            Scene_Map.prototype.onMapLoaded = function() { at("mapRead"); const r = ol.apply(this, arguments); at("built"); return r; };
            Scene_Map.prototype.start = function() { at("started"); return st.apply(this, arguments); };
            DataManager.setupNewGame(); for (let i = 1; i < 60; i++) if ($dataItems[i] && $dataItems[i].name) $gameParty.gainItem($dataItems[i], i);
            for (let i = 1; i < 30; i++) { if ($dataWeapons[i]) $gameParty.gainItem($dataWeapons[i], 1); if ($dataArmors[i]) $gameParty.gainItem($dataArmors[i], 1); }
            // Nothing the player steps on may start an event while walking.
            for (const n of ["checkEventTriggerHere", "checkEventTriggerThere", "checkEventTriggerTouch"]) Game_Player.prototype[n] = function() {};
            const walk = async ms => { $gamePlayer.setThrough(true); const K = ["right", "down", "left", "up"]; let i = 0; const t = setInterval(() => { for (const k of K) Input._currentState[k] = false; Input._currentState[K[i++ % 4]] = true; }, 900); Input._currentState.right = true; await rec("walking " + $gameMap.mapId(), ms); clearInterval(t); for (const k of K) Input._currentState[k] = false; $gamePlayer.setThrough(false); await wait(400); };
            const M = cfg.maps, seen = {};
            for (let k = 0; k < cfg.changes; k++) {
                const m = M[k % M.length]; if (k) quiet(); sm = { t0: now() };
                const o = await change(out.maps, "map " + m[0] + (seen[m[0]] ? " again" : " first"), () => { $gamePlayer.reserveTransfer(m[0], m[1], m[2], 2, 0); if (!k) SceneManager.goto(Scene_Map); });
                o.stages = Object.assign({}, sm); delete o.stages.t0; sm = null; quiet();
                if (!seen[m[0]]) { seen[m[0]] = 1; await wait(600); await rec("map " + m[0], cfg.seconds * 500); await walk(cfg.seconds * 900); const w = $reactorTilemapStats || {}; o.tiles = w.chunked ? "blocks" : w.chunkFallback; }
                save();
            }
            if (cfg.profileMenus) startProf();
            if (cfg.menus) for (let round = 1; round <= (cfg.rounds || 3); round++) {
                for (const n of ["Scene_Menu", "Scene_Item", "Scene_Skill", "Scene_Equip", "Scene_Status", "Scene_Options", "Scene_Save"]) {
                    quiet(); if (n !== "Scene_Menu") $gameParty.setMenuActor($gameParty.members()[0]);
                    await change(out.menus, n + " " + round, () => SceneManager.push(window[n]));
                    if (round === 1 && n === "Scene_Menu") await rec("menu", 1500);
                }
                await change(out.menus, "back to map " + round, () => { SceneManager.clearStack(); SceneManager.goto(Scene_Map); }); quiet(); await wait(300); save();
            }
            if (cfg.profileMenus) await stopProf("menus");
        } catch (e) { out.errors.push("RUN " + String(e && e.stack || e).slice(0, 500)); }
        finally { out.focus = document.hasFocus(); out.switches = [Bitmap.SNAP_ON_CARD, PluginManager.ownThree.READ_FROM_DISK]; out.done = true; save(); if (isNw) { try { StorageManager.closeSaves && StorageManager.closeSaves(); } catch (e) { /* closes all the same */ } setTimeout(() => nw.App.quit(), 400); } }
    }
})();
