(async () => {
    // Waits for the map to settle (`__probeArgs.frames`, 240 by default), the player at `__probeArgs.at` [x, y] if
    // given, then says where things stand: for a picture taken with --shot.
    const a = Object.assign({ frames: 240 }, globalThis.__probeArgs || {});
    const frame = () => new Promise(res => requestAnimationFrame(res));
    if (Array.isArray(a.at)) { $gamePlayer.locate(a.at[0], a.at[1]); if ($gamePlayer.setDirection) $gamePlayer.setDirection(a.dir || 2); }
    for (let i = 0; i < a.frames; i++) await frame();
    return { map: $gameMap.mapId(), player: [$gamePlayer.x, $gamePlayer.y], display: [$gameMap.displayX(), $gameMap.displayY()], screen: [Graphics.width, Graphics.height],
        plugins: (window.$plugins || []).filter(p => p.status).map(p => p.name) };
})()
