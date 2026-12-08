(async () => {
    // The Shuttle after a battle in Orbit (owner, 2026-12-07: flown up, the Raider fought, flown back down to North
    // Haven, the back half of the Shuttle was thinned away as scenery between the eye and the rider). Boarded on the
    // Orbit map (13), the Raider woken and shot down, then down to North Haven: at each step what the cutaway reads
    // of the Shuttle's materials (rrCutBody 2: ridden, a body; under 0.5: scenery), and every write that lowers it.
    // Run on map 13 (`--maps=13,130,70`).
    const a = Object.assign({ identity: "0:3", raider: 1, down: [5, 60, 60] }, globalThis.__probeArgs || {});
    const Combat_last = () => Object.assign({}, ReactorVehicles.Combat.last), V = ReactorVehicles, R = Reactor3D, C = V.Combat, frame = () => new Promise(res => requestAnimationFrame(res));
    const wait = async n => { for (let i = 0; i < n; i++) await frame(); };
    const p = $gamePlayer, out = { steps: [], lowered: [] };
    const objectOf = () => { const e = V.ridden() || V.find(a.identity); const h = e && R.modelHolderFor ? R.modelHolderFor(e) : null; return h && h.object; };
    const watched = new WeakSet();
    const watch = object => object && object.traverse(node => { for (const m of [node.material].flat().filter(Boolean)) {
        const u = m.userData && m.userData.rrCutBody; if (!u || watched.has(u)) continue; watched.add(u);
        let value = u.value;
        Object.defineProperty(u, "value", { configurable: true, get: () => value, set(v) {
            if (v < value && out.lowered.length < 12) out.lowered.push({ from: value, to: v, material: m.name, map: $gameMap.mapId(), stack: String(new Error().stack).split("\n").slice(2, 9).map(s => s.trim()).join(" | ") });
            value = v; } });
    } });
    const marks = label => {
        const o = objectOf(), vals = {};
        if (o) o.traverse(n => { for (const m of [n.material].flat().filter(Boolean)) { const d = m.userData || {};
            const k = (d.rrCutBody ? d.rrCutBody.value : "none") + " rides " + d.rrCutRides + " was " + d.rrCutWas; vals[k] = (vals[k] || 0) + 1; } });
        watch(o);
        out.steps.push({ label, map: $gameMap.mapId(), boarded: !!p._rrBoarded || !!V.ridden(), object: o ? o.uuid.slice(0, 8) : null, ride: o && o.__rrCutRide, body: o && o.__rrCutBody,
            fight: !!(typeof $gameFight !== "undefined" && $gameFight && $gameFight._active), vals });
    };
    V.moveTo(a.identity, $gameMap.mapId(), p.x + 1, p.y);
    await wait(90);
    const shuttle = V.find(a.identity);
    if (!shuttle) return { error: "no shuttle", map: $gameMap.mapId() };
    V.getOn(shuttle, { instant: true });
    await wait(120);
    marks("boarded in Orbit");
    // The Raider: woken, and the battle in the air begins.
    const raider = $gameMap.event(a.raider);
    out.woke = C.wake(raider ? V.idOf ? V.idOf(raider) : a.raider : a.raider) || C.wake(raider);
    for (let i = 0; i < 600 && !(typeof $gameFight !== "undefined" && $gameFight._active); i++) await frame();
    await wait(120);
    marks("in the battle");
    // The Raider fights a while (its bolts strike and flash the Shuttle), then is shot down through the battle's own
    // fall (as the combat's hurtUnit does): the battle won and over.
    const hp0 = V.battler && V.battler(shuttle) ? V.battler(shuttle).hp : null;
    await wait(a.fightFrames || 1200);
    out.shuttleHp = [hp0, V.battler && V.battler(shuttle) ? V.battler(shuttle).hp : null, Combat_last()];
    const fight = $gameFight, craft = C.crafts().find(c => c.hostile), unit = craft && craft.unit;
    out.raiderUnit = !!unit;
    if (unit && fight.battler(unit)) { const b = fight.battler(unit); b.clearResult(); b.gainHp(-b.hp); fight.popup(unit, b); fight.defeat(unit); }
    for (let i = 0; i < 1800 && fight._active; i++) await frame();
    out.fightOver = !fight._active;
    await wait(180);
    marks("after the battle");
    // Down to North Haven, riding.
    p.reserveTransfer(a.down[0], a.down[1], a.down[2], 2, 0);
    for (let i = 0; i < 600 && $gameMap.mapId() !== a.down[0]; i++) await frame();
    for (let i = 0; i < 600 && !(SceneManager._scene instanceof Scene_Map && SceneManager._scene.isActive()); i++) await frame();
    await wait(180);
    marks("North Haven");
    await wait(600);
    marks("North Haven, later");
    out.cut = R._cutawayUniforms ? { radius: R._cutawayUniforms.rrCutRadius && R._cutawayUniforms.rrCutRadius.value } : null;
    return out;
})()
