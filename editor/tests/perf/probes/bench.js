(async () => {
    // The benchmark's page side (tests/perf/bench.cjs evaluates this on a map that has finished loading).
    // What a picture of the 3D world costs at each fixed Graphics Quality where the player stands: the main thread's
    // ms and the graphics card's ms for one picture, and the pictures a second the slower of the two allows.
    //
    // A picture is a refresh on which the 3D world was drawn. The game updates 60 times a second whatever the
    // screen does, and a refresh with no update draws nothing new, so refreshes a second say little: the cost of a
    // picture is the figure that compares. Work on refreshes that drew nothing is counted into the pictures' cost.
    //
    // `toggle` (a switch such as "Reactor3D.GeometryDetail.enabled") is set true and false by turns at each
    // quality, in this one session: the way to measure a change that has a switch (`values`: two values of a setting
    // that is a number, in place of true and false). Everything is put back at the end.
    const args = Object.assign({ settings: ["low", "medium", "high"], seconds: 4, rounds: 3, settle: 3, toggle: "", values: null, walk: false }, globalThis.__benchArgs || {});
    const Q = Reactor3D.Quality, clock = Q.GpuClock, viewport = Reactor3D.viewport(), scene = viewport.scene(), r = viewport._renderer;
    const frame = () => new Promise(res => requestAnimationFrame(res));
    const wait = async ms => { const until = performance.now() + ms; while (performance.now() < until) await frame(); };
    const setToggle = args.toggle ? new Function("v", args.toggle + " = v;") : null, getToggle = args.toggle ? new Function("return " + args.toggle + ";") : null;
    const was = { setting: ConfigManager.graphicsQuality, toggle: getToggle ? getToggle() : undefined, tickBegin: Q.tickBegin, render: r.render, direct: r.renderBufferDirect };
    // The card's clock runs only under Auto or the frame limit: here it runs on every frame.
    Q.tickBegin = function(now) { was.tickBegin.call(this, now); if (this.gpuClock) this.GpuClock.begin(); };
    // `walk`: the player walks a square of eight tiles a side, through whatever stands there, for the whole run: the
    // view moves, the party follows, shadows and distance levels are chosen again, as in play. Standing still is the least a place costs.
    if (args.walk) {
        const leg = (code, n) => Array.from({ length: n }, () => ({ code, indent: null }));
        $gamePlayer.setThrough(true);
        $gamePlayer.forceMoveRoute({ repeat: true, skippable: true, wait: false, list: [...leg(4, 8), ...leg(3, 8), ...leg(1, 8), ...leg(2, 8), { code: 0 }] });
    }
    let drew = false, draws = 0;
    r.render = function(sc, cam) { if (sc === scene && cam && cam.isPerspectiveCamera) drew = true; return was.render.apply(this, arguments); };
    r.renderBufferDirect = function() { draws++; return was.direct.apply(this, arguments); };
    const variants = []; for (const setting of args.settings) for (const on of (setToggle ? (args.values || [true, false]) : [null])) variants.push({ setting, on });
    const median = v => { const s = v.filter(x => x !== null && Number.isFinite(x)).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
    const round1 = x => x === null ? null : Math.round(x * 10) / 10, round2 = x => x === null ? null : Math.round(x * 100) / 100;
    const turns = []; let error = null, current = null;
    const turn = async (variant) => {
        const changed = current !== variant.setting;
        ConfigManager.graphicsQuality = variant.setting; current = variant.setting;
        if (setToggle) setToggle(variant.on);
        // A new quality builds programs and targets: not measured. A switch alone settles in a third of that.
        await wait((changed ? args.settle : args.settle / 3) * 1000);
        const gaps = []; let refreshes = 0, pictures = 0, work = 0, lastPicture = 0, recent = 0;
        const sum0 = clock._sum, count0 = clock._count, updates0 = Graphics.frameCount, t0 = performance.now();
        drew = false; draws = 0;
        let now = t0;
        while (now - t0 < args.seconds * 1000) {
            await frame(); now = performance.now();
            refreshes++; work += Graphics._fpsCounter ? Graphics._fpsCounter.duration || 0 : 0; recent += clock.recent || 0;
            if (drew) { drew = false; pictures++; if (lastPicture) gaps.push(now - lastPicture); lastPicture = now; }
        }
        const seconds = (now - t0) / 1000, queries = clock._count - count0;
        // The card's time for the refreshes it was read on, spread over all of them, then per picture.
        // (Under Auto the game takes the clock's sums for itself each window: its smoothed reading, a refresh, is used.)
        const auto = Q.setting() === "auto";
        const card = clock._failed || !pictures ? null : auto ? (recent > 0 ? recent / pictures : null) : queries >= 8 ? (clock._sum - sum0) / queries * refreshes / pictures : null;
        const main = pictures ? work / pictures : null;
        gaps.sort((a, b) => a - b);
        return { setting: variant.setting, on: variant.on, levels: "g" + Q.g + "c" + Q.c, scale: round2(Q.viewScale()), refreshes: round1(refreshes / seconds), pictures: round1(pictures / seconds),
            updates: round1((Graphics.frameCount - updates0) / seconds), mainMs: round2(main), cardMs: round2(card), allows: main ? round1(1000 / Math.max(main, card || 0)) : null,
            gap95: round1(gaps.length ? gaps[Math.floor(gaps.length * 0.95)] : null), gapWorst: round1(gaps.length ? gaps[gaps.length - 1] : null), drawsPerPicture: pictures ? Math.round(draws / pictures) : null };
    };
    try { for (let round = 0; round < args.rounds; round++) for (const variant of variants) turns.push(await turn(variant)); }
    catch (e) { error = String(e && e.stack || e); }
    finally { if (args.walk) { $gamePlayer._moveRouteForcing = false; $gamePlayer.setThrough(false); } ConfigManager.graphicsQuality = was.setting; if (setToggle) setToggle(was.toggle); Q.tickBegin = was.tickBegin; r.render = was.render; r.renderBufferDirect = was.direct; }
    const summary = variants.map(variant => {
        const mine = turns.filter(t => t.setting === variant.setting && t.on === variant.on), row = { setting: variant.setting, on: variant.on, levels: mine[0] && mine[0].levels, scale: mine[0] && mine[0].scale };
        for (const k of ["mainMs", "cardMs", "allows", "pictures", "refreshes", "gap95", "gapWorst", "drawsPerPicture"]) row[k] = median(mine.map(t => t[k]));
        const mains = mine.map(t => t.mainMs).filter(Number.isFinite), cards = mine.map(t => t.cardMs).filter(Number.isFinite);
        row.mainRange = mains.length ? [Math.min(...mains), Math.max(...mains)] : null; row.cardRange = cards.length ? [Math.min(...cards), Math.max(...cards)] : null;
        return row;
    });
    return { error, revision: globalThis.RPG_REACTOR_RUNTIME_REVISION, map: $gameMap.mapId(), at: [$gamePlayer.x, $gamePlayer.y], gpu: Graphics.gpuDescription, tier: Graphics.gpuTier,
        backend: Graphics.graphicsBackendName ? Graphics.graphicsBackendName() : null, canvas: [Graphics._canvas.width, Graphics._canvas.height], vsync: Graphics.FrameLimit.vsync(), limit: Graphics.FrameLimit.rate(),
        cardClock: !clock._failed, walk: !!args.walk, toggle: args.toggle || null, seconds: args.seconds, rounds: args.rounds, summary, turns };
})()
