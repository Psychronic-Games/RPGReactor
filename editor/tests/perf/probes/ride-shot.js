(async () => {
    // The party aboard the nearest motorcycle and the others near it (the convoy), standing, for a picture taken
    // with --shot. `__probeArgs.frames`: how long it settles first.
    const a = Object.assign({ frames: 300 }, globalThis.__probeArgs || {});
    const V = ReactorVehicles, p = $gamePlayer, frame = () => new Promise(res => requestAnimationFrame(res));
    for (let i = 0; i < 120; i++) await frame();
    const bikes = V.list().filter(e => { const t = V.type(e._rrVehicle); return t && /otorcycle/i.test(t.name || t.kind || ''); })
        .sort((m, n) => Math.hypot(m._realX - p._realX, m._realY - p._realY) - Math.hypot(n._realX - p._realX, n._realY - p._realY));
    if (!bikes.length) return { error: 'no motorcycle here' };
    const on = V.getOn(bikes[0], { instant: true });
    for (let i = 0; i < a.frames; i++) await frame();
    const seated = (p._followers && p._followers._data || []).filter(f => f._rrSeated).length;
    return { on, bikes: bikes.length, seated, player: [p.x, p.y] };
})()
