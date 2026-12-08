(async () => {
    // How much of the map over the Reactor room (the Lake) stands at the room's own heights (owner, 2026-12-07:
    // the Lake was seen from inside the room past its outer walls). In the room's measure, by Lake tile: inside
    // the room's walls or outside them, and how low it comes.
    const R = Reactor3D, L = R.Levels, body = L && L.bodies && L.bodies.above;
    if (!body) return { error: "no map over" };
    const lake = body.record.map, room = $dataMap, top = R.levelTop(room), dy = body.rise, ox = body.offset.x, oz = body.offset.z;
    const out = { top, rise: dy, offset: [ox, oz], inside: 0, outside: 0, lowestInside: Infinity, lowestOutside: Infinity, near: 0 };
    for (let z = 0; z < lake.height; z++) for (let x = 0; x < lake.width; x++) {
        const y = R.ownGroundAt(lake, x + 0.5, z + 0.5) + dy, rx = x + ox, rz = z + oz;
        if (!(y < top)) continue;
        const inRoom = rx >= 0 && rz >= 0 && rx < room.width && rz < room.height;
        if (inRoom) { out.inside++; out.lowestInside = Math.min(out.lowestInside, +y.toFixed(1)); }
        else { out.outside++; out.lowestOutside = Math.min(out.lowestOutside, +y.toFixed(1)); if (rx > -12 && rz > -12 && rx < room.width + 12 && rz < room.height + 12) out.near++; }
    }
    return out;
})()
