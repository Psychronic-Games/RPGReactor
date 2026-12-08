(async () => {
    // What the cutaway reads of the ridden Shuttle (owner, 2026-12-07: after a battle in Orbit and back to North Haven
    // its back half was thinned away like scenery between the eye and the rider). Boarded where the probe starts,
    // then flashed as a battle's hits flash it (Stage.flash), at each step the marks (rrCutBody: 2 ridden, 1 a body,
    // under 0.5 scenery) of the model's own materials and of its merged still parts (StillParts' meshes, which stand
    // beside the model, not in it), and the picture. Run on North Haven (`--maps=5,60,60`).
    const a = Object.assign({ identity: "0:3", flashes: 12 }, globalThis.__probeArgs || {});
    const V = ReactorVehicles, R = Reactor3D, frame = () => new Promise(res => requestAnimationFrame(res));
    const wait = async n => { for (let i = 0; i < n; i++) await frame(); };
    const p = $gamePlayer, out = { steps: [] };
    const tally = (vals, m, where) => { const d = m.userData || {}; const k = where + " " + (d.rrCutBody ? d.rrCutBody.value : "none"); vals[k] = (vals[k] || 0) + 1; };
    const marks = label => {
        const e = V.ridden() || V.find(a.identity), h = e && R.modelHolderFor ? R.modelHolderFor(e) : null, o = h && h.object, vals = {};
        if (o) o.traverse(n => { if (n.isMesh && n.visible && (n.layers.mask & 1)) for (const m of [n.material].flat().filter(Boolean)) tally(vals, m, "own"); });
        if (o && o.parent) for (const n of o.parent.children) if (n.userData && n.userData.rrStillPartsFor === o) for (const m of [n.material].flat().filter(Boolean)) tally(vals, m, "merged");
        out.steps.push({ label, map: $gameMap.mapId(), ridden: !!V.ridden(), ride: o && o.__rrCutRide, record: !!(h && h.rrStillParts && !h.rrStillParts.skip), vals });
    };
    V.moveTo(a.identity, $gameMap.mapId(), p.x + 1, p.y);
    await wait(120);
    const shuttle = V.find(a.identity);
    if (!shuttle) return { error: "no shuttle" };
    marks("parked");
    V.getOn(shuttle, { instant: true });
    await wait(240);
    marks("boarded");
    const S = ReactorFight && ReactorFight.Stage;
    for (let i = 0; i < a.flashes && S && S.flash; i++) { S.flash(shuttle, [255, 240, 220, 170], 8); await wait(20); }
    await wait(240);
    marks("after flashes");
    return out;
})()
