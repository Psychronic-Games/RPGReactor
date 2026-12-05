(async () => {
    // Sets a fixed Graphics Quality and leaves it set (for a picture taken afterwards with the launcher's --shot),
    // after waiting for the picture to settle. Optionally moves the camera's player first.
    const args = Object.assign({ setting: "high", wait: 6 }, globalThis.__probeArgs || {});
    ConfigManager.graphicsQuality = args.setting;
    const until = performance.now() + args.wait * 1000;
    while (performance.now() < until) await new Promise(res => requestAnimationFrame(res));
    const Q = Reactor3D.Quality;
    return { setting: args.setting, levels: "g" + Q.g + "c" + Q.c, map: $gameMap.mapId(), at: [$gamePlayer.x, $gamePlayer.y] };
})()
