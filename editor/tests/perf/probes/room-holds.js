// Run with bench.cjs --maps="1,22,25" --probe=room-holds. Nobody touches anything: which map and scene is shown each
// second, where event 25 (a wandering monster that sends the player to map 7 by touch) stands, and whether the 3D
// world still draws. Ends three seconds after the map changes or the world stops.
(async () => {
    const args = Object.assign({ seconds: 100 }, globalThis.__probeArgs || {}), log = []; let last = Graphics.worldFrameCount || 0, ended = 0, errors = [];
    addEventListener("error", e => errors.push(String(e.message)));
    for (let i = 0; i < args.seconds && ended < 3; i++) {
        await new Promise(r => setTimeout(r, 1000)); const now = Graphics.worldFrameCount || 0, e = $gameMap.event(25);
        const row = [i, $gameMap.mapId(), SceneManager._scene.constructor.name, $gamePlayer.x + "," + $gamePlayer.y, $gameMap.mapId() === 1 && e ? e.x + "," + e.y : "-", now - last]; last = now;
        const before = log.at(-1); if (!before || row.slice(1, 5).join() !== before.slice(1, 5).join() || (row[5] === 0) !== (before[5] === 0)) log.push(row);
        if (row[1] !== 1 || row[5] === 0) ended++;
    }
    return { revision: RPG_REACTOR_RUNTIME_REVISION, route: JSON.stringify($dataMap.events[25]?.pages?.[0]?.moveRoute?.list?.map(c => c.code)), errors, log };
})()
