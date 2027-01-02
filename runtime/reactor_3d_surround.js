//=============================================================================
// reactor_3d_surround.js — RPG Reactor 3D surroundings: the land past a map's border
//=============================================================================
/*
 * An extension of Reactor3D (reactor_3d.js), loaded after the world builder:
 * in the game from scriptUrls, in the editor from Reactor3D.EXTENSIONS, and in
 * Node by the core's own tail.
 *
 * A map ends at its border; what is seen past it lives in its sidecar as
 * `surround`:
 *
 *   { "style": "continue", "distance": 160, "rough": 0.5, "seed": 1,
 *     "edges": { "south": "ocean", "north": "mountains" } }
 *
 * `style` is what lies past every side: `continue` (the border's own heights
 * carried outward and rolled into hills), `ocean` (the land falls to a shore
 * and water runs to the horizon), `mountains` (the land rises into ridges that
 * close the view), `plateau` (the map is a mesa: its edge drops to a far
 * floor), `void` (a floating island: a rock underside under the map) or
 * `none`. `edges` says otherwise for one side (not for a void). `distance` is
 * how far it reaches in tiles, `rough` (0-1) how hilly, `seed` which hills;
 * `level` an ocean's surface (absent: the lowest water at the border, else
 * just under the lowest ground there), `height` the mountains' (tiles), `drop`
 * the plateau's and the void's depth, `haze` (0-1) how far the far land fades
 * into the sky's horizon colour, `water` the ocean's material.
 *
 * `neighbors` names the map past a side: `{ "north": { "map": 7, "shift": 4 } }`.
 * A player who walks (or drives) off the map on that side goes on into that
 * map, onto its facing border, at the same tile along it; `shift` is the tile
 * of this map the neighbor's first tile lies against.
 *
 * A neighbor is shown and entered without a break (`Reactor3D.Neighbors`): as
 * a map starts, the maps past its borders are read and their worlds built
 * beside it in place of each side's style, and then the maps past theirs
 * (`DEPTH` maps out), so nothing on the horizon changes as the player nears
 * a border. A step or a drive over the border makes the world past it the
 * map's own and leaves this one standing behind it with what stood beside
 * it, with no fade and nothing built again; worlds further than `DEPTH` maps
 * from the one played are let go. A border reached before its neighbor is
 * ready is crossed with a fade, as any transfer is.
 *
 * It is scenery: no one walks on it, nothing collides with it, nothing is
 * worked out each frame. One mesh of the room floor's own material (so the
 * border is the same grass, lit the same way, wearing the ground painted
 * there), a ring of rays out from the border whose cells grow with distance,
 * built once when the map is laid; a second mesh of the same far vertices
 * fades them into the sky; an ocean is one water sheet.
 */

