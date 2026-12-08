(async () => {
    // A crowd of villagers in view, for the benchmark (bench.cjs --crowd): two crowds on the same cells, one of a
    // Character Builder model and one of a light model (Carol, 7,900 triangles), only one shown at a time.
    // `BenchCrowd.forge = true` shows the Builder crowd, `false` the light one: measured within one session with
    // `--toggle=BenchCrowd.forge`. Cells are passable ones ahead of the camera, nearest first, 2 to `radius` tiles out (`from` the nearest).
    const a = Object.assign({ forge: "Actors/Conscript", light: "Actors/Captain_Carol_Everson_Reduced", count: 12, radius: 7, from: 2, walk: false },
        globalThis.__crowdArgs || {});
    const fs = require("fs"), path = require("path"), root = path.dirname(process.mainModule.filename);
    const binding = name => {
        const dir = path.join(root, "3d", name), file = fs.readdirSync(dir).find(f => /\.glb$/i.test(f));
        if (!file) throw new Error("no model file in 3d/" + name);
        return { name, file: file.replace(/\.glb$/i, ""), ext: ".glb", size: 3, scale: 1, yaw: 0, pitch: 0, roll: 0, faces: {}, texture: "" };
    };
    const camera = Reactor3D.viewport().camera(), fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd);
    const p = $gamePlayer, cells = [];
    for (let dy = -a.radius; dy <= a.radius; dy++) for (let dx = -a.radius; dx <= a.radius; dx++) {
        const x = p.x + dx, y = p.y + dy, d = Math.hypot(dx, dy);
        if (d < a.from || d > a.radius || !$gameMap.isValid(x, y)) continue;
        // Ahead of the camera (the map's x and y are the world's x and z).
        if ((dx * fwd.x + dy * fwd.z) / d < 0.35) continue;
        if (!$gameMap.isPassable(x, y, 2) || $gameMap.eventsXy(x, y).length) continue;
        cells.push({ x, y, d });
    }
    cells.sort((m, n) => m.d - n.d);
    // Spread through the band (a street, not a huddle): every k-th cell by distance.
    const step = Math.max(1, Math.floor(cells.length / a.count)), chosen = [];
    for (let i = 0; i < cells.length && chosen.length < a.count; i += step) chosen.push(cells[i]);
    const sidecar = $dataMap.reactor3d || ($dataMap.reactor3d = {});
    const models = sidecar.events || (sidecar.events = {});
    const spriteset = SceneManager._scene._spriteset;
    // Event numbers below the props' range (props are numbered from Reactor3D.PROP_EVENT_BASE), as Spawn Unit takes them.
    const base = Reactor3D.PROP_EVENT_BASE || 10000;
    let next = 1;
    const freeId = () => { while (next < base && ($dataMap.events[next] || $gameMap._events[next])) next++; return next++; };
    const make = (cell, model) => {
        const id = freeId();
        $dataMap.events[id] = { id, name: "Villager", note: "", x: cell.x, y: cell.y, pages: [{
            conditions: { actorId: 1, actorValid: false, itemId: 1, itemValid: false, selfSwitchCh: "A", selfSwitchValid: false, switch1Id: 1, switch1Valid: false, switch2Id: 1, switch2Valid: false, variableId: 1, variableValid: false, variableValue: 0 },
            directionFix: false, image: { tileId: 0, characterName: "", characterIndex: 0, direction: 2, pattern: 1 }, list: [{ code: 0, indent: 0, parameters: [] }],
            moveFrequency: 3, moveRoute: { list: [{ code: 0, parameters: [] }], repeat: true, skippable: false, wait: false },
            moveSpeed: 3, moveType: a.walk ? 1 : 0, priorityType: 1, stepAnime: false, through: true, trigger: 0, walkAnime: true }] };
        models[id] = { 0: binding(model) };
        const event = new Game_Event($gameMap.mapId(), id);
        $gameMap._events[id] = event;
        if (spriteset.rrAddCharacter) spriteset.rrAddCharacter(event);
        return event;
    };
    const forge = chosen.map(c => make(c, a.forge)), light = chosen.map(c => make(c, a.light));
    if ($gameMap.refreshEventList) $gameMap.refreshEventList();
    const show = (list, on) => { for (const e of list) { e._erased = !on; e.refresh(); } };
    let state = true, shown = true;
    // `levels`: the 2026-12-06 character levels (shaped bodies, cut-out hair, far bodies' soft hair) all off or on.
    const D = Reactor3D.GeometryDetail, F = Reactor3D.FarParts;
    globalThis.BenchCrowd = {
        get forge() { return state; },
        set forge(v) { state = !!v; show(forge, shown && state); show(light, shown && !state); },
        // `shown`: the crowd there (as `forge` says) or neither of them (what the crowd costs at all).
        get shown() { return shown; },
        set shown(v) { shown = !!v; show(forge, shown && state); show(light, shown && !state); },
        get levels() { return !!(D.SHAPED_LEVELS && D.CUTOUT_LEVELS && F.SOFT_FAR); },
        set levels(v) { D.SHAPED_LEVELS = !!v; D.CUTOUT_LEVELS = !!v; F.SOFT_FAR = !!v; }
    };
    BenchCrowd.forge = false;
    // Both crowds loaded before anything is measured: each shown for a while.
    await new Promise(r => setTimeout(r, 6000));
    BenchCrowd.forge = true;
    await new Promise(r => setTimeout(r, 6000));
    const holders = [...SceneManager._scene._spriteset._reactor3d.scene._modelInstances.values()];
    const loaded = list => list.filter(e => holders.some(h => h.character === e && h.object)).length;
    return { cells: chosen.length, forge: a.forge, light: a.light, forgeLoaded: loaded(forge), lightLoaded: loaded(light) };
})()