(function(root) {
    "use strict";
    const node = typeof process !== "undefined" && process.versions && process.versions.node
        && !process.versions.nw && typeof require === "function";
    const R = node ? require("./reactor_3d.js") : root.Reactor3D;
    if (!R) return;

    //-------------------------------------------------------------------------
    // The format

    R.SURROUND_STYLES = ["continue", "ocean", "mountains", "cliffs", "plateau", "void", "none"];
    R.SURROUND_SIDES = ["north", "east", "south", "west"];
    /** How far the land reaches past the border, in tiles; less on weak graphics. */
    R.SURROUND_DISTANCE = { full: 160, weak: 96, min: 24, max: 320 };
    R.SURROUND_DEFAULTS = { rough: 0.5, seed: 1, height: 45, drop: 40, haze: 1 };
    /** Rays in a corner's quarter turn. */
    R.SURROUND_FAN = 12;

    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const num = (v, fallback) => { const n = Number(v); return v === null || v === undefined || v === "" || !Number.isFinite(n) ? fallback : n; };
    const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

    /** A map's surroundings as stored, checked; null when it has none (absent, or style none on every side). */
    R.normalizeSurround = function(raw) {
        if (!raw || typeof raw !== "object") return null;
        const style = R.SURROUND_STYLES.includes(raw.style) ? raw.style : "none";
        const edges = {};
        if (style !== "void" && raw.edges && typeof raw.edges === "object") {
            for (const side of R.SURROUND_SIDES) {
                const s = raw.edges[side];
                if (R.SURROUND_STYLES.includes(s) && s !== "void" && s !== style) edges[side] = s;
            }
        }
        const neighbors = R.normalizeNeighbors(raw.neighbors), levels = R.normalizeLevels(raw.levels), layered = Object.keys(levels).length > 0;
        const openings = R.Openings ? R.Openings.normalize(raw.openings) : [];
        if (style === "none" && !Object.keys(edges).length && !Object.keys(neighbors).length && !layered && !openings.length) return null;
        const D = R.SURROUND_DEFAULTS, range = R.SURROUND_DISTANCE;
        const out = {
            style, edges, neighbors,
            distance: raw.distance === undefined || raw.distance === null ? null : clamp(Math.round(num(raw.distance, range.full)), range.min, range.max),
            rough: clamp(num(raw.rough, D.rough), 0, 1),
            seed: Math.round(clamp(num(raw.seed, D.seed), 0, 99999)),
            level: raw.level === undefined || raw.level === null || raw.level === "" || !Number.isFinite(Number(raw.level)) ? null : clamp(Number(raw.level), -200, 200),
            height: clamp(num(raw.height, D.height), 4, 160),
            drop: clamp(num(raw.drop, D.drop), 4, 200),
            haze: clamp(num(raw.haze, D.haze), 0, 1),
            water: typeof raw.water === "string" && raw.water.trim() ? raw.water.trim() : ""
        };
        // (Only a map that has one says so: every other map's settings are what they were.)
        if (layered) out.levels = levels;
        if (openings.length) out.openings = openings;
        return out;
    };

    /**
     * The maps over and under a map: `surround.levels = { above: { map, x, y, gap }, below: { ... } }`.
     * The two maps lie one over the other, `gap` tiles apart from ground to ground (2 to 200, 8 unless
     * said); `x`, `y` is the tile of this map that the other map's first tile lies over or under (0, 0:
     * corner on corner). A player whose height passes the middle of the gap (through an opening: `LEVEL_CROSS` under the upper ground, `levelMiddle`) goes on in the other map, at the
     * same place and height and still moving as it was: fallen down a pit dug that deep, it comes in under the
     * lower map's ceiling and lands on its floor; climbed up a ladder or a stair that reaches that high, it
     * comes up in the upper map, in whatever was dug there or onto its ground (`levelExit`,
     * `Game_Player.leaveByLevel`). A hatch to a cellar, the floors of a house, a reactor room under a forest
     * trail. Kept apart from `neighbors`, whose four sides are also places round a border.
     */
    R.LEVEL_SIDES = ["above", "below"];
    /**
     * `gap`: the tiles between the two maps, over the floor that parts them. 0: the upper map's ground is the
     * top of that floor, `LEVEL_FLOOR` over the top of the lower map (its room's height), so a ceiling never lies
     * in the same plane as the ground over it.
     */
    R.LEVEL_GAP = { min: 0, max: 200, usual: 0 };
    R.LEVEL_FLOOR = 1;
    /** How tall a map with no room height of its own is taken to be, and the least two maps' grounds are apart. */
    R.LEVEL_TOP = 8;
    R.LEVEL_LEAST = 2;
    /** How tall a map is: what a map over it stands on. */
    R.levelTop = function(mapData) {
        const room = mapData && mapData.reactor3d && mapData.reactor3d.room;
        const height = room && typeof room === "object" && R.clampRoomHeight ? R.clampRoomHeight(room.height) : NaN;
        return Number.isFinite(height) && height > 0 ? height : R.LEVEL_TOP;
    };
    /**
     * How far the lower map's ground lies under the upper map's height 0, in tiles: the lower map's height, the
     * floor between them and the level's gap, less how high the upper map's ground is at the first opening
     * (`levelBase`; negative on a hilltop is usual: the map under then lies inside the hill). `other` is that map when the caller holds it; without it the map under is asked for
     * (Neighbors.request), and the answer is null until it is read.
     */
    R.levelRise = function(mapData, side, level, other) {
        const open = !!(level.openings && level.openings.length);
        // The other map is wanted for its height (from above) or for its ground at the opening (from below).
        if (!other && (side === "below" || open)) {
            const N = R.Neighbors, record = N && N.request ? N.request(level.map) : null;
            other = record && record.state === "ready" ? record.map : null;
            if (!other) return null;
        }
        const lower = side === "above" ? mapData : other, upper = side === "above" ? other : mapData;
        return Math.max(R.LEVEL_LEAST, R.levelTop(lower) + R.LEVEL_FLOOR + level.gap) - (open ? R.levelBase(upper, side, level) : 0);
    };
    /**
     * The height, in this map's measure, at which someone passes into the map on `side`: with no opening, halfway
     * between the two maps' grounds; through an opening, `LEVEL_CROSS` under the upper map's ground there. Null
     * while the other map is not read.
     */
    R.levelMiddle = function(mapData, side, level, other, outside) {
        const rise = R.levelRise(mapData, side, level, other);
        if (rise === null) return null;
        const open = !!(level.openings && level.openings.length);
        if (!open) return side === "below" ? -rise / 2 : rise / 2;
        // Through an opening: `LEVEL_CROSS` under the upper map's ground there, so a climber is in the lower map
        // (its lights, its events, a camera inside its room) until its chest comes out of the opening, and one
        // coming down is in it as soon as it is under the ground. Never under the middle of a low gap.
        // `outside`: on a tile that is no opening the height is halfway, as it was: the higher one is the
        // opening's alone. Asked of every tile, a swim in the Lake (its water 2 tiles under the road's end) was
        // "under the ground at the opening": the party was sent to the room below and fell to its floor (owner, 2026-11-14).
        if (side === "below") { const base = R.levelBase(mapData, side, level); return outside ? (base - rise) / 2 : Math.max((base - rise) / 2, base - R.LEVEL_CROSS); }
        if (!other) { const record = R.Neighbors.request(level.map); other = record && record.state === "ready" ? record.map : null; }
        if (!other) return null;
        const top = rise + R.levelBase(other, side, level);
        // (Under a room's ceiling nothing is crossed up past it but an opening: halfway was inside the Reactor room, at
        // 13 of its 25 tiles, and a body that came out of a custom opening in its ceiling was sent to the Lake, owner's
        // Demo, 2026-12-07.)
        const room = outside && R.roomFor ? R.roomFor(mapData) : null;
        if (room && room.ceiling) return Math.max(top / 2, R.levelTop(mapData));
        return outside ? top / 2 : Math.max(top / 2, top - R.LEVEL_CROSS);
    };
    /**
     * How far under the upper map's ground at an opening the two maps change over: about a chest's height on a
     * character 3 tiles tall. It was halfway down (13 tiles under the Lake road over the Reactor room): from
     * there up, the camera of the upper map had nowhere to stand but inside the climber (owner, 2026-11-14).
     */
    R.LEVEL_CROSS = 1.5;
    /**
     * How high the upper map's ground is at the first opening (its lowest whole tile height there): the two maps
     * are measured apart from it, not from the upper map's height 0, so the map under lies just under an opening
     * cut into a hilltop (the Lake road's end stands 21.8 tiles up: the room lay 22 tiles under the hole,
     * 2026-11-13). Kept a second: asked at every ground height over an opening.
     */
    const basesKept = new WeakMap();
    R.levelBase = function(upper, side, level) {
        const o = level.openings[0], x = side === "above" ? o.x - (level.x || 0) : o.x, y = side === "above" ? o.y - (level.y || 0) : o.y;
        const now = typeof performance !== "undefined" ? performance.now() : 0, key = x + "," + y + "," + o.w + "," + o.h, kept = basesKept.get(upper);
        if (kept && kept.key === key && now - kept.at < 1000) return kept.base;
        let low = Infinity;
        for (let cz = 0; cz < o.h; cz++) for (let cx = 0; cx < o.w; cx++) {
            const g = R.ownGroundAt(upper, x + cx + 0.5, y + cz + 0.5);
            if (g < low) low = g;
        }
        const base = Number.isFinite(low) ? Math.floor(low + 0.01) : 0;
        basesKept.set(upper, { key, at: now, base });
        return base;
    };
    R.normalizeLevels = function(raw) {
        const out = {};
        if (!raw || typeof raw !== "object") return out;
        for (const side of R.LEVEL_SIDES) {
            const entry = raw[side], said = entry && typeof entry === "object";
            const map = Math.round(num(said ? entry.map : entry, 0));
            if (!(map > 0)) continue;
            const level = { map, gap: Math.round(clamp(num(said ? entry.gap : R.LEVEL_GAP.usual, R.LEVEL_GAP.usual), R.LEVEL_GAP.min, R.LEVEL_GAP.max)) };
            const x = Math.round(clamp(num(said ? entry.x : 0, 0), -9999, 9999)), y = Math.round(clamp(num(said ? entry.y : 0, 0), -9999, 9999));
            if (x) level.x = x;
            if (y) level.y = y;
            // Where there is no ground between the two maps, in this map's own tiles: each `{ x, y, w, h }`.
            const openings = [];
            for (const o of (said && Array.isArray(entry.openings) ? entry.openings : [])) {
                if (!o || typeof o !== "object" || openings.length >= R.LEVEL_OPENINGS) continue;
                const w = Math.round(clamp(num(o.w, 1), 1, 64)), h = Math.round(clamp(num(o.h, 1), 1, 64));
                openings.push({ x: Math.round(clamp(num(o.x, 0), -9999, 9999)), y: Math.round(clamp(num(o.y, 0), -9999, 9999)), w, h });
            }
            if (openings.length) level.openings = openings;
            // What lines an opening between the lower map's ceiling and the upper map's ground: the lower map's
            // room walls unless said (`LEVEL_LININGS`).
            if (said && R.LEVEL_LININGS.indexOf(entry.lining) > 0) level.lining = entry.lining;
            // Open sky: no ground between the two maps anywhere (a sky map over a landscape, space over the sky). The
            // map there stands built whole, shown whole, and is flown into without a break wherever the middle is passed.
            if (said && entry.sky === true) level.sky = true;
            out[side] = level;
        }
        return out;
    };
    /** The most openings a level keeps. */
    R.LEVEL_OPENINGS = 8;
    /** What an opening's sides can be lined with: the lower map's room walls (the usual one, not stored), its ceiling, or nothing. */
    R.LEVEL_LININGS = ["walls", "ceiling", "none"];

    /**
     * The level whose opening a tile of this map lies in: for `below`, a tile with no ground of this map's own
     * (what is stood on there is the map under: its floor, or the stair it sends up); for `above`, a tile with no
     * ceiling. Null elsewhere.
     */
    R.levelOpening = function(mapData, side, x, y) {
        const level = R.levelsOf(mapData)[side], openings = level && level.openings;
        if (!openings) return null;
        const tx = Math.floor(x), ty = Math.floor(y);
        for (let i = 0; i < openings.length; i++) { const o = openings[i]; if (tx >= o.x && tx < o.x + o.w && ty >= o.y && ty < o.y + o.h) return level; }
        return null;
    };

    /**
     * The ground at a place over an opening to the map under: that map's ground there (its floor, a stair, a
     * ladder's landing), in this map's measure, so a walker steps from this map's ground onto a stair the map
     * under sends up and walks down it, and one that steps onto nothing falls. Null where this map has ground of
     * its own, or while the map under is still being read (the opening is ground until then).
     */
    let throughDepth = 0, throughOff = 0;
    R.groundThroughLevel = function(mapData, wx, wz, near) {
        if (throughOff || R.levelsOf(mapData) === R.NO_LEVELS) return null;
        const level = R.levelOpening(mapData, "below", wx, wz);
        const N = R.Neighbors;
        if (!level || !N || !N.request || throughDepth > 3) return null;
        const record = N.request(level.map), lower = record && record.state === "ready" ? record.map : null;
        if (!lower) return null;
        const lx = wx - (level.x || 0), lz = wz - (level.y || 0), rise = R.levelRise(mapData, "below", level, lower);
        // Past the edge of the map under there is nothing to come out in: the ground stays this map's (a fall
        // there landed the party outside that map's border, owner, 2026-11-13).
        if (lx < 0 || lz < 0 || lx >= lower.width || lz >= lower.height) return null;
        throughDepth++;
        try { return R.groundHeightAt(lower, lx, lz, Number.isFinite(near) ? near + rise : undefined) - rise; } finally { throughDepth--; }
    };

    /**
     * The ladder on a tile over an opening to the map under: that map's ladder there, its foot and its top in
     * this map's measure, so a climber that changes map on it (`levelMiddle`) is still on it in this map, and
     * one that steps into the opening from this map's ground takes hold of it. Null where the map under has no
     * ladder there (or is not read yet). `through` says whose ladder it is.
     */
    R.ladderThroughLevel = function(mapData, x, y) {
        if (R.levelsOf(mapData) === R.NO_LEVELS) return null;
        const level = R.levelOpening(mapData, "below", x, y), N = R.Neighbors;
        if (!level || !N || !N.request) return null;
        const record = N.request(level.map), lower = record && record.state === "ready" ? record.map : null;
        if (!lower || lower === mapData) return null;
        const lx = x - (level.x || 0), ly = y - (level.y || 0);
        if (lx < 0 || ly < 0 || lx >= lower.width || ly >= lower.height) return null;
        // (Only the map under's own pieces: its own map under is another crossing.)
        const stack = R.piecesAt(lower, lx, ly);
        if (!stack || !stack.some(piece => piece.kind === "ladder")) return null;
        const rise = R.levelRise(mapData, "below", level, lower), ladder = R.ladderAt(lower, lx, ly);
        return ladder && rise !== null ? { dir: ladder.dir, bottom: ladder.bottom - rise, top: ladder.top - rise, through: level.map } : null;
    };

    /**
     * The height a camera on the player looks at, for a player at `elevation` on tile (x, y): in an opening to
     * the map under and below this map's ground there (on a ladder or a stair that comes up through it, or
     * falling in), the ground at the opening, so the camera stays over the opening and looks into it. It
     * followed the body down into ground it cannot stand in, and came in until it was inside the body.
     */
    R.levelFocus = function(mapData, x, y, elevation) {
        if (R.levelsOf(mapData) === R.NO_LEVELS || !Number.isFinite(elevation)) return elevation;
        const level = R.levelOpening(mapData, "below", x + 0.5, y + 0.5);
        return level ? Math.max(elevation, R.levelBase(mapData, "below", level)) : elevation;
    };

    /** How far under its map's top a camera is held where another map lies over it. */
    R.LEVEL_CAMERA_ROOM = 0.3;
    /**
     * A camera on the player (looking at `focus`) in a map with a map over it stays under this map's top: over
     * it stands the other map's ground, drawn through the openings, and a camera that rose past the ceiling
     * with a climber sat in that map's grass. It is held at that height, where it stands, and looks at the
     * player from there; the body is out of this map before its chest passes the opening (`LEVEL_CROSS`).
     */
    R.clearCameraLevel = function(camera, focus, mapData) {
        if (R.levelsOf(mapData) === R.NO_LEVELS || !R.levelsOf(mapData).above || R.levelsOf(mapData).above.sky) return false;
        const limit = R.levelTop(mapData) - R.LEVEL_CAMERA_ROOM, at = camera.position;
        if (!(at.y > limit)) return false;
        // Lowered where it stands, and turned to the player again: it looks up the ladder at the climber. (Brought
        // in along its line of sight it ended inside the body, the camera of a climber being well over its head.)
        at.y = limit;
        camera.lookAt(focus.x, focus.y, focus.z);
        camera.updateMatrixWorld();
        return true;
    };

    /**
     * A map's own ground at a place, whatever opening is there: what is stood on nearest its bare ground (the
     * ground itself, a floor or a slab laid on it), as `groundHeightAt` answers with no map under it.
     */
    R.ownGroundAt = function(mapData, x, z) {
        const bare = (R.elevationAt ? R.elevationAt(mapData, Math.floor(x), Math.floor(z)) : 0) + (R.terrainHeightAt ? R.terrainHeightAt(mapData, x, z) : 0);
        if (!R.groundHeightAt) return bare;
        throughOff++;
        try { const ground = R.groundHeightAt(mapData, x, z, bare); return Number.isFinite(ground) ? ground : bare; }
        catch (error) { return bare; }
        finally { throughOff--; }
    };

    /** The maps over and under a map, by side; empty when it has none. Kept for the settings it was read from. */
    const levelsKept = new WeakMap();
    R.levelsOf = function(mapData) {
        const surround = mapData && mapData.reactor3d && mapData.reactor3d.surround, raw = surround && surround.levels;
        if (!raw || typeof raw !== "object") return R.NO_LEVELS;
        // (Asked for every ground height on such a map: compare fields directly with zero string allocations.)
        const a = raw.above, b = raw.below, kept = levelsKept.get(raw);
        const aObj = !!(a && typeof a === "object"), bObj = !!(b && typeof b === "object");
        const aLen = aObj && a.openings ? a.openings.length : 0, bLen = bObj && b.openings ? b.openings.length : 0;
        if (kept && kept.aObj === aObj && kept.bObj === bObj
            && (aObj ? (kept.aMap === a.map && kept.aGap === a.gap && kept.aX === a.x && kept.aY === a.y && kept.aLen === aLen && kept.aLining === a.lining && kept.aSky === (a.sky === true) && kept.above === a.openings) : kept.aRaw === a)
            && (bObj ? (kept.bMap === b.map && kept.bGap === b.gap && kept.bX === b.x && kept.bY === b.y && kept.bLen === bLen && kept.bLining === b.lining && kept.bSky === (b.sky === true) && kept.below === b.openings) : kept.bRaw === b)) {
            return kept.levels;
        }
        const levels = R.normalizeLevels(raw);
        levelsKept.set(raw, {
            levels, aObj, bObj,
            aRaw: aObj ? null : a, bRaw: bObj ? null : b,
            aMap: aObj ? a.map : null, aGap: aObj ? a.gap : null, aX: aObj ? a.x : null, aY: aObj ? a.y : null, aLen, aLining: aObj ? a.lining : null, aSky: aObj && a.sky === true, above: aObj ? a.openings : undefined,
            bMap: bObj ? b.map : null, bGap: bObj ? b.gap : null, bX: bObj ? b.x : null, bY: bObj ? b.y : null, bLen, bLining: bObj ? b.lining : null, bSky: bObj && b.sky === true, below: bObj ? b.openings : undefined
        });
        return levels;
    };
    R.NO_LEVELS = Object.freeze({});

    // ----------------------------------------------------------------------------------------------------------
    // Custom openings (Beyond the Border › Custom Openings, and the Stargate Gun's two ends)
    //
    // An opening on one side of a tile: in its floor, in its ceiling, or in the wall on its north, east, south or west
    // side, at a height (the ground of the tile unless said; a ceiling's at the map's room height), `w` tiles wide and
    // `h` tall (a floor or ceiling opening: `w` across and `h` down). It leads to an opening on the same map or another:
    // `to` is that end, `{ map, x, y, z?, side }`. A body that goes into one comes out of the other, going on as it went
    // where it can: walked into a wall it walks out of the other end, fallen into a floor it falls out of a ceiling (or
    // is thrown up out of a floor) at the speed it had. Stored on the map in `surround.openings`; the editor writes the
    // other end into the other map when it saves. The Stargate Gun's two ends are the game's own
    // (`$gameSystem._rrGunOpenings`), on any map: each leads to the other once both are made.
    // ----------------------------------------------------------------------------------------------------------
    const O = R.Openings = {
        SIDES: ["floor", "ceiling", "north", "east", "south", "west"],
        /** A wall side: the step into it (across, down) and the direction a character faces walking into it. */
        WALLS: { north: [0, -1, 8], east: [1, 0, 6], south: [0, 1, 2], west: [-1, 0, 4] },
        BACK: { north: "south", south: "north", east: "west", west: "east", floor: "ceiling", ceiling: "floor" },
        /** A facing's yaw in degrees (the camera's: north 0, east 90), and the way its right hand points along the walls (+1: east or south). */
        YAW: { 8: 0, 6: 90, 2: 180, 4: 270 }, RIGHT: { 8: 1, 6: 1, 2: -1, 4: -1 },
        /** The most a map keeps, and how large one may be. */
        MOST: 32, WIDEST: 16,
        /** A wall opening a body walks through: as tall as a body and some. */
        WALL_TALL: 3.5,
        /** How far under a floor opening there is nothing to stand on, and how far into it a body goes before it is through. */
        DEPTH: 60, THROUGH: 0.6,
        /** Frames an end that was just come out of is not gone into again. */
        REST: 12,
        /** The least speed (tiles a frame) a body is thrown up out of a floor opening with: about a jump's. */
        POP: 0.16,
        /** The gun's ends: blue and orange. An opening made in the editor glows the colour it is given (this one unless said). */
        COLORS: { a: "#3aa0ff", b: "#ff8a1f", map: "#46e0d0" },
        /** An end's outline: round (the first, unless said), square or triangular (pointing up, or away along a floor's length). */
        SHAPES: ["round", "square", "triangle"],
        enabled: true, version: 0, stats: { crossed: 0 }
    };
    const sideOf = value => (O.SIDES.indexOf(value) >= 0 ? value : "north");
    const endOf = (raw, own) => {
        const out = { x: Math.round(clamp(num(raw.x, 0), 0, 9999)), y: Math.round(clamp(num(raw.y, 0), 0, 9999)), side: sideOf(raw.side) };
        if (raw.z !== undefined && raw.z !== null && raw.z !== "" && Number.isFinite(Number(raw.z))) out.z = Math.round(clamp(Number(raw.z), -200, 400) * 100) / 100;
        if (!own) out.map = Math.round(num(raw.map, 0));
        return out;
    };
    /** A map's custom openings as stored, checked: each `{ id, x, y, z?, side, w, h, color?, name?, to: { map, x, y, z?, side } | null }`. */
    O.normalize = function(raw) {
        const out = [];
        if (!Array.isArray(raw)) return out;
        const ids = new Set();
        for (const entry of raw) {
            if (!entry || typeof entry !== "object" || out.length >= O.MOST) continue;
            const end = endOf(entry, true);
            let id = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim().slice(0, 40) : "o" + (out.length + 1);
            while (ids.has(id)) id += "+";
            ids.add(id);
            const flat = end.side === "floor" || end.side === "ceiling";
            const shaped = { id, x: end.x, y: end.y };
            if (end.z !== undefined) shaped.z = end.z;
            shaped.side = end.side;
            shaped.w = Math.round(clamp(num(entry.w, 1), 1, O.WIDEST));
            shaped.h = flat ? Math.round(clamp(num(entry.h, 1), 1, O.WIDEST)) : Math.round(clamp(num(entry.h, O.WALL_TALL), 1, 40) * 100) / 100;
            if (typeof entry.color === "string" && /^#[0-9a-f]{6}$/i.test(entry.color)) shaped.color = entry.color.toLowerCase();
            if (typeof entry.name === "string" && entry.name.trim()) shaped.name = entry.name.trim().slice(0, 60);
            // Its outline (round unless said) and whether it wears the portal (the swirl, its glow and sparks) or is a plain opening.
            if (O.SHAPES.indexOf(entry.shape) > 0) shaped.shape = entry.shape;
            if (entry.plain === true) shaped.plain = true;
            // A Database animation played on whoever comes out of it (an effect made in the Effekseer forge, as any).
            const animation = Math.round(num(entry.animation, 0));
            if (animation > 0) shaped.animation = animation;
            // The sound played going through it (a sound effect of the project's: `{ name, volume, pitch }`).
            const sound = entry.sound && typeof entry.sound === "object" && typeof entry.sound.name === "string" && entry.sound.name ? entry.sound : null;
            if (sound) shaped.sound = { name: sound.name, volume: Math.round(clamp(num(sound.volume, 90), 0, 100)), pitch: Math.round(clamp(num(sound.pitch, 100), 50, 150)) };
            // A Database animation played over the opening, looped (the Stargate Gun's: the Forge's stargate portal).
            const portal = Math.round(num(entry.portalAnimation, 0));
            if (portal > 0) shaped.portalAnimation = portal;
            // One way only: the other end is not made a way back (on its map, or on this one).
            if (entry.oneWay === true) shaped.oneWay = true;
            const to = entry.to && typeof entry.to === "object" ? endOf(entry.to, false) : null;
            shaped.to = to && to.map > 0 ? to : null;
            out.push(shaped);
        }
        return out;
    };
    const openingsKept = new WeakMap();
    /** A map's own openings, read once for the settings they were read from. */
    O.of = function(mapData) {
        if (!mapData) return O.NONE;
        const surround = mapData.reactor3d && mapData.reactor3d.surround, raw = surround && surround.openings;
        if (!raw || !raw.length || !Array.isArray(raw)) return O.NONE;
        const cached = mapData._rrOpeningsOf;
        if (cached && cached.raw === raw && cached.length === raw.length) return cached.list;
        const was = openingsKept.get(raw);
        if (was && was.length === raw.length) { mapData._rrOpeningsOf = { raw, length: raw.length, list: was.list }; return was.list; }
        const list = O.normalize(raw);
        openingsKept.set(raw, { length: raw.length, list });
        mapData._rrOpeningsOf = { raw, length: raw.length, list };
        return list;
    };
    O.NONE = Object.freeze([]);

    /** The number of a map: the map played's (the data the game holds of it has none), else what its data says. */
    O.idOf = mapData => (mapData && root.$dataMap === mapData && root.$gameMap && root.$gameMap.mapId ? root.$gameMap.mapId() : (mapData && Number(mapData.id)) || 0);

    /** The gun's ends, as the game holds them: `{ a, b }`, each `{ map, x, y, z, side, w, h }` or null. */
    O.gunEnds = function() {
        const system = root.$gameSystem, ends = system && system._rrGunOpenings;
        return ends && typeof ends === "object" ? ends : { a: null, b: null };
    };
    /** Every opening of a map as the game plays it: its own, and the gun's ends made on it (each leading to the other). */
    let gunKept = null;
    /**
     * A map's openings with the way back of each that leads elsewhere on the same map (not one way): stored once, an
     * opening on the map leads to a place on it and back. (One to another map gets its way back written into that
     * map when the editor saves.)
     */
    const backsKept = new WeakMap();
    O.withBacks = function(list, id) {
        if (!list.length || !id) return list;
        const was = backsKept.get(list);
        if (was && was.id === id) return was.list;
        const out = list.slice();
        for (const end of list) {
            if (!end.to || end.to.map !== id || end.oneWay) continue;
            if (out.some(o => o.side === end.to.side && o.x === end.to.x && o.y === end.to.y)) continue;
            const back = { id: end.id + "~back", x: end.to.x, y: end.to.y, side: end.to.side, w: end.w, h: end.h, back: true, to: { map: id, x: end.x, y: end.y, side: end.side } };
            if (Number.isFinite(end.to.z)) back.z = end.to.z;
            if (Number.isFinite(end.z)) back.to.z = end.z;
            for (const key of ["color", "animation", "name", "shape", "plain", "sound"]) if (end[key]) back[key] = end[key];
            out.push(back);
        }
        backsKept.set(list, { id, list: out });
        return out;
    };
    O.here = function(mapData) {
        const id = O.idOf(mapData), own = O.withBacks(O.of(mapData), id);
        if (!root.$gameSystem || !root.$gameSystem._rrGunOpenings) return own;
        const ends = O.gunEnds();
        if (!id) return own;
        // (The gun puts a new record each time it fires, and a save loaded is another: either is read again.)
        if (gunKept && gunKept.id === id && gunKept.ends === ends && gunKept.own === own) return gunKept.list;
        const list = own.slice();
        for (const key of ["a", "b"]) {
            const end = ends[key], other = ends[key === "a" ? "b" : "a"];
            if (!end || end.map !== id) continue;
            const made = { id: "gun-" + key, gun: key, x: end.x, y: end.y, side: end.side, w: end.w || 1, h: end.h || O.WALL_TALL, color: end.color || O.COLORS[key],
                to: other ? { map: other.map, x: other.x, y: other.y, z: other.z, side: other.side } : null };
            if (Number.isFinite(end.z)) made.z = end.z;
            if (end.portalAnimation > 0) made.portalAnimation = end.portalAnimation;
            list.push(made);
        }
        gunKept = { id, ends, own, list };
        return list;
    };

    /**
     * Where an end's bottom (a wall's), its floor or its ceiling is: as said, else the ground of its tile (a ceiling: the
     * map's room height). A wall's is the lowest ground along its width: a post or a door's frame over one of its tiles
     * does not lift the whole opening onto its top.
     */
    O.zOf = function(mapData, end) {
        if (Number.isFinite(end.z)) return end.z;
        if (end.side === "ceiling") return R.levelTop(mapData);
        if (!mapData || !R.ownGroundAt) return 0;
        const was = O.enabled;
        O.enabled = false;
        try {
            let z = R.ownGroundAt(mapData, end.x + 0.5, end.y + 0.5);
            const across = end.side === "north" || end.side === "south";
            if (O.WALLS[end.side]) for (let i = 1; i < end.w; i++) z = Math.min(z, R.ownGroundAt(mapData, end.x + (across ? i : 0) + 0.5, end.y + (across ? 0 : i) + 0.5));
            return z;
        } finally { O.enabled = was; }
    };
    /** Whether an end covers a tile: a wall's along its wall (the tile in front of it), a floor's or a ceiling's across and down. */
    O.covers = function(end, tx, ty) {
        if (end.side === "floor" || end.side === "ceiling") return tx >= end.x && tx < end.x + end.w && ty >= end.y && ty < end.y + end.h;
        return end.side === "north" || end.side === "south" ? ty === end.y && tx >= end.x && tx < end.x + end.w : tx === end.x && ty >= end.y && ty < end.y + end.w;
    };

    /**
     * Under a floor opening there is nothing to stand on (`groundHeightAt` asks): a body steps onto it and falls in.
     * Null where there is none. One that leads nowhere yet (a gun's end with no other) is floor.
     */
    O.groundAt = function(mapData, wx, wz, near) {
        const list = O.here(mapData);
        if (!list.length || !O.hasFloor(list)) return null;
        const tx = Math.floor(wx), ty = Math.floor(wz);
        for (let i = 0; i < list.length; i++) {
            const end = list[i];
            if (end.side !== "floor" || !end.to || !O.covers(end, tx, ty)) continue;
            const z = O.zOf(mapData, end);
            // (Asked from well under it: what is down there is that place's own.)
            if (Number.isFinite(near) && near < z - O.DEPTH / 2) continue;
            return z - O.DEPTH;
        }
        return null;
    };

    const floorsKept = new WeakMap();
    /** Whether a list has a floor end that leads somewhere (most have none: nothing more is asked). */
    O.hasFloor = function(list) {
        let has = floorsKept.get(list);
        if (has === undefined) { has = list.some(end => end.side === "floor" && !!end.to); floorsKept.set(list, has); }
        return has;
    };

    /** The end of `mapData` a body on tile (`tx`, `ty`) at height `alt` goes into stepping `side` (a wall's side), or null. */
    O.wallAt = function(mapData, tx, ty, side, alt) {
        const list = O.here(mapData);
        for (let i = 0; i < list.length; i++) {
            const end = list[i];
            if (end.side !== side || !end.to || !O.covers(end, tx, ty)) continue;
            const z = O.zOf(mapData, end);
            // Its feet within the opening and no more than a step under it.
            if (alt >= z - 0.75 && alt <= z + end.h - 1) return end;
        }
        return null;
    };
    /** The floor end a body at height `alt` has gone into (deep enough), or the ceiling end its head has reached; null else. */
    O.verticalAt = function(mapData, tx, ty, alt, vz, body) {
        const list = O.here(mapData);
        for (let i = 0; i < list.length; i++) {
            const end = list[i];
            if (!end.to || (end.side !== "floor" && end.side !== "ceiling") || !O.covers(end, tx, ty)) continue;
            const z = O.zOf(mapData, end);
            if (end.side === "floor" && vz <= 0 && alt < z - O.THROUGH && alt > z - O.DEPTH / 2) return end;
            if (end.side === "ceiling" && vz > 0 && alt + body >= z - 0.05 && alt < z) return end;
        }
        return null;
    };

    /**
     * Where a body comes out after going into `from`: `{ map, x, y, alt, vz, d, walk, side }`, in the other map's own
     * tiles and heights. `body`: `{ x, y, over, vz, d }` (its tile, how far its feet were over the bottom of a wall's
     * opening, its fall and its facing). `there` is the other map's data when it is known (for its ground where the
     * height is not said).
     */
    O.exit = function(from, body, there) {
        const to = from.to;
        if (!to) return null;
        const fromWall = !!O.WALLS[from.side], toWall = !!O.WALLS[to.side];
        // Across the opening: the same place along it, held to the other end. Between two walls it is counted from the
        // walker's left on both sides (going in, and coming out facing away): counted from the west or north end of
        // each, a north wall into another north wall came out mirrored, the left end out of the right.
        const along = fromWall ? (from.side === "north" || from.side === "south" ? body.x - from.x : body.y - from.y) : body.x - from.x;
        const down = fromWall ? 0 : body.y - from.y;
        const width = Math.max(1, from.w || 1), deep = toWall ? 1 : Math.max(1, from.h || 1);
        let a = Math.max(0, Math.min(width - 1, Math.round(along))), b = Math.max(0, Math.min(deep - 1, Math.round(down)));
        const outFacing = toWall ? O.WALLS[O.BACK[to.side]][2] : 0;
        if (fromWall && toWall && O.RIGHT[O.WALLS[from.side][2]] !== O.RIGHT[outFacing]) a = width - 1 - a;
        let x = to.x, y = to.y;
        if (toWall) { if (to.side === "north" || to.side === "south") x += a; else y += a; }
        else { x += a; y += b; }
        const z = Number.isFinite(to.z) ? to.z : (there ? O.zOf(there, { x, y, side: to.side }) : 0);
        const speed = Math.abs(Number(body.vz) || 0);
        // `known`: the height there was said or worked out; else worked out on arrival from `base` (Game_Player.arriveByOpening).
        const out = { map: to.map, x, y, d: body.d || 2, alt: z, vz: 0, walk: false, side: to.side, base: z, known: Number.isFinite(to.z) || !!there, from: from.id };
        if (from.animation) out.animation = from.animation;
        if (from.sound) out.sound = from.sound;
        // How the way out is turned from the way in, for a view that turns with the player (third and first person:
        // Game_Player.arriveByOpening): wall to wall, by the turn between the two walls (in by a north wall and out of
        // a west one is a quarter turn right: forward is east now); out of a wall from a floor or a ceiling, the view
        // faces out of it (`faceOut`). Into a floor or a ceiling the view stays.
        if (fromWall && toWall) out.turn = ((O.YAW[outFacing] - O.YAW[O.WALLS[from.side][2]]) % 360 + 360) % 360;
        else if (toWall) out.faceOut = true;
        // Fallen into a floor (or up into a ceiling) and out of a wall: the fall's speed throws it out of the wall
        // (Game_Player.arriveByOpening: a leap). Gravity is the world's own; the way the body goes turns with the ends.
        if (!fromWall && toWall && speed > 0) out.fling = speed;
        if (toWall) {
            // Out of a wall: facing away from it, stepping out, as far over its bottom as it went in over the other's.
            out.d = outFacing;
            out.alt = z + Math.max(0, Number(body.over) || 0);
            out.walk = true;
        } else if (to.side === "floor") {
            // Up out of a floor, as fast as it went in (a walk in: as high as a jump).
            out.alt = z + 0.05;
            out.vz = Math.max(speed, O.POP);
        } else {
            // Down out of a ceiling, its head under it, as fast as it went in.
            out.alt = z - (root.ReactorPhysics ? root.ReactorPhysics.BODY_HEIGHT : 3) - 0.05;
            out.vz = -speed;
        }
        return out;
    };

    /**
     * Where someone at height `alt` (tiles over the map's ground level) on tile (x, y) has gone: past the middle
     * of the gap to the map under or over this one. `{ side, mapId, x, y, rise }`: the tile in that map's own
     * tiles and what to add to a height to have it in that map's; null while still in this map.
     */
    R.levelExit = function(mapData, x, y, alt) {
        if (!Number.isFinite(alt)) return null;
        const levels = R.levelsOf(mapData), below = levels.below, above = levels.above;
        // (The other map is not read yet: nobody has left this one.)
        // (The tile the body is on: in an opening the maps change near the upper ground, anywhere else halfway.)
        const tx = Math.round(x) + 0.5, ty = Math.round(y) + 0.5;
        const downAt = below ? R.levelMiddle(mapData, "below", below, undefined, !R.levelOpening(mapData, "below", tx, ty)) : null;
        const upAt = above ? R.levelMiddle(mapData, "above", above, undefined, !R.levelOpening(mapData, "above", tx, ty)) : null;
        const out = downAt !== null && alt < downAt ? { side: "below", level: below, rise: R.levelRise(mapData, "below", below) }
            : upAt !== null && alt > upAt ? { side: "above", level: above, rise: -R.levelRise(mapData, "above", above) } : null;
        return out ? { side: out.side, mapId: out.level.map, x: Math.round(x) - (out.level.x || 0), y: Math.round(y) - (out.level.y || 0), rise: out.rise } : null;
    };

    /** The maps past a border as stored, checked: only the sides that name a map, each `{ map }` or `{ map, shift }`. */
    R.normalizeNeighbors = function(raw) {
        const out = {};
        if (!raw || typeof raw !== "object") return out;
        for (const side of R.SURROUND_SIDES) {
            const entry = raw[side], said = entry && typeof entry === "object";
            const map = Math.round(num(said ? entry.map : entry, 0));
            if (!(map > 0)) continue;
            const shift = Math.round(clamp(num(said ? entry.shift : 0, 0), -9999, 9999));
            out[side] = shift ? { map, shift } : { map };
        }
        return out;
    };

    /** The maps past a map's border, by side; empty when it has none. */
    R.neighborsOf = function(mapData) {
        const surround = mapData && mapData.reactor3d && mapData.reactor3d.surround;
        return R.normalizeNeighbors(surround && surround.neighbors);
    };

    /** The side a step in each direction leaves the map by. */
    R.NEIGHBOR_SIDE = { 8: "north", 6: "east", 2: "south", 4: "west" };

    /**
     * Where a step off the map from tile (x, y) in direction `d` leads: `{ mapId, side, along, d }`,
     * or null when the step stays on the map or no map lies past that side. `along` is the tile
     * along the shared border, counted in the neighbor's own tiles. `reach` is how many tiles
     * from the border the step may start (a vehicle's nose meets the border before its middle does).
     */
    R.neighborExit = function(mapData, x, y, d, reach = 0) {
        const side = R.NEIGHBOR_SIDE[d];
        if (!side || !mapData) return null;
        const W = mapData.width, H = mapData.height;
        const leaves = side === "north" ? y <= reach : side === "south" ? y >= H - 1 - reach : side === "west" ? x <= reach : x >= W - 1 - reach;
        if (!leaves) return null;
        const neighbor = R.neighborsOf(mapData)[side];
        if (!neighbor) return null;
        return { mapId: neighbor.map, side, along: (side === "north" || side === "south" ? x : y) - (neighbor.shift || 0), d, inset: Math.max(0, Math.round(reach) || 0) };
    };

    /**
     * The tile someone who left by `exit` arrives on in a map `width` by `height`: on the border
     * that faces the side left (`inset` tiles in from it: a vehicle arrives whole), at `along` held
     * to the border's length, or the nearest tile along the border that `standable(x, y)` accepts
     * (the plain tile when none is).
     */
    R.neighborArrival = function(exit, width, height, standable) {
        const horizontal = exit.side === "north" || exit.side === "south", length = horizontal ? width : height;
        if (!(width > 0) || !(height > 0)) return null;
        const depth = horizontal ? height : width, inset = clamp(Math.round(num(exit.inset, 0)), 0, depth - 1);
        const fixed = exit.side === "north" || exit.side === "west" ? depth - 1 - inset : inset;
        const at = along => (horizontal ? { x: along, y: fixed } : { x: fixed, y: along });
        const start = clamp(Math.round(num(exit.along, 0)), 0, length - 1);
        if (typeof standable !== "function") return at(start);
        for (let reach = 0; reach < length; reach++) {
            for (const along of reach ? [start - reach, start + reach] : [start]) {
                if (along < 0 || along >= length) continue;
                const tile = at(along);
                if (standable(tile.x, tile.y)) return tile;
            }
        }
        return at(start);
    };

    R.surroundOf = function(mapData) {
        const sidecar = mapData && mapData.reactor3d;
        return sidecar ? R.normalizeSurround(sidecar.surround) : null;
    };

    /** The style past one side. */
    R.surroundStyleOf = function(surround, side) {
        return (surround.edges && surround.edges[R.SURROUND_SIDES[side]]) || surround.style;
    };

    /** The styles that raise the land at a border (a wall of it, seen from far off). */
    R.SURROUND_RAISED = ["mountains", "cliffs", "plateau"];
    /**
     * A map's land past its border, with every side that names a neighboring map and is raised laid as land that
     * goes on ("continue"): what is drawn there while that map's own world does not stand (`none`: the sides
     * where it does, which have no land at all). The same object back when nothing changes.
     */
    R.surroundPastNeighbors = function(surround, none) {
        const neighbors = surround && surround.neighbors;
        if (!neighbors) return surround;
        let edges = null;
        for (let k = 0; k < R.SURROUND_SIDES.length; k++) {
            const side = R.SURROUND_SIDES[k];
            if (!neighbors[side] || (none && none[side]) || R.SURROUND_RAISED.indexOf(R.surroundStyleOf(surround, k)) < 0) continue;
            (edges || (edges = Object.assign({}, surround.edges)))[side] = "continue";
        }
        return edges ? Object.assign({}, surround, { edges }) : surround;
    };

    //-------------------------------------------------------------------------
    // Hills: seeded value noise

    const hash = (x, y, seed) => {
        let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
    };
    const valueNoise = (x, y, seed) => {
        const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
        const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
        const a = hash(x0, y0, seed), b = hash(x0 + 1, y0, seed), c = hash(x0, y0 + 1, seed), d = hash(x0 + 1, y0 + 1, seed);
        return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
    };
    /** -1..1, three octaves. */
    R.surroundNoise = function(x, y, seed) {
        return (valueNoise(x, y, seed) * 0.57 + valueNoise(x * 2.03 + 11.3, y * 2.03 - 7.1, seed + 17) * 0.29 + valueNoise(x * 4.1 - 3.7, y * 4.1 + 5.9, seed + 41) * 0.14) * 2 - 1;
    };

    //-------------------------------------------------------------------------
    // Rays and rings

    /**
     * The rays the land runs out along: one from every border corner of every
     * tile, straight out from its side, and a fan of them round each corner of
     * the map. `keep` is the coarsest ring a ray is still part of (a power of
     * two: far rings keep every second, fourth, ... ray of a side).
     */
    R.surroundRays = function(W, H, fan = R.SURROUND_FAN) {
        const rays = [];
        const side = (s, len, origin, dx, dz) => {
            for (let j = 0; j <= len; j++) {
                const [ox, oz] = origin(j);
                rays.push({ ox, oz, dx, dz, a: s, b: s, t: 0, keep: j === 0 || j === len ? 1024 : (j & -j) });
            }
        };
        const corner = (s, ox, oz, dir) => {
            for (let f = 1; f < fan; f++) {
                const [dx, dz] = dir((f / fan) * Math.PI / 2);
                rays.push({ ox, oz, dx, dz, a: s, b: (s + 1) % 4, t: f / fan, keep: 1024 });
            }
        };
        side(0, W, j => [j, 0], 0, -1);
        corner(0, W, 0, a => [Math.sin(a), -Math.cos(a)]);
        side(1, H, j => [W, j], 1, 0);
        corner(1, W, H, a => [Math.cos(a), Math.sin(a)]);
        side(2, W, j => [W - j, H], 0, 1);
        corner(2, 0, H, a => [-Math.sin(a), Math.cos(a)]);
        side(3, H, j => [0, H - j], -1, 0);
        corner(3, 0, 0, a => [-Math.cos(a), -Math.sin(a)]);
        return rays;
    };

    /** Ring distances out to `distance`, close together at the border, and each ring's ray step. */
    R.surroundRings = function(distance, steep = false) {
        // A cliff's face (`steep`) takes rings between the near ones, so it stands as a face and not one long ramp.
        const ds = steep ? [0, 1, 2, 3, 4, 5, 6, 8, 11, 16] : [0, 1, 2, 4, 8, 16];
        let d = 16;
        while (d < distance - 0.5) { d = Math.min(distance, d < 32 ? 32 : d * 1.4); ds.push(d); }
        return ds.filter(v => v <= distance).map(v => ({ d: v, step: v <= 2 ? 1 : v <= 4 ? 2 : v <= 8 ? 4 : v <= 16 ? 8 : 16 }));
    };

    /** The border's height under every ray, and that profile smoothed ever wider (level l over 2^(l-1) rays each way). */
    R.surroundProfile = function(heights) {
        const n = heights.length, levels = [Float32Array.from(heights)];
        for (let l = 1; l <= 8; l++) {
            const radius = 1 << (l - 1), from = levels[l - 1], to = new Float32Array(n);
            // A box of the level before, twice the reach: cheap, and smooth enough after a few levels.
            const half = Math.max(1, radius >> 1);
            let sum = 0;
            for (let k = -half; k <= half; k++) sum += from[((k % n) + n) % n];
            for (let i = 0; i < n; i++) {
                to[i] = sum / (2 * half + 1);
                sum += from[(i + half + 1) % n] - from[(((i - half) % n) + n) % n];
            }
            levels.push(to);
        }
        return levels;
    };

    const carried = (levels, i, d) => {
        if (d <= 0) return levels[0][i];
        const l = d < 1 ? d : Math.min(levels.length - 1, Math.log2(d) + 1);
        const lo = Math.floor(l), hi = Math.min(levels.length - 1, lo + 1), f = l - lo;
        return levels[lo][i] * (1 - f) + levels[hi][i] * f;
    };

    /**
     * The land's height `d` tiles out along a ray, for one style. `c` carries
     * what the ray knows: `h0` the border's height there, `hC` that height
     * carried out (smoothed with distance), `slope` the ground's lean across the
     * border, `x`, `z` the point, `D` the reach, and the map's `mean`/`low`.
     */
    R.surroundHeight = function(style, s, c) {
        const d = c.d, D = c.D, seed = s.seed;
        // The border's own lean runs on a few tiles, so the join is not a crease.
        const lean = c.slope * d * Math.exp(-d / 4);
        const n1 = R.surroundNoise(c.x / 38, c.z / 38, seed), n2 = R.surroundNoise(c.x / 13, c.z / 13, seed + 7);
        const grow = smooth(0, 14, d);
        if (style === "ocean") {
            const shore = clamp((c.h0 - c.level) * 2 + 8, 8, D * 0.5);
            const bed = c.level - 2.5 - 6 * smooth(shore, D, d);
            const t = smooth(0, shore, d);
            return (c.hC + lean) * (1 - t) + bed * t + n2 * 0.6 * grow * (1 - t);
        }
        if (style === "mountains") {
            const rise = smooth(D * 0.06, D * 0.5, d);
            const ridge = 1 - Math.abs(R.surroundNoise(c.x / 46, c.z / 46, seed + 23));
            return c.hC + lean + rise * s.height * (0.35 + 0.65 * ridge * ridge) + n2 * (1.5 + 5 * s.rough) * grow;
        }
        if (style === "cliffs") {
            // High hills that rise at the border: a steep face a tile or two out (where, along the border, by the
            // noise), half the height in six tiles, then on up over ridges. The land a road runs between.
            const foot = 0.6 + 1.6 * (0.5 + 0.5 * R.surroundNoise(c.x / 11, c.z / 11, seed + 31));
            const wall = smooth(foot, foot + 6, d), beyond = smooth(foot + 6, Math.max(foot + 12, D * 0.35), d);
            const ridge = 1 - Math.abs(R.surroundNoise(c.x / 34, c.z / 34, seed + 23));
            const top = s.height * (0.5 + 0.5 * ridge * ridge);
            return c.hC + lean * (1 - wall) + top * (0.55 * wall + 0.45 * beyond) + (n2 * (1.5 + 4 * s.rough) + n1 * 4 * s.rough) * wall;
        }
        if (style === "plateau") {
            const edge = 1.5 + 3 * (0.5 + 0.5 * R.surroundNoise(c.x / 9, c.z / 9, seed + 5));
            const fall = smooth(edge, edge + 6, d);
            return c.hC + lean * (1 - fall) - s.drop * fall + (n1 * 9 + n2 * 2.5) * s.rough * smooth(edge + 4, edge + 40, d);
        }
        // continue: the border carried out and rolled into hills that grow with distance.
        const amp = s.rough * (3 + 15 * smooth(8, D * 0.7, d));
        return c.hC + lean + (n1 * amp + n2 * amp * 0.28) * grow;
    };

    /** Tiles along a side, from a corner a neighbor stands past, over which the side's own style gives way to the land both maps agree on. */
    R.SURROUND_SEAM = 40;
    /** Tiles out from the border over which a side's land eases into that line's. */
    R.SURROUND_SEAM_EASE = 6;

    /**
     * The land along the line out from a corner two neighboring maps share: hills of the world's own, from
     * the corner's height, the same whatever style, seed or roughness either map chose. Each map's land
     * beside that line eases into it (`SURROUND_SEAM`), so the two lands are one land where they meet.
     */
    /** The height the land along a shared corner's line climbs to where both maps raise it (cliffs, mountains): one number for every map. */
    R.SURROUND_SEAM_HEIGHT = 50;
    R.surroundSeamHeight = function(corner, x, z, d, style) {
        // Raised land on this side: raised along the line too, by the world's own numbers (seed, height, reach), so
        // two maps of high land side by side meet in high land, not in a valley at their border.
        if (style === "cliffs" || style === "mountains") {
            const s = { seed: 1, rough: 0.5, height: R.SURROUND_SEAM_HEIGHT, drop: 20 };
            return R.surroundHeight(style, s, { d, D: R.SURROUND_DISTANCE.full, x, z, h0: corner, hC: corner, slope: 0, level: null, mean: corner, low: corner });
        }
        const amp = 0.5 * (3 + 15 * smooth(8, 112, d));
        return corner + (R.surroundNoise(x / 38, z / 38, 1) * amp + R.surroundNoise(x / 13, z / 13, 8) * amp * 0.28) * smooth(0, 14, d);
    };

    /** The water standing at a border point: a sheet's level over the ground there, else null. */
    R.surroundWetAt = function(mapData, ray, ground) {
        if (!R.waterLevelAt) return null;
        const W = mapData.width, H = mapData.height;
        let best = null;
        for (const [cx, cy] of [[ray.ox - 1, ray.oz - 1], [ray.ox, ray.oz - 1], [ray.ox - 1, ray.oz], [ray.ox, ray.oz]]) {
            if (cx < 0 || cy < 0 || cx >= W || cy >= H) continue;
            const level = R.waterLevelAt(mapData, cx, cy);
            if (level !== null && level !== undefined && level > ground + 0.05 && (best === null || level > best)) best = level;
        }
        return best;
    };

    /**
     * The surroundings as plain arrays: `ground` (positions, uvs, normals, fade
     * 0-1 per vertex, index, and `hazeIndex`: the triangles the fade reaches),
     * `water` (positions, uvs, depth, edge, index) or null, and `info`. `floorY`
     * is the height the room floor lies at before the terrain lifts it.
     */
    R.surroundGeometry = function(mapData, surround, options = {}) {
        const W = mapData.width, H = mapData.height;
        if (!surround || !(W > 0) || !(H > 0)) return null;
        const floorY = Number.isFinite(options.floorY) ? options.floorY : 0;
        const range = R.SURROUND_DISTANCE;
        const D = clamp(surround.distance !== null && surround.distance !== undefined ? surround.distance : (options.weak ? range.weak : range.full), range.min, options.weak ? Math.max(range.weak, range.min) : range.max);
        const terrain = (x, z) => floorY + (R.terrainHeightAt ? R.terrainHeightAt(mapData, x, z) : 0);
        const rays = R.surroundRays(W, H);
        const n = rays.length;
        const heights = new Float32Array(n);
        let mean = 0, low = Infinity;
        for (let i = 0; i < n; i++) { heights[i] = terrain(rays[i].ox, rays[i].oz); mean += heights[i] / n; low = Math.min(low, heights[i]); }
        const levels = R.surroundProfile(heights);
        const wet = rays.map((ray, i) => R.surroundWetAt(mapData, ray, heights[i]));
        // Where a neighbor's world stands on a side there is no land of this map's, and no corner is turned toward it.
        // `none[side]` is true for the whole side, or `{ from, to }` in tiles along it where the neighbor is the shorter.
        const none = options.none || null;
        const styles = [0, 1, 2, 3].map(side => (none && none[R.SURROUND_SIDES[side]] === true ? "none" : R.surroundStyleOf(surround, side)));
        const covered = (ray, side) => {
            const part = none && none[R.SURROUND_SIDES[side]];
            if (!part || part === true) return !!part;
            const along = side === 0 || side === 2 ? ray.ox : ray.oz, length = side === 0 || side === 2 ? W : H;
            // The ray at an end the neighbor stops short of stays: this map's land begins there.
            return (along > part.from || part.from <= 0) && (along < part.to || part.to >= length);
        };
        const styleOf = (ray, side) => (covered(ray, side) ? "none" : styles[side]);
        const ends = ray => {
            const part = ray.a === ray.b && none ? none[R.SURROUND_SIDES[ray.a]] : null;
            if (!part || part === true) return false;
            const along = ray.a === 0 || ray.a === 2 ? ray.ox : ray.oz;
            return along === part.from || along === part.to;
        };
        // (A ray where a neighbor ends is in every ring, as a corner's is.)
        const keepOf = ray => (ends(ray) ? 1024 : ray.keep);
        // A side beside one the map names a neighbor past: how much of its own style each ray keeps, and the corner
        // it eases toward (corner `k` lies between side `k` and the next). By the names, not by what stands built,
        // so the land does not change as the neighbor's world comes and goes.
        const named = [0, 1, 2, 3].map(side => !!(surround.neighbors && surround.neighbors[R.SURROUND_SIDES[side]]));
        const cornerAt = [[W, 0], [W, H], [0, H], [0, 0]];
        const seamOf = ray => {
            if (ray.a !== ray.b) {
                const wa = named[ray.b] ? 0 : 1, wb = named[ray.a] ? 0 : 1;
                if (wa === 1 && wb === 1) return null;
                const t = smooth(0, 1, ray.t);
                return [wa * (1 - t) + wb * t, ray.a];
            }
            const side = ray.a, length = side === 0 || side === 2 ? W : H;
            const j = side === 0 ? ray.ox : side === 1 ? ray.oz : side === 2 ? W - ray.ox : H - ray.oz;
            const reach = Math.min(R.SURROUND_SEAM, length / 2), before = (side + 3) % 4, after = (side + 1) % 4;
            if (named[before] && j < reach) return [smooth(0, reach, j), before];
            if (named[after] && length - j < reach) return [smooth(0, reach, length - j), side];
            return null;
        };
        const seams = named.includes(true) ? rays.map(seamOf) : null;
        // The raised land the line out from each corner climbs, when both maps beside it raise that edge
        // (Reactor3D.surroundSeamStyles): null, the low hills of the world's own.
        const seamStyles = options.seamStyles || null;
        const cornerHeights = seams ? cornerAt.map(([x, z]) => terrain(x, z)) : null;
        const anyOcean = styles.includes("ocean");
        let sea = surround.level;
        if (anyOcean && sea === null) {
            for (const level of wet) if (level !== null && (sea === null || level < sea)) sea = level;
            if (sea === null) sea = low - 1;
        }
        if (surround.style === "void" && !none) return R.surroundUnderside(mapData, surround, { rays, heights, levels, mean, low, W, H });

        const rings = R.surroundRings(D, styles.includes("cliffs"));
        const ids = rings.map(() => new Int32Array(n).fill(-1));
        const positions = [], uvs = [], fade = [];
        const c = { d: 0, D, x: 0, z: 0, h0: 0, hC: 0, slope: 0, level: sea, mean, low };
        // `origin`: where this map lies in the world it is one map of, so the hills of two maps side by side are the same hills.
        const originX = options.origin ? Number(options.origin.x) || 0 : 0, originZ = options.origin ? Number(options.origin.z) || 0 : 0;
        const heightAt = (i, d) => {
            const ray = rays[i];
            c.d = d; c.x = ray.ox + ray.dx * d + originX; c.z = ray.oz + ray.dz * d + originZ; c.h0 = heights[i]; c.hC = carried(levels, i, d);
            c.slope = clamp(heights[i] - terrain(ray.ox - ray.dx, ray.oz - ray.dz), -1.2, 1.2);
            const sa = styleOf(ray, ray.a), sb = styleOf(ray, ray.b);
            let h;
            if (sa === sb || sa === "none" || sb === "none") h = R.surroundHeight(sa === "none" ? sb : sa, surround, c);
            else { const t = smooth(0, 1, ray.t); h = R.surroundHeight(sa, surround, c) * (1 - t) + R.surroundHeight(sb, surround, c) * t; }
            const seam = seams ? seams[i] : null;
            // The line's land starts from this border's own height and comes to the corner's over the first tiles
            // out: from the corner's at once, it stood a tile out 3 to 7 tiles over the map's edge beside Open Road's
            // corners. On the line itself the border is the corner, so two maps still lay one land there.
            if (seam && seam[0] < 1) {
                const corner = cornerHeights[seam[1]];
                const line = R.surroundSeamHeight(corner, c.x, c.z, d, seamStyles ? seamStyles[seam[1]] : null) + (heights[i] - corner) * (1 - smooth(0, R.SURROUND_SEAM_EASE, d));
                h = h * seam[0] + line * (1 - seam[0]);
            }
            // A lake at the border is banked: the land past it climbs over the water's level.
            const level = wet[i];
            if (level !== null && sa !== "ocean" && sb !== "ocean") {
                const bank = heights[i] + (level + 0.9 - heights[i]) * smooth(0, 3, d);
                h = Math.max(h, bank * (1 - smooth(10, 24, d)) + h * smooth(10, 24, d));
            }
            return h;
        };
        const gone = i => (styleOf(rays[i], rays[i].a) === "none" && styleOf(rays[i], rays[i].b) === "none")
            || (!!none && rays[i].a !== rays[i].b && (covered(rays[i], rays[i].a) || covered(rays[i], rays[i].b)));
        for (let k = 0; k < rings.length; k++) {
            const ring = rings[k];
            for (let i = 0; i < n; i++) {
                if (keepOf(rays[i]) < ring.step || gone(i)) continue;
                const ray = rays[i], x = ray.ox + ray.dx * ring.d, z = ray.oz + ray.dz * ring.d;
                ids[k][i] = positions.length / 3;
                positions.push(x, k === 0 ? heights[i] : heightAt(i, ring.d), z);
                uvs.push(x / W, 1 - z / H);
                fade.push(surround.haze * smooth(D * 0.45, D * 0.98, ring.d));
            }
        }
        const index = [];
        const tri = (a, b, cc) => {
            if (a < 0 || b < 0 || cc < 0 || a === b || b === cc || a === cc) return;
            // Faces up, whichever way the strip ran.
            const ax = positions[a * 3], az = positions[a * 3 + 2];
            const ux = positions[b * 3] - ax, uz = positions[b * 3 + 2] - az, vx = positions[cc * 3] - ax, vz = positions[cc * 3 + 2] - az;
            const ny = uz * vx - ux * vz;
            if (Math.abs(ny) < 1e-9) return;
            if (ny > 0) index.push(a, b, cc); else index.push(a, cc, b);
        };
        const strips = (inner, outer, emit) => {
            // Between two rings: the outer ring's rays are some of the inner ring's; each outer span is fanned to the inner rays under it.
            const kept = [];
            for (let i = 0; i < n; i++) if (outer[i] >= 0) kept.push(i);
            for (let j = 0; j < kept.length; j++) {
                const from = kept[j], to = kept[(j + 1) % kept.length];
                const span = [];
                let open = false;
                for (let i = from; ; i = (i + 1) % n) { if (inner[i] >= 0) span.push(i); else if (gone(i)) open = true; if (i === to) break; }
                // A side with nothing past it is a gap, not a span to bridge.
                if (open || span.length < 2) continue;
                const mid = span.length >> 1;
                for (let m = 0; m < span.length - 1; m++) emit(inner[span[m]], inner[span[m + 1]], m < mid ? outer[from] : outer[to]);
                emit(inner[span[mid]], outer[from], outer[to]);
            }
        };
        const hazeIndex = [];
        for (let k = 0; k + 1 < rings.length; k++) {
            const before = index.length;
            strips(ids[k], ids[k + 1], tri);
            if (rings[k + 1].d > D * 0.45 && surround.haze > 0) for (let i = before; i < index.length; i++) hazeIndex.push(index[i]);
        }
        const normals = R.surroundNormals(positions, index);

        // Water: an ocean out to the rim; a border lake carried a few tiles to its bank.
        let water = null;
        const oceanAt = i => styleOf(rays[i], rays[i].a) === "ocean" || styleOf(rays[i], rays[i].b) === "ocean";
        const levelOf = i => (oceanAt(i) ? sea : wet[i]);
        const reachOf = i => (oceanAt(i) ? Infinity : 4);
        if (anyOcean || wet.some(level => level !== null)) {
            const wp = [], wuv = [], depth = [], edge = [], wi = [], wids = rings.map(() => new Int32Array(n).fill(-1)), wl = [];
            for (let k = 0; k < rings.length; k++) {
                for (let i = 0; i < n; i++) {
                    const level = levelOf(i);
                    if (ids[k][i] < 0 || level === null || rings[k].d > reachOf(i)) continue;
                    const g = ids[k][i] * 3;
                    wids[k][i] = wp.length / 3;
                    wp.push(positions[g], level, positions[g + 2]);
                    wuv.push(positions[g], -positions[g + 2]);
                    depth.push(level - positions[g + 1]);
                    // The far rim thins away rather than ending in a line.
                    edge.push(reachOf(i) === Infinity ? 1 - smooth(D * 0.85, D, rings[k].d) : 1);
                    wl.push(level);
                }
            }
            const wtri = (a, b, cc) => {
                if (a < 0 || b < 0 || cc < 0 || a === b || b === cc || a === cc) return;
                if (wl[a] !== wl[b] || wl[a] !== wl[cc]) return;
                if (depth[a] <= 0 && depth[b] <= 0 && depth[cc] <= 0) return;
                const ax = wp[a * 3], az = wp[a * 3 + 2];
                const ny = (wp[b * 3 + 2] - az) * (wp[cc * 3] - ax) - (wp[b * 3] - ax) * (wp[cc * 3 + 2] - az);
                if (Math.abs(ny) < 1e-9) return;
                if (ny > 0) wi.push(a, b, cc); else wi.push(a, cc, b);
            };
            for (let k = 0; k + 1 < rings.length; k++) strips(wids[k], wids[k + 1], wtri);
            if (wi.length) water = { positions: new Float32Array(wp), uvs: new Float32Array(wuv), depth: new Float32Array(depth), edge: new Float32Array(edge), index: new Uint32Array(wi) };
        }
        return {
            ground: { positions: new Float32Array(positions), uvs: new Float32Array(uvs), normals, fade: new Float32Array(fade), index: new Uint32Array(index), hazeIndex: new Uint32Array(hazeIndex) },
            water,
            info: { distance: D, rays: n, rings: rings.length, vertices: positions.length / 3, triangles: index.length / 3, sea: anyOcean ? sea : null, style: surround.style }
        };
    };

    /** Smooth normals from the triangles (each weighted by its area). */
    R.surroundNormals = function(positions, index) {
        const normals = new Float32Array(positions.length);
        for (let t = 0, len = index.length; t < len; t += 3) {
            const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
            const ax = positions[a], ay = positions[a + 1], az = positions[a + 2];
            const ux = positions[b] - ax, uy = positions[b + 1] - ay, uz = positions[b + 2] - az;
            const vx = positions[c] - ax, vy = positions[c + 1] - ay, vz = positions[c + 2] - az;
            const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
            normals[a] += nx; normals[a + 1] += ny; normals[a + 2] += nz;
            normals[b] += nx; normals[b + 1] += ny; normals[b + 2] += nz;
            normals[c] += nx; normals[c + 1] += ny; normals[c + 2] += nz;
        }
        for (let i = 0, nlen = normals.length; i < nlen; i += 3) {
            const nx = normals[i], ny = normals[i + 1], nz = normals[i + 2];
            const l = Math.hypot(nx, ny, nz) || 1;
            const inv = 1 / l;
            normals[i] = nx * inv; normals[i + 1] = ny * inv; normals[i + 2] = nz * inv;
        }
        return normals;
    };

    /**
     * A floating island's underside: from the border straight down a lip, then
     * in under the map to a point, rough as rock. Its faces look outward and
     * down, so the floor's own material draws it as cliff.
     */
    R.surroundUnderside = function(mapData, surround, p) {
        const { rays, heights, levels, mean, low, W, H } = p, n = rays.length;
        const cx = W / 2, cz = H / 2, depth = surround.drop, bottom = low - depth;
        const rings = [{ t: 0, step: 1 }, { t: 0, lip: 1, step: 1 }, { t: 0.06, step: 2 }, { t: 0.16, step: 4 }, { t: 0.32, step: 8 }, { t: 0.55, step: 16 }, { t: 0.8, step: 16 }, { t: 1, step: 16 }];
        const ids = rings.map(() => new Int32Array(n).fill(-1));
        const positions = [], uvs = [], fade = [];
        for (let k = 0; k < rings.length; k++) {
            const ring = rings[k];
            for (let i = 0; i < n; i++) {
                const ray = rays[i];
                if (ray.keep < ring.step) continue;
                // Fans add nothing under a corner: one ray of each stands for it.
                if (ray.a !== ray.b && k > 0) continue;
                let x = ray.ox, z = ray.oz, y = heights[i];
                if (ring.lip) y -= 1.6 + 1.2 * (0.5 + 0.5 * R.surroundNoise(x / 5, z / 5, surround.seed + 3));
                else if (ring.t > 0) {
                    const t = ring.t, u = Math.pow(t, 0.8);
                    x += (cx - x) * u; z += (cz - z) * u;
                    const top = carried(levels, i, t * 40) * (1 - t) + mean * t;
                    const rock = R.surroundNoise(x / 11 + i * 0.01, z / 11, surround.seed + 9) * depth * 0.18 * surround.rough * 2 * Math.sin(Math.PI * t);
                    y = top - 2.8 - (top - 2.8 - bottom) * (1 - Math.pow(1 - t, 1.7)) + rock;
                }
                ids[k][i] = positions.length / 3;
                positions.push(x, y, z);
                uvs.push(x / W, 1 - z / H);
                fade.push(0);
            }
        }
        const index = [];
        const tri = (a, b, c) => {
            if (a < 0 || b < 0 || c < 0 || a === b || b === c || a === c) return;
            const A = a * 3, B = b * 3, C = c * 3;
            const ux = positions[B] - positions[A], uy = positions[B + 1] - positions[A + 1], uz = positions[B + 2] - positions[A + 2];
            const vx = positions[C] - positions[A], vy = positions[C + 1] - positions[A + 1], vz = positions[C + 2] - positions[A + 2];
            const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
            if (nx * nx + ny * ny + nz * nz < 1e-12) return;
            // Away from a point inside the island.
            const mx = (positions[A] + positions[B] + positions[C]) / 3 - cx, my = (positions[A + 1] + positions[B + 1] + positions[C + 1]) / 3 - (mean - 1), mz = (positions[A + 2] + positions[B + 2] + positions[C + 2]) / 3 - cz;
            if (nx * mx + ny * my + nz * mz > 0) index.push(a, b, c); else index.push(a, c, b);
        };
        for (let k = 0; k + 1 < rings.length; k++) {
            const inner = ids[k], outer = ids[k + 1], kept = [];
            for (let i = 0; i < n; i++) if (outer[i] >= 0) kept.push(i);
            for (let j = 0; j < kept.length; j++) {
                const from = kept[j], to = kept[(j + 1) % kept.length], span = [];
                for (let i = from; ; i = (i + 1) % n) { if (inner[i] >= 0) span.push(i); if (i === to) break; }
                if (span.length < 2) continue;
                const mid = span.length >> 1;
                for (let m = 0; m < span.length - 1; m++) tri(inner[span[m]], inner[span[m + 1]], m < mid ? outer[from] : outer[to]);
                tri(inner[span[mid]], outer[from], outer[to]);
            }
        }
        return {
            ground: { positions: new Float32Array(positions), uvs: new Float32Array(uvs), normals: R.surroundNormals(positions, index), fade: new Float32Array(fade), index: new Uint32Array(index), hazeIndex: new Uint32Array(0) },
            water: null,
            info: { distance: 0, rays: n, rings: rings.length, vertices: positions.length / 3, triangles: index.length / 3, sea: null, style: "void" }
        };
    };

    if (!R.MapScene) {
        R.Surround = { file: "reactor_3d_surround.js" };
        if (typeof module !== "undefined" && module.exports) module.exports = R;
        return;
    }

    //-------------------------------------------------------------------------
    // The scene's meshes

    /** Off: the surroundings are built but not shown (the editor's toggle, for work at the border). */
    R.SURROUND_VISIBLE = true;

    const floorMeshOf = scene => (scene._meshes || []).find(mesh => mesh && mesh.userData && mesh.userData.roomPiece === "floor" && mesh.parent) || null;

    /** The colour of the sky's image where it meets the horizon, as light; null without a readable sky. */
    R.MapScene.prototype.surroundHorizon = function() {
        const sky = this._sky, texture = sky && sky.material && sky.material.map, image = texture && texture.image;
        if (!image || !(image.width > 0) || typeof document === "undefined") return null;
        if (this._surroundHorizon && this._surroundHorizon.image === image) return this._surroundHorizon.colour;
        if (image.__rrSurroundHorizonColour) {
            this._surroundHorizon = { image, colour: image.__rrSurroundHorizonColour };
            return image.__rrSurroundHorizonColour;
        }
        const sampleFrom = src => {
            const canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(32, 32) : document.createElement("canvas");
            canvas.width = 32; canvas.height = 32;
            const context = canvas.getContext("2d", { willReadFrequently: true });
            context.drawImage(src, 0, 0, 32, 32);
            // The dome's equator in the image, by its repeat.
            const v = (((0.5 * texture.repeat.y) % 1) + 1) % 1;
            const row = clamp(Math.round((1 - v) * 32) % 32, 0, 31);
            let r = 0, g = 0, b = 0, count = 0;
            for (const y of [(row + 31) % 32, row, (row + 1) % 32]) {
                const pixels = context.getImageData(0, y, 32, 1).data;
                for (let i = 0; i < pixels.length; i += 4) { r += pixels[i]; g += pixels[i + 1]; b += pixels[i + 2]; count++; }
            }
            if (canvas.width) canvas.width = canvas.height = 1;
            return new THREE.Color().setRGB(r / count / 255, g / count / 255, b / count / 255, THREE.SRGBColorSpace);
        };
        // Decode/downscale off the crossing frame and off the main thread when available so the first frame of a sky map never stalls ~12 ms in drawImage/createImageBitmap.
        if (typeof createImageBitmap === "function" && typeof OffscreenCanvas !== "undefined" && typeof setTimeout === "function") {
            const entry = { image, colour: null };
            this._surroundHorizon = entry;
            setTimeout(() => {
                if (this._surroundHorizon !== entry) return;
                if (image.__rrSurroundHorizonColour) { entry.colour = image.__rrSurroundHorizonColour; return; }
                try {
                    const src = image.__rrBitmap || image;
                    createImageBitmap(src, { resizeWidth: 32, resizeHeight: 32, resizeQuality: "low" }).then(bmp => {
                        try {
                            const colour = sampleFrom(bmp);
                            image.__rrSurroundHorizonColour = colour;
                            if (this._surroundHorizon === entry) entry.colour = colour;
                        } catch (_) { /* ignore */ }
                        finally { if (bmp && bmp.close) bmp.close(); }
                    }, () => { /* keep null on failure */ });
                } catch (_) { /* keep null on failure */ }
            }, 150);
            return null;
        }
        let colour = null;
        try { colour = sampleFrom(image.__rrBitmap || image); } catch (error) { colour = null; }
        if (colour) image.__rrSurroundHorizonColour = colour;
        this._surroundHorizon = { image, colour };
        return colour;
    };

    R.MapScene.prototype.removeSurround = function() {
        for (const mesh of this._surroundMeshes || []) {
            if (mesh.parent) mesh.parent.remove(mesh);
            if (mesh.geometry) mesh.geometry.dispose();
            if (mesh.userData.rrSurroundOwn && mesh.material) mesh.material.dispose();
        }
        this._surroundMeshes = [];
        this._surroundHaze = null;
        this._surroundWater = null;
    };

    /** Lay the map's surroundings (again): nothing for a map without them, or before its floor is there. */
    R.MapScene.prototype.addSurround = function(mapData, prebuilt) {
        this.removeSurround();
        if (!mapData || !this._scene) return false;
        const said = R.surroundOf(mapData);
        if (!said) return false;
        const floor = floorMeshOf(this);
        if (!floor) return false;
        const surround = R.surroundPastNeighbors(said, this._surroundNone || null);
        // (Worked out ahead: only good for the neighbors it was worked out for. One that came to stand since would have
        // this land laid over it, and the party walks through that down onto the real map.)
        const built = (prebuilt && prebuilt.none === (this._surroundNone || null) && prebuilt.built) || R.surroundGeometry(mapData, surround, { floorY: R.PARALLAX_GROUND_DROP - R.PARALLAX_LAYER_STEP, weak: !!(R.isWeakGpu && R.isWeakGpu()),
            none: this._surroundNone || null, origin: this._surroundOrigin || null, seamStyles: R.surroundSeamStyles ? R.surroundSeamStyles(this, surround) : null });
        if (!built || !built.ground.index.length) return false;
        const g = built.ground;
        const position = new THREE.BufferAttribute(g.positions, 3);
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", position);
        geometry.setAttribute("uv", new THREE.BufferAttribute(g.uvs, 2));
        geometry.setAttribute("normal", new THREE.BufferAttribute(g.normals, 3));
        geometry.setIndex(new THREE.BufferAttribute(g.index, 1));
        geometry.computeBoundingSphere();
        const lay = (mesh, group, order) => {
            mesh.renderOrder = order;
            mesh.castShadow = false;
            // Scenery: a click or a camera ray passes through it.
            mesh.raycast = function() {};
            mesh.visible = R.SURROUND_VISIBLE !== false;
            group.add(mesh);
            mesh.updateMatrix();
            mesh.updateMatrixWorld(true);
            mesh.matrixAutoUpdate = false;
            this._surroundMeshes.push(mesh);
            return mesh;
        };
        // The floor's own material: the same image at the same scale, lit the same way, wearing what is painted at the border.
        const ground = lay(new THREE.Mesh(geometry, floor.material), this.belowGroup(), floor.renderOrder);
        ground.receiveShadow = floor.receiveShadow;
        if (g.hazeIndex.length) {
            // The far land again, in the horizon's colour, thicker with distance.
            const haze = new THREE.BufferGeometry();
            haze.setAttribute("position", position);
            const colours = new Float32Array((g.positions.length / 3) * 4);
            for (let i = 0; i < g.fade.length; i++) { colours[i * 4] = 1; colours[i * 4 + 1] = 1; colours[i * 4 + 2] = 1; colours[i * 4 + 3] = g.fade[i]; }
            haze.setAttribute("color", new THREE.BufferAttribute(colours, 4));
            haze.setIndex(new THREE.BufferAttribute(g.hazeIndex, 1));
            haze.boundingSphere = geometry.boundingSphere.clone();
            const material = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
            // The ground underneath already contains the map fog colour. Fade the horizon overlay out through it.
            material.onBeforeCompile = R.applyAdditiveFog;
            const mesh = lay(new THREE.Mesh(haze, material), this.belowGroup(), floor.renderOrder + 0.5);
            mesh.userData.rrSurroundOwn = true;
            mesh.visible = false;
            this._surroundHaze = mesh;
        }
        if (built.water && R.waterMaterial) {
            const w = built.water, sheet = new THREE.BufferGeometry();
            sheet.setAttribute("position", new THREE.BufferAttribute(w.positions, 3));
            sheet.setAttribute("uv", new THREE.BufferAttribute(w.uvs, 2));
            sheet.setAttribute("rrDepth", new THREE.BufferAttribute(w.depth, 1));
            sheet.setAttribute("rrEdge", new THREE.BufferAttribute(w.edge, 1));
            sheet.setIndex(new THREE.BufferAttribute(w.index, 1));
            sheet.computeBoundingSphere();
            // The look of the map's own water where it has some, so a lake at the border and the sea are one water.
            const own = (R.waterOf ? R.waterOf(mapData) : []).find(region => !region.path) || null;
            const name = surround.water || (own && own.material) || "Water";
            const load = this._surroundLoad || (material => R.defaultMaterialLoader(material));
            const material = R.waterMaterial(this.materialTexture(name, load), own || {});
            const mesh = lay(new THREE.Mesh(sheet, material), this.piecesGroup(), 6);
            mesh.userData.rrSurroundOwn = true;
            this._surroundWater = mesh;
        }
        return true;
    };

    /** Show or hide the surroundings without building them again. */
    R.MapScene.prototype.setSurroundVisible = function(visible) {
        R.SURROUND_VISIBLE = !!visible;
        for (const mesh of this._surroundMeshes || []) if (mesh !== this._surroundHaze) mesh.visible = !!visible;
    };

    //-------------------------------------------------------------------------
    // Hooks into the scene's own steps

    const wrap = (name, after) => {
        const original = R.MapScene.prototype[name];
        if (typeof original !== "function" || original.__rrSurround) return;
        const wrapped = function() {
            const result = original.apply(this, arguments);
            try { after.apply(this, arguments); } catch (error) { if (typeof console !== "undefined") console.warn("Surround:", error); }
            return result;
        };
        // What earlier extensions marked on it stays readable through this one.
        Object.assign(wrapped, original);
        wrapped.__rrSurround = true;
        R.MapScene.prototype[name] = wrapped;
    };
    // Laid with the map once its water is (a lake at the border is banked); again when the water is laid again.
    wrap("addWater", function(mapData, load) { this._surroundMap = mapData; this._surroundLoad = load; this.followUp(() => this.addSurround(mapData)); });
    // The floor's image arrived after the map was built: the land past it can be laid now.
    wrap("addRoomPiece", function(piece) {
        if (piece === "floor" && this._surroundMap && !(this._surroundMeshes && this._surroundMeshes.length)) this.addSurround(this._surroundMap);
    });
    // The ground moved at the border: the land past it follows.
    wrap("updateTerrain", function(mapData, region) {
        if (!mapData || !this._surroundMap) return;
        const W = mapData.width, H = mapData.height;
        if (!region || region.x0 <= 1 || region.z0 <= 1 || region.x1 >= W - 1 || region.z1 >= H - 1) { this._surroundMap = mapData; this.addSurround(mapData); }
    });
    // Each frame: the far land takes the sky's colour at this time of day; an ocean's waves run.
    wrap("updateSky", function(camera, frame) {
        const haze = this._surroundHaze;
        if (haze) {
            const horizon = this.surroundHorizon();
            haze.visible = !!horizon && R.SURROUND_VISIBLE !== false;
            if (horizon) {
                const sky = R.daylight ? R.daylight().skyLinear : null;
                haze.material.color.setRGB(horizon.r * (sky ? sky[0] : 1), horizon.g * (sky ? sky[1] : 1), horizon.b * (sky ? sky[2] : 1));
            }
        }
        if (this._surroundWater && Number.isFinite(frame) && !(this._waterMeshes && this._waterMeshes.length) && R.waterUniforms) {
            R.waterUniforms().rrWaveTime.value = frame / 60;
            const texture = this._surroundWater.material.map;
            if (texture) { texture.offset.x = (frame * 0.0015) % 1; texture.offset.y = (frame * 0.0009) % 1; }
        }
    });
    const clear = R.MapScene.prototype.clear;
    if (typeof clear === "function" && !clear.__rrSurround) {
        R.MapScene.prototype.clear = function() {
            R.MapScene.prototype.removeSurround.call(this);
            this._surroundMap = null;
            this._surroundHorizon = null;
            return clear.apply(this, arguments);
        };
        Object.assign(R.MapScene.prototype.clear, clear);
        R.MapScene.prototype.clear.__rrSurround = true;
    }

    //-------------------------------------------------------------------------
    // Neighbors: the map past a border, shown beside this one and entered without a break

    const N = R.Neighbors = {
        /** Off: a neighbor is entered with a fade, and its side shows the style chosen for it. */
        enabled: true,
        /** How many maps out from the one played stand built: its neighbors, and theirs. */
        DEPTH: 2,
        /**
         * Tiles from a border within which the maps one further out past it are built too (and past which, with
         * `AHEAD_KEEP` more, they are let go): by the time the border is crossed everything that will then stand
         * already does, so nothing is built and nothing on the horizon changes in the crossing itself.
         */
        AHEAD: 48,
        AHEAD_KEEP: 24,
        /** Frames between two parts of a world built while the game plays (a part is one long frame). */
        PACE: 5,
        /** Faster cadence while riding a vehicle or finishing a direct neighbor so high-speed travel never outruns streaming. */
        FAST_PACE: 3,
        /** Worlds standing beside the map at once, the nearest first. */
        MAX: 8,
        /** Maps kept read at once. */
        KEEP: 16,
        /** Milliseconds a frame of building worlds while the screen fades in from a transfer (capped to keep fade-in smooth). */
        BURST_MS: 16,
        /** Milliseconds of a world's pieces laid in one part (a chunk at least). */
        BUDGET_MS: 1.5,
        /** Frames a neighbor's placed models are given to arrive and be stood in their places. */
        SETTLE: 240,
        /**
         * Tiles from the side it shares with the map played within which a neighbor's events that stand as models
         * (a parked vehicle, a guard at the gate) are stood before the border is crossed: the map entered takes
         * them over by number, so nothing pops in and nothing is built in the crossing.
         */
        EVENTS_AHEAD: 48,
        /**
         * Updates back at most that the map left's last picture of the world may have been drawn for the crossing
         * frame to show it again rather than draw (Spriteset_Map.reactor3DKeepsLastPicture): the scene change takes
         * an update with no game in it, and a slow machine draws the world on its last update of a frame only. 0: drawn.
         */
        KEEP_PICTURE: 4,
        records: new Map(),
        /** The border crossing under way: `{ from, to, side, offset }`, from the step over the border until the map past it has started. */
        crossing: null,
        /** The map the crossing under way leaves, as the game held it (`begin`), until the map entered takes its world (`adopt`). */
        leftMap: null,
        /** The 3D state of the map being played (the spriteset's), as last updated. */
        live: null,
        stats: { read: 0, built: 0, adopted: 0, crossed: 0, faded: 0, buildMs: 0 }
    };
    N.OPPOSITE = { north: "south", east: "west", south: "north", west: "east" };

    /**
     * For each corner a neighbor is named past (corner k lies between side k and the next), the raised style the
     * line out from it climbs: when this map and the neighbor both raise the edge that runs on past the corner
     * (cliffs, mountains), cliffs if both are cliffs, else mountains (the same answer from either map); else null.
     * A neighbor not read yet is waited for (`_surroundSeamWait`): its land is laid again once it is (N.seamsKnown).
     */
    R.surroundSeamStyles = function(scene, surround) {
        const raised = style => style === "cliffs" || style === "mountains";
        const out = [null, null, null, null], wait = [];
        for (let k = 0; k < 4; k++) {
            const a = R.SURROUND_SIDES[k], b = R.SURROUND_SIDES[(k + 1) % 4];
            const na = surround.neighbors && surround.neighbors[a], nb = surround.neighbors && surround.neighbors[b];
            if (!!na === !!nb) continue;
            const edge = na ? (k + 1) % 4 : k, entry = na || nb, mine = R.surroundStyleOf(surround, edge);
            if (!raised(mine)) continue;
            const theirs = N.edgeStyleOf(entry.map, edge);
            if (theirs === undefined) { wait.push(entry.map); continue; }
            if (raised(theirs)) out[k] = theirs === mine ? mine : "mountains";
        }
        if (scene) scene._surroundSeamWait = wait.length ? wait : null;
        return out;
    };

    /** A map's style past one side (an index into SURROUND_SIDES), from what is read of it; undefined while it is not. */
    N.edgeStyleOf = function(mapId, side) {
        let map = null;
        const record = N.records.get(mapId);
        if (record && record.state === "ready" && record.map) map = record.map;
        else if (root.$gameMap && typeof root.$gameMap.mapId === "function" && root.$gameMap.mapId() === mapId && N.live && N.live.scene) map = N.live.scene._surroundMap || null;
        if (!map) return undefined;
        const surround = R.surroundOf(map);
        return surround ? R.surroundStyleOf(surround, side) : "none";
    };

    /** A map has been read: the lands that waited on its edges (R.surroundSeamStyles) are laid again. */
    N.seamsKnown = function(mapId) {
        const live = N.live && N.live.scene;
        if (!live) return;
        const again = (scene, map, globals) => {
            if (!scene || !scene._scene || !scene._surroundSeamWait || !scene._surroundSeamWait.includes(mapId) || !scene._surroundMap) return;
            try { N.within(map || scene._surroundMap, globals || null, () => scene.addSurround(scene._surroundMap)); } catch (error) { /* keeps the land it had */ }
        };
        again(live, null, null);
        for (const body of Object.values(live._neighborBodies || {})) if (body && body.scene) again(body.scene, body.record && body.record.map, body.scene._neighborGlobals);
    };
    const ZERO = { x: 0, z: 0 };

    /** Where a neighbor's first tile lies, in this map's tiles. */
    N.offsetOf = function(mapData, side, entry, width, height) {
        const shift = (entry && entry.shift) || 0;
        if (side === "north") return { x: shift, z: -height };
        if (side === "south") return { x: shift, z: mapData.height };
        if (side === "west") return { x: -width, z: shift };
        return { x: mapData.width, z: shift };
    };

    /**
     * The part of a side `length` tiles long that a neighbor `extent` tiles long, starting at `start`, stands
     * on: true for all of it, `{ from, to }` for a part, null when it stands beside none of it.
     */
    N.covered = function(length, start, extent) {
        const from = Math.max(0, start), to = Math.min(length, start + extent);
        if (!(to > from)) return null;
        return from <= 0 && to >= length ? true : { from, to };
    };

    /** How many tiles a place is from a side of its map. */
    N.sideDistance = function(mapData, x, y, side) {
        return side === "north" ? y : side === "south" ? mapData.height - 1 - y : side === "west" ? x : mapData.width - 1 - x;
    };

    const globalsOf = () => ({ surface: R._surface, facade: R._facade, eventProps: R._eventProps, tilt: R.BILLBOARD_TILT, doorStates: R._doorStates, doorScene: R._doorScene });
    const setGlobals = g => { R._surface = g.surface; R._facade = g.facade; R._eventProps = g.eventProps; R.BILLBOARD_TILT = g.tilt; R._doorStates = g.doorStates; R._doorScene = g.doorScene; };

    /**
     * Run `fn` with a neighbor's map as the map everything reads (its events, its surface), then put this map's back.
     * (A view with no game behind it, the editor's, has no such map: only what the last scene built left is swapped.)
     */
    N.within = function(mapData, globals, fn) {
        const game = typeof root.$dataMap !== "undefined", was = root.$dataMap, mine = globalsOf();
        if (game) root.$dataMap = mapData;
        if (globals) setGlobals(globals);
        try { return fn(); } finally { if (game) root.$dataMap = was; setGlobals(mine); }
    };

    N.read = function(file) {
        return new Promise(resolve => {
            if (typeof XMLHttpRequest === "undefined") { resolve(null); return; }
            const xhr = new XMLHttpRequest();
            xhr.open("GET", "data/" + file);
            xhr.overrideMimeType("application/json");
            xhr.onload = () => resolve(xhr.status < 400 ? xhr.responseText : null);
            xhr.onerror = () => resolve(null);
            xhr.send();
        });
    };

    /** Off-thread JSON.parse worker for multi-MB neighbor map & sidecar files (eliminates 50-140ms main-thread stalls!). */
    N._jsonWorker = null;
    N._jsonNextId = 0;
    N._jsonPending = null;
    N.parseJsonPairAsync = function(mapText, sidecarText) {
        const fallback = () => {
            const parse = text => (root.RRJson && root.RRJson.parse ? root.RRJson.parse(text) : JSON.parse(text));
            const map = parse(mapText);
            let sidecar = null;
            if (sidecarText) { try { sidecar = parse(sidecarText); } catch (e) {} }
            return Promise.resolve({ map, sidecar });
        };
        if (typeof Worker === "undefined" || typeof Blob === "undefined" || typeof URL === "undefined" || !URL.createObjectURL) {
            return fallback();
        }
        // Only offload large maps (>64 KB) where main-thread JSON.parse would noticeably hitch frame pacing
        if (((mapText ? mapText.length : 0) + (sidecarText ? sidecarText.length : 0)) < 65536) {
            return fallback();
        }
        try {
            if (!N._jsonWorker) {
                const src = `self.onmessage=function(e){var d=e.data,id=d.id;try{var m=JSON.parse(d.m.charCodeAt(0)===0xFEFF?d.m.slice(1):d.m);var s=null;if(d.s){try{s=JSON.parse(d.s.charCodeAt(0)===0xFEFF?d.s.slice(1):d.s);}catch(_){}}self.postMessage({id:id,m:m,s:s});}catch(err){self.postMessage({id:id,err:String(err)});}};`;
                const blob = new Blob([src], { type: "application/javascript" });
                const url = URL.createObjectURL(blob);
                N._jsonWorker = new Worker(url);
                N._jsonPending = new Map();
                N._jsonWorker.onmessage = ev => {
                    const d = ev.data;
                    const h = N._jsonPending.get(d.id);
                    if (!h) return;
                    N._jsonPending.delete(d.id);
                    if (d.err) h.rej(new Error(d.err));
                    else h.res({ map: d.m, sidecar: d.s });
                };
                N._jsonWorker.onerror = () => {
                    try { N._jsonWorker.terminate(); } catch (_) {}
                    N._jsonWorker = null;
                    if (N._jsonPending) {
                        for (const h of N._jsonPending.values()) h.rej(new Error("worker error"));
                        N._jsonPending.clear();
                    }
                };
            }
            const id = ++N._jsonNextId;
            return new Promise((res, rej) => {
                N._jsonPending.set(id, { res, rej });
                N._jsonWorker.postMessage({ id, m: mapText, s: sidecarText || null });
            }).catch(() => fallback());
        } catch (e) {
            return fallback();
        }
    };

    /** Finalize a parsed map + sidecar pair on the main thread (metadata + placed props). */
    N._finishMap = function(map, sidecar) {
        if (sidecar) map.reactor3d = sidecar;
        const D = root.DataManager;
        if (D && D.extractMetadata) { D.extractMetadata(map); D.extractArrayMetadata(map.events); }
        if (map.reactor3d && R.installProps) R.installProps(map);
        return map;
    };

    /** A map as the game holds it, from what was read: its sidecar on it, its notes read, its placed models among its events. */
    N.make = function(record) {
        const parse = text => (root.RRJson && root.RRJson.parse ? root.RRJson.parse(text) : JSON.parse(text));
        const map = parse(record.text[0]);
        let sidecar = null;
        if (record.text[1]) { try { sidecar = parse(record.text[1]); } catch (error) { /* a map with no 3D notes */ } }
        return N._finishMap(map, sidecar);
    };

    /** A map past a border, read in the background: `{ state: "loading" | "ready" | "failed", map, copy }`. `map` is what its world is built from; `copy` is the one the game is handed when it enters. */
    N.request = function(mapId) {
        let record = N.records.get(mapId);
        if (record) { record.used = ++N._clock; return record; }
        record = { mapId, state: "loading", text: null, map: null, copy: null, used: ++N._clock };
        N.records.set(mapId, record);
        const stem = "Map" + String(mapId).padStart(3, "0");
        Promise.all([N.read(stem + ".json"), N.read(stem + (R.SIDECAR_SUFFIX || ".r3d.json"))]).then(texts => {
            if (!texts[0]) { record.state = "failed"; return; }
            record.text = texts;
            N.parseJsonPairAsync(texts[0], texts[1]).then(parsed => {
                try {
                    record.map = N._finishMap(parsed.map, parsed.sidecar);
                    // (The copy the game enters by is made on a later frame: N.update.)
                    record.state = "ready";
                    N.stats.read++;
                    N.seamsKnown(mapId);
                } catch (error) {
                    record.state = "failed";
                    if (typeof console !== "undefined") console.warn("Reactor3D: the neighboring map " + mapId + " could not be read.", error);
                }
            }, error => {
                record.state = "failed";
                if (typeof console !== "undefined") console.warn("Reactor3D: the neighboring map " + mapId + " could not be read.", error);
            });
        });
        // The longest unused go, past what is kept.
        if (N.records.size > N.KEEP) {
            const old = Array.from(N.records.values()).filter(r => r !== record).sort((p, q) => p.used - q.used)[0];
            if (old) N.records.delete(old.mapId);
        }
        return record;
    };
    N._clock = 0;

    /**
     * The map just left over a border, as a map past a border: its world stands built from `map`, the map the game
     * held, so nothing is read, parsed or indexed again in the frames after the crossing (Map005 behind the party
     * was 45 ms on one frame). Only the files are read in the background, for the copy the game is handed if the
     * party turns back (N.take).
     */
    N.played = function(mapId, map) {
        if (!map || !(mapId > 0)) return null;
        const record = { mapId, state: "ready", text: null, map, copy: null, used: ++N._clock, measure: "done" };
        N.records.set(mapId, record);
        const stem = "Map" + String(mapId).padStart(3, "0");
        Promise.all([N.read(stem + ".json"), N.read(stem + (R.SIDECAR_SUFFIX || ".r3d.json"))]).then(texts => { if (texts[0]) record.text = texts; });
        return record;
    };

    /** The map the game is handed as it crosses into `mapId`: read already, or null (then it is loaded as any map is). */
    N.take = function(mapId) {
        const cross = N.crossing, record = N.records.get(mapId);
        if (!cross || cross.to !== mapId || !record || record.state !== "ready") return null;
        const map = record.copy || (record.text ? N.make(record) : null);
        record.copy = null;
        // Its cells are the world's that stands built from the same files: indexed once (the camera asks in the crossing frame).
        if (map && R.sharePieceIndex) R.sharePieceIndex(record.map, map);
        // And its doors are that world's doors: as they stand, when the scene is made again (the menu, a battle).
        if (map && R.shareDoorStates) R.shareDoorStates(record.map, map);
        return map;
    };

    /** Whether the border on `side` can be crossed without a break now: the map past it stands built and is read. */
    N.ready = function(side) {
        if (R.LEVEL_SIDES.indexOf(side) >= 0) return !!(R.Levels && R.Levels.ready(side));
        const live = N.live, body = live && live.scene && live.scene._neighborBodies ? live.scene._neighborBodies[side] : null;
        const record = body ? N.records.get(body.mapId) : null;
        return !!(N.enabled && body && !body.stage && record && record.state === "ready" && (record.copy || record.text));
    };

    /** Whether worlds stand beside the map played: their models, and the entered map's after a crossing, join a few a frame (Reactor3D.ModelJoins). */
    N.streaming = function() {
        const bodies = N.enabled && N.live && N.live.scene ? N.live.scene._neighborBodies : null;
        if (bodies) for (const side in bodies) return true;
        return false;
    };

    /** Whether the world of the map past `side` stands built beside this one (a vehicle rides over that border). */
    N.stands = function(side) {
        const live = N.live;
        return !!(N.enabled && live && live.scene && live.scene._neighborBodies && live.scene._neighborBodies[side]);
    };

    /** The step over a border begins: `exit` is Reactor3D.neighborExit's. True when it will be crossed without a break. */
    N.begin = function(exit, fromMapId) {
        N.crossing = null;
        N.leftMap = null;
        if (!N.ready(exit.side)) { N.stats.faded++; return false; }
        // Down or up through an opening: the world under (or over) is entered as one past a border is. `offset.y`
        // is how far up that map's ground lies from this one's.
        if (R.LEVEL_SIDES.indexOf(exit.side) >= 0) {
            const level = R.Levels.bodies[exit.side];
            N.crossing = { from: fromMapId, to: exit.mapId, side: exit.side, level: true, offset: { x: level.offset.x, y: level.rise, z: level.offset.z } };
            N.leftMap = root.$dataMap || null;
            N.noteRide();
            return true;
        }
        const body = N.live.scene._neighborBodies[exit.side];
        N.crossing = { from: fromMapId, to: exit.mapId, side: exit.side, offset: { x: body.offset.x, z: body.offset.z } };
        // The map left, as the game held it: what the world it leaves behind past the border is lit by.
        N.leftMap = root.$dataMap || null;
        N.noteRide();
        return true;
    };

    /** What is ridden into the crossing, over a border or through an opening: carried into the map entered (`carryRide`). */
    N.noteRide = function() {
        // What the leader rides goes with it, model and all (the event it is on the map entered has another number).
        const ride = root.$gamePlayer && root.$gamePlayer._rrRide;
        if (ride && ride.id) N.crossing.ride = "e" + ride.id;
        // And what the followers ride behind it (ReactorVehicles.Convoy): each by the name it keeps on every map.
        const V = root.ReactorVehicles;
        if (ride && V && V.Convoy && V.Convoy.riders) N.crossing.convoy = V.Convoy.riders().map(rider => ["e" + rider.event._eventId, V.idOf(rider.event)]);
    };

    /** The ride and the convoy of a crossing as they are named on the map entered: `[ride now, convoy pairs]`. */
    N.rideNow = function(cross) {
        const riding = root.$gamePlayer && root.$gamePlayer._rrRide;
        const V = root.ReactorVehicles, vehicles = V && V.list && cross.convoy ? V.list() : [];
        const convoy = (cross.convoy || []).map(pair => { const now = vehicles.find(event => V.idOf(event) === pair[1]); return [pair[0], now ? "e" + now._eventId : null]; });
        return [riding && riding.id ? "e" + riding.id : null, convoy];
    };

    /** The map crossed into has started (or the crossing was given up). */
    N.end = function() {
        if (N.crossing) { N.stats.crossed++; N.last = { from: N.crossing.from, to: N.crossing.to }; }
        N.crossing = null;
    };
    /** The border last crossed without a break, `{ from, to }`, until whoever goes on across it (a ride's view) has taken note. */
    N.last = null;

    //-------------------------------------------------------------------------
    // A neighbor's world in this map's scene

    const tilesetBitmaps = map => {
        const tileset = root.$dataTilesets && root.$dataTilesets[map.tilesetId];
        if (!tileset || !root.ImageManager) return [];
        return tileset.tilesetNames.map(name => root.ImageManager.loadTileset(name));
    };

    /**
     * Stand a built scene in another at an offset: the scene itself goes under one group there, so whatever
     * it lays later (plants as the eye nears, models as they load) stands there too.
     */
    N.attach = function(main, side, scene, mapId, offset, record, base) {
        const group = new THREE.Group();
        group.name = "neighbor:" + side;
        group.position.set(offset.x, 0, offset.z);
        const nMap = record && record.map;
        if (nMap && nMap.width > 0 && nMap.height > 0) group.userData.rrNeighborBounds = { w: nMap.width, h: nMap.height };
        // (A scene that was a map's own had its place in the world held still by the viewport: under a group it follows the group.)
        scene._scene.matrixWorldAutoUpdate = true;
        group.add(scene._scene);
        main._scene.add(group);
        group.updateMatrixWorld(true);
        if (R.StaticPropCells && R.StaticPropCells.syncWorld) R.StaticPropCells.syncWorld(scene._scene);
        const bodies = main._neighborBodies || (main._neighborBodies = {});
        // `offset` is from the scene it stands in; `at` from the map being played (`base`: where `main` itself stands).
        const at = { x: (base ? base.x : 0) + offset.x, z: (base ? base.z : 0) + offset.z };
        const body = bodies[side] = { mapId, side, scene, group, offset: { x: offset.x, z: offset.z }, at, record: record || null, props: null, ahead: null, settle: N.SETTLE, stage: 0, masks: 0 };
        // The scene a world stands in works every place in it out again each frame. A world stilled (N.still) is
        // left out of that: only when it has been stood somewhere else (N.reseat) is it worked out, once.
        const updateMatrixWorld = group.updateMatrixWorld;
        group.updateMatrixWorld = function(force) {
            if (body.stilled) { force = !!body.reseated; body.reseated = false; }
            return updateMatrixWorld.call(this, force);
        };
        if (scene._groundFrame) scene._groundFrame.shift.set(at.x, 0, at.z);
        if (scene._sky) scene._sky.visible = false;
        N.reseat(scene, at);
        return bodies[side];
    };

    /** Every world standing in `scene`, and in those, is told where it stands from the map being played (`base`: where `scene` does). */
    N.reseat = function(scene, base) {
        const bodies = scene._neighborBodies;
        if (!bodies) return;
        for (const side of Object.keys(bodies)) {
            const body = bodies[side];
            body.at = { x: base.x + body.offset.x, z: base.z + body.offset.z };
            body.reseated = true;
            if (body.group) {
                // Three.js r188 updateWorldMatrix skips updating matrixWorld when matrixWorldAutoUpdate === false
                // (set by N.still on stilled neighbor groups!). Temporarily enable it with force=true so 2-hop
                // neighbors (e.g. Map 9 moving from -240 -> -120) always publish their new world transform!
                const wasAuto = body.group.matrixWorldAutoUpdate;
                body.group.matrixWorldAutoUpdate = true;
                body.group.updateWorldMatrix(true, true, true);
                body.group.matrixWorldAutoUpdate = wasAuto;
            }
            if (body.scene && body.scene._scene && R.StaticPropCells && R.StaticPropCells.syncWorld) {
                R.StaticPropCells.syncWorld(body.scene._scene);
            }
            if (body.scene._groundFrame) body.scene._groundFrame.shift.set(body.at.x, 0, body.at.z);
            if (body.scene._sky) body.scene._sky.visible = false;
            N.reseat(body.scene, body.at);
        }
    };

    /** Take a neighbor's world out of the scene it stands in: its scene is its own again. */
    N.detach = function(main, side) {
        const bodies = main._neighborBodies || {}, body = bodies[side];
        if (!body) return null;
        delete bodies[side];
        N.still(body, false);
        body.scene._neighborAt = null;
        body.group.remove(body.scene._scene);
        if (body.scene._groundFrame) body.scene._groundFrame.shift.set(0, 0, 0);
        if (body.group.parent) body.group.parent.remove(body.group);
        body.scene._scene.matrixWorldAutoUpdate = true;
        body.scene._scene.updateWorldMatrix(true, true, true);
        if (R.StaticPropCells && R.StaticPropCells.syncWorld) R.StaticPropCells.syncWorld(body.scene._scene);
        N.reseat(body.scene, ZERO);
        return body;
    };

    /** The land past a side is laid again: without it where a neighbor's world stands (`on`: N.covered's), with it where one has gone. */
    N.relay = function(scene, side, on) {
        const none = Object.assign({}, scene._surroundNone);
        if (on) none[side] = on; else delete none[side];
        scene._surroundNone = Object.keys(none).length ? none : null;
        if (scene._surroundMap && scene.addSurround) scene.addSurround(scene._surroundMap);
    };

    /**
     * Each map keeps its own land along the part of a shared side the other does not reach: the part of this
     * map's side the neighbor stands on (`mine`) and the part of the neighbor's facing side this map stands on
     * (`theirs`), each N.covered's.
     */
    N.shared = function(mapData, map, side, offset) {
        const wide = side === "north" || side === "south";
        return {
            mine: N.covered(wide ? mapData.width : mapData.height, wide ? offset.x : offset.z, wide ? map.width : map.height),
            theirs: N.covered(wide ? map.width : map.height, wide ? -offset.x : -offset.z, wide ? mapData.width : mapData.height)
        };
    };

    /** Where a world's own land is not laid: along each side a neighbor's world stands on; null with none standing. */
    N.noneOf = function(scene, mapData) {
        const bodies = scene._neighborBodies, none = {};
        for (const side in bodies || {}) {
            const body = bodies[side], map = (body.record && body.record.map) || body.mapData;
            const mine = map && mapData ? N.shared(mapData, map, side, body.offset).mine : null;
            if (mine) none[side] = mine;
        }
        return Object.keys(none).length ? none : null;
    };

    /**
     * Build the world of the map past `side` beside this one. `host` is a view with no game behind it (the
     * editor's): the neighbor's tileset `flags` and the scene `settings` that view builds its own maps with
     * (its image loaders, the tile size). `parent` is the world `main` is, when `main` is itself a neighbor's
     * (`mapData` is then that neighbor's map): the world built stands two maps out.
     */
    N.addBody = function(main, mapData, side, entry, record, bitmaps, host, parent) {
        const map = record.map, offset = N.offsetOf(mapData, side, entry, map.width, map.height);
        const from = parent ? parent.at : ZERO, at = { x: from.x + offset.x, z: from.z + offset.z };
        const started = typeof performance !== "undefined" ? performance.now() : 0;
        const tileset = host ? null : root.$dataTilesets && root.$dataTilesets[map.tilesetId];
        const flags = (host ? host.flags : tileset && tileset.flags) || undefined;
        let scene = null;
        // Its hills past its own borders are the same hills this map's are: one world, one place for each map in it.
        const base = main._surroundOrigin || { x: 0, z: 0 };
        const { mine, theirs } = N.shared(mapData, map, side, offset);
        try {
            // The floor now; its pieces, then its water with the land and the plants, on the frames after (N.stage).
            scene = N.inBody(map, at, null, () => {
                const made = new R.MapScene(map, bitmaps, Object.assign({}, host && host.settings, { body: true, staged: true, deferTiles: true, tilesetId: map.tilesetId, flags,
                    surroundNone: theirs ? { [N.OPPOSITE[side]]: theirs } : null, surroundOrigin: { x: base.x + offset.x, z: base.z + offset.z } }));
                made._neighborGlobals = globalsOf();
                return made;
            });
        } catch (error) {
            if (typeof console !== "undefined") console.warn("Reactor3D: the neighboring map " + record.mapId + " could not be built.", error);
            record.state = "failed";
            scene = null;
        }
        if (!scene) return null;
        const body = N.attach(main, side, scene, record.mapId, offset, record, from);
        body.stage = 1;
        if (host && host.settings && host.settings.loadMaterial) body.load = host.settings.loadMaterial;
        if (!host && root.Graphics && root.Graphics.frameCount > 0) body._pendingRelay = { main, side, mine };
        else N.relay(main, side, mine);
        N.stats.built++;
        if (started) {
            const elapsed = performance.now() - started;
            N.stats.buildMs = Math.round(elapsed * 10) / 10;
            if (!N._dark && R.FrameBudget) R.FrameBudget.spend("neighbors", elapsed);
        }
        return body;
    };

    /**
     * Run `fn` as a neighbor's world is worked on: its map is the map everything reads, and the player is
     * where it stands in that map's own tiles (what is near it is laid first, the rest as it comes near).
     */
    N.inBody = function(map, offset, globals, fn) {
        const player = root.$gamePlayer;
        let stand = null;
        if (player && typeof player === "object") {
            stand = Object.create(player);
            stand._x = player._x - offset.x; stand._y = player._y - offset.z;
            stand._realX = player._realX - offset.x; stand._realY = player._realY - offset.z;
        }
        if (stand) root.$gamePlayer = stand;
        try { return N.within(map, globals, fn); } finally { if (stand) root.$gamePlayer = player; }
    };

    /**
     * The next part of a neighbor's world still to lay: its pieces, a few chunks a part (`BUDGET_MS`), then
     * its water (the land and the plants follow the water).
     */
    N.stage = function(body) {
        const map = body.record && body.record.map, scene = body.scene;
        const clock = typeof performance !== "undefined" ? performance : Date;
        const FB = R.FrameBudget;
        const live = !(R.ShaderWarmup && R.ShaderWarmup.unseenUntil > clock.now());
        if (live && FB && !FB.canRun("neighbors", 0.5)) return;
        const stageStart = clock.now();
        const doneBudget = () => {
            if (body && body.group) body.group.__rrGroupDirty = true;
            if (live && FB) FB.spend("neighbors", clock.now() - stageStart);
        };
        if (body._pendingRelay) {
            const r = body._pendingRelay;
            body._pendingRelay = null;
            if (r.main && r.main._scene) N.relay(r.main, r.side, r.mine);
            doneBudget();
            return;
        }
        if (!map || !scene._scene) { body.stage = 0; return; }
        const load = body.load || (name => R.defaultMaterialLoader(name));
        // Remaining terrain floor chunks (time-sliced so 512x512 opening/neighbor worlds stage 8-10x faster without spiking live frames).
        if (scene._deferredRoom) {
            const isOpeningBody = !!(body && body.group && body.group.name && body.group.name.indexOf("opening-world:") === 0);
            const roomBudget = live ? (isOpeningBody ? 4.0 : 2.5) : 12.0;
            const maxSteps = isOpeningBody ? 24 : 12;
            try {
                N.inBody(map, body.at || body.offset, scene._neighborGlobals, () => {
                    let steps = 0;
                    while (scene._deferredRoom && steps < maxSteps) {
                        scene._deferredRoom();
                        steps++;
                        if ((clock.now() - stageStart) >= roomBudget) break;
                    }
                    scene._neighborGlobals = globalsOf();
                });
            } catch (error) {
                scene._deferredRoom = null;
                if (typeof console !== "undefined") console.warn("Reactor3D: the ground of the neighboring map " + body.mapId + " could not be laid.", error);
            }
            doneBudget();
            return;
        }
        // Its tiles first, a step a part: the build, then its meshes (MapScene `deferTiles`).
        if (scene._deferredTiles) {
            try {
                N.inBody(map, body.at || body.offset, scene._neighborGlobals, () => { scene._deferredTiles(); scene._neighborGlobals = globalsOf(); });
            } catch (error) {
                scene._deferredTiles = null;
                if (typeof console !== "undefined") console.warn("Reactor3D: the tiles of the neighboring map " + body.mapId + " could not be laid.", error);
            }
            doneBudget();
            return;
        }
        const stageBudget = live && FB ? FB.budgetFor("neighbors", N.BUDGET_MS) : N.BUDGET_MS;
        const stage = body.stage;
        if (stage === 1 && R.stepPieceIndex && map.reactor3d && Array.isArray(map.reactor3d.pieces) && map.reactor3d.pieces.length > 500) {
            const hadIndex = !!(R._pieceIndexMemo && R._pieceIndexMemo.has(map.reactor3d.pieces));
            try {
                let ready = false;
                N.inBody(map, body.at || body.offset, scene._neighborGlobals, () => {
                    ready = R.stepPieceIndex(map, stageBudget);
                    scene._neighborGlobals = globalsOf();
                });
                // Always yield after indexing work so addPieces runs on the next stage frame instead of stacking.
                if (!ready || !hadIndex) { doneBudget(); return; }
            } catch (error) { /* fall through to addPieces */ }
        }
        // (A part that fails is not tried again: the next one is laid.)
        body.stage = stage === 1 ? 2 : stage === 2 ? 3 : 0;
        try {
            N.inBody(map, body.at || body.offset, scene._neighborGlobals, () => {
                if (stage === 1) scene.addPieces(map, load, true);
                else if (stage === 2) { if (!scene.layQueuedPieces(stageBudget)) body.stage = 2; }
                else if (scene._waterQueue && typeof scene.layQueuedWater === "function") {
                    if (!scene.layQueuedWater(stageBudget) || (scene._followUps && scene._followUps.length)) body.stage = 3;
                    else scene._followUps = null;
                } else if (scene._followUps && scene._followUps.length) {
                    const step = scene._followUps.shift();
                    if (step) step();
                    if (scene._followUps && scene._followUps.length) body.stage = 3;
                    else scene._followUps = null;
                } else {
                    const deferFollow = typeof scene.followUp === "function";
                    if (deferFollow && !scene._followUps) scene._followUps = [];
                    scene.addWater(map, load, deferFollow);
                    if (scene._waterQueue || (scene._followUps && scene._followUps.length)) body.stage = 3;
                    else if (deferFollow) scene._followUps = null;
                }
                scene._neighborGlobals = globalsOf();
            });
        } catch (error) {
            scene._waterQueue = null;
            scene._followUps = null;
            if (typeof console !== "undefined") console.warn("Reactor3D: part of the neighboring map " + body.mapId + " could not be laid.", error);
        }
        doneBudget();
    };

    N.removeBody = function(main, side) {
        const held = main._neighborBodies ? main._neighborBodies[side] : null;
        // What stands beside it goes with it.
        if (held && held.scene._neighborBodies) for (const far of Object.keys(held.scene._neighborBodies)) N.removeBody(held.scene, far);
        const body = N.detach(main, side);
        if (!body) return;
        try { body.scene.destroy(); } catch (error) { /* a renderer already gone */ }
        if (main._scene) {
            if (!N._dark && root.Graphics && root.Graphics.frameCount > 0) {
                const list = main._pendingUnrelays || (main._pendingUnrelays = []);
                if (list.indexOf(side) < 0) list.push(side);
            } else {
                N.relay(main, side, false);
            }
        }
    };

    /**
     * A neighbor's world that stands built is stood where `entry` now puts it (the editor: its shift along the
     * border was changed), with nothing built again: only the land of both maps past the shared side is laid
     * again, this map's from `mapData`. False when no world stands on that side.
     */
    N.place = function(main, mapData, side, entry) {
        const body = main._neighborBodies ? main._neighborBodies[side] : null, map = body && body.record ? body.record.map : null;
        if (!map || !body.scene._scene) return false;
        const scene = body.scene, offset = N.offsetOf(mapData, side, entry, map.width, map.height);
        const { mine, theirs } = N.shared(mapData, map, side, offset), base = main._surroundOrigin || { x: 0, z: 0 };
        body.offset = { x: offset.x, z: offset.z };
        body.at = { x: offset.x, z: offset.z };
        body.group.position.set(offset.x, 0, offset.z);
        if (map && map.width > 0 && map.height > 0) body.group.userData.rrNeighborBounds = { w: map.width, h: map.height };
        body.group.updateMatrixWorld(true);
        if (R.StaticPropCells && R.StaticPropCells.syncWorld) R.StaticPropCells.syncWorld(scene._scene);
        N.reseat(scene, body.at);
        scene._surroundOrigin = { x: base.x + offset.x, z: base.z + offset.z };
        if (scene._groundFrame) { scene._groundFrame.shift.set(offset.x, 0, offset.z); scene._groundFrame.place.set(scene._surroundOrigin.x, 0, scene._surroundOrigin.z); }
        scene._surroundNone = theirs ? { [N.OPPOSITE[side]]: theirs } : null;
        if (scene._surroundMap && scene.addSurround) scene.addSurround(scene._surroundMap);
        const none = Object.assign({}, main._surroundNone);
        if (mine) none[side] = mine; else delete none[side];
        main._surroundNone = Object.keys(none).length ? none : null;
        if (main.addSurround) main.addSurround(mapData);
        // What it casts was drawn into the shadow maps where it stood.
        if (R.Shadows && R.Shadows.invalidate) R.Shadows.invalidate();
        return true;
    };

    /** A neighbor's placed models (its trees, its rocks as models) stand in their places: asked for until they have all arrived. */
    N.settle = function(body) {
        const map = body.record && body.record.map;
        if (!map || typeof root.Game_Event === "undefined" || !body.scene.syncCharacterModels) { body.settle = 0; return; }
        // Callers (N.keep via N.spend / N.upkeep) already pace N.settle per frame; do NOT reject on N._builtAt === frame
        // (N.spend sets N._builtAt = frame right before calling N.settle, which previously deadlocked settle at 240!).
        const FB = R.FrameBudget;
        const live = !(R.ShaderWarmup && R.ShaderWarmup.unseenUntil > (typeof performance !== "undefined" ? performance.now() : Date.now()));
        if (live && FB && !FB.canRun("neighbors", 0.5)) return;
        const settleStart = typeof performance !== "undefined" ? performance.now() : 0;
        // From space, a map below (its clouds, its trees) is too far down to stand its models: they would hang in the dark
        // over the planet the map in space shows instead.
        const played = root.$dataMap, fromSpace = body.side === "below" && !!(played && played.reactor3d && played.reactor3d.space);
        N.within(map, body.scene._neighborGlobals, () => {
            if (!body.props) {
                body.props = [];
                body._propScan = 0;
            }
            if (body._propScan >= 0 && body._propScan < map.events.length) {
                // Count actual created prop events (not sparse undefined holes below PROP_EVENT_BASE) so a sparse
                // map.events array never burns 50+ seconds scanning empty slots 12 at a time!
                const maxMake = N._dark ? 1e9 : 16;
                let made = 0;
                for (; body._propScan < map.events.length && made < maxMake; body._propScan++) {
                    const event = map.events[body._propScan];
                    if (!event || !(event.id >= R.PROP_EVENT_BASE)) continue;
                    // A map above keeps what hangs past its crossing down (a planet under an orbit) to itself: from beneath it would show under this one.
                    if (body.side === "above" && event.reactorProp && L.pastCrossing(map, event.reactorProp)) continue;
                    if (fromSpace) continue;
                    try { body.props.push(new root.Game_Event(body.mapId, event.id)); made++; } catch (error) { /* a placed model the game cannot stand */ }
                    if (!N._dark && made > 0 && settleStart && (performance.now() - settleStart) >= 3.0) { body._propScan++; break; }
                }
                if (body._propScan < map.events.length) {
                    if (live && FB && settleStart) FB.spend("neighbors", performance.now() - settleStart);
                    return;
                }
                body._propScan = -1;
            }
            if (!body.props.length) { body.settle = 0; return; }
            body.scene._neighborAt = body.at || null;
            body.scene.syncCharacterModels(body.props);
            const held = body.scene._modelInstances;
            // (What was stood ahead of the crossing is said so: the map entered keeps it only where its own event matches.)
            if (held && body.ahead) for (const character of body.ahead) { const holder = held.get(R.modelInstanceKey(character)); if (holder) holder.ahead = true; }
            let waiting = 0;
            if (held) for (const holder of held.values()) if (!holder.object) waiting++;
            // All there: once more to stand them, and that is that.
            body.settle = waiting ? body.settle - 1 : Math.min(body.settle - 1, 2);
            if (live && FB && settleStart) FB.spend("neighbors", performance.now() - settleStart);
        });
    };

    /**
     * The events of the map past a border, beside the map played, that stand as models within `EVENTS_AHEAD` tiles of
     * the side the two maps share, as the game will hold them (its parked vehicles among them, at the numbers its entry
     * gives them). Asked once for a world one map out.
     */
    N.aheadEvents = function(body) {
        const map = body.record && body.record.map;
        if (!map || !Array.isArray(map.events) || typeof root.Game_Event === "undefined" || !R.characterModelSpec || !N.OPPOSITE[body.side]) return [];
        const facing = N.OPPOSITE[body.side], out = [];
        return N.within(map, body.scene._neighborGlobals, () => {
            const V = root.ReactorVehicles;
            if (V && V.addVisitingVehicles && !map._rrVisitorsAdded) { map._rrVisitorsAdded = true; try { V.addVisitingVehicles(body.mapId); } catch (error) { /* no vehicles then */ } }
            for (const event of map.events) {
                if (!event || event.id >= R.PROP_EVENT_BASE || N.sideDistance(map, event.x, event.y, facing) > N.EVENTS_AHEAD) continue;
                let character = null;
                try { character = new root.Game_Event(body.mapId, event.id); } catch (error) { continue; }
                if (character && R.characterModelSpec(character)) {
                    character._rrAhead = true;
                    out.push(character);
                }
            }
            return out;
        });
    };

    /**
     * What each of a neighbor's placed models is bumped into, worked out one a frame while the player is
     * still on the way: nothing is left to work out in the frame the border is crossed.
     */
    N.mask = function(body) {
        const map = body.record && body.record.map;
        if (!map || !body.props || !R.modelCollisionMask || !R.characterModelSpec) { body.masks = -1; return; }
        const frame = root.Graphics ? root.Graphics.frameCount : 0;
        if (body._maskNextAt && frame < body._maskNextAt) return;
        const FB = R.FrameBudget;
        const live = !(R.ShaderWarmup && R.ShaderWarmup.unseenUntil > (typeof performance !== "undefined" ? performance.now() : Date.now()));
        if (live && FB && !FB.canRun("neighborsMask", 0.5)) return;
        const maskBudget = live && FB ? FB.budgetFor("neighborsMask", 2) : 2;
        N.within(map, body.scene._neighborGlobals, () => {
            const started = typeof performance !== "undefined" ? performance.now() : 0;
            while (body.masks >= 0 && body.masks < body.props.length) {
                const prop = body.props[body.masks++];
                try {
                    const spec = R.characterModelSpec(prop);
                    if (spec) {
                        const built = R.modelCollisionMask(spec);
                        if (!built && R._glbCache && R.collisionKeysFor) {
                            const entry = R._glbCache[R.collisionKeysFor(spec).model];
                            if (!entry || !entry.template) (body._maskRetry || (body._maskRetry = [])).push(prop);
                        }
                    }
                } catch (error) { /* a model that cannot be measured */ }
                if (!started || performance.now() - started > maskBudget) {
                    if (live && FB && started) FB.spend("neighborsMask", performance.now() - started);
                    return;
                }
            }
            if (live && FB && started) FB.spend("neighborsMask", performance.now() - started);
            if (body._maskRetry && body._maskRetry.length && (body._maskPasses || 0) < 12) {
                const pending = body._maskRetry;
                body._maskRetry = null;
                body._maskPasses = (body._maskPasses || 0) + 1;
                body._maskNextAt = frame + 15;
                // Re-queue only props whose GLB wasn't ready yet so they warm once decoded.
                body.props = body.props.concat(pending);
                return;
            }
            body._maskRetry = null;
            body.masks = -1;
        });
    };

    /** Whether a map past a border has had its rocks measured on the background meshers (Reactor3D.prepareRockColumns), asked once: its world is built after. */
    N.measured = function(record) {
        if (!record.measure) {
            record.measure = "busy";
            const done = () => { record.measure = "done"; };
            const measuring = R.prepareRockColumns && record.map ? R.prepareRockColumns(record.map) : null;
            if (measuring) measuring.then(done, done); else done();
        }
        return record.measure === "done";
    };

    /** Whether the screen is still opaque black (a map entered by a transfer before fade-in reveals it). Never burst during visible fade-in! */
    N.dark = function() {
        const scene = root.SceneManager && root.SceneManager._scene;
        return !!(scene && scene._fadeDuration > 0 && scene._fadeSign > 0 && (scene._fadeOpacity | 0) >= 250);
    };

    /** Whether the played map is still streaming its own pieces, model joins, shader warmup, fade-in, or heavy initial LOD queue. */
    N.mainBusy = function(scene) {
        if (!scene) return false;
        const pq = scene._pieceQueue;
        if (pq && (pq.active || (pq.chunks && pq.chunks.length > 0) || (pq.rocks && pq.rocks.length > 0))) return true;
        if (scene._waterQueue) return true;
        if (R.ModelJoins && R.ModelJoins.queue && R.ModelJoins.queue.length > 0) return true;
        if (R.DrawBatches && typeof R.DrawBatches.hasMore === "function" && R.DrawBatches.hasMore(scene._scene)) return true;
        if (R.WebGPU && R.WebGPU.Warmup && R.WebGPU.Warmup._busy) return true;
        // When riding/driving/flying a vehicle, never let background fade/shader warmup/LOD starve
        // neighboring-map staging so fast border crossings stay seamless.
        const riding = !!(root.$gamePlayer && (root.$gamePlayer._rrFree || root.$gamePlayer._reactorRiding));
        if (riding) return false;
        const curScene = root.SceneManager && root.SceneManager._scene;
        if (curScene && curScene._fadeDuration > 0) return true;
        if (R.ShaderWarmup && ((R.ShaderWarmup.readsOwed && R.ShaderWarmup.readsOwed()) || R.ShaderWarmup._inFlight > 0 || R.ShaderWarmup.lastHidden > 0)) return true;
        if (R.ShaderWarmup && R.ShaderWarmup._queues && R._viewport && R._viewport._renderer) {
            const q = R.ShaderWarmup._queues.get(R._viewport._renderer);
            if (q && (q.list.length > 0 || (q.bands && q.bands.length > 0))) return true;
        }
        if (R.GeometryDetail && R.GeometryDetail._queue && R.GeometryDetail._queue.length > 4) return true;
        return false;
    };

    /** Whether one more part of a world may be built this frame. */
    N.spend = function(frame, urgent) {
        if (N._dark) return typeof performance === "undefined" || performance.now() - N._burstFrom < N.BURST_MS;
        const riding = !!(root.$gamePlayer && (root.$gamePlayer._rrFree || root.$gamePlayer._reactorRiding));
        const pace = urgent ? (riding ? 2 : N.FAST_PACE) : (riding ? N.FAST_PACE : N.PACE);
        if (frame >= N._builtAt && frame - N._builtAt < pace) return false;
        N._builtAt = frame;
        return true;
    };

    /**
     * A world that stands whole moves nothing: its places in the world are worked out once, not on every
     * frame for every tree in it (`on`). What is laid in it later (plants as the eye nears) finds its own
     * place. Undone when it becomes the map played, where things move again.
     */
    N.still = function(body, on) {
        if (!on) {
            if (body.group) body.group.matrixWorldAutoUpdate = true;
            if (body.stilled) for (const object of body.stilled) object.matrixAutoUpdate = true;
            body.stilled = null;
            return;
        }
        if (body.stilled || !body.group || !body.scene._scene) return;
        const held = [];
        body.group.updateMatrixWorld(true);
        const hold = object => {
            // (A skinned model's bones are moved by its motion; a world standing in this one is its own to still.)
            if (object.isBone || (object !== body.group && typeof object.name === "string" && object.name.indexOf("neighbor:") === 0)) return;
            if (object.matrixAutoUpdate) { object.matrixAutoUpdate = false; held.push(object); }
            for (const child of object.children) hold(child);
        };
        hold(body.group);
        if (!(body.ahead && body.ahead.length)) body.group.matrixWorldAutoUpdate = false;
        body.stilled = held;
    };

    /** The frame's work on a world that stands `depth` maps out: the rest of it laid, its models stood, and, beside the map played, made ready to enter. */
    N.keep = function(body, depth, frame) {
        if (body.scene._sky && body.scene._sky.visible) body.scene._sky.visible = false;
        if (!body.record) { const record = N.request(body.mapId); if (record.state === "ready") body.record = record; }
        // Beside the map played: stand border events (bosses, guards, parked vehicles within EVENTS_AHEAD)
        // as soon as the neighbor's ground is ready — never wait for distant rocks/water/pieces across the
        // entire neighbor map to finish staging, otherwise border NPCs blink in only after crossing!
        if (depth === 1 && !body.ahead && body.record && body.record.state === "ready"
            && (!body.scene || !body.scene._deferredRoom) && N.upkeep(frame)) {
            body.ahead = N.aheadEvents(body);
            if (body.ahead.length) {
                if (body.props) {
                    for (const character of body.ahead) body.props.push(character);
                    body._aheadInProps = true;
                }
                body._aheadSettle = N.SETTLE;
                body.settle = Math.max(body.settle, N.SETTLE);
                if (body.stilled) N.still(body, false);
            }
        }
        // Sync border-ahead events immediately even while distant pieces/water are still staging.
        if (depth === 1 && body.stage && body.ahead && body.ahead.length && (body._aheadSettle | 0) > 0
            && body.record && body.record.map && body.scene && body.scene.syncCharacterModels
            && (!body.scene._deferredRoom) && (N._dark || N.spend(frame, true))) {
            N.within(body.record.map, body.scene._neighborGlobals, () => {
                body.scene._neighborAt = body.at || null;
                body.scene.syncCharacterModels(body.ahead);
                const heldA = body.scene._modelInstances;
                let waitA = 0;
                if (heldA) {
                    for (const character of body.ahead) {
                        const hA = heldA.get(R.modelInstanceKey(character));
                        if (hA) { hA.ahead = true; if (!hA.object) waitA++; } else waitA++;
                    }
                }
                body._aheadSettle = waitA ? body._aheadSettle - 1 : Math.min(body._aheadSettle - 1, 2);
            });
        }
        if (body.stage) { if ((N._dark || !N.mainBusy(N.live && N.live.scene)) && N.spend(frame, depth === 1)) N.stage(body); return; }
        // Beside the map played: what its own combine of the light draws with is compiled ahead (Reactor3D.HalfLight),
        // so crossing into it compiles nothing.
        if (depth === 1 && R.HalfLight && R.HalfLight.expect) R.HalfLight.expect();
        // And, past the side the party nears, the picture of its glowing water while the map played has none to keep (Reactor3D.WaterLight),
        // and the haze's and the halo's programs when it has lamps or water (Reactor3D.HalfHaze).
        if (depth === 1 && body.side === N._ahead && body.record && body.record.map) {
            const map = body.record.map, sidecar = map.reactor3d || {};
            if (R.WaterLight && R.WaterLight.prepare) R.WaterLight.prepare(map, root.$dataMap);
            if (R.HalfHaze && R.HalfHaze.expect && ((Array.isArray(sidecar.lights) && sidecar.lights.length) || (Array.isArray(sidecar.water) && sidecar.water.length))) R.HalfHaze.expect();
        }
        if (depth === 1 && body.ahead && body.ahead.length && !body._aheadInProps) {
            if (!body.props) { body.props = []; body._propScan = 0; }
            for (const character of body.ahead) body.props.push(character);
            body._aheadInProps = true;
            body.settle = Math.max(body.settle, N.SETTLE);
            if (body.stilled) N.still(body, false);
        }
        // If a neighbor map had small props deferred while the player was far away on the opposite side of the
        // current map, wake settle periodically once the player approaches within 68 tiles of its border so
        // border props stream in smoothly ahead of crossing instead of popping in after transfer.
        if (depth === 1 && body.settle <= 0 && body.scene && body.scene._hasDeferredFar
            && body.props && body.props.length && (((frame + (body.mapId | 0)) & 15) === 0)) {
            const pN = root.$gamePlayer, mN = root.$dataMap;
            if (pN && mN && N.sideDistance(mN, pN._realX, pN._realY, body.side) <= 68) {
                body.settle = 2;
                if (body.stilled) N.still(body, false);
            }
        }
        if (body.settle > 0) {
            if (N._dark || N.spend(frame, depth === 1)) N.settle(body);
        } else {
            if (!body.stilled) N.still(body, true);
            if (depth === 1 && body.masks >= 0 && body.record && N.upkeep(frame)) N.mask(body);
        }
        if (depth > 1) { if (body.record) body.record.used = ++N._clock; return; }
        // Its plants are laid as the eye nears them, as this map's are (staggered 4-frame stride when idle).
        if (body.scene.updateFoliageFrame && body.scene._foliageMap && (((frame + (body.mapId | 0)) & 3) === 0)) {
            N.inBody(body.scene._foliageMap, body.at, null, () => body.scene.updateFoliageFrame(null, true));
        }
        // Read (a map left over a border was never asked for), and a copy of it ready for the game to enter by.
        const record = N.request(body.mapId);
        if (record.state === "ready" && !record.copy && record.text && N.upkeep(frame)) record.copy = N.make(record);
    };

    /**
     * Whether one more piece of a standing world's upkeep (its events stood ahead, a model's footprint measured,
     * the copy the game enters by) may be done this frame: one a frame, so the frames after a crossing, when the
     * map one further out comes beside the party, do not take them all at once.
     */
    N.upkeep = function(frame) {
        if (N._upkeptAt === frame || (frame > 0 && N._builtAt === frame)) return false;
        N._upkeptAt = frame;
        return true;
    };

    /** How far a place of the map played is from a world standing at `at`, `width` by `height` tiles: 0 inside it. */
    N.gap = function(x, y, at, width, height) {
        const dx = Math.max(at.x - x, 0, x - (at.x + width)), dz = Math.max(at.z - y, 0, y - (at.z + height));
        return Math.hypot(dx, dz);
    };

    /** The scene of the map being played (the game's spriteset's), or null outside a game or for any other map. */
    N.playedScene = function(mapData) {
        const scene = root.SceneManager && root.SceneManager._scene, live = scene && scene._spriteset && scene._spriteset._reactor3d;
        return live && live.scene && root.$dataMap === mapData ? live.scene : null;
    };

    /**
     * Whether a point past the edge of the map played (`mapData`, in its tiles) is in the ground, or in
     * something built, of the neighboring map whose world stands there (Reactor3D.cameraArmBlocked): a camera
     * by a border keeps out of the rock past it as it does out of this map's. `what`: "ground" or "pieces"
     * for only that, else either. False where no world stands.
     */
    N.solidAt = function(mapData, x, y, z, thin, doors, what) {
        const bodies = N.enabled ? (N.playedScene(mapData) || {})._neighborBodies : null;
        if (!bodies) return false;
        for (const side of R.SURROUND_SIDES) {
            const body = bodies[side], map = body ? (body.record && body.record.map) || body.mapData : null;
            if (!map) continue;
            const lx = x - body.offset.x, lz = z - body.offset.z;
            if (!(lx >= 0 && lz >= 0 && lx < map.width && lz < map.height)) continue;
            return N.within(map, body.scene._neighborGlobals, () => {
                if (what !== "pieces" && R.terrainHeightAt && R.elevationAt && y < R.elevationAt(map, Math.floor(lx), Math.floor(lz)) + R.terrainHeightAt(map, lx, lz) + R.CAMERA_GROUND_MARGIN) return true;
                return what !== "ground" && !!(R.hasPieces && R.hasPieces(map) && R.pieceSolidAt(map, lx, y, lz, null, thin, doors));
            });
        }
        return false;
    };

    /** Tiles each side of a border over which the lighting of the two maps meets (`lightBlend`). */
    N.LIGHT_BAND = 16;
    /** The steps it meets in, across the whole band: each step moves a sun once, and redraws its shadows once. */
    N.LIGHT_STEPS = 16;

    /**
     * How far toward the lighting of a neighboring map the lighting stands where the player is
     * (Reactor3D.seamAmbient, Reactor3D.blendSeamSun): `{ home, weight, map, offset, globals }`, `home`
     * the map played, `weight` from 0 (its own) to 1, `map` the neighbor whose world stands in `scene`,
     * `offset` where that map's first tile lies in this map's tiles; null with none in reach. Worked
     * from how much nearer the player is to this map than to the neighbor's: one half on the border,
     * and at every place the same lighting reckoned from either map, so crossing changes nothing.
     */
    N.lightBlend = function(scene, mapData, player) {
        const bodies = scene && scene._neighborBodies;
        if (!N.enabled || !bodies || !mapData || !player) return null;
        const x = player._realX + 0.5, y = player._realY + 0.5, band = N.LIGHT_BAND, steps = N.LIGHT_STEPS;
        const inside = N.gap(x, y, ZERO, mapData.width, mapData.height);
        let best = null;
        for (const side of R.SURROUND_SIDES) {
            const body = bodies[side], map = body ? (body.record && body.record.map) || body.mapData : null;
            if (!map) continue;
            const lead = N.gap(x, y, body.offset, map.width, map.height) - inside;
            if (lead >= band) continue;
            const t = Math.max(0, Math.min(1, 0.5 - lead / (2 * band)));
            // Stepped evenly either side of the half, so either map's reckoning lands on the same step.
            const u = t * t * (3 - 2 * t) - 0.5, weight = 0.5 + Math.sign(u) * Math.round(Math.abs(u) * steps) / steps;
            if (weight > 0 && (!best || weight > best.weight)) best = { home: mapData, weight, map, offset: body.offset, globals: body.scene._neighborGlobals || null };
        }
        return best;
    };

    /**
     * `neighborsOf` for the frame's loop, which asks it of the map played four times and of every standing world
     * twice, every frame: the checked list is kept on the map for as long as what it was read from stands (each
     * side's stored entry, its map and its shift are looked at again each time, so a list changed in place is
     * read again). Read only: the same record is handed out each time.
     */
    const sidesKept = new WeakMap();
    N.sidesOf = function(mapData) {
        if (!mapData || typeof mapData !== "object") return R.neighborsOf(mapData);
        const surround = mapData.reactor3d && mapData.reactor3d.surround, raw = surround && surround.neighbors;
        const usable = !!raw && typeof raw === "object", names = R.SURROUND_SIDES;
        let kept = sidesKept.get(mapData), same = !!kept && kept.raw === raw && kept.count === names.length;
        for (let i = 0; same && usable && i < names.length; i++) {
            const entry = raw[names[i]], said = !!entry && typeof entry === "object";
            same = kept.entries[i] === entry && (!said || (kept.maps[i] === entry.map && kept.shifts[i] === entry.shift));
        }
        if (same) return kept.sides;
        kept = { raw, count: names.length, entries: [], maps: [], shifts: [], sides: R.neighborsOf(mapData) };
        for (let i = 0; usable && i < names.length; i++) {
            const entry = raw[names[i]], said = !!entry && typeof entry === "object";
            kept.entries.push(entry); kept.maps.push(said ? entry.map : undefined); kept.shifts.push(said ? entry.shift : undefined);
        }
        sidesKept.set(mapData, kept);
        return kept.sides;
    };

    /**
     * Once a frame on a 3D map: every map within `DEPTH` maps of the one played is read and its world built
     * (one part a frame, the nearest first; several while the screen fades in), each map once however many
     * ways lead to it, and worlds further out are let go.
     */
    N.update = function(live, bitmaps) {
        N.live = live;
        const neighborsOf = N.sidesOf;
        const map = root.$dataMap, player = root.$gamePlayer, scene = live && live.scene;
        if (!N.enabled || !map || !player || !scene || !scene._scene || N.crossing) return;
        const infos = root.$dataMapInfos;
        if (!infos) return;
        const frame = root.Graphics ? root.Graphics.frameCount : 0;
        N._dark = N.dark();
        // Fast-path stationary settled frames: when all neighbors are settled, no unrelays pending, and player
        // hasn't moved since last full scan, skip Set/Object.keys/sort/haze allocations on 15/16 logic ticks!
        if (!N._dark && !(scene._pendingUnrelays && scene._pendingUnrelays.length)
            && N._settledFrame > 0 && (frame - N._settledFrame) < 16 && frame >= N._settledFrame
            && N._settledScene === scene && N._settledMap === map
            && N._settledPx === player._realX && N._settledPy === player._realY) {
            return;
        }
        N._burstFrom = typeof performance !== "undefined" ? performance.now() : 0;
        if (scene._pendingUnrelays && scene._pendingUnrelays.length && (N._dark || !N.mainBusy(scene)) && N.spend(frame)) {
            const side = scene._pendingUnrelays.shift();
            if (!(scene._neighborBodies && scene._neighborBodies[side])) N.relay(scene, side, false);
        }
        // What is sorted by how far it is from the eye (a world's plants) asks where the camera is: a camera made
        // this frame (a map just entered) has been aimed, and has not yet been drawn with.
        const view = R._viewport, eye = view && typeof view.camera === "function" ? view.camera() : null;
        if (eye && eye.updateMatrixWorld) eye.updateMatrixWorld();
        const standing = new Set([root.$gameMap && root.$gameMap.mapId ? root.$gameMap.mapId() : 0]);
        // The side the party is about to leave by: the maps past it stand one further out.
        let ahead = "", least = Infinity;
        for (const side of R.SURROUND_SIDES) {
            const away = N.sideDistance(map, player._realX, player._realY, side);
            if (neighborsOf(map)[side] && away < least) { least = away; ahead = side; }
        }
        const aheadReach = player._reactorRiding ? Math.round(N.AHEAD * 1.5) : N.AHEAD;
        if (least > (N._ahead === ahead ? aheadReach + N.AHEAD_KEEP : aheadReach)) ahead = "";
        N._ahead = ahead;
        let level = [{ scene, map, body: null, side: "" }], count = 0, anyPending = false;
        for (let depth = 1; depth <= N.DEPTH + 1 && level.length; depth++) {
            // One further out than `DEPTH`: only past the side the party nears.
            if (depth > N.DEPTH) { const beyond = level.filter(host => !!ahead && host.side === ahead); for (const host of level) if (beyond.indexOf(host) < 0) N.strip(host.scene); level = beyond; if (!level.length) break; }
            // What stands: a world the map no longer names, or that already stands nearer, goes.
            for (const host of level) {
                const bodies = host.scene._neighborBodies;
                if (!bodies) continue;
                const sides = host.map ? neighborsOf(host.map) : null;
                for (const side of Object.keys(bodies)) {
                    const body = bodies[side], entry = sides ? sides[side] : null;
                    if (standing.has(body.mapId) || (sides && (!entry || !infos[entry.map] || body.mapId !== entry.map))) { N.removeBody(host.scene, side); continue; }
                    standing.add(body.mapId);
                    count++;
                }
            }
            // What is to stand, the nearest first, and the frame's work on what does.
            const wanted = [], next = [];
            for (const host of level) {
                if (!host.map) continue;
                const sides = neighborsOf(host.map), bodies = host.scene._neighborBodies || (host.scene._neighborBodies = {});
                const from = host.body ? host.body.at : ZERO;
                for (const side of R.SURROUND_SIDES) {
                    const entry = sides[side], body = bodies[side];
                    if (body) { N.keep(body, depth, frame); if (!body.stage) next.push({ scene: body.scene, map: body.record ? body.record.map : null, body, side: host.side || side }); continue; }
                    if (!entry || !infos[entry.map] || standing.has(entry.map)) continue;
                    // (Its size is not known until it is read: how near it is, is how near the border it lies past is.)
                    const W = host.map.width, H = host.map.height, wide = side === "north" || side === "south";
                    const edge = { x: from.x + (side === "east" ? W : 0), z: from.z + (side === "south" ? H : 0) };
                    wanted.push({ host, side, entry, away: N.gap(player._realX, player._realY, edge, wide ? W : 0, wide ? 0 : H) });
                }
            }
            wanted.sort((p, q) => p.away - q.away);
            for (const want of wanted) {
                if (count >= N.MAX || standing.has(want.entry.map)) continue;
                const record = N.request(want.entry.map);
                if (record.state !== "ready" || !N.measured(record)) { anyPending = true; continue; }
                const sheets = tilesetBitmaps(record.map);
                if (sheets.some(bitmap => bitmap && bitmap.isReady && !bitmap.isReady())) { anyPending = true; continue; }
                if (!N._dark && N.mainBusy(scene)) { anyPending = true; continue; }
                if (!N.spend(frame)) { anyPending = true; continue; }
                if (N.addBody(want.host.scene, want.host.map, want.side, want.entry, record, sheets.length ? sheets : bitmaps, null, want.host.body)) { standing.add(want.entry.map); count++; }
            }
            level = next;
        }
        // Past that nothing stands.
        for (const host of level) N.strip(host.scene);
        N.haze(scene, scene);
        // Record settled snapshot if no neighbors are staging or pending build so stationary frames fast-skip.
        let anyStaging = false;
        const topBodies = scene._neighborBodies;
        if (topBodies) {
            for (const s in topBodies) {
                const b = topBodies[s];
                if (b && (b.stage || b.settle > 0)) { anyStaging = true; break; }
                const sub = b && b.scene && b.scene._neighborBodies;
                if (sub) for (const s2 in sub) if (sub[s2] && (sub[s2].stage || sub[s2].settle > 0)) { anyStaging = true; break; }
            }
        }
        if (!anyStaging && !anyPending && !N._dark && !(scene._pendingUnrelays && scene._pendingUnrelays.length) && N._builtAt !== frame && N._strippedAt !== frame) {
            N._settledFrame = frame;
            N._settledScene = scene;
            N._settledMap = map;
            N._settledPx = player._realX;
            N._settledPy = player._realY;
        } else {
            N._settledFrame = 0;
        }
    };

    /** The worlds standing in a scene are let go, one a frame (letting one go is a long frame too). */
    N.strip = function(scene) {
        const bodies = scene._neighborBodies;
        if (!bodies) return;
        const frame = root.Graphics ? root.Graphics.frameCount : 0;
        if (frame > 0 && N._builtAt === frame) return;
        for (const side of Object.keys(bodies)) {
            if (N._strippedAt === frame) return;
            N._strippedAt = frame;
            N.removeBody(scene, side);
        }
    };

    /** The far land of every world beside the map fades into the sky as the map's own does (only the map's own scene follows the sky each frame). */
    N.haze = function(main, scene) {
        const bodies = scene._neighborBodies;
        if (!bodies) return;
        const horizon = main.surroundHorizon ? main.surroundHorizon() : null, sky = horizon && R.daylight ? R.daylight().skyLinear : null;
        for (const side of Object.keys(bodies)) {
            const body = bodies[side], haze = body.scene._surroundHaze;
            if (haze) {
                haze.visible = !!horizon && R.SURROUND_VISIBLE !== false;
                if (horizon) haze.material.color.setRGB(horizon.r * (sky ? sky[0] : 1), horizon.g * (sky ? sky[1] : 1), horizon.b * (sky ? sky[2] : 1));
            }
            N.haze(main, body.scene);
        }
    };

    /**
     * The models stood ahead of the crossing (N.aheadEvents) stay where the map entered has the same event wearing the
     * same model, and go where it has not (a vehicle ridden off since, a page turned): its own syncing stands it again.
     */
    N.keepAhead = function(scene) {
        const held = scene._modelInstances, map = root.$gameMap;
        if (!held || !map || typeof map.event !== "function") return;
        for (const [key, holder] of Array.from(held.entries())) {
            if (!holder.ahead || !/^e\d+$/.test(key)) continue;
            const event = map.event(Number(key.slice(1))), spec = event && R.characterModelSpec ? R.characterModelSpec(event) : null;
            if (spec && R.modelCacheKey(spec.name, spec.ext, spec.file) === holder.spec) { holder.ahead = false; continue; }
            if (holder.object && holder.object.parent) holder.object.parent.remove(holder.object);
            if (R.releaseModelHolder) R.releaseModelHolder(holder);
            held.delete(key);
        }
    };

    /** The models of the party go with it: out of the scene left, into the one entered, as they are. */
    N.carryParty = function(from, to, ride, riddenNow, others, shift) {
        const held = from._modelInstances;
        if (!held || !to.modelsGroup) return;
        if (!to._modelInstances) to._modelInstances = new Map();
        const group = to.modelsGroup();
        // What is ridden, the leader's and each follower's own: the key it had on the map left, and the one it has now.
        const rides = new Map();
        if (ride && riddenNow) rides.set(ride, riddenNow);
        for (const pair of others || []) if (pair && pair[0] && pair[1]) rides.set(pair[0], pair[1]);
        for (const [key, holder] of Array.from(held.entries())) {
            const ridden = rides.has(key);
            if (key !== "p" && !/^f\d+$/.test(key) && !ridden) continue;
            held.delete(key);
            const as = ridden ? rides.get(key) : key;
            const before = to._modelInstances.get(as);
            if (before && before.object && before.object.parent) before.object.parent.remove(before.object);
            to._modelInstances.set(as, holder);
            // Its model is this map's now: claimed as `loadModel` claims one, or the sweep at this map's start lets it go (ModelUse.wornKeys).
            const cached = R._glbCache && holder.spec ? R._glbCache[holder.spec] : null;
            if (cached && R.ModelUse && R.ModelUse.claim) R.ModelUse.claim(cached);
            // What is ridden is another event on the map entered: its model follows that one from here (its wheels turn by the road that event rolls).
            if (ridden && root.$gameMap && root.$gameMap.event) {
                const event = root.$gameMap.event(Number(String(as).slice(1)));
                if (event) holder.character = event;
            }
            if (holder.object) {
                group.add(holder.object);
                // Its materials too: the scene that lists one disposes of it as it goes (Reactor3D.listModelMaterial).
                if (R.moveModelMaterials) R.moveModelMaterials(holder.object, to);
                // Into the entered map's tiles at once: the first frame of that map is drawn before an update syncs
                // the models, and the party stood a map's width from the camera for it (2026-11-07).
                if (shift && (shift.x || shift.y || shift.z)) {
                    holder.object.position.x += shift.x;
                    holder.object.position.y += shift.y || 0;
                    holder.object.position.z += shift.z;
                    holder.object.updateMatrixWorld(true);
                }
            }
        }
    };

    /**
     * The scene of the map crossed into, for its spriteset: the world that stood past the border, as it stands,
     * with the map left behind standing past the border come over. Null when there is none (the map is then
     * built as any map is).
     */
    N.adopt = function(mapId) {
        const cross = N.crossing, old = N.live;
        if (!cross || cross.to !== mapId || !old || !old.scene || !old.scene._scene) return null;
        if (cross.level) return R.Levels.adopt(mapId, cross, old);
        if (cross.opening) return R.Openings.adopt(mapId, cross, old);
        const bodies = old.scene._neighborBodies || {}, body = bodies[cross.side];
        if (!body || body.mapId !== mapId) return null;
        // (What else stands beside the map left stays beside it: nothing behind the party changes as it crosses.)
        N.detach(old.scene, cross.side);
        const scene = body.scene;
        const [rideNow, convoy] = N.rideNow(cross);
        N.carryParty(old.scene, scene, cross.ride, rideNow, convoy, { x: -cross.offset.x, z: -cross.offset.z });
        N.keepAhead(scene);
        // The map entered is the one everything reads now; what the map left read is kept for a way back.
        old.scene._neighborGlobals = globalsOf();
        old.scene._rrBody = true;
        scene._rrBody = false;
        scene._neighborKept = false;
        if (scene._neighborGlobals) setGlobals(scene._neighborGlobals);
        // The reflections and sun shadows go on from the capture they had: the same world, in the entered map's tiles.
        if (R.Reflections && R.Reflections.shift) R.Reflections.shift(cross.offset);
        if (R.Shadows && R.Shadows.shift) R.Shadows.shift(cross.offset, scene._scene);
        if (scene._sky) scene._sky.visible = true;
        // Cap deeply nested map-in-map chains beyond the 3-hop border horizon while keeping immediate
        // behind-the-border neighbors standing seamlessly across the crossing (N.sync prunes the 3rd hop once inside).
        if (old.scene._neighborBodies) {
            for (const hop1 of Object.values(old.scene._neighborBodies)) {
                const b1 = hop1 && hop1.scene && hop1.scene._neighborBodies;
                if (!b1) continue;
                for (const hop2 of Object.values(b1)) {
                    const b2 = hop2 && hop2.scene && hop2.scene._neighborBodies;
                    if (!b2) continue;
                    for (const far of Object.keys(b2)) {
                        try { N.removeBody(hop2.scene, far); } catch (error) { /* already gone */ }
                    }
                }
            }
        }
        // The map left stands past the border come over, kept by its old spriteset no longer.
        old.scene._neighborKept = true;
        const back = N.OPPOSITE[cross.side];
        const kept = N.records.get(cross.from);
        const left = N.attach(scene, back, old.scene, cross.from, { x: -cross.offset.x, z: -cross.offset.z }, (kept && kept.state === "ready" ? kept : null) || N.played(cross.from, N.leftMap));
        left.settle = 0;
        // Its map is known before its file is read again (a map played was never read as a neighbor): its lighting meets this map's at once.
        left.mapData = N.leftMap || null;
        N.leftMap = null;
        // Its plants were last sorted into seen and unseen from a camera that had already gone over the border with
        // the party (all unseen): they are seen until its next sorting, a frame or two on.
        const plants = old.scene._foliageGroup;
        // (Not one its region's batch draws: it stays hidden, or it is drawn twice, and where it stood before the move.)
        if (plants) for (const mesh of plants.children) {
            const batch = mesh.userData && mesh.userData.rrBatchedIn;
            if (mesh.userData && mesh.userData.rrFoliageChunk && !(batch && batch.mesh)) mesh.visible = true;
        }
        N.stats.adopted++;
        const adoptFrame = root.Graphics ? root.Graphics.frameCount : 0;
        scene._rrAdoptQuietUntil = adoptFrame + 4;
        if (scene._scene) scene._scene.__rrAdopted = true;
        if (adoptFrame > 0) N._builtAt = Math.max(N._builtAt || 0, adoptFrame + 4);
        return scene;
    };

    //-------------------------------------------------------------------------
    // The map over or under this one, seen through the openings between them
    //
    // A level with openings has its world stood under this map's (or over it), `gap` tiles down (or up), built
    // by the same steps a neighbor's is. So that it is seen, the ground of the upper map and the ceiling of the
    // lower one are not drawn inside an opening: every lit material discards what faces up within a hand of the
    // upper map's ground there and what faces down at the lower map's ceiling (`injectLevelCut`,
    // reactor_3d_lighting.js), from boxes and heights written here each frame. Nothing else of either map is cut,
    // so a stair that comes up through the opening stands whole.
    //
    // Only what the level's map is built of is shown (its tiles, pieces, water and land), lit by the map being
    // played; its placed models and its events are not. Once it stands built the party passes into it without a
    // break (N.begin, L.adopt), as over a border: its world becomes the map's own and the world left stands on
    // over it (or under).

    const L = R.Levels = { enabled: true, ROOM_CLIP: true, CULL_OPENINGS: true, bodies: null, main: null, cut: null, CUTS: 4, stats: { built: 0 } };
    L.cutUniforms = function() {
        // `rrLvlOver`: above its first height only what lies within its second of an opening is drawn (the editor's
        // view of the map over the one being edited: the part around the opening, not a lid over the whole map).
        return L.cut || (L.cut = { rrLvlBox: { value: new Float32Array(4 * L.CUTS) }, rrLvlBand: { value: new Float32Array(4 * L.CUTS) }, rrLvlCount: { value: 0 },
            rrLvlOver: { value: new Float32Array([L.NO_CROP, 0]) },
            // The map under this one: its tiles (x0, z0, x1, z1) and its top, in this map's measure. Under that it is not in this map's water.
            rrLvlFoot: { value: new Float32Array(4) }, rrLvlTop: { value: -1e9 },
            // A room with a map over it, played: past its tiles (x0, z0, x1, z1), between the heights of `rrLvlRock`,
            // nothing is drawn (L.rock).
            rrLvlRoom: { value: new Float32Array(4) }, rrLvlRock: { value: new Float32Array(2) } });
    };
    /** Where a level's first tile lies from this map's: across, up and down the map. */
    L.offsetOf = (side, level, rise) => ({ x: level.x || 0, y: side === "below" ? -rise : rise, z: level.y || 0 });
    L.NO_CROP = 1e9;
    const levelKey = L.keyOf = (level, rise) => level.map + ":" + (level.x || 0) + ":" + (level.y || 0) + ":" + rise;

    /** A map's own ground at a place, whatever opening is there: its cell's height and the terrain's rise. */
    const ownGround = (map, x, z) => R.ownGroundAt(map, x, z);

    /** Take a level's world out of the scene and let it go. */
    L.remove = function(side) {
        const body = L.bodies && L.bodies[side];
        if (!body) return;
        delete L.bodies[side];
        // Clear any level clip on materials owned by this body before teardown so nothing leaks across maps.
        try { if (body.scene) L.applyClip(body.scene, 0, 0, 0, false, null); } catch (error) { /* ignore */ }
        if (body.scene && body.scene._rrLvlClipClones) body.scene._rrLvlClipClones.clear();
        // (A world that was a map's own, left through an opening: what stood beside it goes with it.)
        if (body.scene._neighborBodies) for (const far of Object.keys(body.scene._neighborBodies)) { try { N.removeBody(body.scene, far); } catch (error) { /* a renderer already gone */ } }
        try {
            if (body.group.parent) body.group.parent.remove(body.group);
            body.group.remove(body.scene._scene);
            body.scene.destroy();
        } catch (error) { /* a renderer already gone */ }
    };
    L.drop = function() {
        L.unfresh();
        for (const side of Object.keys(L.linings || {})) L.unline(side);
        if (L.bodies) for (const side of Object.keys(L.bodies)) L.remove(side);
        L.bodies = null;
    };

    /**
     * The world of a map that was played, left through an opening, stands on over the map entered as it was
     * played: every tile, its grass and trees, its models, the map past its own border. Over a map it shows only
     * up through the openings, and it was drawn whole: back in the Reactor room after a climb to the Lake, 1.4
     * million triangles stood overhead where 45,000 had before the climb, and the middle of the room, under the
     * opening, ran at two thirds of its frames (owner, 2026-11-14: "FPS goes down quite a bit" there). So the
     * world such a map gets when it is come to fresh is built beside it, unseen, a part a frame, and takes its
     * place when it stands whole. Only the map over: the map under is looked down into, its models and all.
     */
    L.fresh = null;
    L.unfresh = function() {
        const body = L.fresh;
        L.fresh = null;
        if (!body) return;
        try { if (body.scene) L.applyClip(body.scene, 0, 0, 0, false, null); } catch (error) { /* ignore */ }
        if (body.scene && body.scene._rrLvlClipClones) body.scene._rrLvlClipClones.clear();
        try {
            if (body.group.parent) body.group.parent.remove(body.group);
            body.group.remove(body.scene._scene);
            body.scene.destroy();
        } catch (error) { /* a renderer already gone */ }
    };
    L.lighten = function(main, mapData, side, level, record, played, key) {
        let fresh = L.fresh;
        if (fresh && (fresh.side !== side || fresh.key !== key || fresh.main !== main)) { L.unfresh(); fresh = null; }
        if (!fresh) {
            fresh = L.add(main, mapData, side, level, record);
            // (`add` names what it made the level on that side: the played world is that until the new one stands.)
            L.bodies[side] = played;
            if (!fresh) { played.played = false; return played; }
            fresh.group.visible = false;
            fresh.main = main;
            L.fresh = fresh;
        }
        if (fresh.stage) { try { N.stage(fresh); } catch (error) { fresh.stage = 0; } }
        if (fresh.stage) return played;
        L.fresh = null;
        L.remove(side);
        (L.bodies || (L.bodies = {}))[side] = fresh;
        fresh.group.visible = true;
        L.stats.lightened = (L.stats.lightened || 0) + 1;
        return fresh;
    };

    /**
     * Stand the world of the map over or under this one in its place. `bitmaps` and `host` are a view's with no
     * game behind it (the editor's), as N.addBody takes them.
     */
    L.add = function(main, mapData, side, level, record, bitmaps, host) {
        const map = record.map, rise = R.levelRise(mapData, side, level, map), offset = L.offsetOf(side, level, rise), at = { x: offset.x, z: offset.z };
        const tileset = host ? null : root.$dataTilesets && root.$dataTilesets[map.tilesetId];
        const flags = (host ? host.flags : tileset && tileset.flags) || undefined;
        const base = main._surroundOrigin || { x: 0, z: 0 };
        let scene = null;
        try {
            scene = N.inBody(map, at, null, () => {
                const made = new R.MapScene(map, bitmaps || tilesetBitmaps(map), Object.assign({}, host && host.settings, { body: true, staged: true, deferTiles: true, tilesetId: map.tilesetId, flags,
                    surroundNone: { north: true, east: true, south: true, west: true }, surroundOrigin: { x: base.x + offset.x, z: base.z + offset.z } }));
                made._neighborGlobals = globalsOf();
                return made;
            });
        } catch (error) {
            if (typeof console !== "undefined") console.warn("Reactor3D: the map " + (side === "below" ? "under" : "over") + " this one (" + record.mapId + ") could not be built.", error);
            record.state = "failed";
            return null;
        }
        if (!scene) return null;
        const group = new THREE.Group();
        group.name = "level:" + side;
        group.position.set(offset.x, offset.y, offset.z);
        group.updateMatrixWorld = function(force) {
            if (!this.visible && !force) return;
            THREE.Group.prototype.updateMatrixWorld.call(this, force);
        };
        scene._scene.matrixWorldAutoUpdate = true;
        group.add(scene._scene);
        main._scene.add(group);
        group.updateMatrixWorld(true);
        if (R.StaticPropCells && R.StaticPropCells.syncWorld) R.StaticPropCells.syncWorld(scene._scene);
        if (scene._groundFrame) scene._groundFrame.shift.set(at.x, 0, at.z);
        if (scene._sky) scene._sky.visible = false;
        const body = { mapId: record.mapId, side, scene, group, offset: at, at, rise: offset.y, record, props: null, ahead: null, settle: N.SETTLE, stage: 1, masks: 0, key: levelKey(level, rise) };
        if (host && host.settings && host.settings.loadMaterial) body.load = host.settings.loadMaterial;
        (L.bodies || (L.bodies = {}))[side] = body;
        L.stats.built++;
        return body;
    };

    /** Whether the map on `side` can be passed into without a break now: its world stands built and its files are read. */
    L.ready = function(side) {
        const body = L.bodies ? L.bodies[side] : null, record = body ? N.records.get(body.mapId) : null;
        return !!(L.enabled && N.enabled && body && !body.stage && N.live && N.live.scene === L.main && record && record.state === "ready" && (record.copy || record.text));
    };

    /**
     * Whether the map on `side` is on its way to standing built (read, or being built a part a frame): a body that
     * crosses waits for it (Game_Player.leaveByLevel) rather than going with a fade. False where it never will be:
     * levels off, the map failed, or no world is played.
     */
    L.coming = function(side) {
        if (!L.enabled || !N.enabled || !N.live || N.live.scene !== L.main || !root.$dataMap) return false;
        const level = R.levelsOf(root.$dataMap)[side], record = level ? N.records.get(level.map) : null;
        return !!level && !(record && record.state === "failed");
    };

    /**
     * The scene of the map passed into through an opening, for its spriteset: the world that stood under (or
     * over) the map left, as it stands, with the map left standing over it (or under) in its turn. Null when
     * there is none (the map is then built as any map is).
     */
    /** Whether a model of a map over another hangs past that map's crossing down (its middle), in the space of the map under. */
    L.pastCrossing = function(map, prop) {
        const below = map ? R.levelsOf(map).below : null;
        if (!below) return prop.z < 0;
        const middle = R.levelMiddle(map, "below", below, undefined, true);
        return Number.isFinite(middle) ? prop.z < middle : prop.z < 0;
    };

    /**
     * A map's placed models as a level of another shows them (N.settle's rule for a body built fresh): over the map played,
     * not what hangs under its floor; under a map in space, none; under a map with openings, nothing far outside every
     * opening's sight cone (so a 3x3 ladder shaft never draws or recompiles 100+ distant underground models).
     * `side` is where it stands, null when it is played again.
     */
    L.shade = function(scene, side, map, openings) {
        const held = scene && scene._modelInstances, events = map && map.events;
        if (!held || !events) return;
        const space = side === "below" && !!(root.$dataMap && root.$dataMap.reactor3d && root.$dataMap.reactor3d.space);
        const cullFar = side === "below" && !space && Array.isArray(openings) && openings.length > 0;
        const nearAnyOpening = (x, y, extra) => {
            for (let i = 0; i < openings.length; i++) {
                const o = openings[i];
                const m = Math.max(o.w || 1, o.h || 1) * 1.5 + 5 + extra;
                if (x >= o.x - m && x <= o.x + (o.w || 1) + m && y >= o.y - m && y <= o.y + (o.h || 1) + m) return true;
            }
            return false;
        };
        for (const [key, holder] of held) {
            if (!holder || !holder.object) continue;
            const id = typeof key === "string" && key.charAt(0) === "e" ? Number(key.slice(1)) : 0;
            const ev = id > 0 ? events[id] : null;
            const prop = id >= R.PROP_EVENT_BASE && ev ? ev.reactorProp : null;
            let off = false;
            if (prop) {
                off = space || (side === "above" && L.pastCrossing(map, prop));
                if (!off && cullFar) {
                    const extra = Math.min(4, (prop.size > 0 ? prop.size : 2) * 0.25);
                    if (!nearAnyOpening(prop.x, prop.y, extra)) off = true;
                }
            } else if (cullFar && ev && Number.isFinite(ev.x) && Number.isFinite(ev.y)) {
                if (!nearAnyOpening(ev.x, ev.y, 1)) off = true;
            }
            if (off) { if (holder.object.visible) { holder.object.visible = false; holder.rrLevelHidden = true; } }
            else if (holder.rrLevelHidden) { holder.object.visible = true; holder.rrLevelHidden = false; }
        }
    };

    L.adopt = function(mapId, cross, old) {
        const body = L.bodies ? L.bodies[cross.side] : null;
        if (!body || body.mapId !== mapId || L.main !== old.scene) return null;
        delete L.bodies[cross.side];
        // (The map on the other side of the one left is two maps away now.)
        L.drop();
        const scene = body.scene, o = cross.offset;
        if (body.group.parent) body.group.parent.remove(body.group);
        body.group.remove(scene._scene);
        if (scene._groundFrame) scene._groundFrame.shift.set(0, 0, 0);
        // The worlds past its borders stand where it does now: update adopted root BEFORE reseating child neighbors!
        scene._scene.matrixWorldAutoUpdate = true;
        scene._scene.updateWorldMatrix(true, true, true);
        if (R.StaticPropCells && R.StaticPropCells.syncWorld) R.StaticPropCells.syncWorld(scene._scene);
        N.reseat(scene, ZERO);
        // What is ridden through the opening goes with its rider, as over a border.
        const [rideNow, convoy] = N.rideNow(cross);
        N.carryParty(old.scene, scene, cross.ride || null, rideNow, convoy, { x: -o.x, y: -o.y, z: -o.z });
        N.keepAhead(scene);
        // What it hid as a level shows again, played.
        L.shade(scene, null, root.$dataMap);
        old.scene._neighborGlobals = globalsOf();
        old.scene._rrBody = true;
        scene._rrBody = false;
        scene._neighborKept = false;
        if (scene._neighborGlobals) setGlobals(scene._neighborGlobals);
        if (R.Reflections && R.Reflections.shift) R.Reflections.shift(o);
        if (scene._sky) {
            scene._sky.visible = true;
            scene._sky.position.set(0, 0, 0); scene._sky.updateMatrix();
            const window = scene._sky.material && scene._sky.material.userData ? scene._sky.material.userData.rrSkyWindow : null;
            if (window) window.value = 0;
        }
        // It was built with no land past its borders (nothing of it shows through an opening): laid now
        // (deferred off the crossing frame in live play so the 4 mountain rings do not stall the crossing frame).
        scene._surroundNone = N.noneOf(scene, root.$dataMap);
        if (root.$dataMap && scene.addSurround) {
            if (root.Graphics && root.Graphics.frameCount > 0) {
                scene._rrPendingSurround = root.$dataMap;
                scene._rrPendingSurroundAt = root.Graphics.frameCount;
            } else {
                try { scene.addSurround(root.$dataMap); } catch (error) { /* the map stands without it */ }
            }
        }
        // Drop horizontal border neighbors hanging off the level left behind so stacked levels never retain
        // an entire outdoor neighbor chain in VRAM while indoors.
        if (old.scene._neighborBodies) {
            for (const far of Object.keys(old.scene._neighborBodies)) {
                try { N.removeBody(old.scene, far); } catch (error) { /* already gone */ }
            }
        }
        // The map left stands on, kept by its old spriteset no longer.
        old.scene._neighborKept = true;
        // It stands where it was (over the map entered, or under), unless the map entered has it on the side the party
        // goes on to and not behind: a fall without end, the Reactor room under the Lake and the Lake under the room.
        // There it is the map ahead, stood where the map entered's own entry puts it: built anew under each map, it
        // was not ready after the Lake's short fall, the crossing went with a fade and the party fell on through
        // the ground during it (owner, 2026-12-07).
        const kept = N.records.get(cross.from);
        const record = (kept && kept.state === "ready" ? kept : null) || N.played(cross.from, N.leftMap);
        const ahead = R.levelsOf(root.$dataMap)[cross.side];
        const rise = ahead && ahead.map === cross.from && record && record.map ? R.levelRise(root.$dataMap, cross.side, ahead, record.map) : null;
        const loop = Number.isFinite(rise), back = loop ? cross.side : (cross.side === "below" ? "above" : "below");
        const place = loop ? L.offsetOf(back, ahead, rise) : { x: -o.x, y: -o.y, z: -o.z }, at = { x: place.x, z: place.z };
        const group = new THREE.Group();
        group.name = "level:" + back;
        group.position.set(place.x, place.y, place.z);
        group.updateMatrixWorld = function(force) {
            if (!this.visible && !force) return;
            THREE.Group.prototype.updateMatrixWorld.call(this, force);
        };
        old.scene._scene.matrixWorldAutoUpdate = true;
        group.add(old.scene._scene);
        scene._scene.add(group);
        // And the worlds past the map left's borders go down (or up) with it: stilled, they stood where it had stood,
        // at the height of the map entered (owner, 2026-12-06: from the Sky, the Pass and the Hills far off over the clouds).
        group.updateWorldMatrix(true, true, true);
        if (R.StaticPropCells && R.StaticPropCells.syncWorld) R.StaticPropCells.syncWorld(old.scene._scene);
        N.reseat(old.scene, at);
        if (old.scene._groundFrame) old.scene._groundFrame.shift.set(at.x, 0, at.z);
        if (old.scene._sky) old.scene._sky.visible = false;
        const backEntry = root.$dataMap ? R.levelsOf(root.$dataMap)[back] : null;
        const backOpenings = back === "below" && backEntry && !backEntry.sky && Array.isArray(backEntry.openings)
            ? backEntry.openings.map(op => ({ x: op.x - place.x, y: op.y - place.z, w: op.w, h: op.h }))
            : null;
        L.shade(old.scene, back, record && record.map, backOpenings);
        // (`key`: worked out against the entered map's own entry on its first frame, L.update.)
        L.bodies = { [back]: { mapId: cross.from, side: back, scene: old.scene, group, offset: at, at, rise: place.y, record, props: null, ahead: null, settle: 0, stage: 0, masks: 0, key: null, played: true } };
        scene._rrLvlClipSig = null;
        old.scene._rrLvlClipSig = null;
        L.main = scene;
        N.leftMap = null;
        L.stats.adopted = (L.stats.adopted || 0) + 1;
        scene._rrAdoptQuietUntil = (root.Graphics ? root.Graphics.frameCount : 0) + 4;
        if (scene._scene) scene._scene.__rrAdopted = true;
        return scene;
    };

    /**
     * A level's sky: the map under shows none; the map over shows its own through the openings up to it and
     * nowhere else (the sky's own shader: `rrSkyWindow`, addSkyImage), stood round the eye that draws.
     */
    L.sky = function(body, eye) {
        const sky = body && body.scene ? body.scene._sky : null;
        if (!sky) return;
        const through = body.side === "above" && L.cut && L.cut.rrLvlCount.value > 0;
        sky.visible = through;
        const window = sky.material && sky.material.userData ? (sky.material.userData.rrSkyWindow || (sky.material.userData.rrSkyWindow = { value: 0 })) : null;
        if (window) window.value = 1;
        if (through && eye) { sky.position.set(eye.x - body.offset.x, eye.y - body.rise, eye.z - body.offset.z); sky.updateMatrix(); }
    };

    /**
     * Whether an opening (in this map's tiles) lies wholly over the other map. From above the other map's first
     * tile lies at the level's x, y of this one; from below this map's first tile lies at -x, -y of the other.
     */
    L.within = function(o, below, other, above) {
        const level = below || above;
        if (!other || !(other.width > 0) || !(other.height > 0)) return true;
        const x = o.x - (level.x || 0), y = o.y - (level.y || 0);
        return x >= 0 && y >= 0 && x + o.w <= other.width && y + o.h <= other.height;
    };

    /** The map under this one, for what must leave it alone (this map's water): its tiles and its top. */
    L.under = function(cut, body, lower) {
        // (Half a tile over each side: its walls stand on its very edge.)
        cut.rrLvlFoot.value.set([body.offset.x - 0.5, body.offset.z - 0.5, body.offset.x + lower.width + 0.5, body.offset.z + lower.height + 0.5]);
        cut.rrLvlTop.value = body.rise + R.levelTop(lower) + 0.1;
    };

    /**
     * A room played under a map: past its walls, from its floor to its ceiling, is the ground the map over stands on,
     * and nothing of that map is drawn there. The Lake over the Reactor room is 120 tiles a side and its ground falls
     * away from the hilltop the opening is cut in: 1,252 of its tiles lay at the room's own heights outside its walls,
     * and showed where a wall near the camera was cut away (owner, 2026-12-07). Only a room with a ceiling: an open
     * map under another is seen from the side as it stands.
     */
    L.rock = function(cut, mapData) {
        const room = R.roomFor ? R.roomFor(mapData) : null;
        if (!room || !room.ceiling) return;
        cut.rrLvlRoom.value.set([-0.5, -0.5, mapData.width + 0.5, mapData.height + 0.5]);
        // Past a closed room's walls, hide both the map over it below the ceiling and any map under it.
        cut.rrLvlRock.value[0] = L.ROOM_CLIP ? -1e9 : -0.5;
        cut.rrLvlRock.value[1] = R.levelTop(mapData) + 0.06;
    };

    /**
     * Closed-room level-body clip `(floor, top, mode)` for `injectLevelCut`:
     * mode `0` off, `1` above body (clipped below ceiling & windowed through ceiling openings),
     * `-1` below body (clipped above floor & windowed through floor openings), `2` shared by both.
     */
    L.clipRange = function(side, mapData, level) {
        if (!L.ROOM_CLIP || !side || !mapData) return [0, 0, 0];
        const room = R.roomFor ? R.roomFor(mapData) : null;
        if (!room || !room.ceiling) return [0, 0, 0];
        const floor = Math.min(0, level && level.openings && level.openings.length && R.levelBase ? R.levelBase(mapData, side, level) : 0);
        const top = R.levelTop(mapData);
        if (side === "above") return [floor, top, 1];
        if (side === "below") return [floor, top, -1];
        return [0, 0, 0];
    };

    /** Write `(floor, top, mode)` into every material of `scene._scene` (skipping nested `level:*` groups on the played scene).
     *  When `seen` is provided, a material shared by both `above` and `below` gets mode `2` so neither body clobbers the other.
     *  Shared cached model materials (`__rrShared && __rrSource`) are never mutated with a non-zero clip — doing so poisoned
     *  every clone of that 3D model (e.g. `Tree-01` from North Haven Village above Reactor Room) on subsequent maps! Instead,
     *  a per-level-scene clone is made once per shared material so the cached model material stays clean at `[0, 0, 0]`. */
    L.applyClip = function(scene, floor, top, mode, skipLevels, seen) {
        if (!scene || !scene._scene) return;
        const clipClones = mode !== 0 ? (scene._rrLvlClipClones || (scene._rrLvlClipClones = new Map())) : null;
        let swapped = false;
        const writeClip = mat => {
            if (!mat) return;
            const u = mat.__rrLvlClip || (mat.__rrLvlClip = { value: new Float32Array(3) });
            if (seen && seen.has(mat)) {
                const prev = u.value[2];
                if (prev !== mode && prev !== 0 && mode !== 0) {
                    u.value[0] = Math.min(u.value[0], floor);
                    u.value[1] = Math.max(u.value[1], top);
                    u.value[2] = 2;
                }
            } else {
                u.value[0] = floor; u.value[1] = top; u.value[2] = mode;
                if (seen) seen.add(mat);
            }
            if (mat._rrLvlClip) mat._rrLvlClip.set(u.value[0], u.value[1], u.value[2]);
            if (mat.__rrUniforms && mat.__rrUniforms.uLvlClip) mat.__rrUniforms.uLvlClip.value.set(u.value[0], u.value[1], u.value[2]);
        };
        const isolateShared = (drawn) => {
            if (!drawn || mode === 0 || !R.instanceModelMaterial) return drawn;
            const base = drawn.__rrSrcMat ? drawn.__rrSrcMat : drawn;
            if (!base || !base.__rrShared || !base.__rrSource) return drawn;
            let copy = clipClones.get(base);
            if (!copy) {
                copy = R.instanceModelMaterial(base);
                if (R.touchMaterial) R.touchMaterial(copy);
                if (R.listModelMaterial) R.listModelMaterial(scene, copy);
                clipClones.set(base, copy);
            }
            swapped = true;
            return copy;
        };
        const setMat = mat => {
            if (!mat) return;
            writeClip(mat);
            if (mode === 0 && mat.__rrSrcMat) writeClip(mat.__rrSrcMat);
        };
        const walk = obj => {
            if (!obj) return;
            if (skipLevels && obj.name && obj.name.indexOf("level:") === 0) return;
            if (obj.material) {
                if (Array.isArray(obj.material)) {
                    for (let i = 0; i < obj.material.length; i++) {
                        const prev = obj.material[i];
                        const next = isolateShared(prev);
                        if (next !== prev) {
                            obj.material[i] = next;
                            if (Array.isArray(obj.__rrOrigMat) && obj.__rrOrigMat[i]) obj.__rrOrigMat[i] = next;
                            if (R.touchMaterial) R.touchMaterial(next);
                        }
                        setMat(next);
                    }
                } else {
                    const prev = obj.material;
                    const next = isolateShared(prev);
                    if (next !== prev) {
                        obj.material = next;
                        if (obj.__rrOrigMat) obj.__rrOrigMat = next;
                        if (R.touchMaterial) R.touchMaterial(next);
                    }
                    setMat(next);
                }
            }
            const kids = obj.children;
            if (kids) for (let i = 0; i < kids.length; i++) walk(kids[i]);
        };
        walk(scene._scene);
        if (swapped) {
            scene._scene.__rrMatDirty = true;
            if (L.main && L.main._scene) L.main._scene.__rrMatDirty = true;
        }
    };

    /** The boxes and heights the opening of a level cuts this frame, added to what is cut. */
    L.cutFor = function(cut, mapData, side, level, other) {
        const upper = side === "below" ? mapData : other, lower = side === "below" ? other : mapData;
        // Heights are this map's: the other map stands `gap` under it, or over it.
        const rise = R.levelRise(mapData, side, level, other);
        const upperAt = side === "below" ? 0 : rise, lowerAt = side === "below" ? -rise : 0;
        // The upper map's tiles from this map's (the other map's first tile lies at x, y of this one).
        const ux = side === "below" ? 0 : -(level.x || 0), uz = side === "below" ? 0 : -(level.y || 0);
        const room = R.roomFor ? R.roomFor(lower) : null, ceiling = room && room.ceiling ? lowerAt + room.height : null;
        for (const o of level.openings) {
            const i = cut.rrLvlCount.value;
            if (i >= L.CUTS) return;
            // An opening that does not lie over (or under) the other map opens onto nothing: it is not cut.
            if (!L.within(o, side === "below" ? level : null, side === "below" ? lower : upper, side === "below" ? null : level)) continue;
            let low = Infinity, high = -Infinity;
            for (let cz = 0; cz <= o.h; cz++) for (let cx = 0; cx <= o.w; cx++) {
                // What is stood on there (a slab, a floor) and the bare ground under it: both are open.
                const gx = Math.min(o.x + cx, o.x + o.w - 0.001) + ux, gz = Math.min(o.y + cz, o.y + o.h - 0.001) + uz;
                const g = ownGround(upper, gx, gz), bare = (R.elevationAt ? R.elevationAt(upper, Math.floor(gx), Math.floor(gz)) : 0) + (R.terrainHeightAt ? R.terrainHeightAt(upper, gx, gz) : 0);
                if (Math.min(g, bare) < low) low = Math.min(g, bare);
                if (Math.max(g, bare) > high) high = Math.max(g, bare);
            }
            if (!Number.isFinite(low)) { low = 0; high = 0; }
            cut.rrLvlBox.value.set([o.x, o.y, o.x + o.w, o.y + o.h], i * 4);
            cut.rrLvlBand.value.set([upperAt + low - L.GROUND_UNDER, upperAt + high + L.GROUND_OVER, ceiling === null ? 1 : ceiling - 0.06, ceiling === null ? 0 : ceiling + 0.06], i * 4);
            cut.rrLvlCount.value = i + 1;
        }
    };
    /**
     * The sides of an opening, between the lower map's ceiling and the upper map's ground: a wall round it, facing
     * in, as tall at each place as the ground over it stands. Without it the tile of floor between the two maps
     * (and whatever more the ground rises, or the level's gap adds) was a hollow: from the ladder, the underside
     * of the map above was seen all round the hole (owner, 2026-11-14). It wears the lower map's room walls, or
     * its ceiling (`lining` on the level; "none" leaves the hollow), lit as they are, and is the lower map's
     * own thing: it stands in that map's world whichever of the two is played.
     */
    L.linings = {};
    L.unline = function(side) {
        const kept = L.linings[side];
        delete L.linings[side];
        if (!kept || !kept.mesh) return;
        try { if (kept.mesh.parent) kept.mesh.parent.remove(kept.mesh); kept.mesh.geometry.dispose(); } catch (error) { /* a renderer already gone */ }
    };
    /** How far outside the opening its lining stands (what is cut is cut inside it), and how far under the ceiling it begins. */
    L.LINING_OUT = 0.02;
    L.LINING_UNDER = 0.05;
    L.line = function(main, mapData, side, level, other, body) {
        const kind = level.lining || "walls";
        const lowerScene = side === "below" ? body.scene : main, lower = side === "below" ? other : mapData, upper = side === "below" ? mapData : other;
        const rise = R.levelRise(mapData, side, level, other);
        if (kind === "none" || !lowerScene || !lowerScene._scene || rise === null || typeof THREE === "undefined") { L.unline(side); return null; }
        const key = kind + "|" + levelKey(level, rise) + "|" + level.openings.map(o => [o.x, o.y, o.w, o.h].join(",")).join(";");
        const kept = L.linings[side];
        if (kept && kept.key === key && kept.scene === lowerScene && (!kept.mesh || kept.mesh.parent)) return kept.mesh;
        L.unline(side);
        // The lower map's own picture of that kind, as its room wears it (lit, and already uploaded).
        let source = null;
        lowerScene._scene.traverse(o => { if (!source && o.isMesh && o.userData && o.userData.roomPiece === kind && o.parent) source = o; });
        // (Its room is not laid yet, or it has no such picture: asked again next frame, a few times a second later.)
        if (!source) { L.linings[side] = { key: null, scene: lowerScene, mesh: null }; return null; }
        const top = R.levelTop(lower), bottom = top - L.LINING_UNDER, out = L.LINING_OUT;
        // The upper map's tiles from the lower map's, and its ground there in the lower map's measure.
        const tx = side === "below" ? (level.x || 0) : -(level.x || 0), tz = side === "below" ? (level.y || 0) : -(level.y || 0);
        const groundAt = (x, z) => rise + ownGround(upper, x + tx, z + tz);
        const positions = [], uvs = [], normals = [];
        const width = Math.max(1, lower.width || 1), height = Math.max(1, lower.height || 1);
        for (const o of level.openings) {
            // The opening in the lower map's own tiles.
            const x0 = (side === "below" ? o.x - (level.x || 0) : o.x) - out, z0 = (side === "below" ? o.y - (level.y || 0) : o.y) - out, x1 = x0 + o.w + 2 * out, z1 = z0 + o.h + 2 * out;
            // Round it, each side walked so that it faces in: north (toward +z), east (-x), south (-z), west (+x).
            const sides = [[x0, z0, x1, z0, 0, 1, 0, -0.3], [x1, z0, x1, z1, -1, 0, 0.3, 0], [x1, z1, x0, z1, 0, -1, 0, 0.3], [x0, z1, x0, z0, 1, 0, -0.3, 0]];
            let along = 0;
            for (const [ax, az, bx, bz, nx, nz, ox, oz] of sides) {
                const length = Math.hypot(bx - ax, bz - az), steps = Math.max(1, Math.round(length));
                for (let i = 0; i < steps; i++) {
                    const p = [ax + (bx - ax) * i / steps, az + (bz - az) * i / steps], q = [ax + (bx - ax) * (i + 1) / steps, az + (bz - az) * (i + 1) / steps];
                    // As tall as the ground just outside the opening there.
                    const tp = Math.max(bottom + 0.1, groundAt(p[0] + ox, p[1] + oz)), tq = Math.max(bottom + 0.1, groundAt(q[0] + ox, q[1] + oz));
                    const a0 = along + length * i / steps, a1 = along + length * (i + 1) / steps;
                    const corners = [[p, bottom, a0], [q, bottom, a1], [q, tq, a1], [p, bottom, a0], [q, tq, a1], [p, tp, a0]];
                    for (const [at, y, a] of corners) {
                        positions.push(at[0], y, at[1]); normals.push(nx, 0, nz);
                        // Laid at the picture's own scale on the room: its texture repeats over the room's width (and its height, or the map's length).
                        if (kind === "walls") uvs.push(a / width, 1 - (top + 2 - y) / Math.max(1, top));
                        else uvs.push(a / width, y / height);
                    }
                }
                along += length;
            }
        }
        if (!positions.length) { L.linings[side] = { key, scene: lowerScene, mesh: null }; return null; }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
        geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
        geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
        const mesh = new THREE.Mesh(geometry, source.material);
        mesh.name = "level-lining";
        mesh.renderOrder = source.renderOrder;
        mesh.userData.levelLining = kind;
        mesh.updateMatrix();
        mesh.matrixAutoUpdate = false;
        source.parent.add(mesh);
        L.linings[side] = { key, scene: lowerScene, mesh };
        return mesh;
    };

    /**
     * Whether the map over this one is seen from over this map's top: an eye above the room's ceiling, where the
     * ceiling itself is not drawn (it faces in) and the room is looked down into. The map over is then not drawn,
     * nor the lining round its openings: the HD-2D, top-down and isometric cameras frame the screen from far
     * over the room, past the upper map's ground, and showed that map's ground and not the room (users, through
     * the owner, 2026-11-24: in the Demo's Reactor room those three cameras looked "bugged", High Lake 26 tiles
     * up lying over the picture). A camera on the player is held under the top (`clearCameraLevel`), so the
     * climb through an opening still looks up at it. It stays built: a camera that comes down shows it at once.
     */
    L.overhead = function(mapData, side, eye) {
        return side === "above" && !!eye && Number.isFinite(eye.y) && eye.y > R.levelTop(mapData);
    };

    /**
     * Whether any opening to `side` on a closed room could be seen from `camera` (or an active portal/mirror frustum).
     * Inside an enclosed room with opaque walls and ceiling/floor, every sight ray into `level:above` (`y >= top`) or
     * `level:below` (`y <= floor`) must pass through one of the opening apertures. When every aperture box lies outside
     * the view frustum, hiding `body.group` skips projecting, culling, and shading the entire adjacent map.
     */
    L.openingsInView = function(mapData, side, level, other, camera) {
        if (!level || level.sky || !Array.isArray(level.openings) || !level.openings.length) return true;
        const room = R.roomFor ? R.roomFor(mapData) : null;
        const hasTerrainFloor = !!(R.terrainOf && R.terrainOf(mapData)) && !(mapData.reactor3d && mapData.reactor3d.noGround);
        if (side === "above" && !(room && room.ceiling)) return true;
        if (side === "below" && !(room && room.floor) && !hasTerrainFloor) return true;
        const THREE = root.THREE;
        if (!THREE || !camera || !camera.projectionMatrix || !camera.matrixWorldInverse) return true;
        if (side === "above" && R.Reflections && R.Reflections.enabled && R.Reflections.enabled() && R.Reflections.idle && !R.Reflections.idle()) return true;
        const pos = camera.position;
        if (!pos || pos.x < -0.5 || pos.x > mapData.width + 0.5 || pos.z < -0.5 || pos.z > mapData.height + 0.5) return true;
        const top = R.levelTop(mapData);
        const floorY = Math.min(0, R.levelBase ? R.levelBase(mapData, side, level) : 0);
        if (side === "above" && !(pos.y < top - 0.25)) return true;
        if (side === "below" && !hasTerrainFloor && !(pos.y > floorY + 0.25)) return true;
        if (camera.updateMatrixWorld) camera.updateMatrixWorld();
        const mat = L._cullMat || (L._cullMat = new THREE.Matrix4());
        const frustum = L._cullFrustum || (L._cullFrustum = new THREE.Frustum());
        const box = L._cullBox || (L._cullBox = new THREE.Box3());
        frustum.setFromProjectionMatrix(mat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        const rise = R.levelRise(mapData, side, level, other) || (side === "above" ? top : 0);
        const extras = R.extraViewFrustums;
        const player = root.$gamePlayer;
        const rimAt = (o) => {
            if (!hasTerrainFloor) return floorY;
            const cx = o.x + (o.w || 1) * 0.5, cz = o.y + (o.h || 1) * 0.5;
            const elev = R.elevationAt ? R.elevationAt(mapData, Math.floor(cx), Math.floor(cz)) : 0;
            const terr = R.terrainHeightAt ? R.terrainHeightAt(mapData, cx, cz) : 0;
            return elev + terr;
        };
        for (let i = 0; i < level.openings.length; i++) {
            const o = level.openings[i];
            if (side === "above") {
                if (pos.x >= o.x - 3 && pos.x <= o.x + o.w + 3 && pos.z >= o.y - 3 && pos.z <= o.y + o.h + 3) return true;
                if (player && player._realX >= o.x - 3 && player._realX <= o.x + o.w + 3 && player._realY >= o.y - 3 && player._realY <= o.y + o.h + 3) {
                    const alt = Number(player._reactorAlt) || 0;
                    if (alt > top * 0.35 || player._reactorOnLadder) return true;
                }
                box.min.set(o.x - 2, top - 2, o.y - 2);
                box.max.set(o.x + o.w + 2, Math.max(top, rise) + 4, o.y + o.h + 2);
            } else {
                const rim = rimAt(o);
                if (player && player._reactorOnLadder && player._realX >= o.x - 2 && player._realX <= o.x + o.w + 2 && player._realY >= o.y - 2 && player._realY <= o.y + o.h + 2) return true;
                if (pos.x >= o.x - 1 && pos.x <= o.x + o.w + 1 && pos.z >= o.y - 1 && pos.z <= o.y + o.h + 1 && pos.y >= rim - 2) return true;
                // Far away at a shallow ground angle a small opening below is foreshortened out of sight.
                const dx = Math.max(o.x - pos.x, 0, pos.x - (o.x + o.w)), dz = Math.max(o.y - pos.z, 0, pos.z - (o.y + o.h));
                const dist = Math.hypot(dx, dz), maxSpan = Math.max(o.w || 1, o.h || 1);
                if (dist > maxSpan * 4 + 14 && (pos.y - rim) < dist * 0.35) continue;
                box.min.set(o.x - 1, rim - 2, o.y - 1);
                box.max.set(o.x + o.w + 1, rim + 0.75, o.y + o.h + 1);
            }
            if (frustum.intersectsBox(box)) return true;
            if (extras && extras.length) {
                for (let k = 0; k < extras.length; k++) if (extras[k] && extras[k].intersectsBox(box)) return true;
            }
        }
        return false;
    };

    /** How far under and over the upper map's ground what faces up is cut inside an opening (its floor's picture and its tiles lie a little under it). */
    L.GROUND_UNDER = 0.12;
    L.GROUND_OVER = 0.04;

    /** Once a frame: the levels of the map played are read, built a part a frame, and their openings cut. */
    L.update = function(live) {
        const cut = L.cutUniforms(), scene = live && live.scene, mapData = root.$dataMap;
        if (L.main !== scene) { L.drop(); L.main = scene || null; }
        cut.rrLvlCount.value = 0;
        cut.rrLvlOver.value[0] = L.NO_CROP;
        cut.rrLvlTop.value = -1e9;
        cut.rrLvlRock.value[0] = 0; cut.rrLvlRock.value[1] = 0;
        if (!L.enabled || !scene || !scene._scene || !mapData) { if (!L.enabled) L.drop(); return; }
        const levels = R.levelsOf(mapData);
        const hasLevels = levels !== R.NO_LEVELS && (levels.above || levels.below);
        // Reset main's clip once after adopting a former level body (zero work on maps without levels).
        if (scene._rrLvlClipSig !== "main") {
            L.applyClip(scene, 0, 0, 0, true, null);
            scene._rrLvlClipSig = "main";
        }
        // Flush deferred surround mountain ring from L.adopt / O.adopt across two quiet frames
        // (frame 1 computes surround geometry; frame 2 uploads & attaches meshes) respecting FrameBudget.
        if (scene._rrPendingSurround && scene.addSurround) {
            const fNow = root.Graphics ? root.Graphics.frameCount : 0;
            const FB = R.FrameBudget;
            const overdue = fNow > (scene._rrPendingSurroundAt || 0) + 75;
            const budgetOk = overdue || !FB || typeof FB.canRun !== "function" || FB.canRun("surround", 3.0);
            if (fNow > (scene._rrPendingSurroundAt || 0) + 24 && (!N.mainBusy(scene) || overdue) && budgetOk) {
                const pendingMap = scene._rrPendingSurround;
                if (!scene._rrPendingSurroundBuilt) {
                    const saidP = R.surroundOf(pendingMap);
                    if (!saidP) {
                        scene._rrPendingSurround = null;
                    } else {
                        try {
                            const noneP = scene._surroundNone || null, surroundP = R.surroundPastNeighbors(saidP, noneP);
                            const builtP = R.surroundGeometry(pendingMap, surroundP, {
                                floorY: R.PARALLAX_GROUND_DROP - R.PARALLAX_LAYER_STEP,
                                weak: !!(R.isWeakGpu && R.isWeakGpu()),
                                none: noneP,
                                origin: scene._surroundOrigin || null,
                                seamStyles: R.surroundSeamStyles ? R.surroundSeamStyles(scene, surroundP) : null
                            });
                            scene._rrPendingSurroundBuilt = { none: noneP, built: builtP };
                            N._builtAt = fNow;
                        } catch (error) {
                            scene._rrPendingSurround = null;
                            scene._rrPendingSurroundBuilt = null;
                        }
                    }
                } else {
                    const prebuilt = scene._rrPendingSurroundBuilt;
                    scene._rrPendingSurround = null;
                    scene._rrPendingSurroundBuilt = null;
                    N._builtAt = fNow;
                    scene._rrAdoptQuietUntil = Math.max(scene._rrAdoptQuietUntil || 0, fNow);
                    try { scene.addSurround(pendingMap, prebuilt); } catch (error) { /* the map stands without it */ }
                }
            }
        }
        const bothSides = !!(levels.above && levels.below);
        const clipSeen = hasLevels && bothSides ? (L._clipSeen || (L._clipSeen = new Set())) : null;
        if (clipSeen) clipSeen.clear();
        const frame = root.Graphics ? root.Graphics.frameCount : 0;
        const cam = (live && live.camera) || (live && live.viewport && live.viewport.camera ? live.viewport.camera() : null);
        let blend = 1;
        for (const side of R.LEVEL_SIDES) {
            const level = levels[side], sky = !!(level && level.sky), open = !!(level && level.openings && level.openings.length) || sky;
            let body = L.bodies ? L.bodies[side] : null;
            if (body && !open) { L.remove(side); body = null; }
            if (!open) L.unline(side);
            if (!open || N.crossing) continue;
            const record = N.request(level.map);
            if (!record || record.state !== "ready" || !record.map) continue;
            // Always keep the played map's ceiling/floor opening cuts and wall linings active even before the other level's world finishes staging.
            if (!sky) {
                const preOverhead = L.overhead(mapData, side, live.camera ? live.camera.position : null);
                L.cutFor(cut, mapData, side, level, record.map);
                if (side === "below" && body) L.under(cut, body, record.map);
                L.rock(cut, mapData);
                if (body && !(L.linings[side] && L.linings[side].key === null && (L._lineTick = (L._lineTick || 0) + 1) % 20)) L.line(scene, mapData, side, level, record.map, body);
                const preLining = L.linings[side];
                if (preLining && preLining.mesh && side === "above") preLining.mesh.visible = !preOverhead;
            }
            if (!N.measured(record)) continue;
            const inView = sky || !L.CULL_OPENINGS || L.openingsInView(mapData, side, level, record.map, cam);
            const deferBuild = (!inView || sky) && !!(live.warming || (!N._dark && N.mainBusy(scene)));
            const key = levelKey(level, R.levelRise(mapData, side, level, record.map));
            // (The world left through the opening: it stands where this map's entry says the map there does.)
            if (body && body.key === null && body.mapId === level.map) body.key = key;
            if (body && body.key !== key) { L.remove(side); body = null; }
            if (!body) {
                if (deferBuild || (!inView && !N.spend(frame))) continue;
                const sheets = tilesetBitmaps(record.map);
                if (!inView && sheets.some(bitmap => bitmap && bitmap.isReady && !bitmap.isReady())) continue;
                body = L.add(scene, mapData, side, level, record);
                if (body && !N._dark) N._builtAt = frame;
            }
            if (!body) continue;
            // The world of the map over this one as it was played: the light one is built and takes its place.
            if (body.played && side === "above" && !sky) body = L.lighten(scene, mapData, side, level, record, body, key);
            else if (L.fresh && L.fresh.side === side) L.unfresh();
            if (body.stage && !deferBuild && N.spend(frame)) { try { N.stage(body); } catch (error) { body.stage = 0; } }
            if (!body.stage && !deferBuild && !sky) {
                if (body.settle > 0) { if (N.spend(frame)) N.settle(body); }
                else if (body.masks >= 0 && body.record && N.upkeep(frame)) N.mask(body);
            }
            // Open sky: the whole map there, seen from anywhere, with no cut, no lining and no sky of its own.
            // (Open sky: the map played draws the one sky; the other's is not stood round anything.)
            // Near the crossing its sky shows behind this one's, which fades to half at the middle (L.skyBlend).
            if (sky) { body.group.visible = true; L.unline(side); L.applyClip(body.scene, 0, 0, 0, false, clipSeen); blend = Math.min(blend, L.skyBlend(body, mapData, side, level, record.map, live.camera ? live.camera.position : null)); continue; }
            const overhead = L.overhead(mapData, side, live.camera ? live.camera.position : null);
            body.group.visible = !overhead;
            if (body.group.visible && !inView) body.group.visible = false;
            if (!(L.linings[side] && L.linings[side].key === null && (L._lineTick || 0) % 20)) L.line(scene, mapData, side, level, record.map, body);
            const lining = L.linings[side];
            if (lining && lining.mesh && side === "above") lining.mesh.visible = !overhead;
            if (side === "below") L.under(cut, body, record.map);
            const clip = L.clipRange(side, mapData, level);
            const clipSig = bothSides ? null : `${clip[0]},${clip[1]},${clip[2]}|${body.stage}|${body.scene._meshes ? body.scene._meshes.length : 0}|${body.scene._materials ? body.scene._materials.length : 0}`;
            if (bothSides || body.scene._rrLvlClipSig !== clipSig) {
                L.applyClip(body.scene, clip[0], clip[1], clip[2], false, clipSeen);
                body.scene._rrLvlClipSig = clipSig;
            }
            // Its sky is laid with its world a few frames after it is stood, so it is seen to each frame: the map
            // under shows none, the map over shows its own up through the openings only (L.sky). (Shown whole, the
            // upper map's sky covered the picture of a room under it, 2026-11-13.)
            if (body.group.visible) L.sky(body, live.camera ? live.camera.position : null);
        }
        L.fade(scene._sky, blend);
    };

    /**
     * How near a crossing under open sky the other map's sky shows behind this one's (tiles from the middle). At 60 a
     * dogfight just over the crossing into Orbit was fought under half a blue sky (owner, 2026-12-02).
     */
    L.BLEND = 15;

    /**
     * The other map's sky under open sky: hidden, or within L.BLEND of the crossing stood round the eye, whole.
     * Gives how much of this map's own sky shows over it: 1 away from the crossing, a half at its middle, where
     * the map there shows its own the same half over this one's, so nothing jumps as it is crossed.
     */
    L.skyBlend = function(body, mapData, side, level, other, eye) {
        const sky = body && body.scene ? body.scene._sky : null;
        if (!sky) return 1;
        const away = eye ? Math.abs(eye.y - R.levelMiddle(mapData, side, level, other, true)) : Infinity;
        if (!(away < L.BLEND)) { if (sky.visible) sky.visible = false; return 1; }
        L.fade(sky, 1);
        sky.visible = true;
        const window = sky.material && sky.material.userData ? sky.material.userData.rrSkyWindow : null;
        if (window) window.value = 0;
        sky.position.set(eye.x - body.offset.x, eye.y - body.rise, eye.z - body.offset.z);
        sky.updateMatrix();
        return 0.5 + 0.5 * away / L.BLEND;
    };

    /** A sky drawn at `opacity` over what is behind it (see-through only while it is under 1). */
    L.fade = function(sky, opacity) {
        const material = sky && sky.material;
        if (!material) return;
        const see = opacity < 0.999;
        if (material.transparent !== see) { material.transparent = see; material.needsUpdate = true; }
        material.opacity = see ? opacity : 1;
    };


    // The custom openings drawn: a surface each where it is, glowing and turning, sparks going round its rim and out of
    // it; one that leads nowhere yet is dimmer. A new one grows open; one gone through flares (`O.flare`).
    O.group = null; O.scene = null; O.drawn = null; O.time = null; O.born = new Map(); O.flares = new Map();
    /** Frames an end takes to open, and a flare to fade; sparks round each end. */
    O.OPEN_FRAMES = 24; O.FLARE_FRAMES = 30; O.SPARKS = 36;
    /** Shader lines: `p` (-1 to 1 across the surface) measured from the shape's middle, 0 there and 1 at its outline (`rrShape`: 0 round, 1 square, 2 triangle). */
    O.SHAPE_GLSL = [
        "uniform float rrShape;",
        // The triangle's corners (-1,-1), (1,-1), (0,1): its middle the centre of its inner circle, 0.618 across to each side.
        "vec2 rrShapeMid() { return rrShape > 1.5 ? vec2(0.0, -0.382) : vec2(0.0); }",
        "float rrShapeR(vec2 p) {",
        "  if (rrShape > 1.5) { float d = min(1.0 + p.y, (1.0 - 2.0 * abs(p.x) - p.y) / 2.2360680); return 1.0 - d / 0.618034; }",
        "  if (rrShape > 0.5) return max(abs(p.x), abs(p.y));",
        "  return length(p);",
        "}"
    ].join("\n");
    O.shapeIndex = shape => Math.max(0, O.SHAPES.indexOf(shape));
    O.material = function(color, linked, shape, plain) {
        const THREE = root.THREE;
        const material = new THREE.ShaderMaterial({
            uniforms: { rrTime: O.time || (O.time = { value: 0 }), rrColor: { value: new THREE.Color(color) }, rrLinked: { value: linked ? 1 : 0 }, rrFlare: { value: 0 },
                rrShape: { value: O.shapeIndex(shape) }, rrPlain: { value: plain ? 1 : 0 },
                // The other side, drawn from there (`O.prepareViews`): its picture, whether there is one this frame, and
                // the pixels of the draw it is looked up by (the picture is the whole view, as the screen is).
                rrView: { value: null }, rrViewOn: { value: 0 }, rrViewport: { value: new THREE.Vector4(0, 0, 1, 1) }, rrViewMix: O.viewMix || (O.viewMix = { value: O.VIEW_MIX }) },
            vertexShader: "varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
            fragmentShader: [
                "uniform float rrTime; uniform vec3 rrColor; uniform float rrLinked; uniform float rrFlare; varying vec2 vUv;",
                "uniform sampler2D rrView; uniform float rrViewOn; uniform vec4 rrViewport; uniform float rrViewMix; uniform float rrPlain;",
                O.SHAPE_GLSL,
                "void main() {",
                "  vec2 p = vUv * 2.0 - 1.0; float r = rrShapeR(p); vec2 q = p - rrShapeMid(); float a = atan(q.y, q.x);",
                // A plain opening: no swirl, glow or sparks. The far side fills it to its outline (a dark hole while there is no picture of it).
                "  if (rrPlain > 0.5) {",
                "    float inside = 1.0 - smoothstep(0.97, 1.0, r);",
                "    vec3 hole = rrColor * 0.06 + vec3(0.015, 0.02, 0.03);",
                "    float shut = mix(0.55, 0.92, rrLinked);",
                "    if (rrViewOn > 0.5) { hole = texture2D(rrView, (gl_FragCoord.xy - rrViewport.xy) / rrViewport.zw).rgb; shut = 1.0; }",
                "    vec3 lit = hole + vec3(rrFlare * 0.6);",
                "    if (inside * shut < 0.02) discard;",
                "    gl_FragColor = vec4(lit, inside * shut);",
                "    return;",
                "  }",
                "  float edge = 1.0 - smoothstep(0.88, 1.0, r);",
                "  float swirl = 0.5 + 0.5 * sin(a * 3.0 + r * 9.0 - rrTime * 3.0);",
                "  float rim = smoothstep(0.7, 0.93, r) * edge;",
                "  float core = (1.0 - smoothstep(0.0, 0.75, r)) * rrLinked;",
                "  vec3 col = mix(rrColor * 0.25, rrColor * 1.8, clamp(swirl * 0.55 + rim, 0.0, 1.0)) + vec3(rim * 0.35 + rrFlare * 0.8);",
                "  col = mix(col, rrColor * 0.15 + vec3(0.02, 0.03, 0.06), core * 0.45);",
                "  float alpha = edge * mix(0.3, 0.95, max(rim, swirl * rrLinked)) * mix(0.45, 1.0, rrLinked) + rrFlare * edge * 0.3;",
                // The far side seen through it, under a veil of the swirl: most of it inside the rim, none at the rim.
                "  if (rrViewOn > 0.5) {",
                "    vec2 suv = (gl_FragCoord.xy - rrViewport.xy) / rrViewport.zw;",
                "    float inner = edge * (1.0 - rim) * (1.0 - rrFlare * 0.5);",
                "    vec3 far = texture2D(rrView, suv).rgb;",
                "    col = mix(col, far + rrColor * swirl * 0.12 * (1.0 - step(0.999, rrViewMix)), inner * rrViewMix);",
                "    alpha = max(alpha, inner * 0.97);",
                "  }",
                "  if (alpha < 0.02) discard;",
                "  gl_FragColor = vec4(col, min(alpha, 1.0));",
                "}"
            ].join("\n"),
            // (A plain opening is a way through, with nothing to see from behind it: a camera behind whoever came out
            // looked at them through its dark back.)
            transparent: true, depthWrite: false, side: plain ? THREE.FrontSide : THREE.DoubleSide
        });
        material.__rrUrgent = true;
        return material;
    };
    /** Sparks going round an end's rim and drifting out of it (in the surface's own measure: across, up, out). */
    O.sparks = function(color, w, h, shape) {
        const THREE = root.THREE, n = O.SPARKS, seeds = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { seeds[i * 3] = Math.random(); seeds[i * 3 + 1] = Math.random(); seeds[i * 3 + 2] = Math.random(); }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(seeds, 3));
        const material = new THREE.ShaderMaterial({
            uniforms: { rrTime: O.time, rrColor: { value: new THREE.Color(color) }, rrHalf: { value: new THREE.Vector2(w / 2, h / 2) }, rrFlare: { value: 0 }, rrShape: { value: O.shapeIndex(shape) } },
            vertexShader: [
                "uniform float rrTime; uniform vec2 rrHalf; uniform float rrFlare; uniform float rrShape; varying float vFade;",
                "void main() {",
                "  vec3 s = position; float life = fract(s.y + rrTime * (0.35 + 0.3 * s.z));",
                "  float a = s.x * 6.2832 + rrTime * (0.6 + s.z);",
                "  float ring = 0.92 + 0.12 * sin(rrTime * 2.0 + s.y * 20.0) + rrFlare * 0.3;",
                // Round its outline: a circle's, a square's, or the triangle's from its middle.
                "  vec2 d = vec2(cos(a), sin(a)), mid = vec2(0.0);",
                "  if (rrShape > 1.5) { mid = vec2(0.0, -0.382); float t = 1000.0; if (d.y < 0.0) t = min(t, (mid.y + 1.0) / -d.y); float den = 2.0 * abs(d.x) + d.y; if (den > 0.0) t = min(t, (1.0 - mid.y) / den); d *= t; }",
                "  else if (rrShape > 0.5) d /= max(abs(d.x), abs(d.y));",
                "  vec2 o = mid + d * ring;",
                "  vec3 at = vec3(o.x * rrHalf.x, o.y * rrHalf.y, life * (0.5 + rrFlare));",
                "  vFade = (1.0 - life) * smoothstep(0.0, 0.15, life);",
                "  vec4 mv = modelViewMatrix * vec4(at, 1.0);",
                "  gl_PointSize = clamp((6.0 + 6.0 * s.z) * (1.0 + rrFlare) * 30.0 / max(1.0, -mv.z), 1.5, 24.0);",
                "  gl_Position = projectionMatrix * mv;",
                "}"
            ].join("\n"),
            fragmentShader: [
                "uniform vec3 rrColor; varying float vFade;",
                "void main() { vec2 q = gl_PointCoord * 2.0 - 1.0; float d = dot(q, q); if (d > 1.0) discard;",
                "  gl_FragColor = vec4(mix(rrColor, vec3(1.0), 0.45) * (1.0 - d * 0.6), vFade * (1.0 - d)); }"
            ].join("\n"),
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
        });
        material.__rrUrgent = true;
        const points = new THREE.Points(geometry, material);
        points.frustumCulled = false;
        points.renderOrder = 6;
        return points;
    };
    /** An end gone through flares (its surface and its sparks), on this map. */
    O.flare = function(id) { O.flares.set(id, root.Graphics ? root.Graphics.frameCount : 0); };
    /** Where an end's surface stands: its middle, its size and how it is turned (a wall's faces into its tile). */
    O.placement = function(mapData, end) {
        const z = O.zOf(mapData, end), lift = 0.03;
        if (end.side === "floor" || end.side === "ceiling") return { x: end.x + end.w / 2, y: end.side === "floor" ? z + lift : z - lift, z: end.y + end.h / 2, w: end.w, h: end.h, rx: end.side === "floor" ? -Math.PI / 2 : Math.PI / 2, ry: 0 };
        const t = end.h || O.WALL_TALL, mid = z + t / 2;
        if (end.side === "north") return { x: end.x + end.w / 2, y: mid, z: end.y + lift, w: end.w, h: t, rx: 0, ry: 0 };
        if (end.side === "south") return { x: end.x + end.w / 2, y: mid, z: end.y + 1 - lift, w: end.w, h: t, rx: 0, ry: Math.PI };
        if (end.side === "west") return { x: end.x + lift, y: mid, z: end.y + end.w / 2, w: end.w, h: t, rx: 0, ry: Math.PI / 2 };
        return { x: end.x + 1 - lift, y: mid, z: end.y + end.w / 2, w: end.w, h: t, rx: 0, ry: -Math.PI / 2 };
    };
    O.clear = function() {
        if (R.extraViewFrustums) R.extraViewFrustums.length = 0;
        if (O.stopEffects) O.stopEffects();
        for (const mesh of O.group ? O.group.children : []) { const u = mesh.material && mesh.material.uniforms; if (u && u.rrViewOn) { u.rrViewOn.value = 0; u.rrView.value = null; } }
        if (O.group) {
            if (O.group.parent) O.group.parent.remove(O.group);
            O.group.traverse(child => { if (child.geometry) { try { child.geometry.dispose(); child.material.dispose(); } catch (error) { /* a renderer already gone */ } } });
        }
        O.group = null; O.scene = null; O.drawn = null;
    };
    /** The surfaces of a list of ends on a map, in a group (the game's each frame, the editor's at each edit). */
    O.build = function(mapData, list) {
        const THREE = root.THREE, group = new THREE.Group();
        group.name = "custom-openings";
        for (const end of list) {
            const at = O.placement(mapData, end), color = end.color || O.COLORS.map;
            const mesh = new THREE.Mesh(new THREE.PlaneGeometry(at.w, at.h), O.material(color, !!end.to, end.shape, end.plain));
            mesh.position.set(at.x, at.y, at.z);
            mesh.rotation.set(at.rx, at.ry, 0, "YXZ");
            mesh.updateMatrix();
            mesh.renderOrder = 5;
            mesh.name = "opening:" + end.id;
            mesh.userData.rrOpening = end.id;
            mesh.userData.rrKey = [end.x, end.y, end.z, end.side, end.w, end.h].join(",");
            mesh.userData.rrEnd = end;
            // The pixels of the draw it is in, read as it is drawn (a pass's own target, or the canvas).
            mesh.onBeforeRender = renderer => { const u = mesh.material && mesh.material.uniforms; if (u && u.rrViewOn && u.rrViewOn.value && typeof renderer.getCurrentViewport === "function") renderer.getCurrentViewport(u.rrViewport.value); };
            if (end.to && !end.plain) mesh.add(O.sparks(color, at.w, at.h, end.shape));
            group.add(mesh);
        }
        return group;
    };
    /** The editor's 3D view: the map's custom openings (and the ways back on it) where they are, drawn again at each edit. */
    O.drawEditor = function(editor) {
        const scene = editor && editor.mapScene && editor.mapScene._scene, map = editor && editor.currentMap && editor.currentMap();
        const old = editor && editor._rrOpenings;
        if (old) { if (old.parent) old.parent.remove(old); old.traverse(child => { if (child.geometry) { try { child.geometry.dispose(); child.material.dispose(); } catch (error) { /* gone */ } } }); editor._rrOpenings = null; }
        if (!root.THREE || !scene || !map) return null;
        const list = O.withBacks(O.of(map), Number(map.id) || 0);
        if (!list.length) return null;
        if (O.time) O.time.value = 1.5; else O.time = { value: 1.5 };
        O._edViewSig = "";
        editor._rrOpenings = O.build(map, list);
        scene.add(editor._rrOpenings);
        return editor._rrOpenings;
    };

    /** Each frame of a 3D map played: its ends drawn where they are, turning. Drawn again only when what is there changes. */
    O.update = function(live) {
        // The worlds the openings lead to, built ahead (`updateBodies`, below).
        if (O.updateBodies) { try { O.updateBodies(live); } catch (error) { if (typeof console !== "undefined") console.warn("Reactor3D: custom openings:", error); } }
        const THREE = root.THREE, scene = live && live.scene && live.scene._scene, mapData = root.$dataMap;
        if (!THREE || !scene || !mapData || !O.enabled) { if (O.group) O.clear(); return; }
        const list = O.here(mapData), frame = root.Graphics ? root.Graphics.frameCount : 0;
        // Fast-path steady-state when openings are already built on this scene, no animations/flares active, and
        // list length hasn't changed (avoids per-tick map/join string allocations on 15/16 ticks!).
        if (O.scene === scene && O._lastMapData === mapData && O._lastListLen === list.length
            && (!list.length || (O.group && O.group.parent))
            && !O.born.size && !O.flares.size && (frame & 15) !== 0) {
            if (O.time) O.time.value = frame / 60;
            if (list.length) O.updateEffects(scene);
            return;
        }
        O._lastMapData = mapData;
        O._lastListLen = list.length;
        const stamp = list.length ? list.map(e => [e.id, e.x, e.y, e.z, e.side, e.w, e.h, e.color, e.to ? e.to.map : 0, e.shape, e.plain].join(",")).join("|") : "";
        if (O.scene !== scene || O.drawn !== stamp || (O.group && !O.group.parent)) {
            // (An end that was there before is not opened again: a map entered shows its ends open.)
            const fresh = O.scene === scene, before = new Map();
            if (O.group) for (const child of O.group.children) before.set(child.userData.rrOpening, child.userData.rrKey);
            O.clear();
            O.scene = scene; O.drawn = stamp;
            if (!list.length) return;
            O.group = O.build(mapData, list);
            for (const mesh of O.group.children) if (fresh && before.get(mesh.userData.rrOpening) !== mesh.userData.rrKey) O.born.set(mesh.userData.rrOpening, frame);
            // Mount custom-openings directly on scene (toggled in MapScene.setPass alongside belowGroup) so
            // belowGroup stays 100% pure-static and eligible for native WebGPU GPURenderBundle replay!
            scene.add(O.group);
            scene._rrOpeningsGroup = O.group;
            scene.__rrMatDirty = true;
        }
        if (O.time) O.time.value = frame / 60;
        // Opening (it grows from its middle) and flaring.
        for (const mesh of O.group ? O.group.children : []) {
            const id = mesh.userData.rrOpening, born = O.born.get(id), flared = O.flares.get(id);
            const open = born === undefined ? 1 : Math.min(1, (frame - born) / O.OPEN_FRAMES);
            if (open >= 1 && born !== undefined) O.born.delete(id);
            const grow = 1 - Math.pow(1 - open, 3);
            const s = Math.max(0.02, grow);
            if (mesh.scale.x !== s || mesh.scale.y !== s || mesh.scale.z !== 1) {
                mesh.scale.set(s, s, 1);
            }
            const flare = flared === undefined ? 0 : Math.max(0, 1 - (frame - flared) / O.FLARE_FRAMES);
            if (flared !== undefined && flare <= 0) O.flares.delete(id);
            mesh.material.uniforms.rrFlare.value = Math.max(flare, 1 - grow);
            for (const child of mesh.children) if (child.material && child.material.uniforms && child.material.uniforms.rrFlare) child.material.uniforms.rrFlare.value = flare;
        }
        O.updateEffects(scene);
    };


    // Each end that leads somewhere wears its portal animation (`portalAnimation`: the gun's, or the opening's own), looped
    // over its surface: an Effekseer one is drawn in the scene where the end is (Reactor3D.spawnAnchoredAnimation, on a
    // holder of the end's own standing at its middle, turned as its surface is). It plays see-through (PORTAL_ALPHA) and
    // tinted toward the end's colour, so the far side shows through it. Owner, 2026-12-11: a portal effect from the
    // Forge "super-imposed on top of the existing", chosen in the gun's settings.
    O.PORTAL_ALPHA = 0.3;
    /**
     * Whether ends play their portal animations at all.
     */
    O.PORTAL_EFFECTS = true;
    /** How far the effect's tint is toward white from the end's colour (a full tint multiplied the blue horizon into mud). */
    O.PORTAL_TINT_WHITE = 0.7;
    /** The portal effect's size against the end (its disc a little inside the rim). */
    O.PORTAL_FILL = 0.9;
    /**
     * How many Effekseer units across a portal animation is taken to be, to fit it to its end: the Forge's Portal recipe
     * at its own size (6) draws its surface 6.9 across (2.3 × size × 0.5). The animation's Scale in the Database sizes
     * any other from there. (Taken as 2.3, the surface alone, it played three times too big: 20 tiles across a 7.)
     */
    O.PORTAL_UNITS = 6.9;
    O.effects = new Map();
    O.stopEffect = function(key) {
        const held = O.effects.get(key);
        O.effects.delete(key);
        if (!held) return;
        const spriteset = root.SceneManager && root.SceneManager._scene ? root.SceneManager._scene._spriteset : null;
        for (const entry of held.holder.anchored || []) {
            try { if (entry.fx3d && R.EffekseerScene) R.EffekseerScene.stop(entry.fx3d); } catch (error) { /* gone */ }
            try { if (spriteset && spriteset.removeAnimation && entry.sprite && entry.sprite.parent) spriteset.removeAnimation(entry.sprite); } catch (error) { /* gone */ }
            if (entry.standIn && entry.standIn.parent) entry.standIn.parent.removeChild(entry.standIn);
        }
        held.holder.anchored = [];
        if (held.holder.object && held.holder.object.parent) held.holder.object.parent.remove(held.holder.object);
    };
    O.stopEffects = function() { for (const key of Array.from(O.effects.keys())) O.stopEffect(key); };
    O.updateEffects = function(scene) {
        const THREE = root.THREE, player = root.$gamePlayer, animations = root.$dataAnimations;
        const live = O._liveEffectKeys || (O._liveEffectKeys = new Set());
        live.clear();
        // (None in a battle on the map: the battle draws no Effekseer effect of the map's.)
        if (O.PORTAL_EFFECTS && !(R.StandingMap && R.StandingMap.live) && THREE && scene && O.group && player && animations && R.spawnAnchoredAnimation && R.updateAnchoredAnimations) {
            for (const mesh of O.group.children) {
                const end = mesh.userData.rrEnd, id = end && end.to && !end.plain ? end.portalAnimation : 0;
                if (!(id > 0) || !animations[id]) continue;
                const key = mesh.userData.rrOpening + "|" + mesh.userData.rrKey + "|" + id;
                live.add(key);
                let held = O.effects.get(key);
                if (!held) {
                    const object = new THREE.Object3D();
                    object.name = "opening-effect:" + end.id;
                    // Only where the end is: its turn goes in `rotate` below. A holder turned as well was counted twice (the
                    // anchored effect adds its holder's yaw to `rotate`), so an east or west end's 90° became 180° and its
                    // disc stood square across the wall (owner, 2026-12-11: "perpendicular to the portal"). The end's turn
                    // is YXZ, Effekseer's rotation the same order.
                    object.position.copy(mesh.position);
                    scene.add(object);
                    object.updateMatrixWorld(true);
                    const animation = animations[id], size = Math.min(end.w, end.h || end.w) * O.PORTAL_FILL;
                    // The holder is as big as the end (its span: what the effect is sized and its screen box measured by,
                    // EffekseerScene.sync). One Effekseer unit is span / 26 tiles at the record's scale, so the disc
                    // (PORTAL_UNITS across) is `size` across at this factor.
                    object.userData.glbSize = { x: size, y: size, z: size };
                    const factor = 26 / O.PORTAL_UNITS * 100 / Math.max(1, animation.scale || 100);
                    const rotate = [mesh.rotation.x * 180 / Math.PI, mesh.rotation.y * 180 / Math.PI, 0];
                    const color = new THREE.Color(end.color || O.COLORS.map).lerp(new THREE.Color(1, 1, 1), O.PORTAL_TINT_WHITE);
                    held = { holder: { object, anchored: [] }, effect: { name: "opening:" + end.id, animation: id, loop: true, scale: factor, rotate, anchor: { offset: [0, 0, 0] } },
                        color, rrColor: [color.r * 255, color.g * 255, color.b * 255, O.PORTAL_ALPHA * 255] };
                    O.effects.set(key, held);
                    try { R.spawnAnchoredAnimation(held.effect, player, held.holder); } catch (error) { if (typeof console !== "undefined") console.warn("Reactor3D: an opening's portal animation could not be played.", error); }
                }
                try { R.updateAnchoredAnimations(held.holder); } catch (error) { /* the next frame */ }
                // Each play (a loop starts new ones) see-through and tinted.
                if (!held.plane) {
                    const out = new THREE.Vector3(0, 0, 1).applyQuaternion(mesh.quaternion);
                    held.plane = { position: mesh.position.clone().addScaledVector(out, 0.06), quaternion: mesh.quaternion.clone() };
                }
                // Each play (a loop starts new ones) see-through and tinted, its quad lying on the end (EffekseerScene.render).
                for (const entry of held.holder.anchored) if (entry.fx3d) { entry.fx3d.rrColor = held.rrColor; entry.fx3d.rrPlane = held.plane; }
            }
        }
        if (O.effects.size) {
            for (const key of O.effects.keys()) if (!live.has(key)) O.stopEffect(key);
        }
    };
    /** The quads the portal effects are drawn on, out of sight for a draw from elsewhere (a view through an end). */
    O.effectQuads = function(visible) {
        const eff = R.EffekseerScene;
        const passOk = !eff || eff._pass === "all" || eff._pass === "world" || eff._pass === "below";
        for (const held of O.effects.values()) for (const entry of held.holder.anchored) {
            const fx = entry.fx3d, quad = fx && fx.quad;
            // Never force an unready/empty 600x600 portal effect quad visible (which flashed a white sheet before first render).
            if (quad && quad.mesh) quad.mesh.visible = !!(visible && fx.ready === true && passOk);
        }
    };

    // The far side of each end that leads somewhere, seen through it: the main camera carried through the two ends (the
    // way in to the way out), drawn into a picture a frame before the frame's own draw (Viewport.renderPass), and shown
    // through the swirl (O.material). The end come out of is the picture's near plane, so the wall round it is not
    // drawn. An end leading to another map shows that map's world, built unseen where it stands (O.bodies): this map is
    // hidden for that draw and that world shown. Owner, 2026-12-11: "I'd like to be able to see the other map from the
    // other side (at least with animation over it so it might be semi-transparent)".
    O.VIEWS = true;
    /** The most ends seen through a frame (the nearest in sight), how far off one still is, and the picture's size against the screen's. */
    O.VIEW_MOST = 2; O.VIEW_REACH = 48; O.PLAIN_VIEW_REACH = 160; O.VIEW_SCALE = 0.5; O.VIEW_SCALE_WEAK = 0.35;
    /** How much of the far side shows inside the rim (the rest is the swirl over it). */
    O.VIEW_MIX = 0.74;
    O._viewTargets = new Map(); O._viewRefresh = -1; O._viewTick = 0; O._edViewSig = ""; O._edViewTick = 0; O._viewWarming = false;
    O.dropViews = function() { for (const target of O._viewTargets.values()) target.dispose(); O._viewTargets.clear(); O._edViewSig = ""; O._viewWarming = false; };
    /** Where an end's surface stands, as a matrix (no scale): `pose` is O.placement's. */
    O.poseMatrix = function(pose, out) {
        const THREE = root.THREE, q = O._viewQ || (O._viewQ = new THREE.Quaternion()), e = O._viewE || (O._viewE = new THREE.Euler());
        e.set(pose.rx, pose.ry, 0, "YXZ"); q.setFromEuler(e);
        return out.compose((O._viewP || (O._viewP = new THREE.Vector3())).set(pose.x, pose.y, pose.z), q, O._viewS || (O._viewS = new THREE.Vector3(1, 1, 1)));
    };
    /** The far end of `end` as a pose, on the map it is on (`there`: that map's data), its size the near end's. */
    O.farPose = function(end, there) {
        const to = end.to;
        return O.placement(there, { x: to.x, y: to.y, z: to.z, side: to.side, w: end.w, h: end.h });
    };
    /** `editor`: the editor's map view (RRMapOpeningView), `{ group, mapData }`: its ends and its map, drawn each frame it draws. */
    O.prepareViews = function(renderer, mapScene, scene, camera, editor) {
        const THREE = root.THREE, group = editor ? editor.group : O.group, mapData = editor ? editor.mapData : root.$dataMap;
        O._viewWarming = false;
        if (!O.VIEWS || !THREE || !renderer || !scene || !camera || !group || !group.parent || !mapData || !camera.isPerspectiveCamera) return;
        const weak = !!(R.isWeakGpu ? R.isWeakGpu() : (root.Graphics && root.Graphics.gpuTier === "weak"));
        if (!editor) {
            const refresh = root.Graphics ? (root.Graphics.refreshCount !== undefined ? root.Graphics.refreshCount : root.Graphics.frameCount) : 0;
            if (O._viewRefresh === refresh) return;
            O._viewRefresh = refresh;
        }
        const here = O.idOf(mapData), eye = (O._viewEye || (O._viewEye = new THREE.Vector3())).setFromMatrixPosition(camera.matrixWorld);
        const frustum = O._frustum || (O._frustum = new THREE.Frustum()), m = O._viewM || (O._viewM = new THREE.Matrix4());
        frustum.setFromProjectionMatrix(m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        const normal = O._viewN || (O._viewN = new THREE.Vector3()), toEye = O._viewTo || (O._viewTo = new THREE.Vector3());
        const wanted = O._viewWanted || (O._viewWanted = []);
        wanted.length = 0;
        for (const mesh of group.children) {
            const end = mesh.userData.rrEnd, u = mesh.material && mesh.material.uniforms;
            if (!u) continue;
            u.rrViewOn.value = 0;
            if (!end || !end.to || !mesh.visible) continue;
            // In sight, near enough, and seen from its front.
            normal.set(0, 0, 1).applyQuaternion(mesh.quaternion);
            if (normal.dot(toEye.subVectors(eye, mesh.position)) <= 0.05) continue;
            const away = eye.distanceTo(mesh.position);
            const reach = end.plain ? (O.PLAIN_VIEW_REACH || 160) : O.VIEW_REACH;
            if (away > reach) continue;
            if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
            const sphere = (O._viewSphere || (O._viewSphere = new THREE.Sphere())).copy(mesh.geometry.boundingSphere).applyMatrix4(mesh.matrixWorld);
            if (!frustum.intersectsSphere(sphere)) continue;
            let there = null, body = null;
            if (end.to.map === here) there = mapData;
            else {
                body = O.bodies.get(end.to.map);
                // Plain tunnel/doorway openings show the live 3D far-map view immediately as soon as the target scene exists
                // (never waiting 10s for 256 distant 512x512 terrain chunks to finish streaming!).
                const bodyReady = !!(body && body.record && body.record.map && (!body.stage || (end.plain && body.scene && body.scene._scene)));
                if (!bodyReady) continue;
                there = body.record.map;
            }
            wanted.push({ mesh, end, there, body, away });
        }
        // The views' frustums, for the lights the next frame chooses (Reactor3D.extraViewFrustums): kept until a frame draws none.
        const frustums = R.extraViewFrustums || (R.extraViewFrustums = []);
        if (!wanted.length) { frustums.length = 0; return; }
        wanted.sort((a, b) => a.away - b.away);
        let used = 0;
        const size = renderer.getDrawingBufferSize(O._viewSize || (O._viewSize = new THREE.Vector2()));
        const nearest = wanted[0].away;
        const limit = Math.min(wanted.length, O.VIEW_MOST);
        let anyPlain = false;
        for (let i = 0; i < limit; i++) if (wanted[i].end && wanted[i].end.plain) { anyPlain = true; break; }
        // Swirling translucent portals (Stargate Gun, etc.) read cleanly at 0.35x (0.25x weak) — 2x fewer pixels than
        // 0.5x while preserving full 0.5x sharpness on clear plain tunnel openings.
        const fullScale = anyPlain ? O.VIEW_SCALE : Math.min(O.VIEW_SCALE, 0.35);
        const scale = weak ? (nearest > 18 || !anyPlain ? 0.25 : O.VIEW_SCALE_WEAK) : fullScale;
        const w = Math.max(64, Math.round(size.x * scale)), h = Math.max(64, Math.round(size.y * scale));
        // Check whether all portal targets already exist at the right resolution for round-robin / skip reuse.
        let targetsReady = true;
        for (let i = 0; i < limit; i++) {
            const t = O._viewTargets.get(i);
            if (!t || t.width !== w || t.height !== h) { targetsReady = false; break; }
        }
        // In gameplay: near moving openings redraw smoothly (round-robin 1 portal/frame when 2 portals are in view
        // simultaneously so multi-portal scenes never triple full-scene render cost!); reuse cached portal textures
        // when the camera is completely still (refreshing every 4th frame for far-side animations).
        let renderOnlySlot = -1;
        if (!editor) {
            const q = camera.quaternion;
            let ids = `${here}|${w}x${h}`;
            for (let i = 0; i < limit; i++) {
                const wi = wanted[i];
                ids += `|${wi.end.id || i}:${wi.end.to.map}`;
            }
            const prev = O._gameViewState;
            const sameIds = !!(prev && prev.ids === ids);
            const still = !!(sameIds
                && Math.abs(eye.x - prev.ex) < 0.004 && Math.abs(eye.y - prev.ey) < 0.004 && Math.abs(eye.z - prev.ez) < 0.004
                && Math.abs(q.x * prev.qx + q.y * prev.qy + q.z * prev.qz + q.w * prev.qw) > 0.99999);
            const canSkip = still || (weak && nearest > 18);
            if (targetsReady && canSkip && sameIds && prev.skipLeft > 0) {
                prev.skipLeft--;
                for (let i = 0; i < limit; i++) {
                    const wm = wanted[i].mesh, u = wm.material.uniforms, t = O._viewTargets.get(i);
                    u.rrView.value = t.texture; u.rrViewOn.value = 1;
                    if (R.WebGPU && R.WebGPU.Materials && wm.material && wm.material.__rrOpeningUniforms) {
                        R.WebGPU.Materials.syncDynamicProps(wm.__rrOrigMat || wm.material, wm.material);
                    }
                }
                return;
            }
            // When 2 portals are simultaneously in view and warmed, alternate 1 portal render per frame (still 60-72 Hz each!).
            if (limit > 1 && targetsReady && sameIds && !still) {
                renderOnlySlot = (O._viewSlot = ((O._viewSlot || 0) + 1) % limit);
            }
            O._gameViewState = { ids, ex: eye.x, ey: eye.y, ez: eye.z, qx: q.x, qy: q.y, qz: q.z, qw: q.w, skipLeft: still ? 3 : (weak && nearest > 18 ? 1 : 0) };
        }
        // In the editor, reuse the already-rendered portal texture when the camera and opening set are unchanged
        // (and draw every other moving frame on weak GPUs) so background animations don't re-render adjacent maps every frame.
        if (editor) {
            const q = camera.quaternion;
            const limit = Math.min(wanted.length, O.VIEW_MOST);
            let sig = `${here}|${w}x${h}|${Math.round(eye.x * 1e3)},${Math.round(eye.y * 1e3)},${Math.round(eye.z * 1e3)},${Math.round(q.x * 1e3)},${Math.round(q.y * 1e3)},${Math.round(q.z * 1e3)},${Math.round(q.w * 1e3)}|${Math.round(camera.fov * 10)}|${Math.round(camera.aspect * 1e3)}`;
            let allReady = true;
            for (let i = 0; i < limit; i++) {
                const wi = wanted[i], t = O._viewTargets.get(i);
                sig += `|${wi.end.id || i}:${wi.end.to.map}:${wi.body ? wi.body.viewKey || '' : ''}`;
                if (!t || t.width !== w || t.height !== h) allReady = false;
            }
            const unchanged = sig === O._edViewSig;
            if (allReady && (unchanged || (weak && (O._edViewTick++ & 1)))) {
                for (let i = 0; i < limit; i++) {
                    const wm = wanted[i].mesh, u = wm.material.uniforms, t = O._viewTargets.get(i);
                    u.rrView.value = t.texture; u.rrViewOn.value = 1;
                    if (R.WebGPU && R.WebGPU.Materials && wm.material && wm.material.__rrOpeningUniforms) {
                        R.WebGPU.Materials.syncDynamicProps(wm.__rrOrigMat || wm.material, wm.material);
                    }
                }
                return;
            }
            O._edViewSig = sig;
        }
        const view = O._viewCamera || (O._viewCamera = new THREE.PerspectiveCamera());
        const A = O._viewA || (O._viewA = new THREE.Matrix4()), B = O._viewB || (O._viewB = new THREE.Matrix4());
        const turn = O._viewTurn || (O._viewTurn = new THREE.Matrix4().makeRotationY(Math.PI));
        const previous = renderer.getRenderTarget();
        const isWebGPU = !!(renderer.backend && renderer.backend.isWebGPUBackend);
        if (!isWebGPU && typeof renderer.resetState === "function") renderer.resetState();
        // Ensure newly placed portal meshes/sparks are upgraded once on WebGPU before the first portal render.
        if (isWebGPU && R.WebGPU && R.WebGPU.Materials && scene.__rrPortalPrepVer !== O.version) {
            scene.__rrPortalPrepVer = O.version;
            R.WebGPU.Materials.prepareScene(scene);
        }
        const kids = scene.children, shown = [];
        let anyHidden = false;
        try {
            group.visible = false;
            O.effectQuads(false);
            for (let i = 0; i < limit; i++) {
                const { mesh, end, there, body } = wanted[i];
                if (renderOnlySlot >= 0 && i !== renderOnlySlot) {
                    const cached = O._viewTargets.get(i);
                    if (cached) {
                        const u = mesh.material.uniforms;
                        u.rrView.value = cached.texture; u.rrViewOn.value = 1;
                        if (isWebGPU && R.WebGPU && R.WebGPU.Materials && mesh.material && mesh.material.__rrOpeningUniforms) {
                            R.WebGPU.Materials.syncDynamicProps(mesh.__rrOrigMat || mesh.material, mesh.material);
                        }
                        if (frustums[used]) used++;
                        continue;
                    }
                }
                const far = O.farPose(end, there);
                // The eye carried through: out of the near end's frame, turned about, into the far end's.
                O.poseMatrix(far, B);
                A.compose(mesh.position, mesh.quaternion, O._viewS || (O._viewS = new THREE.Vector3(1, 1, 1)));
                const carried = m.copy(B).multiply(turn).multiply(A.invert()).multiply(camera.matrixWorld);
                carried.decompose(view.position, view.quaternion, view.scale);
                view.fov = camera.fov; view.aspect = camera.aspect; view.near = camera.near; view.far = camera.far;
                if (isWebGPU && THREE.WebGPUCoordinateSystem !== undefined) view.coordinateSystem = THREE.WebGPUCoordinateSystem;
                view.updateMatrixWorld(true);
                const plain = (camera.userData && camera.userData.rrPlainProjection) || camera.projectionMatrix;
                view.projectionMatrix.copy(plain);
                // The far end's surface as the near plane: what stands behind it (its wall / cliff) is not drawn.
                const rotB = (O._viewRotB || (O._viewRotB = new THREE.Matrix4())).extractRotation(B);
                const n = (O._viewFarN || (O._viewFarN = new THREE.Vector3())).set(0, 0, 1).applyMatrix4(rotB);
                const p = (O._viewFarP || (O._viewFarP = new THREE.Vector3())).setFromMatrixPosition(B);
                const plane = (O._viewPlane || (O._viewPlane = new THREE.Plane())).setFromNormalAndCoplanarPoint(n, p).applyMatrix4(view.matrixWorldInverse);
                const clip = (O._viewClip || (O._viewClip = new THREE.Vector4())).set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
                const e = view.projectionMatrix.elements;
                const q = (O._viewQ4 || (O._viewQ4 = new THREE.Vector4())).set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
                if (!O._viewNoClip) {
                    const denom = clip.dot(q);
                    if (isWebGPU) {
                        // WebGPU clip depth z_ndc in [0, 1]: z_clip = 0 on the portal plane and z_clip = w_clip at far corner q.
                        if (Math.abs(denom) > 1e-6) {
                            clip.multiplyScalar(1 / denom);
                            e[2] = clip.x; e[6] = clip.y; e[10] = clip.z - 0.0015; e[14] = clip.w;
                        }
                    } else if (Math.abs(denom) > 1e-6) {
                        clip.multiplyScalar(2 / denom);
                        e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1 - 0.003; e[14] = clip.w;
                    }
                }
                view.projectionMatrixInverse.copy(view.projectionMatrix).invert();
                let target = O._viewTargets.get(i);
                if (!target) {
                    const TargetCtor = (isWebGPU && THREE.RenderTarget) ? THREE.RenderTarget : THREE.WebGLRenderTarget;
                    target = new TargetCtor(w, h, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
                    if (!isWebGPU && R.sharePassOutput) R.sharePassOutput(target);
                    O._viewTargets.set(i, target);
                }
                else if (target.width !== w || target.height !== h) target.setSize(w, h);
                // Another map: only its world is drawn (this map's hidden for the draw), its sky round the eye.
                if (body) {
                    for (const child of kids) if (child !== body.group && child.visible) { child.visible = false; shown.push(child); }
                    body.group.visible = true;
                    if (scene.matrixWorldAutoUpdate === false) body.group.updateMatrixWorld();
                    const sky = body.scene && body.scene._sky;
                    if (sky) { sky.visible = true; sky.position.copy(view.position); sky.updateMatrix(); sky.updateMatrixWorld(true); }
                }
                let hiddenPortal = null, portalHolders = 0, portalLods = null;
                try {
                    // Only prepare external target-map bodies here; same-map scenes are already prepared by prepareFrame.
                    if (isWebGPU && body && R.WebGPU && R.WebGPU.Materials) {
                        const bCh = body.group.children;
                        let bSig = bCh ? bCh.length : 0;
                        if (body.scene && body.scene._scene && body.scene._scene.children) {
                            const scCh = body.scene._scene.children;
                            for (let si = 0; si < scCh.length; si++) {
                                const scC = scCh[si];
                                bSig += (scC && scC.children ? scC.children.length * 17 : 1);
                            }
                        }
                        if (body.__rrWgpuSig !== bSig) {
                            body.__rrWgpuSig = bSig;
                            body.group.__rrGroupDirty = true;
                        }
                        R.WebGPU.Materials.prepareScene(body.group);
                    }
                    renderer.setRenderTarget(target);
                    renderer.clear();
                    const drawRoot = body ? body.group : scene;
                    if (!body && R.FrustumCullHolders) portalHolders = R.FrustumCullHolders.begin(scene, view);
                    // On WebGPU, GeometryDetail uses persistent hysteresis LOD (updatePersistent); calling begin/end per
                    // portal swaps mesh.geometry back and forth 2x-4x/frame and thrashes Three.js r188 RenderObjects!
                    if (!isWebGPU && R.GeometryDetail) portalLods = R.GeometryDetail.begin(drawRoot, view, h, target);
                    if (R.ShaderWarmup && R.ShaderWarmup.passHide) {
                        hiddenPortal = R.ShaderWarmup.passHide(renderer, scene, view, "opening");
                        if (hiddenPortal && hiddenPortal.length) anyHidden = true;
                    }
                    if (R.withSkyAt) R.withSkyAt(scene, view.position, () => renderer.render(scene, view)); else renderer.render(scene, view);
                } finally {
                    if (hiddenPortal && R.ShaderWarmup && R.ShaderWarmup.show) R.ShaderWarmup.show(hiddenPortal);
                    if (portalLods && R.GeometryDetail) R.GeometryDetail.end(portalLods);
                    if (portalHolders && R.FrustumCullHolders) R.FrustumCullHolders.end();
                    if (body) {
                        body.group.visible = false;
                        if (body.scene && body.scene._sky) body.scene._sky.visible = false;
                        for (const child of shown) child.visible = true;
                        shown.length = 0;
                    }
                }
                const u = mesh.material.uniforms;
                u.rrView.value = target.texture; u.rrViewOn.value = 1;
                if (isWebGPU && R.WebGPU && R.WebGPU.Materials && mesh.material && mesh.material.__rrOpeningUniforms) {
                    R.WebGPU.Materials.syncDynamicProps(mesh.__rrOrigMat || mesh.material, mesh.material);
                }
                const kept = frustums[used] || (frustums[used] = new THREE.Frustum());
                kept.setFromProjectionMatrix(m.multiplyMatrices(view.projectionMatrix, view.matrixWorldInverse));
                used++;
            }
        } finally {
            group.visible = true;
            O.effectQuads(true);
            renderer.setRenderTarget(previous);
            frustums.length = used;
            if (anyHidden) {
                O._viewWarming = true;
                if (editor) O._edViewSig = "";
                if (!editor && O._gameViewState) O._gameViewState.skipLeft = 0;
            }
        }
    };

    // ----------------------------------------------------------------------------------------------------------
    // Through a custom opening to another map without a break: the map it leads to stands built beforehand,
    // unseen (as the map past a border or under an opening does), and is taken as the map's own world the moment the
    // party goes through (`O.begin`, then `N.adopt` → `O.adopt` as the map entered is made). The world left stands on,
    // unseen, as the way back. No fade: the owner, 2026-12-07, "there shouldn't be any fade".
    // ----------------------------------------------------------------------------------------------------------
    O.bodies = new Map(); O.main = null;
    /** The most other maps' worlds kept built for the openings of the map played (each is a whole map). */
    O.MOST_BODIES = 2;
    /** The other maps this map's openings lead to (the gun's ends among them), nearest first. */
    O.targets = function(mapData) {
        const id = O.idOf(mapData), player = root.$gamePlayer, out = [];
        const ends = O.here(mapData).filter(end => end.to && end.to.map !== id && end.to.map > 0);
        const far = end => (player ? Math.hypot(player.x - end.x, player.y - end.y) : 0);
        for (const end of ends.slice().sort((a, b) => far(a) - far(b))) if (out.indexOf(end.to.map) < 0) out.push(end.to.map);
        return out.slice(0, O.MOST_BODIES);
    };
    O.removeBody = function(mapId) {
        const body = O.bodies.get(mapId);
        O.bodies.delete(mapId);
        if (!body) return;
        try {
            if (body.group.parent) body.group.parent.remove(body.group);
            body.group.remove(body.scene._scene);
            if (body.scene._neighborBodies) for (const far of Object.keys(body.scene._neighborBodies)) { try { N.removeBody(body.scene, far); } catch (error) { /* gone */ } }
            body.scene.destroy();
        } catch (error) { /* a renderer already gone */ }
    };
    O.dropBodies = function() { for (const mapId of Array.from(O.bodies.keys())) O.removeBody(mapId); O.main = null; };
    /**
     * A map's world built unseen in the scene played, at its own place (nothing of it is drawn until it is entered).
     * The editor's map view hands its own pictures and settings (`bitmaps`, `host`: RRMapOpeningView), as for a level's.
     */
    O.addBody = function(main, record, bitmaps, host) {
        const map = record.map, tileset = host ? null : root.$dataTilesets && root.$dataTilesets[map.tilesetId];
        const flags = (host ? host.flags : tileset && tileset.flags) || undefined;
        let scene = null;
        try {
            scene = N.inBody(map, ZERO, null, () => {
                const made = new R.MapScene(map, bitmaps || tilesetBitmaps(map), Object.assign({}, host && host.settings, { body: true, staged: true, deferTiles: true, tilesetId: map.tilesetId, flags,
                    surroundNone: { north: true, east: true, south: true, west: true }, surroundOrigin: { x: 0, z: 0 } }));
                made._neighborGlobals = globalsOf();
                return made;
            });
        } catch (error) {
            if (typeof console !== "undefined") console.warn("Reactor3D: the map a custom opening leads to (" + record.mapId + ") could not be built.", error);
            return null;
        }
        if (!scene) return null;
        const group = new THREE.Group();
        group.name = "opening-world:" + record.mapId;
        group.visible = false;
        group.updateMatrixWorld = function(force) {
            if (!this.visible && !force) return;
            THREE.Group.prototype.updateMatrixWorld.call(this, force);
        };
        scene._scene.matrixWorldAutoUpdate = true;
        group.add(scene._scene);
        main._scene.add(group);
        if (scene._sky) scene._sky.visible = false;
        const body = { mapId: record.mapId, scene, group, offset: ZERO, at: ZERO, rise: 0, record, props: null, ahead: null, settle: N.SETTLE, stage: 1, masks: 0 };
        if (host && host.settings && host.settings.loadMaterial) body.load = host.settings.loadMaterial;
        O.bodies.set(record.mapId, body);
        return body;
    };
    /** Each frame: the worlds the map's openings lead to read, built a part a frame, and those it no longer needs let go. */
    O.updateBodies = function(live) {
        const scene = live && live.scene, mapData = root.$dataMap;
        if (O.main !== scene) {
            // (A map entered some other way: the worlds kept for the one left are let go.)
            if (O.main) for (const mapId of Array.from(O.bodies.keys())) if (!O.bodies.get(mapId).adopted) O.removeBody(mapId);
            O.main = scene || null;
        }
        if (!scene || !scene._scene || !mapData || !N.enabled || !O.enabled || N.crossing) return;
        if (!O.here(mapData).length && !O.bodies.size) {
            if (O._viewTargets && O._viewTargets.size) {
                for (const t of O._viewTargets.values()) { try { t.dispose(); } catch (e) {} }
                O._viewTargets.clear();
            }
            return;
        }
        // Evict old unmounted map JSON records once N.records grows past 8 maps.
        if (N.records.size > 8) {
            const pinned = new Set();
            if (root.$gameMap && root.$gameMap.mapId) pinned.add(root.$gameMap.mapId());
            for (const id of O.bodies.keys()) pinned.add(id);
            for (const b of Object.values(scene._neighborBodies || {})) if (b && b.mapId) pinned.add(b.mapId);
            for (const b of Object.values((L && L.bodies) || {})) if (b && b.mapId) pinned.add(b.mapId);
            for (const id of Array.from(N.records.keys())) {
                if (N.records.size <= 8) break;
                if (!pinned.has(id)) N.records.delete(id);
            }
        }
        const frame = root.Graphics ? root.Graphics.frameCount : 0;
        const holdOff = !!(live.warming || (!N._dark && N.mainBusy(scene)));
        const wanted = O.targets(mapData);
        for (const mapId of Array.from(O.bodies.keys())) if (wanted.indexOf(mapId) < 0) O.removeBody(mapId);
        for (let wi = 0; wi < wanted.length; wi++) {
            const mapId = wanted[wi];
            const urgent = wi === 0;
            if (!root.$dataMapInfos || !root.$dataMapInfos[mapId]) continue;
            let body = O.bodies.get(mapId);
            if (!body) {
                const record = N.request(mapId);
                if (!record || record.state !== "ready" || !record.map || !N.measured(record)) continue;
                if (holdOff) continue;
                const sheets = tilesetBitmaps(record.map);
                if (sheets.some(bitmap => bitmap && bitmap.isReady && !bitmap.isReady())) continue;
                if (!N.spend(frame, urgent)) continue;
                body = O.addBody(scene, record);
                if (!body) continue;
            }
            delete body.adopted;
            if (body.stage && !holdOff && N.spend(frame, urgent)) { try { N.stage(body); } catch (error) { body.stage = 0; } }
        }
    };
    /** Whether the map `mapId` can be gone into through an opening without a break now: its world stands built and its files are read. */
    O.ready = function(mapId) {
        const body = O.bodies.get(mapId), record = body ? N.records.get(mapId) : null;
        return !!(O.enabled && N.enabled && body && !body.stage && N.live && N.live.scene === O.main && record && record.state === "ready" && (record.copy || record.text));
    };
    /** Whether it is on its way to standing built (a crossing waits for it rather than going with a fade). */
    O.coming = function(mapId) {
        if (!O.enabled || !N.enabled || !N.live || N.live.scene !== O.main) return false;
        const record = N.records.get(mapId);
        return !(record && record.state === "failed") && O.targets(root.$dataMap).indexOf(mapId) >= 0;
    };
    /** The party goes through an opening into `mapId` without a break: true when it will (`O.ready`). */
    O.begin = function(mapId, fromMapId) {
        N.crossing = null;
        N.leftMap = null;
        if (!O.ready(mapId)) return false;
        N.crossing = { from: fromMapId, to: mapId, side: "opening", opening: true, offset: { x: 0, y: 0, z: 0 } };
        N.leftMap = root.$dataMap || null;
        N.noteRide();
        return true;
    };
    /**
     * The map entered through an opening (`N.adopt`): its world, built unseen, is the map's own now; the world left
     * stands on unseen as the way back, and the party's models go across.
     */
    O.adopt = function(mapId, cross, old) {
        const body = O.bodies.get(mapId);
        if (!body || body.stage || O.main !== old.scene) return null;
        O.bodies.delete(mapId);
        const scene = body.scene;
        if (body.group.parent) body.group.parent.remove(body.group);
        body.group.remove(scene._scene);
        if (scene._groundFrame) scene._groundFrame.shift.set(0, 0, 0);
        scene._scene.matrixWorldAutoUpdate = true;
        scene._scene.updateWorldMatrix(true, true, true);
        if (R.StaticPropCells && R.StaticPropCells.syncWorld) R.StaticPropCells.syncWorld(scene._scene);
        N.reseat(scene, ZERO);
        const [rideNow, convoy] = N.rideNow(cross);
        N.carryParty(old.scene, scene, cross.ride || null, rideNow, convoy, { x: 0, y: 0, z: 0 });
        N.keepAhead(scene);
        L.shade(scene, null, root.$dataMap);
        old.scene._neighborGlobals = globalsOf();
        old.scene._rrBody = true;
        scene._rrBody = false;
        scene._neighborKept = false;
        if (scene._neighborGlobals) setGlobals(scene._neighborGlobals);
        if (scene._sky) {
            scene._sky.visible = true;
            scene._sky.position.set(0, 0, 0); scene._sky.updateMatrix();
            const window = scene._sky.material && scene._sky.material.userData ? scene._sky.material.userData.rrSkyWindow : null;
            if (window) window.value = 0;
        }
        // It was built with no land past its borders: defer surround rings off the crossing frame in live play
        // (matching L.adopt) so mountain rings never stall portal transitions.
        scene._surroundNone = N.noneOf(scene, root.$dataMap);
        if (root.$dataMap && scene.addSurround) {
            if (root.Graphics && root.Graphics.frameCount > 0) {
                scene._rrPendingSurround = root.$dataMap;
                scene._rrPendingSurroundAt = root.Graphics.frameCount;
            } else {
                try { scene.addSurround(root.$dataMap); } catch (error) { /* the map stands without it */ }
            }
        }
        scene._rrAdoptQuietUntil = (root.Graphics ? root.Graphics.frameCount : 0) + 4;
        if (scene._scene) scene._scene.__rrAdopted = true;
        // Drop any far neighbors hanging off the map we just left through the tunnel so hidden opening worlds
        // never retain nested chains of previous maps in VRAM.
        if (old.scene._neighborBodies) {
            for (const far of Object.keys(old.scene._neighborBodies)) {
                try { N.removeBody(old.scene, far); } catch (error) { /* already gone */ }
            }
        }
        // Only carry over other opening worlds that the entered map actually connects to; release the rest immediately
        // so walking Map 8 -> Map 18 -> Map 19 frees Map 8 right away instead of pinning it inside Airfield.
        const nextWanted = root.$dataMap ? O.targets(root.$dataMap) : [];
        for (const [otherId, other] of Array.from(O.bodies.entries())) {
            if (nextWanted.indexOf(otherId) < 0) {
                O.removeBody(otherId);
            } else {
                if (other.group.parent) other.group.parent.remove(other.group);
                scene._scene.add(other.group);
                other.adopted = true;
            }
        }
        // The world left stands on unseen, the way back: kept by its old spriteset no longer.
        old.scene._neighborKept = true;
        const group = new THREE.Group();
        group.name = "opening-world:" + cross.from;
        group.visible = false;
        group.updateMatrixWorld = function(force) {
            if (!this.visible && !force) return;
            THREE.Group.prototype.updateMatrixWorld.call(this, force);
        };
        old.scene._scene.matrixWorldAutoUpdate = true;
        group.add(old.scene._scene);
        scene._scene.add(group);
        if (old.scene._sky) old.scene._sky.visible = false;
        const kept = N.records.get(cross.from);
        const record = (kept && kept.state === "ready" ? kept : null) || N.played(cross.from, N.leftMap);
        O.bodies.set(cross.from, { mapId: cross.from, scene: old.scene, group, offset: ZERO, at: ZERO, rise: 0, record, props: null, ahead: null, settle: 0, stage: 0, masks: 0, played: true, adopted: true });
        O.main = scene;
        N.leftMap = null;
        O.stats.adopted = (O.stats.adopted || 0) + 1;
        return scene;
    };

    // ----------------------------------------------------------------------------------------------------------
    // A battle on the map it starts on (a Battle Room "here", ReactorBattlePresentation.createRoom) is fought in the
    // world that already stands: the maps past the borders, the tunnels and what is seen through them, the land, the
    // plants and the props, none of it built a second time. `take` lends it to the battle, `update` keeps it going,
    // `give` takes it back, `settle` keeps it for the map the battle returns to or lets it go, and `adopt` hands it
    // to that map's spriteset. (The battle had built a bare copy of the map: no neighbors, and tunnels that led to
    // nothing. Owner, 2027-01-01.)
    // ----------------------------------------------------------------------------------------------------------
    const S = R.StandingMap = {
        enabled: true,
        /** The map's state (`Spriteset_Map._reactor3d`) lent to a battle now, and the one waiting for its map to come back. */
        live: null, parked: null,
        /** Lend the world of the map played, or null where there is none whole to lend. */
        take() {
            const live = N.live, scene = live && live.scene, map = root.$gameMap;
            if (!S.enabled || S.live || S.parked || !scene || !scene._scene || live.arrival || N.crossing || !map || !root.$dataMap) return null;
            if (!live.viewport || live.viewport !== R._viewport) return null;
            S.live = live;
            live.standing = { mapId: map.mapId(), tilesetId: map.tilesetId(), globals: globalsOf(), children: new Set(scene._scene.children), aside: S.setAside(scene) };
            // The map's spriteset goes as the battle starts, and leaves its world standing (releaseReactor3D).
            scene._rrStanding = true;
            if (scene._clearCharacterBillboards) scene._clearCharacterBillboards();
            if (scene.updateDestination) scene.updateDestination(null);
            return live;
        },
        /** Whether a model of the map is a prop that only stands there: the battle leaves it where it is. */
        still(key, holder) {
            return /^e\d+$/.test(key) && Number(key.slice(1)) >= R.PROP_EVENT_BASE
                && !(holder.rules && holder.rules.length) && !(holder.effects && holder.effects.length);
        },
        /** The party, the events and the props that move or glow come out of the world: the battle stands its own. */
        setAside(scene) {
            const held = scene._modelInstances, aside = new Map();
            for (const [key, holder] of Array.from(held ? held.entries() : [])) {
                if (S.still(key, holder)) continue;
                held.delete(key);
                // (One still loading is asked for again when the map is back.)
                if (!holder.object) { holder._rrRemoved = true; continue; }
                if (holder._rrInStaticCell && R.StaticPropCells) R.StaticPropCells.eject(holder, null);
                if (holder.rrStillParts) { if (R.StillInstances) R.StillInstances.releaseRecord(holder.rrStillParts); R.StillParts.release(holder.rrStillParts); }
                if (holder.object.parent) holder.object.parent.remove(holder.object);
                aside.set(key, holder);
            }
            return aside;
        },
        /** The props the battle stands itself (their sidecar ids): those of the map that move or glow. */
        ownProps(live) {
            const ids = new Set();
            for (const key of live.standing.aside.keys()) { const id = Number(key.slice(1)) - R.PROP_EVENT_BASE; if (key.charAt(0) === "e" && id > 0) ids.add(id); }
            return ids;
        },
        /** The characters of the props that only stand, for the world's own syncing (its detail by distance). */
        characters(live) {
            const list = live.standing.list || (live.standing.list = []);
            list.length = 0;
            for (const event of root.$gameMap.events()) {
                if (event && event._eventId >= R.PROP_EVENT_BASE && !live.standing.aside.has("e" + event._eventId)) list.push(event);
            }
            return list;
        },
        /** An update of the battle: what stands around it goes on as on the map, seen from the battle's camera. */
        update(live, camera) {
            const scene = live.scene, frame = root.Graphics ? root.Graphics.frameCount : 0;
            if (S.live !== live || !scene._scene || live.standing.frame === frame) return;
            live.standing.frame = frame;
            N.update(live, []);
            O.update(live);
            if (scene.updateWater) scene.updateWater(frame);
            if (scene.updateRipples) scene.updateRipples(frame, []);
            if (scene.updateParticles) scene.updateParticles(root.$dataMap, camera, frame);
            if (scene.syncCharacterModels) scene.syncCharacterModels(S.characters(live));
        },
        /** The battle is done with it: as it was lent, and waiting for its map. */
        give(live) {
            if (S.live !== live) return;
            S.live = null;
            const scene = live.scene, was = live.standing;
            if (!scene._scene) return;
            // What the battle left in it (a round in flight, a flash) has no name; what the map adds has one.
            for (const child of scene._scene.children.slice()) if (!child.name && !was.children.has(child)) scene._scene.remove(child);
            const group = scene.modelsGroup ? scene.modelsGroup() : null;
            for (const [key, holder] of was.aside) {
                if (group) group.add(holder.object);
                scene._modelInstances.set(key, holder);
            }
            was.aside.clear();
            S.parked = live;
        },
        /** The battle scene is leaving: the world is kept when the map it is of comes next, else let go. */
        settle() {
            if (S.live) { S.drop(S.live); return; }
            const live = S.parked, next = root.SceneManager && root.SceneManager._nextScene, player = root.$gamePlayer;
            if (live && !(next && root.Scene_Map && next instanceof root.Scene_Map && !(player && player.isTransferring()))) S.drop(live);
        },
        /** The world for the map's new spriteset, or null. */
        adopt(mapId) {
            const live = S.parked;
            if (!live) return null;
            const scene = live.scene, was = live.standing, map = root.$gameMap;
            if (!scene._scene || was.mapId !== mapId || was.tilesetId !== map.tilesetId()) { S.drop(live); return null; }
            S.parked = null;
            scene._rrStanding = false;
            setGlobals(was.globals);
            return scene;
        },
        drop(live) {
            if (S.live === live) S.live = null;
            if (S.parked === live) S.parked = null;
            for (const holder of live.standing.aside.values()) { try { R.stopModelEffects(holder); R.releaseModelHolder(holder); } catch (error) { /* gone */ } }
            live.standing.aside.clear();
            S.release(live);
        },
        /** A map's world let go, with the maps past its borders. */
        release(live) {
            const scene = live.scene, bodies = scene._neighborBodies;
            if (bodies) for (const side of Object.keys(bodies)) N.removeBody(scene, side);
            scene.destroy();
            if (N.live === live) N.live = null;
        }
    };

    R.Surround = { file: "reactor_3d_surround.js" };
    if (typeof module !== "undefined" && module.exports) module.exports = R;
})(typeof globalThis !== "undefined" ? globalThis : this);
