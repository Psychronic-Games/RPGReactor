//=============================================================================
// reactor_3d_world.js — RPG Reactor 3D world builder: terrain, pieces, water
//=============================================================================
/*
 * An extension of Reactor3D (reactor_3d.js): the authored ground and the 3D
 * tileset. Loaded right after the core, in the game from scriptUrls, in the
 * editor from Reactor3D.EXTENSIONS, and in Node by the core's own tail so
 * require("./reactor_3d.js") returns the whole API.
 *
 * Two halves. The rules come first and need nothing but the map data: where
 * the ground is, what a piece is, how deep the water stands. The command-line
 * checks (validate-map, build-structure) run them without three.js. The
 * meshes come second and touch THREE only when a scene is built, so a game
 * with no 3D map never reaches them.
 */

(function(root) {
    // Node alone takes the core from require; the NW.js page and the browser
    // find it on the global object, booted from scriptUrls.
    const node = typeof process !== "undefined" && process.versions && process.versions.node
        && !process.versions.nw && typeof require === "function";
    const Reactor3D = node ? require("./reactor_3d.js") : root.Reactor3D;
    if (!Reactor3D) return;

//-----------------------------------------------------------------------------
// Terrain
//
// Elevation is one whole number per tile: terraces, cliffs, floors. Terrain is
// the rolling ground on top of it — a height at every tile *corner*,
// `(width + 1) * (height + 1)` of them, fractional, in tiles — and the map's
// meshes are bent through it after they are built, so a tile's top becomes a
// bilinear patch and the cliff faces stay attached at their corners. Absent
// until painted; a map without it is exactly what it was.

Reactor3D.TERRAIN_MAX = 60;
/** Steeper than this, in tiles of rise per tile walked, and a step is blocked. */
Reactor3D.TERRAIN_SLOPE_LIMIT = 0.75;

Reactor3D.terrainOf = function(mapData) {
    const sidecar = mapData && mapData.reactor3d;
    const grid = sidecar && sidecar.terrain;
    if (!grid || typeof grid.length !== "number") return null;
    const size = (mapData.width + 1) * (mapData.height + 1);
    if (grid.length === size) return grid;
    // A map resized after its terrain was painted: refit the grid from the
    // width it was made for, keeping every corner that still exists.
    const oldWidth = Number(sidecar.terrainWidth) > 0 ? Number(sidecar.terrainWidth) : Number(sidecar.width) || 0;
    const stride = oldWidth + 1;
    if (!(oldWidth > 0) || grid.length % stride !== 0) return null;
    const grown = new Array(size).fill(0);
    const rows = Math.min(grid.length / stride, mapData.height + 1), cols = Math.min(stride, mapData.width + 1);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) grown[y * (mapData.width + 1) + x] = Number(grid[y * stride + x]) || 0;
    sidecar.terrain = grown;
    sidecar.terrainWidth = mapData.width;
    return grown;
};

Reactor3D.hasTerrain = function(mapData) {
    const grid = this.terrainOf(mapData);
    if (!grid) return false;
    for (let i = 0; i < grid.length; i++) if (grid[i]) return true;
    return false;
};

/** The terrain's rise at a world point (tile `x` spans world x..x+1), bilinear over its corners. */
Reactor3D.terrainHeightAt = function(mapData, wx, wz) {
    const grid = this.terrainOf(mapData);
    if (!grid) return 0;
    const width = mapData.width, height = mapData.height;
    const gx = Math.max(0, Math.min(width, wx)), gz = Math.max(0, Math.min(height, wz));
    const x0 = Math.min(width - 1, Math.floor(gx)), z0 = Math.min(height - 1, Math.floor(gz));
    const fx = gx - x0, fz = gz - z0, stride = width + 1;
    const h00 = grid[z0 * stride + x0] || 0, h10 = grid[z0 * stride + x0 + 1] || 0;
    const h01 = grid[(z0 + 1) * stride + x0] || 0, h11 = grid[(z0 + 1) * stride + x0 + 1] || 0;
    return (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz;
};

/** Where the ground is at a world point: the cell's elevation plus the terrain's rise there. */
Reactor3D.groundHeightAt = function(mapData, wx, wz, near) {
    // Over an opening to the map under this one, the ground is that map's (Reactor3D.groundThroughLevel).
    if (this.groundThroughLevel) { const through = this.groundThroughLevel(mapData, wx, wz, near); if (through !== null) return through; }
    // Over a custom opening in the floor there is nothing to stand on (Reactor3D.Openings).
    if (this.Openings && this.Openings.enabled) { const open = this.Openings.groundAt(mapData, wx, wz, near); if (open !== null) return open; }
    // On a vehicle's deck in a battle on the grid (reactor_vehicles_mount.js): its top, for one at or over it.
    if (this.groundDeck) { const deck = this.groundDeck(mapData, wx, wz, near); if (deck !== null) return deck; }
    const base = this.elevationAt(mapData, Math.floor(wx), Math.floor(wz)) + this.terrainHeightAt(mapData, wx, wz);
    // `near` is a world height; the piece stacks count from the cell's ground.
    return base + this.pieceSurfaceAt(mapData, wx, wz, Number.isFinite(near) ? near - base : 0, base);
};

/**
 * The ground a camera looks at, over a point that is not where anyone stands:
 * the view's middle, which drifts over walls. A stack of walls reads as its
 * top (a character cannot step into it), so over a wall beside a door the view
 * jumped to the roof. More than a step above the player's own floor (`near`)
 * is not ground anyone is on; the player's floor is.
 */
Reactor3D.viewGroundAt = function(mapData, wx, wz, near) {
    // The view's middle over an opening to the map under looks at the player's own floor, not down the opening.
    if (Number.isFinite(near) && this.levelOpening && this.levelOpening(mapData, "below", wx, wz)) return near;
    const ground = this.groundHeightAt(mapData, wx, wz, near);
    if (Number.isFinite(near) && ground > near + 1 + this.TERRAIN_SLOPE_LIMIT) return near;
    return ground;
};

/** The ground under a character, at the middle of its cell as it moves between cells. */
Reactor3D.characterGround = function(mapData, character) {
    if (!character) return this.DEFAULT_ELEVATION;
    // Where the character last stood decides which floor of a house it is
    // on; `locate` forgets it, so a transfer lands on the ground floor.
    const near = character._reactorGround;
    // In the running game the physics has read this frame's ground and kept
    // the layer the body is on (a wall's corner beside a diagonal step, a slab
    // over a jump are not ground): the view draws that answer, not its own.
    const physics = typeof ReactorPhysics !== "undefined" ? ReactorPhysics : null;
    if (physics && physics.groundPoint && Number.isFinite(near) && Number.isFinite(character._reactorAlt)
        && typeof $dataMap !== "undefined" && mapData === $dataMap) return near;
    let x = (Number.isFinite(character._realX) ? character._realX : character.x || 0) + 0.5;
    let y = (Number.isFinite(character._realY) ? character._realY : character.y || 0) + 0.5;
    // The point of a diagonal step that floors into neither of its two cells is read in one of them.
    if (physics && physics.groundPoint) { const point = physics.groundPoint(character); if (Number.isFinite(point[0]) && Number.isFinite(point[1])) { x = point[0]; y = point[1]; } }
    const piecesRef = mapData && mapData.reactor3d ? mapData.reactor3d.pieces : null;
    const terrainRef = mapData && mapData.reactor3d ? mapData.reactor3d.terrain : null;
    const elevRef = mapData && mapData.reactor3d ? mapData.reactor3d.elevation : null;
    const cache = character._rrGroundCache;
    if (cache && cache.map === mapData && cache.pieces === piecesRef && cache.terrain === terrainRef && cache.elev === elevRef
        && cache.x === x && cache.y === y && cache.near === near) {
        character._reactorGround = cache.ground;
        return cache.ground;
    }
    let ground = this.groundHeightAt(mapData, x, y, near);
    // A diagonal step passes over the corner cell between its two cells; beside
    // a doorway that corner is a wall, whose stack reads as its top, and the
    // character was lifted onto the roof (and stayed, standing there). A surface
    // out of a step's reach is not ground anyone walked onto: the cell being
    // entered is.
    if (Number.isFinite(near) && ground > near + 1 + this.TERRAIN_SLOPE_LIMIT
        && Number.isFinite(character.x) && Number.isFinite(character.y)) {
        ground = this.groundHeightAt(mapData, character.x + 0.5, character.y + 0.5, near);
    }
    character._reactorGround = ground;
    if (cache) { cache.map = mapData; cache.pieces = piecesRef; cache.terrain = terrainRef; cache.elev = elevRef; cache.x = x; cache.y = y; cache.near = near; cache.ground = ground; }
    else { try { Object.defineProperty(character, "_rrGroundCache", { value: { map: mapData, pieces: piecesRef, terrain: terrainRef, elev: elevRef, x, y, near, ground }, enumerable: false, configurable: true, writable: true }); } catch (e) {} }
    return ground;
};

/**
 * A step between two cells the terrain makes too steep to take: the rise
 * from either cell's middle to the middle of the edge between them, or
 * across the whole step. The edge is checked as well as the centres so a
 * ridge on the shared corner, which two flat centres would not see, still
 * blocks.
 */
Reactor3D.terrainBlocks = function(mapData, x, y, x2, y2, near) {
    // Pieces stand on the same rule: a floor is a small step, a block a
    // whole level, a stair a slope that stays under the limit. `near` is
    // the height the character stands at now, which picks its floor.
    if (!mapData || (!this.terrainOf(mapData) && !this.hasPieces(mapData) && !this.hasWater(mapData))) return false;
    const limit = this.TERRAIN_SLOPE_LIMIT;
    // Off a ledge onto the top of a ladder: the climber takes hold there.
    const ladderTo = this.hasPieces(mapData) ? this.ladderAt(mapData, x2, y2) : null;
    if (ladderTo && Number.isFinite(near) && Math.abs(near - ladderTo.top) <= limit && this.groundHeightAt(mapData, x2 + 0.5, y2 + 0.5, near) < ladderTo.top - limit) return false;
    // Up a ladder, a climber is as high as it holds, whatever is under it.
    const ladderFrom = this.hasPieces(mapData) ? this.ladderAt(mapData, x, y) : null;
    const from = ladderFrom && Number.isFinite(near) && near > ladderFrom.bottom + 0.02 && near <= ladderFrom.top + 0.05
        ? near : this.groundHeightAt(mapData, x + 0.5, y + 0.5, near);
    const onLadder = !!ladderFrom && from === near;
    const ex = (x + x2) / 2 + 0.5, ey = (y + y2) / 2 + 0.5;
    // The edge sample can fall on the ladder's own cell, where the climber's height stands.
    const edge = onLadder && Math.floor(ex) === x && Math.floor(ey) === y ? from : this.groundHeightAt(mapData, ex, ey, from);
    const to = this.groundHeightAt(mapData, x2 + 0.5, y2 + 0.5, edge);
    const swim = this.hasWater(mapData) ? this.swimRule() : null;
    if (swim) {
        // A game that swims (reactor_physics): deep water is entered from
        // anywhere at or above its surface (a swim, or a fall into it) and
        // left onto a bank no more than a step over the surface; water a
        // character stands in is walked on its bottom like any ground.
        const levelTo = this.waterLevelAt(mapData, x2, y2), levelFrom = this.waterLevelAt(mapData, x, y);
        const deepTo = levelTo !== null && levelTo - to > swim.swimDepth;
        const deepFrom = levelFrom !== null && levelFrom - from > swim.swimDepth;
        // Swimming from one deep water to another is free on the level; a river's
        // step up (a waterfall's foot to its lip) is not swum up.
        if (deepTo) return deepFrom ? levelTo - levelFrom > limit : from < levelTo - limit;
        if (deepFrom) return to - levelFrom > limit;
    } else if (this.waterDepthAt(mapData, x2 + 0.5, y2 + 0.5, edge) > this.WATER_WADE) {
        // Water deeper than a wade is not walked into.
        return true;
    }
    if (Math.abs(edge - from) > limit || Math.abs(to - edge) > limit) return true;
    // A stair is climbed along its run and nothing else: its sides are as
    // solid as a wall (crossing a hall in a camera-relative walk drifted
    // onto the run from the side and up to the next floor), and a raised
    // step stands on a solid down to the ground, not a passage beneath.
    const stairHere = this.stairPieceAt(mapData, x, y), stairThere = this.stairPieceAt(mapData, x2, y2);
    if (stairHere || stairThere) {
        const dx = x2 - x, dy = y2 - y;
        for (const stair of [stairHere, stairThere]) {
            if (!stair) continue;
            const axis = this.stairAxis(stair.rot);
            if (dx * axis[0] + dy * axis[1] === 0) return true;
        }
        if (stairThere && to < this.pieceBaseAt(mapData, x2, y2) + stairThere.z - 1e-6) return true;
        // A stair rises a whole tile across its cell, so two stairs in a row
        // stand a tile apart at their middles and each half of the step is a
        // half tile: built to be climbed, judged by its halves.
        return false;
    }
    if (Math.abs(to - from) <= limit) return false;
    // Up or down a roof: its pitch is steeper than ground a walker takes, and both ends of the step are on it.
    return !(Math.abs(to - from) <= this.ROOF_SLOPE_LIMIT && this.roofSlopeAt(mapData, x, y, from) && this.roofSlopeAt(mapData, x2, y2, to));
};

Reactor3D.stairAt = function(mapData, x, y) {
    return !!this.stairPieceAt(mapData, x, y);
};

/** The stair on a cell, or null. */
Reactor3D.stairPieceAt = function(mapData, x, y) {
    const stack = this.piecesAt(mapData, x, y);
    if (!stack) return null;
    for (const piece of stack) if (piece.kind === "stair" && !piece.standIn) return piece;
    return null;
};

/**
 * The ladder on a cell: the way it climbs (a map direction, 2/4/6/8, toward
 * the wall it leans on) and the world heights of its foot and its top.
 */
Reactor3D.ladderAt = function(mapData, x, y) {
    const stack = this.piecesAt(mapData, x, y);
    let low = Infinity, high = -Infinity, rot = 0;
    for (const piece of stack || []) {
        if (piece.kind !== "ladder") continue;
        if (piece.z < low) { low = piece.z; rot = piece.rot || 0; }
        // A top level cut short (a height that is no whole number) ends where it is drawn.
        high = Math.max(high, piece.z + (piece.rise || 1));
    }
    // Over an opening to the map under this one, the ladder that map sends up through it (Reactor3D.ladderThroughLevel).
    if (!Number.isFinite(low)) return this.ladderThroughLevel ? this.ladderThroughLevel(mapData, x, y) : null;
    const base = this.pieceBaseAt(mapData, x, y);
    // A ladder whose foot stands a step over the ground (laid on a slab) is still reached from it.
    const ground = this.groundHeightAt(mapData, x + 0.5, y + 0.5, base + low);
    const foot = base + low - ground <= 1 + this.TERRAIN_SLOPE_LIMIT ? Math.min(base + low, ground) : base + low;
    return { dir: [2, 4, 8, 6][((rot % 4) + 4) % 4], bottom: foot, top: base + high };
};

/** The way a stair climbs, in cells: rot 0 rises south, each turn is clockwise seen from above. */
Reactor3D.stairAxis = function(rot) {
    return [[0, 1], [-1, 0], [0, -1], [1, 0]][((rot % 4) + 4) % 4];
};

/**
 * Bend the built meshes through the terrain: every vertex rises by the field
 * at its own x/z, so a tile top follows its corners, a cliff face stays
 * joined to the top it hangs from, and a standing cut-out (whose vertices
 * share an anchor) rides up whole. Tops and sides of a terrace keep their
 * relative shape. Nothing to do on a map without terrain.
 */
Reactor3D.displaceByTerrain = function(built, mapData) {
    if (!built || !built.groups || !this.hasTerrain(mapData)) return built;
    for (const group of built.groups) {
        const positions = group.positions;
        if (!positions) continue;
        for (let i = 0; i < positions.length; i += 3) {
            positions[i + 1] += this.terrainHeightAt(mapData, positions[i], positions[i + 2]);
        }
    }
    return built;
};

//-----------------------------------------------------------------------------
// Pieces
//
// A 3D tileset. A piece is a block painted on a cell at a level: a wall
// cube, a floor slab, a pillar, a stair, a ramp, a gable, a doorway, a
// window, a fence. Pieces snap to whole cells, turn in quarter turns and
// stack in whole levels on top of the ground (elevation plus terrain), so a
// house is a rectangle of blocks dragged out, a doorway dropped in, and a
// roof laid across — the way a 2D map is tiles rather than pictures. Each
// piece names a *material*, a tileable image under img/materials, which is
// what makes a wall stone or plaster.
//
// Stored in the sidecar as `pieces: [{id, kind, x, y, z, rot, material}]`.
// The ground under a character is the top of the highest piece on its cell
// (`pieceSurfaceAt`), so a floor at level 1 is walked on and a stair climbs
// to it; anything a character cannot step up onto (a block, a fence) blocks
// through the same rise rule the terrain uses.

/**
 * Shapes: the free pieces. Unlike the cell pieces they have a size in
 * tiles (`size: [w, h, d]`, the cell they stand on being the middle of
 * the footprint, `offset: [ox, oy]` a nudge of the middle within it), a
 * free turn in degrees (`angle`, clockwise from above), and a `tilt` and
 * `roll` in degrees about their own middle, so a tower is a cylinder five
 * tiles across with a dome on top, a market tent a cone, and a fallen
 * column a cylinder rolled onto its side. The cells a shape's solid parts
 * cover block like a wall of its height; a tube, a ring, an arch and a
 * tunnel are hollow, walked into and through.
 */
Reactor3D.SHAPE_KINDS = ["box", "wedge", "pyramid", "prism", "hull", "spike", "cylinder", "capsule", "tube", "cone", "dome", "sphere", "dish", "fin", "arch", "tunnel", "ring", "viewport", "spiral", "rock"];
/**
 * The settings a kind can carry beyond its size: `sides` (how many flat
 * faces round a hull, a spike, a capsule or a dish) and `taper` (how wide
 * the top is against the bottom, 0 a point, 1 straight; a fin's tip
 * against its root). A shape without them wears its kind's own.
 */
/** The opening shapes an `arch` or `tunnel` can cut: classic semicircle, chamfered futuristic angular bulkhead, Gothic pointed, or modern flat portal. */
Reactor3D.ARCH_STYLES = ["round", "angular", "pointed", "flat"];
/** The shapes a freeform `viewport` window can take: chamfered sci-fi beveled, curved panoramic arc, round porthole, oval, triangular gable, arched, Gothic pointed, or clean rectangular. */
Reactor3D.VIEWPORT_STYLES = ["beveled", "curved", "round", "oval", "triangle", "arched", "pointed", "rect"];
/** The structural styles a curved / spiral staircase (`spiral`) can wear: classic central newel pole, monumental solid base, or floating cantilevered open treads. */
Reactor3D.SPIRAL_STYLES = ["pole", "solid", "open"];
Reactor3D.SHAPE_PARAMS = { hull: { sides: 8, taper: 0.8 }, spike: { sides: 6, taper: 0 }, capsule: { sides: 24 }, dish: { sides: 32 }, fin: { taper: 0.4 }, cylinder: { sweep: 360 }, tube: { sweep: 360, thick: 0.3 }, ring: { sweep: 360, thick: 0.2 }, rock: { rough: 0.5 }, arch: { style: "round" }, tunnel: { style: "round" }, viewport: { style: "beveled", sweep: 60, thick: 0.12, mullions: 0 }, spiral: { style: "pole", sweep: 270, thick: 0.72, steps: 12, turn: "ccw" } };
Reactor3D.shapeParams = function(piece) {
    const own = this.SHAPE_PARAMS[piece.kind] || {};
    const out = {};
    if ("sides" in own) { const n = Math.round(Number(piece.sides)); out.sides = Number.isFinite(n) ? Math.max(3, Math.min(32, n)) : own.sides; }
    if ("taper" in own) { const t = Number(piece.taper); out.taper = Number.isFinite(t) ? Math.max(0, Math.min(1, t)) : own.taper; }
    // How much of the circle a round shape goes round, in degrees, the arc centred on its
    // back (+v) so the opening faces forward: a horseshoe deck, a curved console, a bent pipe (up to 720° for multi-turn spirals).
    if ("sweep" in own) { const maxSweep = piece.kind === "spiral" ? 720 : 360; const a = Number(piece.sweep); out.sweep = Number.isFinite(a) ? Math.max(piece.kind === "spiral" ? 15 : 1, Math.min(maxSweep, Math.round(a))) : own.sweep; }
    // How thick a hollow shape's wall is, as a fraction of its half width: a rail is thin, a silo thick.
    if ("thick" in own) { const t = Number(piece.thick); out.thick = Number.isFinite(t) ? Math.max(0.02, Math.min(1, t)) : own.thick; }
    // How craggy a rock is, 0 smooth to 1 broken.
    if ("rough" in own) { const t = Number(piece.rough); out.rough = Number.isFinite(t) ? Math.max(0, Math.min(1, t)) : own.rough; }
    if ("style" in own) {
        const valid = piece.kind === "viewport" ? this.VIEWPORT_STYLES : piece.kind === "spiral" ? this.SPIRAL_STYLES : this.ARCH_STYLES;
        out.style = typeof piece.style === "string" && valid.includes(piece.style) ? piece.style : own.style;
    }
    if ("mullions" in own) { const m = Math.round(Number(piece.mullions)); out.mullions = Number.isFinite(m) ? Math.max(0, Math.min(12, m)) : own.mullions; }
    if ("steps" in own) { const s = Math.round(Number(piece.steps)); out.steps = Number.isFinite(s) ? Math.max(3, Math.min(48, s)) : own.steps; }
    if ("turn" in own) out.turn = piece.turn === "cw" ? "cw" : "ccw";
    return out;
};
/** Whether a ground point `(lx, lz)` in a `spiral` stair's own frame lies within its angular sweep from South (+v). */
Reactor3D.withinSpiralSweep = function(sweep, turn, lx, lz, slack) {
    if (!(sweep < 360)) return true;
    const dir = turn === "cw" ? 1 : -1;
    const a = Math.atan2(lz, lx);
    let d = dir * (a - Math.PI / 2);
    d = ((d % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const arc = (sweep * Math.PI) / 180;
    const pad = slack || 0;
    return d <= arc + pad || d >= Math.PI * 2 - pad;
};
/** Walkable top height of a `spiral` / curved stair over world `(wx, wz)`, choosing the turn nearest `near` for multi-turn spirals. */
Reactor3D.spiralTopAt = function(piece, wx, wz, near) {
    const [w, h, d] = this.shapeSize(piece);
    const [cx, cz] = this.shapeCentre(piece);
    const params = this.shapeParams(piece);
    const hw = Math.max(0.05, w / 2), hd = Math.max(0.05, d / 2);
    const yaw = ((Number(piece.angle) || 0) + (Number(piece.rot) || 0) * 90) * Math.PI / 180;
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    const px = wx - cx, pz = wz - cz;
    const lx = px * cos + pz * sin, lz = -px * sin + pz * cos;
    const nx = lx / hw, nz = lz / hd;
    const r = Math.hypot(nx, nz);
    const rIn = Math.max(0.02, 1 - Math.max(0.1, Math.min(0.95, params.thick)));
    // Standing right on the central newel pole in `pole` style blocks climbing through it.
    if (params.style === "pole" && r < rIn * 0.85) return piece.z + h;
    const dir = params.turn === "cw" ? 1 : -1;
    const a = Math.atan2(nz, nx);
    let delta = dir * (a - Math.PI / 2);
    delta = ((delta % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const arc = Math.max(0.05, (params.sweep * Math.PI) / 180);
    // For single-turn or partial curved stairs, snap just-past-end slack to 0 or 1.
    if (arc <= Math.PI * 2 + 1e-6) {
        let theta = delta;
        if (theta > arc) theta = (Math.PI * 2 - theta) < (theta - arc) ? 0 : arc;
        const t = Math.max(0, Math.min(1, theta / arc));
        return piece.z + h * t;
    }
    // Multi-turn spiral (> 360°): pick the turn whose tread height is closest to the walker's `near` height.
    const ref = Number.isFinite(near) ? near : piece.z;
    let best = piece.z, bestDist = Infinity;
    for (let k = 0; delta + k * Math.PI * 2 <= arc + 0.25; k++) {
        const theta = Math.min(arc, delta + k * Math.PI * 2);
        const y = piece.z + h * (theta / arc);
        const dist = Math.abs(y - ref);
        if (dist < bestDist) { bestDist = dist; best = y; }
    }
    return best;
};
/**
 * A 2D CCW contour inside [0..w] x [0..h] for a window or viewport opening (`style`), inset from the
 * perimeter by `inset` (world or normalized units). Shared by grid-cell framed windows and freeform viewports.
 */
Reactor3D.windowProfile = function(style, w, h, inset) {
    const m = Math.max(0, Number(inset) || 0);
    const cx = w / 2, cy = h / 2;
    const minSide = Math.min(w, h);
    if (style === "round") {
        const r = Math.max(minSide * 0.08, minSide * 0.5 - m), n = 24, pts = [];
        for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (i / n) * Math.PI * 2; pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
        return pts;
    }
    if (style === "oval") {
        const rx = Math.max(w * 0.08, w * 0.5 - m), ry = Math.max(h * 0.08, h * 0.5 - m), n = 24, pts = [];
        for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (i / n) * Math.PI * 2; pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]); }
        return pts;
    }
    if (style === "beveled") {
        const c = Math.max(0.02, minSide * 0.24);
        const mx = Math.min(w * 0.38, m), my = Math.min(h * 0.38, m);
        const d = mx * (Math.SQRT2 - 1);
        const c0 = Math.max(0.01, c - d);
        return [
            [mx + c0, my], [w - mx - c0, my], [w - mx, my + c0], [w - mx, h - my - c0],
            [w - mx - c0, h - my], [mx + c0, h - my], [mx, h - my - c0], [mx, my + c0]
        ];
    }
    if (style === "triangle") {
        const leg = Math.hypot(w / 2, h);
        const baseY = Math.min(h * 0.35, m);
        const u0 = Math.min(cx - w * 0.08, m * (leg + w / 2) / Math.max(1e-4, h));
        const apexY = Math.max(baseY + h * 0.16, h - m * leg / Math.max(1e-4, w / 2));
        return [[u0, baseY], [w - u0, baseY], [cx, apexY]];
    }
    if (style === "arched") {
        const mx = Math.min(w * 0.35, m), my = Math.min(h * 0.35, m);
        const rx = Math.max(w * 0.08, w * 0.5 - mx);
        const rise = Math.min(h * 0.48, w * 0.5);
        const spring = Math.max(my + h * 0.08, h - rise);
        const ry = Math.max(h * 0.08, h - my - spring);
        const pts = [[mx, my], [w - mx, my]];
        const segs = 16;
        for (let i = 0; i <= segs; i++) {
            const a = (i / segs) * Math.PI;
            pts.push([cx + Math.cos(a) * rx, spring + Math.sin(a) * ry]);
        }
        return pts;
    }
    if (style === "pointed") {
        const mx = Math.min(w * 0.35, m), my = Math.min(h * 0.35, m);
        const a = Math.max(w * 0.08, w * 0.5 - mx);
        const rise = Math.min(h * 0.56, w * 0.65);
        const spring = Math.max(my + h * 0.08, h - rise);
        const b = Math.max(h * 0.08, h - my - spring);
        const R = (a * a + b * b) / (2 * a);
        const segs = 8;
        const pts = [[mx, my], [w - mx, my]];
        // Right ogive arc from (cx + a, spring) up to apex (cx, spring + b), centered at (cx + a - R, spring).
        const rCx = cx + a - R, rEnd = Math.atan2(b, R - a);
        for (let i = 0; i <= segs; i++) {
            const ang = (i / segs) * rEnd;
            pts.push([rCx + Math.cos(ang) * R, spring + Math.sin(ang) * R]);
        }
        // Left ogive arc from apex down to (cx - a, spring), centered at (cx - a + R, spring).
        const lCx = cx - a + R, lStart = Math.PI - rEnd;
        for (let i = 1; i <= segs; i++) {
            const ang = lStart + (i / segs) * rEnd;
            pts.push([lCx + Math.cos(ang) * R, spring + Math.sin(ang) * R]);
        }
        return pts;
    }
    const mx = Math.min(w * 0.4, m), my = Math.min(h * 0.4, m);
    return [[mx, my], [w - mx, my], [w - mx, h - my], [mx, h - my]];
};
/**
 * Pairs a CCW inner contour inside [0..w] x [0..h] with a matching CCW outer loop hugging the
 * rectangle boundary [0..w] x [0..h] (inserting box corners cleanly so `ring2d` is always watertight).
 */
Reactor3D.ringLoops = function(w, h, inner) {
    const cx = w / 2, cy = h / 2;
    const corners = [[w, 0], [w, h], [0, h], [0, 0]];
    const hit = p => {
        const dx = p[0] - cx, dy = p[1] - cy;
        let t = Infinity, edge = 0, ox = p[0], oy = p[1];
        if (dy < -1e-9) { const s = -cy / dy; if (s < t) { t = s; edge = 0; ox = cx + dx * s; oy = 0; } }
        if (dx > 1e-9) { const s = (w - cx) / dx; if (s < t) { t = s; edge = 1; ox = w; oy = cy + dy * s; } }
        if (dy > 1e-9) { const s = (h - cy) / dy; if (s < t) { t = s; edge = 2; ox = cx + dx * s; oy = h; } }
        if (dx < -1e-9) { const s = -cx / dx; if (s < t) { t = s; edge = 3; ox = 0; oy = cy + dy * s; } }
        return { pt: [Math.max(0, Math.min(w, ox)), Math.max(0, Math.min(h, oy))], edge };
    };
    const outerOut = [], innerOut = [], n = inner.length;
    const hits = inner.map(hit);
    for (let i = 0; i < n; i++) {
        const a = inner[i], ra = hits[i], rb = hits[(i + 1) % n];
        outerOut.push(ra.pt);
        innerOut.push(a);
        let e = ra.edge;
        while (e !== rb.edge) {
            outerOut.push(corners[e]);
            innerOut.push(a);
            e = (e + 1) % 4;
        }
    }
    return [outerOut, innerOut];
};
/** A window piece's vertical opening [sill, top]: [1.5, min(S,H)-1.4] for full storeys, scaled for short clerestory windows. */
Reactor3D.windowSpan = function(piece) {
    const S = this.PIECE_STOREY, H = this.pieceHeight("window", piece);
    if (H < 3.6) {
        const pad = Math.max(0.15, Math.min(1.4, Math.round(H * 0.14 * 100) / 100));
        return [pad, Math.max(pad + 0.2, Math.round((H - pad) * 100) / 100)];
    }
    return [1.5, Math.min(S, H) - 1.4];
};
/** Normalized opening roof height (0..1) of an arch or tunnel at horizontal offset `du` from center (|du| <= 0.35). */
Reactor3D.archRoofAt = function(du, style) {
    const a = Math.abs(du);
    if (style === "angular") return Math.min(0.88, 0.56 + (0.35 - a) * (0.32 / 0.15));
    if (style === "flat") return 0.86;
    if (style === "pointed") return 0.5 + 0.40 * Math.sqrt(Math.max(0, 1 - Math.pow((a + 0.35) / 0.70, 2))) / Math.sqrt(0.75);
    return 0.5 + Math.sqrt(Math.max(0, 0.1225 - du * du));
};
/** Whether a ground point of a swept shape, at `lx`, `lz` from its middle in its own frame, lies within the arc. */
Reactor3D.withinSweep = function(sweep, lx, lz, slack) {
    if (!(sweep < 360)) return true;
    const a = Math.atan2(lz, lx);
    let away = Math.abs(a - Math.PI / 2);
    if (away > Math.PI) away = Math.PI * 2 - away;
    return away <= (sweep / 2) * Math.PI / 180 + (slack || 0);
};
Reactor3D.PIECE_KINDS = ["wall", "block", "floor", "pillar", "stair", "ramp", "roof", "doorway", "window", "fence", "glass", "ladder", "door"].concat(Reactor3D.SHAPE_KINDS);
/**
 * What a material's name says about how it is drawn: a name beginning
 * "Glass" is see-through (tinted, a third opaque, both faces), a name
 * ending "Glow" is lit from within (full bright whatever the lights, so a
 * console face or a light strip reads as a light source). Any other name
 * is a tileable image under img/materials, shaded by the lights.
 */
Reactor3D.materialLook = function(name) {
    const text = String(name || "");
    return { glass: /^(glass|invisible$)/i.test(text), glow: /glow$/i.test(text) };
};
/**
 * The material "Invisible": a piece that is solid and never drawn (what stops people inside a building that is a model,
 * the edge of a map). It throws no shadow and hides no neighbour's face. The editor sets SHOW_UNSEEN and draws it as a
 * pane of glass, so it can be picked and moved.
 */
Reactor3D.SHOW_UNSEEN = false;
Reactor3D.unseenPiece = function(piece) { return !this.SHOW_UNSEEN && !!piece && piece.material.length === 9 && piece.material.toLowerCase() === "invisible"; };
/**
 * The colour a `…Glow` material with no image shines: read from its name (a lamp or a candle warm, a
 * forge or fire orange, a screen or console cyan, a strip white, plain colour words as themselves),
 * else a warm lamplight.
 */
Reactor3D.GLOW_COLOURS = [
    [/forge|fire|ember|lava|coal|torch/i, 0xff7a2e], [/screen|console|monitor|panel|holo/i, 0x7fd8ff], [/strip|neon|white/i, 0xf4f8ff],
    [/red/i, 0xff4a3a], [/green/i, 0x6dff8a], [/blue/i, 0x5aa8ff], [/purple|violet/i, 0xc07aff], [/yellow|gold/i, 0xffd84a], [/orange/i, 0xff9a3a],
    [/lamp|lantern|candle|window|warm/i, 0xffcf86]
];
Reactor3D.glowColour = function(name) {
    const text = String(name || "").replace(/glow$/i, "");
    const found = this.GLOW_COLOURS.find(([pattern]) => pattern.test(text));
    return found ? found[1] : 0xffcf86;
};
Reactor3D.isShapeKind = function(kind) { return this.SHAPE_KINDS.includes(kind); };
/** The shapes with an open middle: only their walls block. */
Reactor3D.HOLLOW_KINDS = ["tube", "ring", "arch", "tunnel"];
/** A shape's middle on the ground: its cell's middle plus its offset, in tiles. */
Reactor3D.shapeCentre = function(piece) {
    const o = Array.isArray(piece.offset) ? piece.offset : [0, 0];
    // A stand-in on another cell of the footprint remembers the cell the shape stands on.
    const ax = Array.isArray(piece.anchor) ? piece.anchor[0] : piece.x, ay = Array.isArray(piece.anchor) ? piece.anchor[1] : piece.y;
    return [ax + 0.5 + (Number(o[0]) || 0), ay + 0.5 + (Number(o[1]) || 0)];
};
/** Whether a shape is turned off the vertical (a tilt or a roll). */
Reactor3D.shapeTurned = function(piece) {
    return !!(((Number(piece.tilt) || 0) % 360) || ((Number(piece.roll) || 0) % 360));
};
/**
 * The map from a shape's unit cell (u across, y up, v along, each 0..1)
 * to the world: stretched to its size, rolled about its own forward axis,
 * tilted about its sideways axis, turned about the vertical, all about
 * the middle of its box, then stood at its cell with its lowest corner at
 * its height, so a rolled column lies on the ground. `base` is the ground
 * under the piece.
 */
Reactor3D.shapePlacer = function(piece, base) {
    const [w, h, d] = this.shapeSize(piece);
    const [cx, cz] = this.shapeCentre(piece);
    const rad = deg => (Number(deg) || 0) * Math.PI / 180;
    const yaw = -rad((Number(piece.angle) || 0) + (Number(piece.rot) || 0) * 90), tilt = rad(piece.tilt), roll = rad(piece.roll);
    const cy = Math.cos(yaw), sy = Math.sin(yaw), ct = Math.cos(tilt), st = Math.sin(tilt), cr = Math.cos(roll), sr = Math.sin(roll);
    const turned = this.shapeTurned(piece);
    const spin = (u, y, v) => {
        let x = (u - 0.5) * w, yy = (y - 0.5) * h, z = (v - 0.5) * d;
        if (turned) {
            let t = x * cr - yy * sr; yy = x * sr + yy * cr; x = t;
            t = yy * ct - z * st; z = yy * st + z * ct; yy = t;
        }
        const tx = x * cy + z * sy; z = -x * sy + z * cy; x = tx;
        return [x, yy, z];
    };
    let lowest = -h / 2;
    if (turned) { lowest = Infinity; for (const u of [0, 1]) for (const y of [0, 1]) for (const v of [0, 1]) lowest = Math.min(lowest, spin(u, y, v)[1]); }
    const oy = (Number(base) || 0) + (Number(piece.z) || 0) - lowest;
    return (u, y, v) => { const q = spin(u, y, v); return [cx + q[0], oy + q[1], cz + q[2]]; };
};
/** The shapes whose solid part is round on the ground (`shapeSolidAt`): an ellipse, not their box. */
Reactor3D.SHAPE_SOLID_ROUND = ["cylinder", "cone", "dome", "sphere", "hull", "spike", "capsule", "dish"];
/**
 * Whether a point of the ground, `lx` across and `lz` along from a
 * shape's middle in its own turned frame (tiles), is under a solid part
 * of the shape: a round one inside its ellipse, a hollow one in its wall,
 * an arch or tunnel in its posts. `slack` widens the solid part so the
 * rim's cells block too.
 */
Reactor3D.shapeSolidAt = function(kind, lx, lz, hw, hd, slack, sweep, thick, style, turn) {
    const s = slack || 0;
    const isCurvedVp = kind === "viewport" && style === "curved";
    if (kind === "spiral") {
        const wall = Math.max(0.1, Math.min(0.95, Number.isFinite(thick) ? thick : 0.72));
        const inside = (kw, kd, grow) => { const a = hw * kw + grow, b = hd * kd + grow; return a > 0 && b > 0 && (lx * lx) / (a * a) + (lz * lz) / (b * b) <= 1; };
        if (!inside(1, 1, s)) return false;
        if (style === "pole" && inside(1 - wall, 1 - wall, s * 0.5)) return true;
        if (inside(1 - wall, 1 - wall, -s)) return false;
        return this.withinSpiralSweep(sweep || 270, turn || "ccw", lx, lz, 0.14);
    }
    if ((kind !== "viewport" || isCurvedVp) && sweep < 360 && !this.withinSweep(sweep, lx, lz, 0.1)) return false;
    const wall = Number.isFinite(thick) ? thick : (kind === "ring" ? 0.2 : 0.3);
    const inside = (kw, kd, grow) => { const a = hw * kw + grow, b = hd * kd + grow; return a > 0 && b > 0 && (lx * lx) / (a * a) + (lz * lz) / (b * b) <= 1; };
    switch (kind) {
        case "cylinder": case "cone": case "dome": case "sphere": case "hull": case "spike": case "capsule": case "dish": return inside(1, 1, s);
        case "tube": return inside(1, 1, s) && !inside(1 - wall, 1 - wall, -s);
        case "viewport": return isCurvedVp ? (inside(1, 1, s) && !inside(1 - Math.max(0.04, wall), 1 - Math.max(0.04, wall), -s)) : (Math.abs(lx) <= hw + s && Math.abs(lz) <= hd + s);
        case "ring": return inside(1, 1, s) && !inside(1 - 2 * wall, 1 - 2 * wall, -s);
        case "arch": case "tunnel": return Math.abs(lx) <= hw + s && Math.abs(lz) <= hd + s && Math.abs(lx) >= hw * 0.7 - s;
        default: return Math.abs(lx) <= hw + s && Math.abs(lz) <= hd + s;
    }
};
/** A shape's [w, h, d] in tiles; a cell piece is one by one by its height. */
Reactor3D.shapeSize = function(piece) {
    const size = Array.isArray(piece.size) ? piece.size : null;
    const n = (v, fallback) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : fallback);
    return size ? [n(size[0], 1), n(size[1], 1), n(size[2], n(size[0], 1))] : [1, this.pieceHeight(piece.kind, piece), 1];
};
/** The cells a piece's footprint covers: one for a cell piece, w by d round the middle for a shape. */
Reactor3D.pieceFootprint = function(piece) {
    // A door hangs across `width` cells of its doorway (reactor_3d_doors.js).
    if (piece.kind === "door" && this.doorCells) return this.doorCells(piece);
    if (!this.isShapeKind(piece.kind)) return [[piece.x, piece.y]];
    const SLACK = 0.15;
    const [w, , d] = this.shapeSize(piece);
    const hw = w / 2, hd = d / 2;
    const [cx, cz] = this.shapeCentre(piece);
    const cells = [];
    if (this.shapeTurned(piece)) {
        // Tilted or rolled: the shadow the turned box throws on the ground, the hull of
        // its corners; a cell counts when its middle lies in it or within the slack of it.
        const at = this.shapePlacer(piece, 0);
        const pts = [];
        for (const u of [0, 1]) for (const y of [0, 1]) for (const v of [0, 1]) { const q = at(u, y, v); pts.push([q[0], q[2]]); }
        const hull = this.convexHull(pts);
        const x0 = Math.floor(Math.min(...hull.map(c => c[0])) - SLACK), x1 = Math.ceil(Math.max(...hull.map(c => c[0])) + SLACK);
        const y0 = Math.floor(Math.min(...hull.map(c => c[1])) - SLACK), y1 = Math.ceil(Math.max(...hull.map(c => c[1])) + SLACK);
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            if (x < 0 || y < 0) continue;
            if (this.hullReach([x + 0.5, y + 0.5], hull) <= SLACK) cells.push([x, y]);
        }
    } else {
        const turn = (Number(piece.angle) || 0) + (Number(piece.rot) || 0) * 90;
        const angle = turn * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
        const corners = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([u, v]) => [cx + u * cos - v * sin, cz + u * sin + v * cos]);
        const x0 = Math.floor(Math.min(...corners.map(c => c[0])) - SLACK), x1 = Math.ceil(Math.max(...corners.map(c => c[0])) + SLACK) - 1;
        const y0 = Math.floor(Math.min(...corners.map(c => c[1])) - SLACK), y1 = Math.ceil(Math.max(...corners.map(c => c[1])) + SLACK) - 1;
        const params = this.shapeParams(piece);
        // Whether a ground point, seen from the shape's own frame, is under a solid part (or within the slack of one).
        const solid = (wx, wz) => {
            const px = wx - cx, pz = wz - cz;
            return this.shapeSolidAt(piece.kind, px * cos + pz * sin, -px * sin + pz * cos, hw, hd, SLACK, params.sweep, params.thick, params.style, params.turn);
        };
        // A cell counts when its middle is under a solid part.
        const cols = x1 - x0 + 1, rows = y1 - y0 + 1;
        const under = cols > 0 && rows > 0 ? new Uint8Array(cols * rows) : null;
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            if (x < 0 || y < 0 || !solid(x + 0.5, y + 0.5)) continue;
            cells.push([x, y]);
            under[(y - y0) * cols + (x - x0)] = 1;
        }
        // And when a part narrower than a cell passes between its middle and a neighbour's (a ring's wall, a thin
        // wall at an angle, a post on a border): a step between the two would walk through what is drawn. The cell
        // whose half of that step holds more of it takes it. Exactly between the two, something that comes most of
        // the way to both middles takes both; something thin lying on the border itself takes neither (a cell is
        // all there is to give it, and that would shut a row beside a rail).
        // An upright box at least a cell each way, square to the grid, cannot pass between two middles.
        const boxy = !this.HOLLOW_KINDS.includes(piece.kind) && this.SHAPE_SOLID_ROUND.indexOf(piece.kind) < 0 && piece.kind !== "spiral" && !(piece.kind === "viewport" && params.style === "curved");
        const narrow = !boxy || ((turn % 90) + 90) % 90 !== 0 || w + 2 * SLACK < 1 || d + 2 * SLACK < 1;
        if (narrow && under) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            if (x < 0 || y < 0 || under[(y - y0) * cols + (x - x0)]) continue;
            for (let arm = 0; arm < 4; arm++) {
                const ax = arm === 0 ? 1 : arm === 1 ? -1 : 0, ay = arm === 2 ? 1 : arm === 3 ? -1 : 0;
                // The neighbour's own middle is under it: the neighbour holds it.
                if (solid(x + 0.5 + ax, y + 0.5 + ay)) continue;
                let count = 0, sum = 0, nearest = 16;
                for (let k = 1; k < 16; k++) if (solid(x + 0.5 + ax * k / 16, y + 0.5 + ay * k / 16)) { count++; sum += k; if (k < nearest) nearest = k; }
                if (!count) continue;
                const mean = sum / count / 16;
                if (mean < 0.5 - 1 / 64 || (mean <= 0.5 + 1 / 64 && nearest <= 2)) { cells.push([x, y]); break; }
            }
        }
    }
    if (!cells.length && !this.HOLLOW_KINDS.includes(piece.kind)) cells.push([piece.x, piece.y]);
    return cells;
};
/** The convex hull of ground points [[x, z]], counter-clockwise, by monotone chain. */
Reactor3D.convexHull = function(points) {
    const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (pts.length < 3) return pts;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [], upper = [];
    for (const q of pts) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 1e-12) lower.pop(); lower.push(q); }
    for (let i = pts.length - 1; i >= 0; i--) { const q = pts[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 1e-12) upper.pop(); upper.push(q); }
    return lower.slice(0, -1).concat(upper.slice(0, -1));
};
/** How far a ground point lies outside a convex hull: zero inside, else the distance to its edge. */
Reactor3D.hullReach = function(point, hull) {
    if (hull.length < 3) return Infinity;
    let inside = true, nearest = Infinity;
    for (let i = 0; i < hull.length; i++) {
        const a = hull[i], b = hull[(i + 1) % hull.length];
        const ex = b[0] - a[0], ez = b[1] - a[1];
        if (ex * (point[1] - a[1]) - ez * (point[0] - a[0]) < 0) inside = false;
        const len2 = ex * ex + ez * ez || 1;
        const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * ex + (point[1] - a[1]) * ez) / len2));
        nearest = Math.min(nearest, Math.hypot(point[0] - (a[0] + ex * t), point[1] - (a[1] + ez * t)));
    }
    return inside ? 0 : nearest;
};
// Levels a piece may stand at: 48 storeys of five tiles, so a tower plan is never cut short by the store.
Reactor3D.PIECE_MAX_LEVEL = 240;
Reactor3D.PIECE_FLOOR_THICKNESS = 0.1;
/**
 * A storey, in tiles. The bundled characters stand three tiles tall, a
 * little under 1.8 m, so a tile is about 0.6 m and a room a person walks
 * into is five tiles to the ceiling: a 3 m storey. The pieces a character
 * walks past or through are a storey tall — a wall, a doorway, a window, a
 * pillar — and a block is the one-tile brick (a 60 cm cube) for garden
 * walls, steps and anything built up by hand.
 */
Reactor3D.PIECE_STOREY = 5;
Reactor3D.pieceHeight = function(kind, piece) {
    // A wall, a pane of glass and a pillar may be given a height of their own (a garden wall, a tall hall).
    if (piece && piece.height > 0 && this.SIZED_KINDS.includes(kind)) return piece.height;
    // A roof's ridge over its eaves: steeper or flatter than the 45-degree gable.
    if (kind === "roof" && piece && piece.rise > 0) return piece.rise;
    return kind === "wall" || kind === "doorway" || kind === "window" || kind === "pillar" || kind === "glass" ? this.PIECE_STOREY : 1;
};
/** The cell pieces that take a `height` of their own (pieceHeight), in tiles from MIN to MAX_PIECE_HEIGHT. */
Reactor3D.SIZED_KINDS = ["wall", "glass", "pillar", "doorway", "window", "fence"];
/** How thick a pillar is across, in tiles (0.4 when it says nothing; 0.1 a pole to 1 a tile-wide column). */
Reactor3D.pillarThick = function(piece) {
    const t = Number(piece && piece.thick);
    return Number.isFinite(t) && t > 0 ? Math.max(0.1, Math.min(1, t)) : 0.4;
};
/** A roof's rise when it has none, and how far it goes either way, in tiles. */
Reactor3D.ROOF_RISE = { min: 0.25, max: 6 };
/** A fence's own height when it is given none, in tiles (its posts; it blocks a walker to 1). */
Reactor3D.FENCE_HEIGHT = 1.5;
Reactor3D.MIN_PIECE_HEIGHT = 0.5;
Reactor3D.MAX_PIECE_HEIGHT = 40;

/**
 * The finishes a built piece can wear over its material, as model surfaces
 * (see `readModelSurface`): a mirror (sharp, the party in it), chrome,
 * polished, glossy paint and gold.
 */
Reactor3D.PIECE_FINISHES = {
    mirror: { reflect: 1, gloss: 1, metal: 1, tint: "#ffffff", texture: 0 },
    chrome: { reflect: 1, gloss: 0.95, metal: 1, tint: "#ffffff", texture: 0.15 },
    polished: { reflect: 0.9, gloss: 0.9, metal: 0.55, tint: "#ffffff", texture: 0.85 },
    glossy: { reflect: 0.9, gloss: 0.9, metal: 0, tint: "#ffffff", texture: 1 },
    gold: { reflect: 1, gloss: 0.85, metal: 1, tint: "#ffcc55", texture: 0.2 }
};

Reactor3D.normalizePiece = function(raw, mapData) {
    if (!raw || typeof raw !== "object") return null;
    const kind = this.PIECE_KINDS.includes(raw.kind) ? raw.kind : null;
    if (!kind) return null;
    const x = Math.floor(Number(raw.x)), y = Math.floor(Number(raw.y));
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0) return null;
    if (mapData && (x >= mapData.width || y >= mapData.height)) return null;
    const shape = this.isShapeKind(kind);
    // A shape, a floor and a block stand at any quarter tile (a raised dais, a slab under a lifted fountain); the rest at a whole level.
    const quarter = shape || raw.kind === "floor" || raw.kind === "block";
    const z = Math.max(0, Math.min(this.PIECE_MAX_LEVEL, quarter ? Math.round((Number(raw.z) || 0) * 4) / 4 : Math.floor(Number(raw.z)) || 0));
    // A wall's, glass's or pillar's own height, to the quarter tile; the storey it stands when it has none.
    const tall = this.SIZED_KINDS.includes(raw.kind) && Number(raw.height) > 0
        ? Math.max(this.MIN_PIECE_HEIGHT, Math.min(this.MAX_PIECE_HEIGHT, Math.round(Number(raw.height) * 4) / 4)) : 0;
    const rot = ((Math.floor(Number(raw.rot)) || 0) % 4 + 4) % 4;
    const material = typeof raw.material === "string" ? raw.material.trim() : "";
    const id = Number(raw.id);
    const piece = { id: Number.isFinite(id) && id > 0 ? Math.floor(id) : 0, kind, x, y, z, rot, material };
    // A fence stands FENCE_HEIGHT when it has none, so a storey is a height of its own for it and is kept.
    if (tall && (tall !== this.PIECE_STOREY || kind === "fence")) piece.height = tall;
    const group = Number(raw.group);
    if (Number.isFinite(group) && group > 0) piece.group = Math.floor(group);
    if (typeof raw.finish === "string" && Object.prototype.hasOwnProperty.call(this.PIECE_FINISHES, raw.finish)) piece.finish = raw.finish;
    // A surface of its own (the sliders): it wins over the finish's.
    const surface = raw.surface && typeof raw.surface === "object" && this.readModelSurface ? this.readModelSurface({ surface: raw.surface }) : null;
    if (surface) piece.surface = surface;
    // How a ladder's level is drawn: shifted across (`offset`, tiles, so a ladder stays centred
    // at any width), narrower than its cell (`span`, a width that is no whole number of tiles),
    // and the top level only part way up (`rise`, a height that is none). Climbing keeps the cells.
    if (kind === "ladder") {
        if (Array.isArray(raw.offset)) {
            const shift = raw.offset.slice(0, 2).map(v => Math.max(-1, Math.min(1, Math.round((Number(v) || 0) * 1000) / 1000)));
            if (shift[0] || shift[1]) piece.offset = [shift[0] || 0, shift[1] || 0];
        }
        const span = Math.round(Number(raw.span) * 1000) / 1000, rise = Math.round(Number(raw.rise) * 1000) / 1000;
        if (span >= 0.5 && span < 1) piece.span = span;
        if (rise > 0 && rise < 1) piece.rise = rise;
    }
    if (this.isShapeKind(kind)) {
        const size = Array.isArray(raw.size) ? raw.size : [];
        const n = (v, fallback) => { const k = Number(v); return Number.isFinite(k) && k > 0 ? Math.min(60, Math.round(k * 100) / 100) : fallback; };
        piece.size = [n(size[0], 1), n(size[1], 1), n(size[2], n(size[0], 1))];
        const angle = Number(raw.angle);
        piece.angle = Number.isFinite(angle) ? ((Math.round(angle) % 360) + 360) % 360 : 0;
        // A tilt, a roll and an offset only when they are something, so a plain shape stays plain.
        const turn = v => { const k = Number(v); return Number.isFinite(k) ? ((Math.round(k) % 360) + 360) % 360 : 0; };
        const tilt = turn(raw.tilt), roll = turn(raw.roll);
        if (tilt) piece.tilt = tilt;
        if (roll) piece.roll = roll;
        const offset = Array.isArray(raw.offset) ? raw.offset.slice(0, 2).map(v => Math.max(-0.5, Math.min(0.5, Math.round((Number(v) || 0) * 100) / 100))) : null;
        if (offset && (offset[0] || offset[1])) piece.offset = [offset[0] || 0, offset[1] || 0];
        const own = this.SHAPE_PARAMS[kind] || {};
        if ("sides" in own && Number.isFinite(Number(raw.sides))) piece.sides = Math.max(3, Math.min(32, Math.round(Number(raw.sides))));
        if ("taper" in own && Number.isFinite(Number(raw.taper))) piece.taper = Math.max(0, Math.min(1, Math.round(Number(raw.taper) * 100) / 100));
        if ("sweep" in own && Number.isFinite(Number(raw.sweep))) piece.sweep = Math.max(kind === "spiral" ? 15 : 1, Math.min(kind === "spiral" ? 720 : 360, Math.round(Number(raw.sweep))));
        if ("thick" in own && Number.isFinite(Number(raw.thick))) piece.thick = Math.max(0.02, Math.min(1, Math.round(Number(raw.thick) * 100) / 100));
        if ("rough" in own && Number.isFinite(Number(raw.rough))) piece.rough = Math.max(0, Math.min(1, Math.round(Number(raw.rough) * 100) / 100));
        if ("style" in own) {
            const valid = kind === "viewport" ? this.VIEWPORT_STYLES : kind === "spiral" ? this.SPIRAL_STYLES : this.ARCH_STYLES;
            if (typeof raw.style === "string" && valid.includes(raw.style) && raw.style !== own.style) piece.style = raw.style;
        }
        if ("mullions" in own && Number.isFinite(Number(raw.mullions))) {
            const m = Math.max(0, Math.min(12, Math.round(Number(raw.mullions))));
            if (m !== own.mullions) piece.mullions = m;
        }
        if ("steps" in own && Number.isFinite(Number(raw.steps))) {
            const s = Math.max(3, Math.min(48, Math.round(Number(raw.steps))));
            if (s !== own.steps) piece.steps = s;
        }
        if ("turn" in own && raw.turn === "cw") piece.turn = "cw";
        if (kind === "viewport") {
            if (raw.glass === false) piece.glass = false;
            else if (typeof raw.glass === "string" && /^#[0-9a-f]{6}$/i.test(raw.glass)) piece.glass = raw.glass.toLowerCase();
        }
    }
    // A door's leaf, how it opens and sounds; a window's frame (reactor_3d_doors.js).
    if (kind === "door" && this.normalizeDoor) Object.assign(piece, this.normalizeDoor(raw));
    if (kind === "window" && raw.frame && this.normalizeWindowFrame) {
        const frame = this.normalizeWindowFrame(raw.frame);
        if (frame) piece.frame = frame;
    }
    // A pillar's thickness across, and a roof's rise, when they are not their own.
    if (kind === "pillar" && Number(raw.thick) > 0 && Math.abs(Number(raw.thick) - 0.4) > 1e-6) piece.thick = Math.round(Math.max(0.1, Math.min(1, Number(raw.thick))) * 100) / 100;
    if (kind === "roof" && Number(raw.rise) > 0 && Math.abs(Number(raw.rise) - 1) > 1e-6) piece.rise = Math.round(Math.max(this.ROOF_RISE.min, Math.min(this.ROOF_RISE.max, Number(raw.rise))) * 4) / 4;
    // A rock's top (`cap`: a material, or "ground" for the map's own floor).
    if (kind === "rock" && typeof raw.cap === "string" && raw.cap.trim()) piece.cap = raw.cap.trim();
    if (kind === "rock" && raw.solid) piece.solid = raw.solid;
    // Any piece's `tint`: a colour laid over its material (a red-painted wall without a red material).
    if (typeof raw.tint === "string" && /^#[0-9a-f]{6}$/i.test(raw.tint) && raw.tint.toLowerCase() !== "#ffffff") piece.tint = raw.tint.toLowerCase();
    return piece;
};

/**
 * The pieces a map is built from, as stored, and, on a map of solid rock (`solidRock`, below), that rock as one more:
 * a rock piece standing for the whole mass, last in the list. The joined list is kept by both, so what is cached by
 * the list (the cell index) holds until either is written anew.
 */
Reactor3D.piecesRaw = function(mapData) {
    const sidecar = mapData && mapData.reactor3d, raw = sidecar && sidecar.pieces, solid = sidecar && sidecar.solidRock;
    if (!solid || typeof solid !== "object") return raw;
    const memo = this._solidRockMemo || (this._solidRockMemo = new WeakMap());
    const known = memo.get(solid);
    if (known && known.raw === raw) return known.list;
    const mass = { id: 0, kind: "rock", x: 0, y: 0, z: 0, rot: 0, size: [1, 1, 1], material: solid.material || "Rock", tint: solid.tint, solid };
    const list = (Array.isArray(raw) ? raw : []).concat([mass]);
    memo.set(solid, { raw, list });
    return list;
};

/**
 * The map's pieces, indexed by cell. Cached against the sidecar's own
 * array: the editor writes a new array on every change, so an edit is a
 * new index and a frame's many ground lookups share one.
 */
/**
 * Incrementally builds the same cell index as `pieceIndex(mapData)` across `budgetMs` slices so
 * staging a huge neighbor map (14,000+ pieces) never stalls a frame by 30-50 ms. Returns true once
 * the index is ready and cached in `_pieceIndexMemo`.
 */
Reactor3D.stepPieceIndex = function(mapData, budgetMs) {
    const raw = this.piecesRaw(mapData);
    if (!Array.isArray(raw) || !raw.length) return true;
    const memo = this._pieceIndexMemo || (this._pieceIndexMemo = new WeakMap());
    if (memo.has(raw)) return true;
    const wipMap = this._pieceIndexWip || (this._pieceIndexWip = new WeakMap());
    let wip = wipMap.get(raw);
    if (!wip) {
        wip = { idx: 0, phase: 0, cells: new Map(), list: [], rocks: [], footprints: new Map(), rockIdx: 0, rockCols: null, sortKeys: null, sortIdx: 0, groups: new Map(), groupIdx: 0 };
        wipMap.set(raw, wip);
    }
    const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
    const start = clock(), limit = budgetMs > 0 ? budgetMs : 2.5;
    if (wip.phase === 0) {
        const len = raw.length;
        while (wip.idx < len) {
            const end = Math.min(len, wip.idx + 16);
            for (let i = wip.idx; i < end; i++) {
                const piece = this.normalizePiece(raw[i], mapData);
                if (!piece) continue;
                wip.list.push(piece);
                if (piece.kind === "rock") { wip.rocks.push(piece); continue; }
                const fp = this.pieceFootprint(piece);
                if (piece.group && this.isShapeKind(piece.kind)) wip.footprints.set(piece, fp);
                for (const [fx, fy] of fp) {
                    const key = fy * 65536 + fx;
                    let stack = wip.cells.get(key);
                    if (!stack) wip.cells.set(key, stack = []);
                    stack.push(fx === piece.x && fy === piece.y ? piece : Object.assign({}, piece, { x: fx, y: fy, standIn: true, anchor: [piece.x, piece.y] }));
                }
            }
            wip.idx = end;
            if (wip.idx < len && clock() - start >= limit) return false;
        }
        wip.phase = 1;
        if (clock() - start >= limit) return false;
    }
    if (wip.phase === 1) {
        if (wip.rocks.length) {
            if (!wip.rockCols) wip.rockCols = this.rockColumns(mapData, wip.rocks);
            const cols = wip.rockCols, clen = cols.length;
            while (wip.rockIdx < clen) {
                const end = Math.min(clen, wip.rockIdx + 512);
                for (let i = wip.rockIdx; i < end; i++) {
                    const column = cols[i];
                    const key = column.y * 65536 + column.x;
                    let stack = wip.cells.get(key);
                    if (!stack) wip.cells.set(key, stack = []);
                    stack.push(Object.assign({}, column.piece, { x: column.x, y: column.y, z: column.z, rockTop: column.top, rockFoot: column.rockFoot, bridge: !!column.bridge, standIn: true, anchor: [column.piece.x, column.piece.y] }));
                }
                wip.rockIdx = end;
                if (wip.rockIdx < clen && clock() - start >= limit) return false;
            }
        }
        wip.phase = 2;
        if (clock() - start >= limit) return false;
    }
    if (wip.phase === 2) {
        for (const stack of wip.cells.values()) if (stack.length > 1) stack.sort((a, b) => a.z - b.z);
        for (const piece of wip.list) {
            if (!piece.group) continue;
            const box = wip.groups.get(piece.group) || { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
            const fp = this.isShapeKind(piece.kind) ? (wip.footprints.get(piece) || this.pieceFootprint(piece)) : null;
            if (fp) {
                for (const [fx, fy] of fp) {
                    box.x0 = Math.min(box.x0, fx); box.y0 = Math.min(box.y0, fy); box.x1 = Math.max(box.x1, fx); box.y1 = Math.max(box.y1, fy);
                }
            } else {
                box.x0 = Math.min(box.x0, piece.x); box.y0 = Math.min(box.y0, piece.y); box.x1 = Math.max(box.x1, piece.x); box.y1 = Math.max(box.y1, piece.y);
            }
            wip.groups.set(piece.group, box);
        }
        memo.set(raw, { list: wip.list, cells: wip.cells, groups: wip.groups });
        wipMap.delete(raw);
    }
    return true;
};

Reactor3D.pieceIndex = function(mapData) {
    const raw = this.piecesRaw(mapData);
    if (!Array.isArray(raw) || !raw.length) return null;
    const memo = this._pieceIndexMemo || (this._pieceIndexMemo = new WeakMap());
    const known = memo.get(raw);
    if (known) return known;
    const cells = new Map();
    const list = [];
    const rocks = [];
    const footprints = new Map();
    for (const entry of raw) {
        const piece = this.normalizePiece(entry, mapData);
        if (!piece) continue;
        list.push(piece);
        // A rock stands where its surface is, not its box (see rockColumns, after the loop).
        if (piece.kind === "rock") { rocks.push(piece); continue; }
        // A shape stands on every cell of its footprint: the cell rule sees a
        // stand-in there of the shape's height, so nothing walks into a tower.
        const fp = this.pieceFootprint(piece);
        if (piece.group && this.isShapeKind(piece.kind)) footprints.set(piece, fp);
        for (const [fx, fy] of fp) {
            const key = fy * 65536 + fx;
            let stack = cells.get(key);
            if (!stack) cells.set(key, stack = []);
            stack.push(fx === piece.x && fy === piece.y ? piece : Object.assign({}, piece, { x: fx, y: fy, standIn: true, anchor: [piece.x, piece.y] }));
        }
    }
    if (rocks.length) {
        for (const column of this.rockColumns(mapData, rocks)) {
            const key = column.y * 65536 + column.x;
            let stack = cells.get(key);
            if (!stack) cells.set(key, stack = []);
            stack.push(Object.assign({}, column.piece, { x: column.x, y: column.y, z: column.z, rockTop: column.top, rockFoot: column.rockFoot, bridge: !!column.bridge, standIn: true, anchor: [column.piece.x, column.piece.y] }));
        }
    }
    // Each cell's stack from the ground up, which is the order the surface
    // rule reads it in.
    for (const stack of cells.values()) stack.sort((a, b) => a.z - b.z);
    // Each stamped building's footprint, so a cutaway reaches its walls and no further.
    const groups = new Map();
    for (const piece of list) {
        if (!piece.group) continue;
        const box = groups.get(piece.group) || { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
        // A shape reaches past its own cell (a roof's eaves hang a tile beyond the walls): its whole footprint counts.
        const fp = this.isShapeKind(piece.kind) ? (footprints.get(piece) || this.pieceFootprint(piece)) : null;
        if (fp) {
            for (const [fx, fy] of fp) {
                box.x0 = Math.min(box.x0, fx); box.y0 = Math.min(box.y0, fy); box.x1 = Math.max(box.x1, fx); box.y1 = Math.max(box.y1, fy);
            }
        } else {
            box.x0 = Math.min(box.x0, piece.x); box.y0 = Math.min(box.y0, piece.y); box.x1 = Math.max(box.x1, piece.x); box.y1 = Math.max(box.y1, piece.y);
        }
        groups.set(piece.group, box);
    }
    const index = { list, cells, groups };
    memo.set(raw, index);
    return index;
};

/**
 * A copy of a map read from the same files (the one the game is handed over a border) takes the
 * cell index the map it was copied beside already holds: the same pieces, nothing measured again
 * in the frame the copy is first asked about. False when there is nothing to share.
 */
Reactor3D.sharePieceIndex = function(from, to) {
    const a = this.piecesRaw(from), b = this.piecesRaw(to);
    const memo = this._pieceIndexMemo;
    if (!memo || !Array.isArray(a) || !Array.isArray(b) || a === b || a.length !== b.length || memo.has(b)) return false;
    if (from.width !== to.width || from.height !== to.height) return false;
    const index = memo.get(a);
    if (!index) return false;
    memo.set(b, index);
    return true;
};

Reactor3D.piecesOf = function(mapData) {
    const index = this.pieceIndex(mapData);
    return index ? index.list : [];
};

Reactor3D.hasPieces = function(mapData) {
    return !!this.pieceIndex(mapData);
};

/**
 * Whether a map has anything built that can stand in the way of a view: a piece that is not a ladder. A map
 * whose only pieces are ladders has no inside to cut open and no wall to see through, and the cutaway leaves it
 * alone: a ladder laid in a room with nothing else built switched the whole map's scenery to thinning in the
 * sight line (the Reactor room's computers and tank, owner, 2026-11-14). Kept with the piece index.
 */
Reactor3D.hasCover = function(mapData) {
    const index = this.pieceIndex(mapData);
    if (!index) return false;
    if (index.cover === undefined) index.cover = (index.list || []).some(piece => piece && piece.kind !== "ladder");
    return index.cover;
};

Reactor3D.piecesAt = function(mapData, x, y) {
    const index = this.pieceIndex(mapData);
    if (!index) return null;
    return index.cells.get(y * 65536 + x) || null;
};

/**
 * A point in a cell (u, v in 0..1, +v south) seen from the piece's own
 * frame, undoing its quarter turns: a stair rises along its own +v
 * whichever way it was turned.
 */
/**
 * Ladder levels given without a map (a preview of a ladder about to be laid): each is told which of its sides
 * another level of the same list stands beside (`ladderJoin`), so they draw as one wide ladder, as laid ones do.
 */
Reactor3D.joinLadders = function(pieces) {
    const at = new Set();
    for (const p of pieces) if (p.kind === "ladder") at.add(p.x + "," + p.y + "," + p.z + "," + p.rot);
    return pieces.map(piece => {
        if (piece.kind !== "ladder") return piece;
        const join = {};
        for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const local = this.pieceLocal(piece, 0.5 + ox, 0.5 + oy);
            if (Math.abs(local.u - 0.5) < 0.9) continue; // along the climb, not beside it
            if (at.has((piece.x + ox) + "," + (piece.y + oy) + "," + piece.z + "," + piece.rot)) join[local.u > 0.5 ? "hi" : "lo"] = true;
        }
        return join.lo || join.hi ? Object.assign({}, piece, { ladderJoin: join }) : piece;
    });
};

Reactor3D.pieceLocal = function(piece, u, v) {
    let du = u - 0.5, dv = v - 0.5;
    for (let i = 0; i < piece.rot; i++) {
        const next = dv;
        dv = -du;
        du = next;
    }
    return { u: du + 0.5, v: dv + 0.5 };
};

/**
 * How high a piece's walkable top stands over the cell's ground at a
 * point of the cell.
 */
Reactor3D.pieceTop = function(piece, u, v, near) {
    switch (piece.kind) {
        case "floor": return piece.z + this.PIECE_FLOOR_THICKNESS;
        case "stair":
        case "ramp": {
            const local = this.pieceLocal(piece, u, v);
            return piece.z + Math.max(0, Math.min(1, local.v));
        }
        // A doorway is stood in at its threshold: the level it is laid at,
        // which is the ground downstairs and the floor's level upstairs.
        case "doorway": return piece.z;
        // A door is its threshold while it lets a walker by, its leaf's height while it does not.
        case "door": return this.doorTop ? this.doorTop(piece) : piece.z;
        default:
            // A rock's column: the height of the rock you see over that cell (rockColumns).
            if (piece.kind === "rock" && Number.isFinite(piece.rockTop)) return piece.rockTop;
            if (this.isShapeKind(piece.kind)) {
                if (piece.kind === "spiral" && !this.shapeTurned(piece)) {
                    return this.spiralTopAt(piece, piece.x + (Number.isFinite(u) ? u : 0.5), piece.y + (Number.isFinite(v) ? v : 0.5), near);
                }
                // A wedge is a ramp: its top rises along its own +v, so a long low wedge is a
                // slope walked in steps under the limit.
                if (piece.kind === "wedge" && !this.shapeTurned(piece)) {
                    const [w, h, d] = this.shapeSize(piece);
                    const [cx, cz] = this.shapeCentre(piece);
                    const angle = -((Number(piece.angle) || 0) + (Number(piece.rot) || 0) * 90) * Math.PI / 180;
                    const px = (piece.x + (Number.isFinite(u) ? u : 0.5)) - cx, pz = (piece.y + (Number.isFinite(v) ? v : 0.5)) - cz;
                    const lv = px * Math.sin(angle) + pz * Math.cos(angle);
                    const t = Math.max(0, Math.min(1, lv / d + 0.5));
                    return piece.z + h * t;
                }
                if (!this.shapeTurned(piece)) return piece.z + this.shapeSize(piece)[1];
                const at = this.shapePlacer(piece, 0);
                // A rolled or tilted wedge is still a ramp: its slope (y = v in its own frame) is an
                // affine sheet, so the point under the walker is found by inverting it across the
                // ground, and the height read there. (Its highest corner made a crooked ramp a wall.)
                if (piece.kind === "wedge") {
                    const p00 = at(0, 0, 0), p10 = at(1, 0, 0), p01 = at(0, 1, 1);
                    const ax = p10[0] - p00[0], az = p10[2] - p00[2], bx = p01[0] - p00[0], bz = p01[2] - p00[2];
                    const det = ax * bz - bx * az;
                    if (Math.abs(det) > 1e-9) {
                        const qx = piece.x + (Number.isFinite(u) ? u : 0.5) - p00[0], qz = piece.y + (Number.isFinite(v) ? v : 0.5) - p00[2];
                        const su = Math.max(0, Math.min(1, (qx * bz - bx * qz) / det)), sv = Math.max(0, Math.min(1, (ax * qz - qx * az) / det));
                        return p00[1] + su * (p10[1] - p00[1]) + sv * (p01[1] - p00[1]);
                    }
                }
                // A slab laid at a tilt (an eave, a slanted roof) is stood on where it is, not at its highest corner.
                if (piece.kind === "box") return this.tiltedBoxTop(piece, at, piece.x + (Number.isFinite(u) ? u : 0.5), piece.y + (Number.isFinite(v) ? v : 0.5));
                let top = -Infinity;
                for (const u of [0, 1]) for (const y of [0, 1]) for (const v of [0, 1]) top = Math.max(top, at(u, y, v)[1]);
                return top;
            }
            return piece.z + this.pieceHeight(piece.kind, piece);
    }
};

/**
 * The top of a tilted or rolled box over a ground point: a box is convex, so its top is the lowest
 * of its upward faces' planes there. A point past its shadow reads the nearest point of the shadow
 * (a cell of its footprint reaches a little beyond it). Its faces and shadow are kept per piece.
 */
Reactor3D.tiltedBoxTop = function(piece, at, wx, wz) {
    const memo = this._tiltedBoxMemo || (this._tiltedBoxMemo = new WeakMap());
    let box = memo.get(piece);
    if (!box) {
        const o = at(0, 0, 0), ends = [at(1, 0, 0), at(0, 1, 0), at(0, 0, 1)], far = at(1, 1, 1);
        const faces = [];
        for (const end of ends) {
            const n = [end[0] - o[0], end[1] - o[1], end[2] - o[2]];
            const len = Math.hypot(n[0], n[1], n[2]) || 1;
            // The face this axis points at passes through the far corner; the one it points from, through the near one.
            if (n[1] / len > 1e-6) faces.push([n[0] / n[1], n[2] / n[1], far[0], far[1], far[2]]);
            else if (n[1] / len < -1e-6) faces.push([n[0] / n[1], n[2] / n[1], o[0], o[1], o[2]]);
        }
        const points = [];
        let high = -Infinity;
        for (const u of [0, 1]) for (const y of [0, 1]) for (const v of [0, 1]) { const q = at(u, y, v); points.push([q[0], q[2]]); high = Math.max(high, q[1]); }
        box = { faces, hull: this.convexHull(points), high };
        memo.set(piece, box);
    }
    let x = wx, z = wz;
    const hull = box.hull;
    if (hull.length >= 3 && this.hullReach([x, z], hull) > 0) {
        let nearest = Infinity;
        for (let i = 0; i < hull.length; i++) {
            const a = hull[i], b = hull[(i + 1) % hull.length];
            const ex = b[0] - a[0], ez = b[1] - a[1];
            const t = Math.max(0, Math.min(1, ((wx - a[0]) * ex + (wz - a[1]) * ez) / (ex * ex + ez * ez || 1)));
            const px = a[0] + ex * t, pz = a[1] + ez * t, d = Math.hypot(wx - px, wz - pz);
            if (d < nearest) { nearest = d; x = px; z = pz; }
        }
    }
    let top = box.high;
    for (const face of box.faces) top = Math.min(top, face[3] - face[0] * (x - face[2]) - face[1] * (z - face[4]));
    return top;
};

/** A roof's pitch, in tiles of rise per tile: a step this steep is still walked where both its ends stand on a roof's slope (45 degrees, the gable the plans lay). */
Reactor3D.ROOF_SLOPE_LIMIT = 1.05;

/** Whether what is stood on at a height on a cell is a roof's slope: a ramp, or a slab laid at a tilt. */
Reactor3D.roofSlopeAt = function(mapData, x, y, height) {
    const stack = this.piecesAt(mapData, x, y);
    if (!stack || !Number.isFinite(height)) return false;
    const base = this.pieceBaseAt(mapData, x, y);
    for (const piece of stack) {
        const slab = piece.kind === "box" && this.shapeTurned(piece);
        if (piece.kind !== "ramp" && !slab) continue;
        let top = this.pieceTop(piece, 0.5, 0.5);
        if (slab && Array.isArray(piece.anchor)) top += this.pieceBaseAt(mapData, piece.anchor[0], piece.anchor[1]) - base;
        if (Math.abs(base + top - height) <= 0.3) return true;
    }
    return false;
};

/**
 * What a character on the cell stands on, over the cell's ground, at a
 * world point, given how high the character already stands (`near`).
 *
 * The stack is read from the ground up. A piece whose foot is within a
 * level and a step of the surface so far joins it (a floor on blocks, a
 * wall on a wall). A piece higher than that opens a gap, and the gap is
 * where the character's own height decides: within reach of the piece's
 * foot, the character is on the upper layer and the surface jumps to it;
 * out of reach, the character is on the lower layer and the reading
 * stops. So a house has two walkable floors — downstairs you stand on the
 * ground-floor slab under the upper floor, and coming up the stairs you
 * arrive on the upper floor — a roof of ramps over either is never
 * walked on, a doorway under a wall is the ground, a floor two levels up
 * with nothing under it is a bridge walked under from below and a floor
 * arrived at from a stair.
 */
Reactor3D.pieceSurfaceAt = function(mapData, wx, wz, near, base) {
    const index = this.pieceIndex(mapData);
    if (!index) return 0;
    const x = Math.floor(wx), y = Math.floor(wz);
    const stack = index.cells.get(y * 65536 + x);
    if (!stack) return 0;
    const reach = 1 + this.TERRAIN_SLOPE_LIMIT + 1e-6;
    const standing = Number.isFinite(near) ? near : 0;
    let surface = 0;
    const u = wx - x, v = wz - y;
    // A shape is drawn from one base, its own cell's ground: over rising ground its top is
    // read from there, not from each cell it covers (a ramp laid on a hill was a wall).
    const cellBase = Number.isFinite(base) ? base : null;
    for (let i = 0, len = stack.length; i < len; i++) {
        const piece = stack[i];
        // A ladder is climbed, never stood on.
        if (piece.kind === "ladder") continue;
        const hasShapeBase = cellBase !== null && this.isShapeKind(piece.kind);
        let anchorDelta = 0;
        if (hasShapeBase) {
            const anchor = Array.isArray(piece.anchor) ? piece.anchor : null;
            anchorDelta = this.pieceBaseAt(mapData, anchor ? anchor[0] : piece.x, anchor ? anchor[1] : piece.y) - cellBase;
        }
        // A shape's foot over this cell: its `z` is above its anchor cell's ground; rock columns carry `rockFoot`
        // relative to anchorBase so steeply-sloped cells under an overpass edge stay in the same frame as `rockTop`.
        const foot = Number.isFinite(piece.rockFoot) ? piece.rockFoot + anchorDelta
            : (hasShapeBase && !Number.isFinite(piece.rockTop)) ? piece.z + anchorDelta : piece.z;
        if (foot > surface + reach) {
            // A rock overhead (an arch, a ledge) is a mass, not a slab: only one already up near its
            // top stands on it; anyone else walks under it.
            let topVal = NaN;
            let upper = foot;
            if (piece.kind === "rock" && Number.isFinite(piece.rockTop)) {
                // Solid rock's outer roof has no top to stand on, EXCEPT an internal bridge slab separating
                // stacked multi-level tunnels (overpass floor above a lower tunnel ceiling).
                if (piece.solid && !piece.bridge) break;
                topVal = this.pieceTop(piece, u, v) + anchorDelta;
                upper = topVal;
            }
            if (standing + reach < upper) break;
            if (topVal !== topVal) topVal = this.pieceTop(piece, u, v) + anchorDelta;
            surface = topVal > 0 ? topVal : 0;
            continue;
        }
        const height = this.pieceTop(piece, u, v, standing - anchorDelta) + anchorDelta;
        if (height > surface) surface = height;
    }
    return surface;
};

/** The ground a piece stands on: the cell's elevation plus the terrain at its middle. */
Reactor3D.pieceBaseAt = function(mapData, x, y) {
    return this.elevationAt(mapData, x, y) + this.terrainHeightAt(mapData, x + 0.5, y + 0.5);
};

//-----------------------------------------------------------------------------
// Water
//
// Water poured into a hollow of the ground: a sheet at one world height over
// the hollow's cells, drawn as a moving translucent plane. Ground below the
// sheet by more than a wade is impassable; a shore is terrain sloping under
// it. Stored in the sidecar as `water: [{ x0, y0, x1, y1, level, material,
// mask }]`, cells inclusive; `mask` is one character per cell of the box,
// row by row, "1" where the water is. A sheet without a mask (an older one)
// covers its whole box. A sheet with a `path` is a river: its surface follows
// the path's heights downstream instead of standing level (see Rivers below).

Reactor3D.WATER_WADE = 0.45;
// As high as ground goes: the tallest tile with the terrain raised to its top.
Reactor3D.WATER_MAX_LEVEL = 160;

Reactor3D.normalizeWater = function(raw, mapData) {
    if (!raw || typeof raw !== "object") return null;
    let x0 = Math.floor(Number(raw.x0)), y0 = Math.floor(Number(raw.y0)), x1 = Math.floor(Number(raw.x1)), y1 = Math.floor(Number(raw.y1));
    if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
    if (x1 < x0) [x0, x1] = [x1, x0];
    if (y1 < y0) [y0, y1] = [y1, y0];
    if (mapData) { x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(mapData.width - 1, x1); y1 = Math.min(mapData.height - 1, y1); }
    if (x1 < x0 || y1 < y0) return null;
    const level = Math.max(-this.WATER_MAX_LEVEL, Math.min(this.WATER_MAX_LEVEL, Number(raw.level) || 0));
    const region = { x0, y0, x1, y1, level: Math.round(level * 100) / 100, material: typeof raw.material === "string" ? raw.material.trim() : "" };
    const mask = this.waterMaskFor(raw, region);
    if (mask) region.mask = mask;
    Object.assign(region, this.waterLookOf(raw));
    const river = this.normalizeRiverPath(raw, mapData);
    if (river) {
        region.path = river.path;
        region.flow = river.flow;
        // The level old readers see: the river's highest point.
        region.level = river.path.reduce((top, point) => Math.max(top, point[2]), -Infinity);
    }
    return region;
};

/**
 * A sheet's look beyond its image, only what was set: `reflect` (0-1, how
 * much of the world its surface mirrors), `gloss` (0-1, 1 a clean mirror)
 * and `tint` (the colour the reflection takes). Mercury is all three high:
 * reflect 1, gloss 0.9, a pale steel tint.
 */
Reactor3D.waterLookOf = function(raw) {
    const out = {};
    const unit = value => { const n = Number(value); return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : null; };
    if (unit(raw.reflect) !== null) out.reflect = unit(raw.reflect);
    if (unit(raw.gloss) !== null) out.gloss = unit(raw.gloss);
    if (typeof raw.tint === "string" && /^#[0-9a-f]{6}$/i.test(raw.tint)) out.tint = raw.tint.toLowerCase();
    // What the liquid is: its own colour (none: the depth blue of water), how clear it is
    // (0 opaque, like tar), how much it waves (0-2, tar barely stirs) and whether it glows (lava).
    if (typeof raw.colour === "string" && /^#[0-9a-f]{6}$/i.test(raw.colour)) out.colour = raw.colour.toLowerCase();
    if (unit(raw.clear) !== null) out.clear = unit(raw.clear);
    const waves = Number(raw.waves);
    if (Number.isFinite(waves)) out.waves = Math.max(0, Math.min(2, Math.round(waves * 100) / 100));
    if (unit(raw.glow) !== null) out.glow = unit(raw.glow);
    return out;
};

/** A "#rrggbb" colour as light (linear r, g, b), written into `out`. */
Reactor3D.hexToLinear = function(hex, out) {
    const n = parseInt(String(hex).slice(1), 16);
    const linear = byte => { const v = byte / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    out[0] = linear((n >> 16) & 255); out[1] = linear((n >> 8) & 255); out[2] = linear(n & 255);
    return out;
};

/** The colour plain water shines when it glows: its depth blue, as the Look panel shows it. */
Reactor3D.WATER_GLOW_COLOUR = "#2a5f96";
/** Plain water seen through: its colour, and how fast things fade into it (per tile of water). */
Reactor3D.WATER_FOG = [0.02, 0.13, 0.2, 0.22];
/** How strongly a sheet at full glow lights what stands round it (a lamp of intensity 1 is 2). */
Reactor3D.WATER_LIGHT = 1.6;
/** How brightly a sheet at full glow shines, its strongest channel, before its waves brighten and dim it. */
Reactor3D.WATER_SHINE = 0.75;
/**
 * The shine a sheet must pass before light bleeds from it into the picture
 * round it (its halo, `Reactor3D.Halo`): a glow of a fifth. Under it a sheet
 * shines and lights its banks but has no halo.
 */
Reactor3D.WATER_HALO_FROM = 0.03;
/** The share of a glowing sheet's shine a full mirror on its surface holds back (the world mirrored in it is seen instead). */
Reactor3D.WATER_GLOW_MIRROR = 0.35;

/**
 * Everything a sheet's look comes to, in numbers: for the sheet's own shader,
 * for the water seen through and from inside it, for the light it gives the
 * map and for the haze over it. The game and the editor both read a look
 * through here (a slider in the editor writes the result straight into the
 * sheet's uniforms), so they draw the same thing for the same value; and every
 * value moves smoothly with `glow` and `clear`, with no step anywhere between
 * 0 and 1.
 *   glow     as set, 0-1
 *   neon     the colour it shines (its own, else water's blue), its strongest channel at 1
 *   emit     how brightly it shines, over whatever light falls on it (the night does not dim it)
 *   cover    how opaque the shine makes it
 *   fog      [r, g, b, density]: the liquid seen through, lit from within by the glow
 *   light    how strongly it lights its surroundings
 *   shape    the power its light's falloff is raised to (a faint glow stays a little closer to the water)
 *   haze     how thick the glow hangs over it
 *   halo     how strongly its light bleeds into the picture round it, 0-1: none until the shine passes
 *            WATER_HALO_FROM, then in step with the shine (a faint rim at a third, neon at full)
 */
Reactor3D.waterShade = function(look, out) {
    out = out || { neon: [0, 0, 0], fog: [0, 0, 0, 0] };
    const unit = (value, fallback) => { const n = Number(value); return value !== undefined && value !== null && value !== "" && Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : fallback; };
    const glow = unit(look && look.glow, 0), clear = unit(look && look.clear, 0.6);
    const own = look && typeof look.colour === "string" && /^#[0-9a-f]{6}$/i.test(look.colour) ? look.colour : null;
    const neon = this.hexToLinear(own || this.WATER_GLOW_COLOUR, out.neon);
    const peak = Math.max(neon[0], neon[1], neon[2]);
    // Black has no hue to shine in: it glows pale.
    if (peak > 1e-4) { neon[0] /= peak; neon[1] /= peak; neon[2] /= peak; } else neon[0] = neon[1] = neon[2] = 1;
    out.glow = glow;
    // Squared: through the screen's own curve the shine then rises in near even steps. Short of full at the
    // top, so the crests of its waves have room to be brighter than the troughs.
    out.emit = this.WATER_SHINE * glow * glow;
    out.cover = glow * glow;
    const fog = out.fog, base = this.WATER_FOG;
    if (own) { this.hexToLinear(own, fog); fog[0] *= 0.4; fog[1] *= 0.4; fog[2] *= 0.4; } else { fog[0] = base[0]; fog[1] = base[1]; fog[2] = base[2]; }
    for (let i = 0; i < 3; i++) fog[i] += (neon[i] * 0.85 - fog[i]) * glow;
    // Clear water (0.6) fades things as it always did; tar hides them in a tile or two, a clear spring lets the eye run far.
    fog[3] = base[3] * Math.pow(4, (0.6 - clear) / 0.6);
    // In step with the slider: a third of the glow is about a fifth of the light on the bank, a faint tint.
    out.light = this.WATER_LIGHT * glow;
    out.shape = 1.2 - 0.4 * glow;
    out.haze = 0.035 * Math.pow(glow, 1.5);
    out.halo = Math.max(0, out.emit - this.WATER_HALO_FROM) / (this.WATER_SHINE - this.WATER_HALO_FROM);
    return out;
};

/**
 * Write a look into a sheet's material (one made by `waterMaterial`): as the
 * sheet is laid, and again whenever the look changes while the sheet stands
 * (a slider in the editor). Returns what the look came to (`waterShade`).
 */
Reactor3D.applyWaterLook = function(material, look) {
    const data = material && material.userData;
    if (!data || !data.rrWaterForm) return null;
    const shade = this.waterShade(look, data.rrWaterShade);
    data.rrWaterShade = shade;
    data.rrWaterLook.x = look && look.reflect > 0 ? Math.min(1, Number(look.reflect)) : 0;
    data.rrWaterLook.y = 1 - (look && look.gloss !== undefined ? look.gloss : 0.85);
    // A sheet that starts to mirror takes the reflection capture from then on.
    if (data.rrWaterLook.x > 0 && this.Reflections && !material.__reactorReflects) { this.Reflections.wanted = true; this.Reflections.hook(material); }
    data.rrWaterTint.set(look && look.tint ? look.tint : "#ffffff");
    // The liquid: its colour (w 1 when it has its own), then its clarity, waves, glow and how opaque the glow makes it.
    if (look && look.colour) {
        const colour = this._waterColourScratch || (this._waterColourScratch = new THREE.Color());
        colour.set(look.colour);
        data.rrWaterColour.set(colour.r, colour.g, colour.b, 1);
    } else data.rrWaterColour.set(0, 0, 0, 0);
    data.rrWaterForm.set(look && look.clear !== undefined ? look.clear : 0.6, look && look.waves !== undefined ? look.waves : 1, shade.glow, shade.cover);
    data.rrWaterGlow.set(shade.neon[0], shade.neon[1], shade.neon[2], shade.emit);
    // A river's falls are drawn with these same values (fallMaterial, foamMaterial), so they follow the look with the sheet.
    if (look && look.colour) data.rrFallTint.set(look.colour).multiplyScalar(0.4); else data.rrFallTint.setRGB(0.05, 0.1, 0.11);
    data.rrWaterFog.set(shade.fog[0], shade.fog[1], shade.fog[2], shade.fog[3]);
    data.rrWaterHaze.colour.value.setRGB(shade.neon[0], shade.neon[1], shade.neon[2]);
    data.rrWaterHaze.strength.value = shade.haze;
    for (const haze of data.rrWaterHazeMeshes || []) haze.visible = shade.haze > 0;
    // What it gives the halo (Reactor3D.Halo): its colour, as strongly as its shine passes the halo's threshold.
    data.rrWaterHalo.colour.value.setRGB(shade.neon[0], shade.neon[1], shade.neon[2]);
    data.rrWaterHalo.strength.value = shade.halo;
    if (data.rrWaterHaloMesh) data.rrWaterHaloMesh.visible = shade.halo > 0;
    return shade;
};

/** The raw sheet's mask cut to the region's box (the box may have been clamped to the map), or null when it covers the box. */
Reactor3D.waterMaskFor = function(raw, region) {
    if (typeof raw.mask !== "string" || !raw.mask.length) return null;
    const rx0 = Math.floor(Number(raw.x0)), ry0 = Math.floor(Number(raw.y0)), rx1 = Math.floor(Number(raw.x1)), ry1 = Math.floor(Number(raw.y1));
    const rw = Math.abs(rx1 - rx0) + 1, rh = Math.abs(ry1 - ry0) + 1, ox = Math.min(rx0, rx1), oy = Math.min(ry0, ry1);
    if (raw.mask.length !== rw * rh) return null;
    const w = region.x1 - region.x0 + 1, h = region.y1 - region.y0 + 1;
    let out = "", full = true;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const c = raw.mask[(region.y0 + y - oy) * rw + (region.x0 + x - ox)] === "1" ? "1" : "0";
        if (c === "0") full = false;
        out += c;
    }
    return full ? null : out;
};

/** Whether a sheet stands over a cell. */
Reactor3D.waterCovers = function(region, x, y) {
    if (x < region.x0 || x > region.x1 || y < region.y0 || y > region.y1) return false;
    return !region.mask || region.mask[(y - region.y0) * (region.x1 - region.x0 + 1) + (x - region.x0)] === "1";
};

Reactor3D.waterOf = function(mapData) {
    const sidecar = mapData && mapData.reactor3d;
    const raw = sidecar && sidecar.water;
    if (!Array.isArray(raw) || !raw.length) return [];
    const memo = this._waterMemo || (this._waterMemo = new WeakMap());
    const known = memo.get(raw);
    if (known) return known;
    const list = raw.map(entry => this.normalizeWater(entry, mapData)).filter(Boolean);
    memo.set(raw, list);
    return list;
};

Reactor3D.hasWater = function(mapData) {
    return this.waterOf(mapData).length > 0;
};

/** The water level over a cell (a river's at the cell's middle), or null on dry land; the highest sheet wins. */
Reactor3D.waterLevelAt = function(mapData, x, y) {
    let level = null;
    for (const region of this.waterOf(mapData)) {
        if (!this.waterCovers(region, x, y)) continue;
        const here = region.path ? this.riverCellLevel(region, x, y) : region.level;
        if (level === null || here > level) level = here;
    }
    return level;
};

/** The water's surface at a world point (a river's exactly there, not its cell's), or null on dry land. */
Reactor3D.waterSurfaceAt = function(mapData, wx, wz) {
    const x = Math.floor(wx), y = Math.floor(wz);
    let level = null;
    for (const region of this.waterOf(mapData)) {
        if (!this.waterCovers(region, x, y)) continue;
        const here = region.path ? this.riverSample(region, wx, wz).level : region.level;
        if (level === null || here > level) level = here;
    }
    return level;
};

/**
 * The physics' settings when the game swims (reactor_physics.js), else null:
 * the editor and a game without physics keep deep water impassable.
 */
Reactor3D.swimRule = function() {
    const physics = typeof ReactorPhysics !== "undefined" ? ReactorPhysics : null;
    if (!physics || !physics.settings) return null;
    const settings = physics.settings();
    return settings.swim ? settings : null;
};

/** How deep the water stands over the ground at a world point; 0 on dry land. */
Reactor3D.waterDepthAt = function(mapData, wx, wz, near) {
    const level = this.waterSurfaceAt(mapData, wx, wz);
    if (level === null) return 0;
    return Math.max(0, level - this.groundHeightAt(mapData, wx, wz, near));
};

/**
 * The bed under a sheet at a world point, for how deep it looks: the ground,
 * raised only by pieces lying wholly under the surface (a sunken floor, a
 * slab on the bottom). What stands up through the water (a jetty's posts and
 * deck, a moored boat, a wall) is not the bed: the water runs on round and
 * under it at its own depth, so it neither fades out nor turns clear there.
 */
Reactor3D.waterBedAt = function(mapData, wx, wz, level) {
    const x = Math.floor(wx), y = Math.floor(wz);
    const base = this.elevationAt(mapData, x, y) + this.terrainHeightAt(mapData, wx, wz);
    const index = this.pieceIndex(mapData);
    const stack = index && index.cells.get(y * 65536 + x);
    if (!stack) return base;
    const u = wx - x, v = wz - y;
    let bed = base;
    for (const piece of stack) {
        if (piece.kind === "ladder") continue;
        let top = base + this.pieceTop(piece, u, v);
        // A shape is drawn from its own cell's ground (as `pieceSurfaceAt` reads it).
        if (this.isShapeKind(piece.kind)) {
            const anchor = Array.isArray(piece.anchor) ? piece.anchor : [piece.x, piece.y];
            top = this.pieceBaseAt(mapData, anchor[0], anchor[1]) + this.pieceTop(piece, u, v);
        }
        if (top <= level && top > bed) bed = top;
    }
    return bed;
};

//-----------------------------------------------------------------------------
// Rivers
//
// A sheet with a `path` runs downhill: `path: [[x, y, level], ...]` is its
// centre line in downstream order (tile units, so a cell's middle is
// x + 0.5) with the surface's height at each point, and `flow` (default 1,
// 0 still) how fast it runs. Anywhere on the sheet the surface is the
// path's height where that point meets the line, blended across the line's
// joints so a bend has no crease and eased between points so a change of
// slope has none either. The image and the foam run along the line, faster
// where it drops. A stretch dropping more than WATER_FALL_SLOPE tiles per
// tile of run is a waterfall: no sheet there, a falling curtain from its
// lip to its foot and foam where it lands. The mask still says which cells
// are wet.

Reactor3D.WATER_FALL_SLOPE = 1;
// How far around a joint the two stretches blend, in tiles.
Reactor3D.RIVER_BLEND = 1.5;

/** A sheet's path and flow, or null when it has none (a level pond). */
Reactor3D.normalizeRiverPath = function(raw, mapData) {
    if (!raw || !Array.isArray(raw.path)) return null;
    const width = mapData && mapData.width > 0 ? mapData.width : Infinity;
    const height = mapData && mapData.height > 0 ? mapData.height : Infinity;
    const round = value => Math.round(value * 100) / 100;
    const path = [];
    for (const point of raw.path) {
        if (!Array.isArray(point) || point.length < 3) continue;
        const x = Number(point[0]), y = Number(point[1]), level = Number(point[2]);
        if (![x, y, level].every(Number.isFinite)) continue;
        const next = [round(Math.max(0, Math.min(width, x))), round(Math.max(0, Math.min(height, y))),
            round(Math.max(-this.WATER_MAX_LEVEL, Math.min(this.WATER_MAX_LEVEL, level)))];
        const last = path[path.length - 1];
        if (last && last[0] === next[0] && last[1] === next[1] && last[2] === next[2]) continue;
        path.push(next);
    }
    if (path.length < 2) return null;
    const flow = raw.flow === undefined || raw.flow === null || raw.flow === "" ? 1 : Number(raw.flow);
    return { path, flow: Number.isFinite(flow) ? Math.max(0, Math.min(4, Math.round(flow * 100) / 100)) : 1 };
};

/**
 * What a river's path works out to, kept per sheet: its stretches (start,
 * end, length, distance along the river where each starts, direction), which
 * of them fall, and the eased slope at each point. Built once.
 */
Reactor3D.riverProfile = function(region) {
    const memo = this._riverMemo || (this._riverMemo = new WeakMap());
    let profile = memo.get(region);
    if (profile) return profile;
    const path = region.path, n = path.length - 1;
    const ax = new Float64Array(n), az = new Float64Array(n), ux = new Float64Array(n), uz = new Float64Array(n);
    const len = new Float64Array(n), start = new Float64Array(n + 1), fall = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
        const [x0, z0, l0] = path[i], [x1, z1, l1] = path[i + 1];
        const run = Math.hypot(x1 - x0, z1 - z0);
        ax[i] = x0; az[i] = z0; len[i] = run;
        ux[i] = run > 1e-6 ? (x1 - x0) / run : 0; uz[i] = run > 1e-6 ? (z1 - z0) / run : 0;
        start[i + 1] = start[i] + run;
        const drop = l0 - l1;
        fall[i] = drop > 0.5 && drop > this.WATER_FALL_SLOPE * run ? 1 : 0;
    }
    // A stretch with no run of its own (a sheer drop) takes its neighbours' direction.
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) {
        if (ux[i] || uz[i]) continue;
        const j = pass === 0 ? i - 1 : i + 1;
        if (j >= 0 && j < n && (ux[j] || uz[j])) { ux[i] = ux[j]; uz[i] = uz[j]; }
    }
    // Eased heights: a monotone cubic through the points of each run between falls, so
    // the surface bends smoothly where the slope changes and never overshoots a point.
    const tangent = new Float64Array(n + 1);
    const slopeOf = i => len[i] > 1e-6 ? (path[i + 1][2] - path[i][2]) / len[i] : 0;
    for (let k = 0; k <= n; k++) {
        const before = k > 0 && !fall[k - 1] ? k - 1 : -1, after = k < n && !fall[k] ? k : -1;
        if (before < 0 && after < 0) { tangent[k] = 0; continue; }
        if (before < 0) { tangent[k] = slopeOf(after); continue; }
        if (after < 0) { tangent[k] = slopeOf(before); continue; }
        const d0 = slopeOf(before), d1 = slopeOf(after), h0 = len[before], h1 = len[after];
        tangent[k] = d0 * d1 <= 0 || h0 < 1e-6 || h1 < 1e-6 ? 0 : 3 * (h0 + h1) / ((2 * h1 + h0) / d0 + (h1 + 2 * h0) / d1);
    }
    // Each falling stretch's foot: where the whole run of falls it is part of lands.
    const foot = new Float64Array(n);
    for (let i = n - 1; i >= 0; i--) foot[i] = fall[i] ? (i + 1 < n && fall[i + 1] ? foot[i + 1] : path[i + 1][2]) : path[i + 1][2];
    profile = { n, ax, az, ux, uz, len, start, fall, foot, tangent, near: new Float64Array(n), along: new Float64Array(n), cells: null, falls: null };
    memo.set(region, profile);
    return profile;
};

/** The river's height and how fast it drops (tiles per tile) a distance `s` along it; `out` is filled. */
Reactor3D.riverLevelAlong = function(region, profile, s, out) {
    const path = region.path, n = profile.n, start = profile.start;
    let k = 0;
    // A point exactly at a fall's foot is below it, not on it.
    while (k < n - 1 && (s > start[k + 1] || (s === start[k + 1] && profile.fall[k]))) k++;
    const h = profile.len[k], l0 = path[k][2], l1 = path[k + 1][2];
    out.segment = k;
    if (profile.fall[k] || h < 1e-6) {
        const t = h < 1e-6 ? 1 : Math.max(0, Math.min(1, (s - start[k]) / h));
        out.level = l0 + (l1 - l0) * t;
        out.slope = h < 1e-6 ? 8 : Math.max(0, (l0 - l1) / h);
        out.fall = !!profile.fall[k];
        out.foot = profile.foot[k];
        return out;
    }
    const t = Math.max(0, Math.min(1, (s - start[k]) / h)), t2 = t * t, t3 = t2 * t;
    const m0 = profile.tangent[k] * h, m1 = profile.tangent[k + 1] * h;
    out.level = (2 * t3 - 3 * t2 + 1) * l0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * l1 + (t3 - t2) * m1;
    const rate = ((6 * t2 - 6 * t) * l0 + (3 * t2 - 4 * t + 1) * m0 + (-6 * t2 + 6 * t) * l1 + (3 * t2 - 2 * t) * m1) / h;
    out.slope = Math.max(0, -rate);
    out.fall = false;
    return out;
};

/**
 * The river at a world point: `level`, the way it runs (`dx`, `dz`, a unit
 * vector), how fast it drops (`slope`), whether the point is on a waterfall
 * (`fall`), how far along the river it is (`s`) and how far from its line
 * (`distance`). Each stretch near the point is projected onto and their
 * distances along blended, nearest weighing most, so crossing from one
 * stretch's side of a bend to the next's moves the surface smoothly.
 * `out` is filled and returned (one shared object when none is given).
 */
Reactor3D.riverSample = function(region, wx, wz, out = this._riverScratch || (this._riverScratch = {})) {
    const profile = this.riverProfile(region), n = profile.n, near = profile.near, along = profile.along;
    let nearest = Infinity, best = 0;
    for (let i = 0; i < n; i++) {
        const h = profile.len[i];
        let t = h > 1e-6 ? ((wx - profile.ax[i]) * profile.ux[i] + (wz - profile.az[i]) * profile.uz[i]) : 0;
        t = Math.max(0, Math.min(h, t));
        const px = profile.ax[i] + profile.ux[i] * t, pz = profile.az[i] + profile.uz[i] * t;
        near[i] = Math.hypot(wx - px, wz - pz);
        along[i] = profile.start[i] + t;
        if (near[i] < nearest) { nearest = near[i]; best = i; }
    }
    const reach = this.RIVER_BLEND;
    let weight = 0, s = 0, dx = 0, dz = 0;
    for (let i = 0; i < n; i++) {
        const gap = near[i] - nearest;
        if (gap >= reach) continue;
        const w = (1 - gap / reach) * (1 - gap / reach);
        weight += w; s += w * along[i]; dx += w * profile.ux[i]; dz += w * profile.uz[i];
    }
    s = weight > 0 ? s / weight : along[best];
    // A point beside the river just past a lip projects onto the stretch above it, clamped to its end,
    // and would read as the river above the fall, standing out over the drop at the top's height. Past
    // a fall's lip line (in the fall's own direction, and no farther across it than the river reaches
    // here) a point is on the fall.
    for (let i = 0; i < n; i++) {
        if (!profile.fall[i] || (i > 0 && profile.fall[i - 1])) continue;
        const ox = wx - profile.ax[i], oz = wz - profile.az[i];
        const ahead = ox * profile.ux[i] + oz * profile.uz[i];
        if (!(ahead > 0) || s >= profile.start[i]) continue;
        const across = Math.abs(ox * profile.uz[i] - oz * profile.ux[i]);
        if (across <= nearest + reach && ahead <= profile.len[i] + 0.5) { s = profile.start[i] + Math.min(ahead, profile.len[i]); break; }
    }
    const length = Math.hypot(dx, dz);
    out.dx = length > 1e-6 ? dx / length : profile.ux[best];
    out.dz = length > 1e-6 ? dz / length : profile.uz[best];
    out.s = s;
    out.distance = nearest;
    this.riverLevelAlong(region, profile, s, out);
    return out;
};

/** How fast a river runs where it drops `slope` tiles per tile, in tiles a second: lazy on the flat, quick in rapids. */
Reactor3D.riverSpeed = function(slope, flow) {
    return (flow === undefined ? 1 : flow) * (0.4 + 2.4 * Math.max(0, Math.min(1, slope * 4)));
};

/** Each wet cell of a river: its level at the middle, the way and speed it runs, and whether it falls. Built once. */
Reactor3D.riverCells = function(region) {
    const profile = this.riverProfile(region);
    if (profile.cells) return profile.cells;
    const w = region.x1 - region.x0 + 1, h = region.y1 - region.y0 + 1;
    const cells = { level: new Float32Array(w * h), dx: new Float32Array(w * h), dz: new Float32Array(w * h), speed: new Float32Array(w * h), fall: new Uint8Array(w * h) };
    const sample = {};
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (region.mask && region.mask[i] !== "1") { cells.level[i] = NaN; continue; }
        this.riverSample(region, region.x0 + x + 0.5, region.y0 + y + 0.5, sample);
        cells.level[i] = sample.level;
        cells.dx[i] = sample.dx; cells.dz[i] = sample.dz;
        cells.speed[i] = sample.fall ? 0 : this.riverSpeed(sample.slope, region.flow);
        cells.fall[i] = sample.fall ? 1 : 0;
    }
    profile.cells = cells;
    return cells;
};

/** A river's level at a cell's middle (the cell must be one it covers). */
Reactor3D.riverCellLevel = function(region, x, y) {
    const cells = this.riverCells(region);
    const level = cells.level[(y - region.y0) * (region.x1 - region.x0 + 1) + (x - region.x0)];
    return Number.isFinite(level) ? level : region.level;
};

/**
 * Which way the water over a cell runs and how fast (`dx`, `dz` a unit
 * vector, `speed` in tiles a second), or null where it stands still or there
 * is none: the highest sheet over the cell decides, as for its level.
 */
Reactor3D.waterFlowAt = function(mapData, x, y) {
    let top = null, level = null;
    for (const region of this.waterOf(mapData)) {
        if (!this.waterCovers(region, x, y)) continue;
        const here = region.path ? this.riverCellLevel(region, x, y) : region.level;
        if (level === null || here > level) { level = here; top = region; }
    }
    if (!top || !top.path) return null;
    const cells = this.riverCells(top), i = (y - top.y0) * (top.x1 - top.x0 + 1) + (x - top.x0);
    if (!(cells.speed[i] > 0)) return null;
    const out = this._flowScratch || (this._flowScratch = {});
    out.dx = cells.dx[i]; out.dz = cells.dz[i]; out.speed = cells.speed[i]; out.level = cells.level[i];
    return out;
};

/**
 * A river's waterfalls: each run of falling stretches as one fall, from its
 * lip (`x0`, `z0`, `top`) to its foot (`x1`, `z1`, `bottom`), the way it
 * falls (`dx`, `dz`) and how wide it is (`half` each side of `x0`/`z0`
 * shifted by `offset` across), the width measured on the mask just upstream
 * of the lip. Built once.
 */
Reactor3D.riverFalls = function(region) {
    const profile = this.riverProfile(region);
    if (profile.falls) return profile.falls;
    const falls = [], path = region.path;
    for (let i = 0; i < profile.n; i++) {
        if (!profile.fall[i]) continue;
        let j = i;
        while (j + 1 < profile.n && profile.fall[j + 1]) j++;
        const lip = path[i], foot = path[j + 1];
        let dx = foot[0] - lip[0], dz = foot[1] - lip[1];
        const run = Math.hypot(dx, dz);
        if (run > 1e-6) { dx /= run; dz /= run; } else { dx = profile.ux[i]; dz = profile.uz[i]; }
        if (!dx && !dz) dz = 1;
        // Across the river just above the lip: as far each way as the water goes.
        const px = -dz, pz = dx, ox = lip[0] - dx * 0.6, oz = lip[1] - dz * 0.6;
        const reach = sign => {
            let d = 0;
            while (d < 12 && this.waterCovers(region, Math.floor(ox + px * sign * (d + 0.25)), Math.floor(oz + pz * sign * (d + 0.25)))) d += 0.25;
            return d;
        };
        const left = reach(-1), right = reach(1);
        falls.push({ x0: lip[0], z0: lip[1], top: lip[2], x1: foot[0], z1: foot[1], bottom: foot[2], run, dx, dz,
            half: Math.max(0.5, (left + right) / 2), offset: (right - left) / 2 });
        i = j;
    }
    profile.falls = falls;
    return falls;
};

/** The Y of every vertex as built, kept so the terrain can lift it again later. */
Reactor3D.terrainBaseY = function(positions) {
    const base = new Float32Array(positions.length / 3);
    for (let i = 0, j = 0; i < positions.length; i += 3, j++) base[j] = positions[i + 1];
    return base;
};

//-----------------------------------------------------------------------------
// World meshes
//
// The terrain bend, piece chunks and water sheets of a Reactor3D.MapScene.
// Pieces are laid in chunks: one mesh per material per PIECE_CHUNK-cell
// square of the map, so an off-screen chunk is culled whole and an edit
// relays only the chunks it touches.

/**
 * Bend the built scene through the terrain again, in place, after the grid
 * changed under it. Only vertices inside `region` (corner-grid bounds
 * `{x0, x1, z0, z1}` in tiles, or null for the whole map) are touched: a
 * brush dab moves a few hundred vertices instead of throwing the scene away
 * and building it again, which is what made every dab pause and reset the
 * sky's drift. Returns the geometries it changed, or null when the scene was
 * built without terrain vertices and has to be rebuilt to get them.
 */
Reactor3D.MapScene.prototype.updateTerrain = function(mapData, region) {
    if (!this._terrainMap || !mapData || !Reactor3D.terrainOf(mapData)) return null;
    const x0 = region ? region.x0 - 1e-3 : -Infinity, x1 = region ? region.x1 + 1e-3 : Infinity;
    const z0 = region ? region.z0 - 1e-3 : -Infinity, z1 = region ? region.z1 + 1e-3 : Infinity;
    const changed = [];
    const seen = new Set();
    for (const mesh of this._meshes) {
        const geometry = mesh && mesh.geometry;
        if (!geometry || seen.has(geometry)) continue;
        const base = geometry.userData && geometry.userData.terrainBaseY;
        if (base === undefined || base === null) continue;
        seen.add(geometry);
        const attribute = geometry.attributes.position;
        const positions = attribute.array;
        const constant = typeof base === "number";
        let moved = false;
        for (let i = 0, j = 0; i < positions.length; i += 3, j++) {
            const x = positions[i], z = positions[i + 2];
            if (x < x0 || x > x1 || z < z0 || z > z1) continue;
            const y = (constant ? base : base[j]) + Reactor3D.terrainHeightAt(mapData, x, z);
            if (positions[i + 1] !== y) { positions[i + 1] = y; moved = true; }
        }
        if (!moved) continue;
        attribute.needsUpdate = true;
        if (geometry.userData.terrainPlane) geometry.computeVertexNormals();
        if (geometry.boundingBox) geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
        changed.push(geometry);
    }
    if (changed.length && Reactor3D.Shadows && Reactor3D.Shadows.invalidate) Reactor3D.Shadows.invalidate();
    return changed;
};

/**
 * The shape of each kind in its own unit cell: x east, y up, v south, all
 * 0..1. A piece is a few boxes, a wedge (rises along +v), a gable (a ridge
 * across the middle, eaves at v 0 and 1) or a column. Turned by `rot`
 * quarter turns about the cell's middle when it is laid down.
 */
Reactor3D.pieceShapes = function(kind, piece) {
    const box = (x0, y0, v0, x1, y1, v1) => ({ box: [x0, y0, v0, x1, y1, v1] });
    const S = this.PIECE_STOREY, H = this.pieceHeight(kind, piece);
    const params = this.shapeParams(piece || { kind });
    switch (kind) {
        case "wall": return [box(0, 0, 0, 1, H, 1)];
        case "block": return [box(0, 0, 0, 1, 1, 1)];
        case "floor": return [box(0, 0, 0, 1, this.PIECE_FLOOR_THICKNESS, 1)];
        case "pillar": {
            // `thick` across (0.1-1 of a tile, 0.4 when none): the column, and its plinth and cap a little wider.
            const r = this.pillarThick(piece) / 2, b = Math.min(0.5, r + 0.06);
            return [box(0.5 - b, 0, 0.5 - b, 0.5 + b, 0.12, 0.5 + b), { column: [0.5, 0.5, r, 0.12, H - 0.12] }, box(0.5 - b, H - 0.12, 0.5 - b, 0.5 + b, H, 0.5 + b)];
        }
        case "stair": {
            const steps = [0, 1, 2, 3].map(i => box(0, 0, i * 0.25, 1, (i + 1) * 0.25, 1));
            // A step above what it stands on has a solid down to it: a plan lays no slab under a stair,
            // and the ground showed through the run. Down to the roof or floor under it, not the ground
            // (a stair on a skyscraper's roof ran the building's whole height down its side).
            const under = piece && Number.isFinite(piece.supportTop) ? piece.supportTop : 0;
            const drop = piece && Number.isFinite(piece.z) && piece.z > under ? piece.z - under : 0;
            return drop > 0 ? steps.concat([box(0, -drop, 0, 1, 0, 1)]) : steps;
        }
        case "ramp": return [{ wedge: true }];
        // Its ridge `rise` tiles over its eaves (1 when none: the 45-degree gable plans lay).
        case "roof": return [{ gable: true, rise: H }];
        // A level of ladder against the side it climbs toward (+v): two rails, two rungs.
        case "ladder": {
            // Beside another level of ladder (a wide ladder), the shared side has no rail and the
            // rungs run on across (`ladderJoin`, set where the geometry is laid).
            const join = (piece && piece.ladderJoin) || {};
            const u0 = join.lo ? 0 : 0.22, u1 = join.hi ? 1 : 0.78;
            const parts = [box(u0, 0.22, 0.86, u1, 0.29, 0.92), box(u0, 0.72, 0.86, u1, 0.79, 0.92)];
            if (!join.lo) parts.push(box(0.14, 0, 0.84, 0.22, 1, 0.94));
            if (!join.hi) parts.push(box(0.78, 0, 0.84, 0.86, 1, 0.94));
            return parts;
        }
        case "spiral": {
            const wall = Math.max(0.1, Math.min(0.95, params.thick));
            const rIn = 0.5 * (1 - wall);
            const parts = [{ spiral: [0.5, 0.5, 0.5, rIn, params.steps, params.sweep, params.turn === "cw" ? 1 : -1, params.style] }];
            if (params.style === "pole" && rIn > 0.02) parts.push({ column: [0.5, 0.5, rIn, 0, 1, 24, 360] });
            return parts;
        }
        // A doorway is a wall with its bottom gone: a lintel band across the
        // top and nothing under it, the whole cell wide. The walls either
        // side are the posts, so two doorways side by side are one opening
        // two tiles wide — 1.2 m, a door a person walks through — and one
        // alone is a narrow 60 cm gap. A window is the same with a sill
        // under the hole and a header over it.
        // A doorway's or a window's opening keeps its size in a taller wall: the wall above it reaches the wall's top.
        // In a wall of another height a doorway's and a window's opening keeps its size (a lower wall's comes down
        // with it): the wall above the opening reaches the wall's top.
        case "doorway": return [box(0, Math.min(S, H) - 0.6, 0, 1, H, 1)];
        case "window": {
            const [sill, top] = this.windowSpan(piece);
            return [box(0, 0, 0, 1, sill, 1), box(0, top, 0, 1, H, 1)];
        }
        // A pane the height of a wall, thin, in the middle of the cell: a viewport, or
        // the glass a plan sets in every window's hole.
        case "glass": return [box(0, 0, 0.45, 1, H, 0.55)];
        // Waist high on a three-tile character; it still blocks a cell.
        case "fence": {
            // Joined to the fences (and walls) beside it (fenceJoin, worked out by pieceGeometry): a post in the
            // middle and two rails toward each, to the cell's edge or, for a diagonal neighbour, its corner.
            // Its `height` (1.5 when none) stretches the posts and spaces the rails: a low rail to a palisade.
            const k = piece && piece.height > 0 ? piece.height / Reactor3D.FENCE_HEIGHT : 1;
            if (piece && Array.isArray(piece.fenceJoin) && piece.fenceJoin.length) {
                const out = [box(0.42, 0, 0.42, 0.58, 1.5 * k, 0.58)];
                for (const [dx, dz] of piece.fenceJoin) {
                    const ex = 0.5 + dx * 0.5, ez = 0.5 + dz * 0.5;
                    out.push({ beam: [0.5, 0.5, ex, ez, 0.5 * k, 0.5 * k + 0.12, 0.05] }, { beam: [0.5, 0.5, ex, ez, 1.15 * k, 1.15 * k + 0.12, 0.05] });
                }
                return out;
            }
            return [box(0.05, 0, 0.42, 0.15, 1.5 * k, 0.58), box(0.85, 0, 0.42, 0.95, 1.5 * k, 0.58), box(0, 0.5 * k, 0.45, 1, 0.5 * k + 0.12, 0.55), box(0, 1.15 * k, 0.45, 1, 1.15 * k + 0.12, 0.55)];
        }
        // The shapes fill the unit cell; their size stretches the cell.
        case "box": return [box(0, 0, 0, 1, 1, 1)];
        case "wedge": return [{ wedge: true }];
        case "prism": return [{ gable: true }];
        case "pyramid": return [{ pyramid: true }];
        case "cylinder": return [{ column: [0.5, 0.5, 0.5, 0, 1, 32, params.sweep] }];
        case "tube": return [{ tube: [0.5, 0.5, 0.5, 0.5 * (1 - params.thick), 0, 1, 32, params.sweep] }];
        case "cone": return [{ cone: [0.5, 0.5, 0.5, 0, 1, 32] }];
        case "dome": return [{ dome: [0.5, 0.5, 0.5, 0, 32, 10] }];
        case "sphere": return [{ sphere: [0.5, 0.5, 0.5, 0.5, 32, 16] }];
        // An arch is a wall with an opening through it (round, angular chamfered, pointed, or flat); a tunnel is the same, deep.
        case "arch": case "tunnel": return [{ arch: [0.15, 0.5, 0.35, 24, params.style] }];
        case "ring": return [{ torus: [0.5, 0.5, 0.5, 0.5 - params.thick / 2, params.thick / 2, 0.5, 32, 16, params.sweep] }];
        case "viewport": {
            const [w, h] = this.shapeSize(piece || { kind: "viewport", size: [4, 3, 0.6] });
            const st = params.style || "beveled";
            const isGlassMat = piece && this.materialLook(piece.material).glass;
            if (st === "curved") {
                const wallT = Math.max(0.02, Math.min(0.45, params.thick));
                const rOut = 0.5, rIn = 0.5 * (1 - wallT), rMid = 0.5 * (1 - wallT * 0.5);
                if (isGlassMat) return [{ curvedGlass: [0.5, 0.5, rMid, 0, 1, 32, params.sweep] }];
                const railH = Math.max(0.04, Math.min(0.22, wallT * 0.7));
                const parts = [
                    { tube: [0.5, 0.5, rOut, rIn, 0, railH, 32, params.sweep] },
                    { tube: [0.5, 0.5, rOut, rIn, 1 - railH, 1, 32, params.sweep] }
                ];
                // Vertical structural mullions at both ends of the arc + any intermediate mullions.
                const arc = (params.sweep || 60) * Math.PI / 180, start = Math.PI / 2 - arc / 2;
                const count = (params.mullions || 0) + (params.sweep < 360 ? 2 : 0);
                const postW = Math.max(0.012, wallT * 0.38);
                for (let i = 0; i < count; i++) {
                    const f = params.sweep < 360 ? (count > 1 ? i / (count - 1) : 0.5) : i / count;
                    const a = start + f * arc;
                    const ca = Math.cos(a), sa = Math.sin(a);
                    parts.push({ beam: [0.5 + ca * rIn, 0.5 + sa * rIn, 0.5 + ca * rOut, 0.5 + sa * rOut, railH, 1 - railH, postW] });
                }
                return parts;
            }
            const inset = Math.min(Math.min(w, h) * 0.42, Math.min(w, h) * Math.max(0.03, Math.min(0.45, params.thick)));
            if (isGlassMat) {
                const pts = this.windowProfile(st, w, h, 0).map(([u, y]) => [u / w, y / h]);
                return [{ poly2d: [pts, 0.49, 0.51] }];
            }
            const inner = this.windowProfile(st, w, h, inset).map(([u, y]) => [u / w, y / h]);
            const [outer, innerPaired] = this.ringLoops(1, 1, inner);
            const parts = [{ ring2d: [outer, innerPaired, 0, 1, true] }];
            // Optional vertical mullions inside flat viewports, clipped cleanly inside the profile height.
            const mCount = params.mullions || 0;
            if (mCount > 0) {
                const bw = Math.max(0.01, Math.min(0.04, 0.08 / Math.max(1, w)));
                for (let i = 1; i <= mCount; i++) {
                    const u = i / (mCount + 1);
                    const yLo = inset / Math.max(0.1, h), yHi = 1 - yLo;
                    if (yHi > yLo + 0.05) parts.push(box(u - bw / 2, yLo, 0.35, u + bw / 2, yHi, 0.65));
                }
            }
            return parts;
        }
        case "spiral": {
            const wall = Math.max(0.1, Math.min(0.95, params.thick));
            const rIn = 0.5 * (1 - wall);
            const parts = [{ spiral: [0.5, 0.5, 0.5, rIn, params.steps, params.sweep, params.turn === "cw" ? 1 : -1, params.style] }];
            if (params.style === "pole" && rIn > 0.02) parts.push({ column: [0.5, 0.5, rIn, 0, 1, 24, 360] });
            return parts;
        }
        // Ship parts: a hull segment and a spike are sided prisms that taper (flats touch
        // the cell), a capsule a column with domed ends, a dish a shallow bowl, a fin a
        // swept plate standing on its root.
        case "hull": case "spike": return [{ frustum: [0.5, 0.5, 0.5, 0, 1, params.sides, params.taper] }];
        case "capsule": return [{ capsule: [0.5, 0.5, 0.5, 0.25, 0.75, params.sides, 6] }];
        case "dish": return [{ dish: [0.5, 0.5, 0.5, 0.12, params.sides, 8] }];
        case "fin": return [{ fin: [params.taper] }];
        // Drawn as one mass with its neighbours (rockMesh); anything reading its parts sees its box.
        case "rock": return [box(0, 0, 0, 1, 1, 1)];
        // A door's casing or a window's frame, sill and shutters: boxes worked out by reactor_3d_doors.js.
        case "trim": return (piece && piece.boxes) || [];
        default: return [];
    }
};

/**
 * Triangles for one piece, in world units, appended to flat arrays.
 * Faces carry planar world-space UVs (one image repeat per tile, so a row
 * of blocks tiles seamlessly) and a per-vertex shade by facing, which is
 * the only lighting a flat-shaded block gets: tops bright, undersides
 * dark, the four sides each their own tone so edges read.
 */
Reactor3D.emitPiece = function(piece, base, out, hidden) {
    const cx = piece.x + 0.5, cz = piece.y + 0.5, oy = base + piece.z;
    const rot = piece.rot;
    const skip = hidden || {};
    // A shape is the unit cell stretched to its size, turned, tilted and rolled about its middle.
    const placeShape = piece.shapeOf ? this.shapePlacer(piece.shapeOf, base) : (this.isShapeKind(piece.kind) ? this.shapePlacer(piece, base) : null);
    const place = (x, y, v) => {
        if (placeShape) return placeShape(x, y, v);
        let dx = x - 0.5, dz = v - 0.5;
        for (let i = 0; i < rot; i++) {
            const next = -dz;
            dz = dx;
            dx = next;
        }
        return [cx + dx, oy + y, cz + dz];
    };
    const shadeFor = (nx, ny, nz) => {
        if (ny > 0.7) return 1;
        if (ny < -0.7) return 0.5;
        const side = 0.62 + 0.16 * (nx * 0.5 + 0.5) + 0.12 * (nz * 0.5 + 0.5);
        return ny > 0 ? side + (1 - side) * ny : side;
    };
    // A box may carry its own colour over the material (a shutter's paint, a flower): [r, g, b], 0-1; else the piece's tint.
    const own = piece.tint ? [1, 3, 5].map(i => parseInt(piece.tint.slice(i, i + 2), 16) / 255) : null;
    let tint = null;
    // World-space UVs give narrow fence rails and posts only a sliver of
    // the image. Map the whole material onto each face so its pattern shows.
    const fenceUv = piece.kind === "fence" ? [[0, 0], [1, 0], [1, 1], [0, 1]] : null;
    const pushVert = (p, nx, ny, nz, shade, ay, ax, az, uv) => {
        out.positions.push(p[0], p[1], p[2]);
        if (out.normals) out.normals.push(nx, ny, nz);
        if (uv) out.uvs.push(uv[0], uv[1]);
        else if (ay >= ax && ay >= az) out.uvs.push(p[0], p[2]);
        else if (ax >= az) out.uvs.push(nx > 0 ? -p[2] : p[2], p[1]);
        else out.uvs.push(nz < 0 ? -p[0] : p[0], p[1]);
        if (tint) out.colors.push(shade * tint[0], shade * tint[1], shade * tint[2]);
        else out.colors.push(shade, shade, shade);
    };
    const tri = (a, b, c, uvA, uvB, uvC) => {
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const length = Math.hypot(nx, ny, nz) || 1;
        nx /= length; ny /= length; nz /= length;
        const shade = shadeFor(nx, ny, nz);
        const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
        const v0 = out.indices ? out.positions.length / 3 : 0;
        pushVert(a, nx, ny, nz, shade, ay, ax, az, uvA);
        pushVert(b, nx, ny, nz, shade, ay, ax, az, uvB);
        pushVert(c, nx, ny, nz, shade, ay, ax, az, uvC);
        if (out.indices) out.indices.push(v0, v0 + 1, v0 + 2);
    };
    const quad = (a, b, c, d) => {
        if (!out.indices) {
            tri(a, b, c, fenceUv?.[0], fenceUv?.[1], fenceUv?.[2]);
            tri(a, c, d, fenceUv?.[0], fenceUv?.[2], fenceUv?.[3]);
            return;
        }
        let ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        let vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        let length = Math.hypot(nx, ny, nz);
        if (length < 1e-8) {
            ux = c[0] - a[0]; uy = c[1] - a[1]; uz = c[2] - a[2];
            vx = d[0] - a[0]; vy = d[1] - a[1]; vz = d[2] - a[2];
            nx = uy * vz - uz * vy; ny = uz * vx - ux * vz; nz = ux * vy - uy * vx;
            length = Math.hypot(nx, ny, nz) || 1;
        }
        nx /= length; ny /= length; nz /= length;
        const shade = shadeFor(nx, ny, nz);
        const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
        const v0 = out.positions.length / 3;
        pushVert(a, nx, ny, nz, shade, ay, ax, az, fenceUv?.[0]);
        pushVert(b, nx, ny, nz, shade, ay, ax, az, fenceUv?.[1]);
        pushVert(c, nx, ny, nz, shade, ay, ax, az, fenceUv?.[2]);
        pushVert(d, nx, ny, nz, shade, ay, ax, az, fenceUv?.[3]);
        out.indices.push(v0, v0 + 1, v0 + 2, v0, v0 + 2, v0 + 3);
    };
    const shapes = this.pieceShapes(piece.kind, piece);
    // The highest box face of the piece: the top the skip rule speaks of (a window's header, not its sill).
    let boxTop = 0;
    for (const shape of shapes) if (shape.box) boxTop = Math.max(boxTop, shape.box[4]);
    for (const shape of shapes) {
        tint = shape.tint || own;
        if (shape.box) {
            const [x0, y0, v0, x1, y1, v1] = shape.box;
            const p = (x, y, v) => place(x, y, v);
            // Wound to face outward, whichever way the piece is turned. A
            // face pressed against a neighbouring solid is left out: it was
            // never seen, and a cutaway through a wall would have shown it.
            if (!(skip.top && y1 >= boxTop - 1e-6)) quad(p(x0, y1, v0), p(x0, y1, v1), p(x1, y1, v1), p(x1, y1, v0)); // top
            if (!(skip.bottom && y0 <= 1e-6)) quad(p(x0, y0, v0), p(x1, y0, v0), p(x1, y0, v1), p(x0, y0, v1)); // bottom
            const side = (covered, atEdge, emit) => { for (const [a, b] of (atEdge ? Reactor3D.visibleSpans(y0, y1, covered) : [[y0, y1]])) emit(a, b); };
            side(skip.south, v1 >= 1 - 1e-6, (a, b) => quad(p(x0, a, v1), p(x1, a, v1), p(x1, b, v1), p(x0, b, v1))); // south
            side(skip.north, v0 <= 1e-6, (a, b) => quad(p(x1, a, v0), p(x0, a, v0), p(x0, b, v0), p(x1, b, v0))); // north
            side(skip.east, x1 >= 1 - 1e-6, (a, b) => quad(p(x1, a, v1), p(x1, a, v0), p(x1, b, v0), p(x1, b, v1))); // east
            side(skip.west, x0 <= 1e-6, (a, b) => quad(p(x0, a, v0), p(x0, a, v1), p(x0, b, v1), p(x0, b, v0))); // west
        } else if (shape.beam) {
            // A box laid along a line on the ground (a fence's rail to a diagonal neighbour): the box's faces in
            // the beam's own frame, turned onto the line (a turn keeps their winding).
            const [ax, av, bx, bv, y0, y1, w] = shape.beam;
            const len = Math.hypot(bx - ax, bv - av);
            if (len > 1e-6) {
                const c = (bx - ax) / len, s = (bv - av) / len;
                const p = (x, y, v) => place(ax + x * c - v * s, y, av + x * s + v * c);
                const x0 = 0, x1 = len, v0 = -w, v1 = w;
                quad(p(x0, y1, v0), p(x0, y1, v1), p(x1, y1, v1), p(x1, y1, v0)); // top
                quad(p(x0, y0, v0), p(x1, y0, v0), p(x1, y0, v1), p(x0, y0, v1)); // bottom
                quad(p(x0, y0, v1), p(x1, y0, v1), p(x1, y1, v1), p(x0, y1, v1));
                quad(p(x1, y0, v0), p(x0, y0, v0), p(x0, y1, v0), p(x1, y1, v0));
                quad(p(x1, y0, v1), p(x1, y0, v0), p(x1, y1, v0), p(x1, y1, v1));
                quad(p(x0, y0, v0), p(x0, y0, v1), p(x0, y1, v1), p(x0, y1, v0));
            }
        } else if (shape.wedge) {
            // Flat at v 0, a full level at v 1.
            const p = place;
            quad(p(0, 0, 0), p(0, 1, 1), p(1, 1, 1), p(1, 0, 0)); // slope
            quad(p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)); // bottom
            quad(p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)); // back wall
            // A side another ramp carries the slope on across is kept (the sun's shadows are drawn from
            // the far faces of solids, and without it a gable's ramps let the light through and lit a strip
            // under the verge), its slope edge tucked RAMP_SEAM_TUCK under the slope: back to back with
            // the neighbour's, edges in the roof's own surface took turns with it as the view moved.
            const te = skip.rampEast ? Reactor3D.RAMP_SEAM_TUCK : 0, tw = skip.rampWest ? Reactor3D.RAMP_SEAM_TUCK : 0;
            tri(p(1, 0, te), p(1, 1 - te, 1), p(1, 0, 1)); // east
            tri(p(0, 0, tw), p(0, 0, 1), p(0, 1 - tw, 1)); // west
        } else if (shape.gable) {
            const p = place;
            const r = shape.rise > 0 ? shape.rise : 1;
            quad(p(0, 0, 0), p(0, r, 0.5), p(1, r, 0.5), p(1, 0, 0)); // north slope
            quad(p(0, r, 0.5), p(0, 0, 1), p(1, 0, 1), p(1, r, 0.5)); // south slope
            quad(p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)); // bottom
            tri(p(1, 0, 0), p(1, r, 0.5), p(1, 0, 1)); // east gable
            tri(p(0, 0, 0), p(0, 0, 1), p(0, r, 0.5)); // west gable
        } else if (shape.column) {
            // Round the circle, or round an arc of it centred on +v with flat faces at the ends.
            const [ccx, ccv, r, y0, y1, segs, sweep] = shape.column;
            const segments = segs || 12, arc = (sweep || 360) * Math.PI / 180, start = Math.PI / 2 - arc / 2;
            const at = i => { const a = start + (i / segments) * arc; return [ccx + Math.cos(a) * r, ccv + Math.sin(a) * r]; };
            for (let i = 0; i < segments; i++) {
                const [x0, v0] = at(i), [x1, v1] = at(i + 1);
                quad(place(x0, y0, v0), place(x0, y1, v0), place(x1, y1, v1), place(x1, y0, v1));
                tri(place(ccx, y1, ccv), place(x1, y1, v1), place(x0, y1, v0));
                tri(place(ccx, y0, ccv), place(x0, y0, v0), place(x1, y0, v1));
            }
            if (arc < Math.PI * 2 - 1e-6) {
                const [xs, vs] = at(0), [xe, ve] = at(segments);
                quad(place(ccx, y0, ccv), place(ccx, y1, ccv), place(xs, y1, vs), place(xs, y0, vs)); // the face at the start
                quad(place(xe, y0, ve), place(xe, y1, ve), place(ccx, y1, ccv), place(ccx, y0, ccv)); // and at the end
            }
        } else if (shape.cone) {
            const [ccx, ccv, r, y0, y1, segs] = shape.cone;
            const segments = segs || 24;
            for (let i = 0; i < segments; i++) {
                const a0 = (i / segments) * Math.PI * 2, a1 = ((i + 1) / segments) * Math.PI * 2;
                const x0 = ccx + Math.cos(a0) * r, v0 = ccv + Math.sin(a0) * r;
                const x1 = ccx + Math.cos(a1) * r, v1 = ccv + Math.sin(a1) * r;
                tri(place(x0, y0, v0), place(ccx, y1, ccv), place(x1, y0, v1));
                tri(place(ccx, y0, ccv), place(x0, y0, v0), place(x1, y0, v1));
            }
        } else if (shape.dome) {
            // A half sphere in rings of quads, closed by a disc underneath.
            const [ccx, ccv, r, y0, segs, ringCount] = shape.dome;
            const segments = segs || 24, rings = ringCount || 8;
            const at = (i, j) => {
                const a = (i / segments) * Math.PI * 2, t = (j / rings) * (Math.PI / 2);
                return place(ccx + Math.cos(a) * Math.cos(t) * r, y0 + Math.sin(t), ccv + Math.sin(a) * Math.cos(t) * r);
            };
            // Wound up the ring first, then round it, like the column's side: the normal points out.
            for (let j = 0; j < rings; j++) for (let i = 0; i < segments; i++) {
                if (j === rings - 1) tri(at(i, j), at(i, j + 1), at(i + 1, j));
                else quad(at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j));
            }
            for (let i = 0; i < segments; i++) {
                const a0 = (i / segments) * Math.PI * 2, a1 = ((i + 1) / segments) * Math.PI * 2;
                tri(place(ccx, y0, ccv), place(ccx + Math.cos(a0) * r, y0, ccv + Math.sin(a0) * r), place(ccx + Math.cos(a1) * r, y0, ccv + Math.sin(a1) * r));
            }
        } else if (shape.pyramid) {
            const p = place, apex = p(0.5, 1, 0.5);
            quad(p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)); // bottom
            tri(p(1, 0, 0), p(0, 0, 0), apex); // north
            tri(p(0, 0, 1), p(1, 0, 1), apex); // south
            tri(p(1, 0, 1), p(1, 0, 0), apex); // east
            tri(p(0, 0, 0), p(0, 0, 1), apex); // west
        } else if (shape.sphere) {
            // Rings of quads from pole to pole, wound up the ring first like the dome.
            const [ccx, ccy, ccv, r, segs, ringCount] = shape.sphere;
            const segments = segs || 24, rings = ringCount || 12;
            const at = (i, j) => {
                const a = (i / segments) * Math.PI * 2, t = -Math.PI / 2 + (j / rings) * Math.PI;
                return place(ccx + Math.cos(a) * Math.cos(t) * r, ccy + Math.sin(t) * r, ccv + Math.sin(a) * Math.cos(t) * r);
            };
            for (let j = 0; j < rings; j++) for (let i = 0; i < segments; i++) {
                if (j === 0) tri(at(i, j), at(i, j + 1), at(i + 1, j + 1));
                else if (j === rings - 1) tri(at(i, j), at(i, j + 1), at(i + 1, j));
                else quad(at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j));
            }
        } else if (shape.tube) {
            // A column with a hole down its middle: the inner wall faces the hole, the ends are rings.
            const [ccx, ccv, r, ri, y0, y1, segs, sweep] = shape.tube;
            const segments = segs || 24, arc = (sweep || 360) * Math.PI / 180, start = Math.PI / 2 - arc / 2;
            const ring = (i, rad) => { const a = start + (i / segments) * arc; return [ccx + Math.cos(a) * rad, ccv + Math.sin(a) * rad]; };
            if (arc < Math.PI * 2 - 1e-6) {
                const os = ring(0, r), ns = ring(0, ri), oe = ring(segments, r), ne = ring(segments, ri);
                quad(place(ns[0], y0, ns[1]), place(ns[0], y1, ns[1]), place(os[0], y1, os[1]), place(os[0], y0, os[1])); // the face at the start
                quad(place(oe[0], y0, oe[1]), place(oe[0], y1, oe[1]), place(ne[0], y1, ne[1]), place(ne[0], y0, ne[1])); // and at the end
            }
            for (let i = 0; i < segments; i++) {
                const o0 = ring(i, r), o1 = ring(i + 1, r);
                const n0 = ring(i, ri), n1 = ring(i + 1, ri);
                quad(place(o0[0], y0, o0[1]), place(o0[0], y1, o0[1]), place(o1[0], y1, o1[1]), place(o1[0], y0, o1[1])); // outside
                quad(place(n1[0], y0, n1[1]), place(n1[0], y1, n1[1]), place(n0[0], y1, n0[1]), place(n0[0], y0, n0[1])); // inside
                quad(place(o0[0], y1, o0[1]), place(n0[0], y1, n0[1]), place(n1[0], y1, n1[1]), place(o1[0], y1, o1[1])); // top ring
                quad(place(o0[0], y0, o0[1]), place(o1[0], y0, o1[1]), place(n1[0], y0, n1[1]), place(n0[0], y0, n0[1])); // bottom ring
            }
        } else if (shape.torus) {
            // A ring lying flat: the tube's cross-section is `rh` wide and `rv` tall, so a
            // one-tile-tall ring's tube stands the full height.
            const [ccx, ccy, ccv, R, rh, rv, segs, tsegs, sweep] = shape.torus;
            const segments = segs || 24, around = tsegs || 8, arc = (sweep || 360) * Math.PI / 180, start = Math.PI / 2 - arc / 2;
            const at = (i, j) => {
                const a = start + (i / segments) * arc, b = (j / around) * Math.PI * 2;
                const rad = R + Math.cos(b) * rh;
                return place(ccx + Math.cos(a) * rad, ccy + Math.sin(b) * rv, ccv + Math.sin(a) * rad);
            };
            for (let j = 0; j < around; j++) for (let i = 0; i < segments; i++) quad(at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j));
            if (arc < Math.PI * 2 - 1e-6) {
                // A disc closes each end of the bent pipe.
                const centre = i => { const a = start + (i / segments) * arc; return place(ccx + Math.cos(a) * R, ccy, ccv + Math.sin(a) * R); };
                for (let j = 0; j < around; j++) { tri(centre(0), at(0, j), at(0, j + 1)); tri(centre(segments), at(segments, j + 1), at(segments, j)); }
            }
        } else if (shape.frustum) {
            // A sided prism fitted to the cell (a flat faces forward; the polygon is stretched so
            // its box is the cell's, so four sides make a box), its top ring `taper` as wide as its
            // bottom, a point when 0.
            const [ccx, ccv, half, y0, y1, sides, taper] = shape.frustum;
            const n = Math.max(3, sides || 8), rt = taper;
            const corner = i => { const a = (i / n) * Math.PI * 2 + Math.PI / n; return [Math.cos(a), Math.sin(a)]; };
            let mx = 0, mz = 0;
            for (let i = 0; i < n; i++) { const c = corner(i); mx = Math.max(mx, Math.abs(c[0])); mz = Math.max(mz, Math.abs(c[1])); }
            const ring = (i, k) => { const c = corner(i); return [ccx + c[0] / mx * half * k, ccv + c[1] / mz * half * k]; };
            for (let i = 0; i < n; i++) {
                const b0 = ring(i, 1), b1 = ring(i + 1, 1), t0 = ring(i, rt), t1 = ring(i + 1, rt);
                if (rt > 1e-6) {
                    quad(place(b0[0], y0, b0[1]), place(t0[0], y1, t0[1]), place(t1[0], y1, t1[1]), place(b1[0], y0, b1[1]));
                    tri(place(ccx, y1, ccv), place(t1[0], y1, t1[1]), place(t0[0], y1, t0[1]));
                } else tri(place(b0[0], y0, b0[1]), place(ccx, y1, ccv), place(b1[0], y0, b1[1]));
                tri(place(ccx, y0, ccv), place(b0[0], y0, b0[1]), place(b1[0], y0, b1[1]));
            }
        } else if (shape.capsule) {
            // A column between `y0` and `y1` with a half dome at each end filling the rest of the cell.
            const [ccx, ccy, ccv, y0, y1, sides, ringCount] = shape.capsule;
            const n = Math.max(3, sides || 24), rings = ringCount || 6, r = 0.5;
            const at = (i, j) => {
                // j runs from the bottom pole, over the lower cap, up the side, over the top cap to the top pole.
                const a = (i / n) * Math.PI * 2;
                let y, rad;
                if (j <= rings) { const t = -Math.PI / 2 + (j / rings) * (Math.PI / 2); y = y0 + Math.sin(t) * y0; rad = Math.cos(t) * r; }
                else { const t = ((j - rings - 1) / rings) * (Math.PI / 2); y = y1 + Math.sin(t) * (1 - y1); rad = Math.cos(t) * r; }
                return place(ccx + Math.cos(a) * rad, y, ccv + Math.sin(a) * rad);
            };
            const last = rings * 2 + 1;
            for (let j = 0; j < last; j++) for (let i = 0; i < n; i++) {
                if (j === 0) tri(at(i, j), at(i, j + 1), at(i + 1, j + 1));
                else if (j === last - 1) tri(at(i, j), at(i, j + 1), at(i + 1, j));
                else quad(at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j));
            }
        } else if (shape.dish) {
            // A bowl: a paraboloid shell `thick` deep, its rim flat at the top of the cell.
            const [ccx, ccv, r, thick, sides, ringCount] = shape.dish;
            const n = Math.max(3, sides || 32), rings = ringCount || 8;
            const rimIn = r * Math.sqrt(1 - thick);
            const outer = (i, j) => { const a = (i / n) * Math.PI * 2, t = j / rings, rad = t * r; return place(ccx + Math.cos(a) * rad, t * t, ccv + Math.sin(a) * rad); };
            const inner = (i, j) => { const a = (i / n) * Math.PI * 2, t = (j / rings) * Math.sqrt(1 - thick), rad = t * r; return place(ccx + Math.cos(a) * rad, t * t + thick, ccv + Math.sin(a) * rad); };
            const rim = (i, rad) => { const a = (i / n) * Math.PI * 2; return place(ccx + Math.cos(a) * rad, 1, ccv + Math.sin(a) * rad); };
            for (let j = 0; j < rings; j++) for (let i = 0; i < n; i++) {
                // Outside faces down and out; inside faces up and in; the rim closes them.
                if (j === 0) { tri(outer(i, 0), outer(i, 1), outer(i + 1, 1)); tri(inner(i, 0), inner(i + 1, 1), inner(i, 1)); }
                else { quad(outer(i, j), outer(i, j + 1), outer(i + 1, j + 1), outer(i + 1, j)); quad(inner(i, j), inner(i + 1, j), inner(i + 1, j + 1), inner(i, j + 1)); }
            }
            for (let i = 0; i < n; i++) quad(rim(i, r), rim(i, rimIn), rim(i + 1, rimIn), rim(i + 1, r));
        } else if (shape.fin) {
            // A plate in the u-y plane, `d` thick along v, its root the full width at the bottom and
            // its tip `taper` as wide at the top, swept so the trailing edge (u 1) stands straight.
            const [taper] = shape.fin;
            const p = place, u0 = 1 - taper;
            quad(p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(u0, 1, 1)); // south face
            quad(p(1, 0, 0), p(0, 0, 0), p(u0, 1, 0), p(1, 1, 0)); // north face
            quad(p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)); // root
            quad(p(u0, 1, 0), p(u0, 1, 1), p(1, 1, 1), p(1, 1, 0)); // tip
            quad(p(1, 0, 1), p(1, 0, 0), p(1, 1, 0), p(1, 1, 1)); // trailing edge
            quad(p(0, 0, 0), p(0, 0, 1), p(u0, 1, 1), p(u0, 1, 0)); // leading edge
        } else if (shape.arch) {
            // A wall (the unit cell) with an opening through it along v: posts `post` wide, opening
            // straight up to `spring`, and a crown profile matching `style` (round, angular, pointed, or flat).
            const [post, baseSpring, r, segs, style] = shape.arch;
            const p = place;
            let pts;
            let spring = baseSpring;
            if (style === "angular") {
                spring = 0.56;
                pts = [[post, spring], [post + 0.15, 0.88], [1 - post - 0.15, 0.88], [1 - post, spring]];
            } else if (style === "flat") {
                spring = 0.86;
                pts = [[post, spring], [1 - post, spring]];
            } else if (style === "pointed") {
                const n = Math.max(8, segs || 24);
                pts = [];
                for (let i = 0; i <= n; i++) {
                    const u = post + (i / n) * (1 - 2 * post);
                    pts.push([u, this.archRoofAt(u - 0.5, "pointed")]);
                }
            } else {
                const n = segs || 16;
                pts = [];
                for (let i = 0; i <= n; i++) {
                    const t = Math.PI - (i / n) * Math.PI;
                    pts.push([0.5 + Math.cos(t) * r, spring + Math.sin(t) * r]);
                }
            }
            const segments = pts.length - 1;
            const arc = i => pts[i]; // left to right
            // A face in the u-y plane at v: `south` order is bottom-left, bottom-right, top-right, top-left.
            const south = (a, b, c, d) => quad(p(a[0], a[1], 1), p(b[0], b[1], 1), p(c[0], c[1], 1), p(d[0], d[1], 1));
            const north = (a, b, c, d) => quad(p(b[0], b[1], 0), p(a[0], a[1], 0), p(d[0], d[1], 0), p(c[0], c[1], 0));
            for (const face of [south, north]) {
                face([0, 0], [post, 0], [post, spring], [0, spring]); // left post
                face([1 - post, 0], [1, 0], [1, spring], [1 - post, spring]); // right post
                face([0, spring], [post, spring], [post, 1], [0, 1]); // over the left post
                face([1 - post, spring], [1, spring], [1, 1], [1 - post, 1]); // over the right post
                for (let i = 0; i < segments; i++) { const a = arc(i), b = arc(i + 1); face(a, b, [b[0], 1], [a[0], 1]); } // the band over the arc
            }
            quad(p(0, 1, 0), p(0, 1, 1), p(1, 1, 1), p(1, 1, 0)); // top
            quad(p(0, 0, 0), p(post, 0, 0), p(post, 0, 1), p(0, 0, 1)); // under the left post
            quad(p(1 - post, 0, 0), p(1, 0, 0), p(1, 0, 1), p(1 - post, 0, 1)); // under the right post
            quad(p(1, 0, 1), p(1, 0, 0), p(1, 1, 0), p(1, 1, 1)); // east
            quad(p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0)); // west
            quad(p(post, 0, 1), p(post, 0, 0), p(post, spring, 0), p(post, spring, 1)); // the left post's inner face
            quad(p(1 - post, 0, 0), p(1 - post, 0, 1), p(1 - post, spring, 1), p(1 - post, spring, 0)); // the right post's inner face
            for (let i = 0; i < segments; i++) { // the underside of the arc, facing into the opening
                const a = arc(i), b = arc(i + 1);
                quad(p(a[0], a[1], 0), p(b[0], b[1], 0), p(b[0], b[1], 1), p(a[0], a[1], 1));
            }
        } else if (shape.ring2d) {
            // An extruded 2D frame/spandrel between matching CCW outer and inner contours in (u, y), depth v0..v1.
            const [outer, inner, v0, v1, capOuter] = shape.ring2d;
            const n = Math.min(outer.length, inner.length);
            const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
            for (let i = 0; i < n; i++) {
                const j = (i + 1) % n;
                const o0 = outer[i], o1 = outer[j], n0 = inner[i], n1 = inner[j];
                const dO = !same(o0, o1), dN = !same(n0, n1);
                if (dO && dN) {
                    quad(place(o0[0], o0[1], v1), place(o1[0], o1[1], v1), place(n1[0], n1[1], v1), place(n0[0], n0[1], v1));
                    quad(place(o1[0], o1[1], v0), place(o0[0], o0[1], v0), place(n0[0], n0[1], v0), place(n1[0], n1[1], v0));
                } else if (dO) {
                    tri(place(o0[0], o0[1], v1), place(o1[0], o1[1], v1), place(n0[0], n0[1], v1));
                    tri(place(o1[0], o1[1], v0), place(o0[0], o0[1], v0), place(n0[0], n0[1], v0));
                } else if (dN) {
                    tri(place(o0[0], o0[1], v1), place(n1[0], n1[1], v1), place(n0[0], n0[1], v1));
                    tri(place(o0[0], o0[1], v0), place(n0[0], n0[1], v0), place(n1[0], n1[1], v0));
                }
                if (dN) quad(place(n0[0], n0[1], v1), place(n1[0], n1[1], v1), place(n1[0], n1[1], v0), place(n0[0], n0[1], v0));
                if (capOuter && dO) quad(place(o0[0], o0[1], v0), place(o1[0], o1[1], v0), place(o1[0], o1[1], v1), place(o0[0], o0[1], v1));
            }
        } else if (shape.poly2d) {
            // A convex CCW 2D pane in (u, y) — single midplane sheet for thin glass panes (avoids double-alpha).
            const [pts, v0, v1] = shape.poly2d;
            const n = pts.length;
            if (n >= 3) {
                let cu = 0, cy = 0;
                for (let i = 0; i < n; i++) { cu += pts[i][0]; cy += pts[i][1]; }
                cu /= n; cy /= n;
                const vm = (v0 + v1) * 0.5;
                const cMid = place(cu, cy, vm);
                if (v1 - v0 <= 0.04) {
                    for (let i = 0; i < n; i++) {
                        const a = pts[i], b = pts[(i + 1) % n];
                        tri(cMid, place(a[0], a[1], vm), place(b[0], b[1], vm));
                    }
                } else {
                    const cF = place(cu, cy, v1), cB = place(cu, cy, v0);
                    for (let i = 0; i < n; i++) {
                        const a = pts[i], b = pts[(i + 1) % n];
                        tri(cF, place(a[0], a[1], v1), place(b[0], b[1], v1));
                        tri(cB, place(b[0], b[1], v0), place(a[0], a[1], v0));
                        quad(place(a[0], a[1], v0), place(b[0], b[1], v0), place(b[0], b[1], v1), place(a[0], a[1], v1));
                    }
                }
            }
        } else if (shape.curvedGlass) {
            // A single-sheet curved cylindrical glass arc (zero double-layer alpha stacking on DoubleSide glass).
            const [ccx, ccv, r, y0, y1, segs, sweep] = shape.curvedGlass;
            const segments = segs || 32, arc = (sweep || 60) * Math.PI / 180, start = Math.PI / 2 - arc / 2;
            const at = i => { const a = start + (i / segments) * arc; return [ccx + Math.cos(a) * r, ccv + Math.sin(a) * r]; };
            for (let i = 0; i < segments; i++) {
                const [x0, v0] = at(i), [x1, v1] = at(i + 1);
                quad(place(x0, y0, v0), place(x0, y1, v0), place(x1, y1, v1), place(x1, y0, v1));
            }
        } else if (shape.spiral) {
            // Curved / spiral staircase: `steps` smooth annular wedges sweeping `sweep` degrees from South (+v).
            const [ccx, ccv, rOut, rIn, stepCount, sweepDeg, dir, style] = shape.spiral;
            const n = Math.max(3, stepCount || 12);
            const arc = ((sweepDeg || 270) * Math.PI) / 180;
            const start = Math.PI / 2;
            const stepArc = arc / n;
            const sub = Math.max(2, Math.min(8, Math.ceil(((stepArc * 180) / Math.PI) / 10)));
            const pt = (a, rad) => [ccx + Math.cos(a) * rad, ccv + Math.sin(a) * rad];
            for (let i = 0; i < n; i++) {
                const y1 = (i + 1) / n;
                const y0 = style === "solid" ? 0 : (i / n);
                const raw0 = start + dir * i * stepArc;
                const raw1 = start + dir * (i + 1) * stepArc;
                const lo = Math.min(raw0, raw1), hi = Math.max(raw0, raw1);
                // Start & end radial riser caps (lo faces -theta outward, hi faces +theta outward).
                const ol0 = pt(lo, rOut), il0 = pt(lo, rIn), oh0 = pt(hi, rOut), ih0 = pt(hi, rIn);
                quad(place(il0[0], y0, il0[1]), place(il0[0], y1, il0[1]), place(ol0[0], y1, ol0[1]), place(ol0[0], y0, ol0[1]));
                quad(place(oh0[0], y0, oh0[1]), place(oh0[0], y1, oh0[1]), place(ih0[0], y1, ih0[1]), place(ih0[0], y0, ih0[1]));
                for (let j = 0; j < sub; j++) {
                    const a0 = lo + (j / sub) * (hi - lo), a1 = lo + ((j + 1) / sub) * (hi - lo);
                    const o0 = pt(a0, rOut), o1 = pt(a1, rOut), n0 = pt(a0, rIn), n1 = pt(a1, rIn);
                    quad(place(o0[0], y0, o0[1]), place(o0[0], y1, o0[1]), place(o1[0], y1, o1[1]), place(o1[0], y0, o1[1])); // outer curved wall
                    quad(place(n1[0], y0, n1[1]), place(n1[0], y1, n1[1]), place(n0[0], y1, n0[1]), place(n0[0], y0, n0[1])); // inner curved wall
                    quad(place(o0[0], y1, o0[1]), place(n0[0], y1, n0[1]), place(n1[0], y1, n1[1]), place(o1[0], y1, o1[1])); // top tread
                    quad(place(o0[0], y0, o0[1]), place(o1[0], y0, o1[1]), place(n1[0], y0, n1[1]), place(n0[0], y0, n0[1])); // bottom underside
                }
            }
        }
    }
    return out;
};

/**
 * Which faces of a full cube (a wall, a block) touch another full cube of
 * the same footing: those faces are dropped. The sides only where the
 * neighbour spans the same levels and stands on the same ground (to a
 * hair: a shaped map is never exactly flat, and a wall row on a slope
 * keeps its sides so no seam opens); a wall's top under another wall, a
 * block's bottom on a block; and a bottom on the map's ground level. A
 * face kept between two walls is never seen whole, but the cutaway shows
 * it: a row of them through a cut or a faded wall is a sawtooth.
 */
Reactor3D.HIDDEN_FACE_KINDS = ["wall", "block", "window", "doorway"];
/** Height ranges sorted and joined where they touch. */
Reactor3D.mergeRanges = function(ranges) {
    const sorted = ranges.slice().sort((a, b) => a[0] - b[0]);
    const out = [];
    for (const [a, b] of sorted) {
        const last = out[out.length - 1];
        if (last && a <= last[1] + 1e-6) last[1] = Math.max(last[1], b);
        else out.push([a, b]);
    }
    return out;
};
/** The parts of [y0, y1] that `covered` (true, false, or ranges) leaves showing. */
Reactor3D.visibleSpans = function(y0, y1, covered) {
    if (covered === true) return [];
    if (!covered || !covered.length) return [[y0, y1]];
    const spans = [];
    let at = y0;
    for (const [a, b] of covered) {
        if (b <= at + 1e-6) continue;
        if (a >= y1 - 1e-6) break;
        if (a > at + 1e-6) spans.push([at, Math.min(a, y1)]);
        at = Math.max(at, b);
        if (at >= y1 - 1e-6) break;
    }
    if (at < y1 - 1e-6) spans.push([at, y1]);
    return spans;
};
/**
 * A ramp's two side triangles (its own east and west, u 1 and u 0) tucked under the slope where another ramp carries
 * the same slope on across that side: same level, same height, same turn. Back to back there, their top edges lay in
 * the roof's own surface, and the two pieces' materials took turns along the seam as the view moved (a plaster
 * gable's edge flickering through the tiles beside it). Tucked, not left out: the sun's shadow pass draws the far
 * faces of solids, and a gable's ramps without theirs let light through (a lit strip under the verge).
 * `{ rampEast, rampWest }`, or null when both stay as they are.
 */
Reactor3D.RAMP_SEAM_TUCK = 0.03;
Reactor3D.rampHiddenSides = function(piece, mapData) {
    if (!mapData || piece.kind !== "ramp") return null;
    const r = ((piece.rot % 4) + 4) % 4, east = [[1, 0], [0, 1], [-1, 0], [0, -1]][r];
    const here = this.pieceBaseAt(mapData, piece.x, piece.y);
    const continues = (dx, dy) => {
        const stack = this.piecesAt(mapData, piece.x + dx, piece.y + dy);
        if (!stack || Math.abs(this.pieceBaseAt(mapData, piece.x + dx, piece.y + dy) - here) > 0.02) return false;
        return stack.some(other => other !== piece && other.kind === "ramp" && Math.abs(other.z - piece.z) < 1e-6
            && ((((other.rot % 4) + 4) % 4) === r) && !other.rise);
    };
    const rampEast = continues(east[0], east[1]), rampWest = continues(-east[0], -east[1]);
    return rampEast || rampWest ? { rampEast, rampWest } : null;
};

Reactor3D.hiddenFacesOf = function(piece, mapData) {
    if (piece.kind === "ramp") return piece.rise ? null : this.rampHiddenSides(piece, mapData);
    if (!this.HIDDEN_FACE_KINDS.includes(piece.kind) && piece.kind !== "floor") return null;
    const height = this.pieceHeight(piece.kind, piece);
    // What a neighbouring cell covers of a shared face, as height ranges from
    // the piece's base: a wall or block all of it (true); a window its sill
    // and header, a doorway its header, and the hole between stays open, so
    // the face shows there as the side of the opening. Nothing: false.
    const solidAt = (x, y, z, h) => {
        const stack = mapData ? this.piecesAt(mapData, x, y) : null;
        if (!stack) return false;
        let ranges = [];
        for (const other of stack) {
            if (!this.HIDDEN_FACE_KINDS.includes(other.kind) || other.z !== z || this.pieceHeight(other.kind, other) !== h || this.unseenPiece(other)) continue;
            if (other.kind === "wall" || other.kind === "block") return true;
            for (const shape of this.pieceShapes(other.kind, other)) {
                if (!shape.box) continue;
                const [x0, y0, v0, x1, y1, v1] = shape.box;
                if (x0 <= 1e-6 && x1 >= 1 - 1e-6 && v0 <= 1e-6 && v1 >= 1 - 1e-6) ranges.push([y0, y1]);
            }
        }
        return ranges.length ? this.mergeRanges(ranges) : false;
    };
    // A wall or block standing at a level (whatever its height), and one whose top is at a level.
    const stoneAt = (x, y, z) => {
        const stack = mapData ? this.piecesAt(mapData, x, y) : null;
        return !!stack && stack.some(other => (other.kind === "wall" || other.kind === "block") && Math.abs(other.z - z) < 1e-6 && !this.unseenPiece(other));
    };
    const stoneUnder = (x, y, z) => {
        const stack = mapData ? this.piecesAt(mapData, x, y) : null;
        return !!stack && stack.some(other => (other.kind === "wall" || other.kind === "block") && Math.abs(other.z + this.pieceHeight(other.kind, other) - z) < 1e-6 && !this.unseenPiece(other));
    };
    const here = mapData ? this.pieceBaseAt(mapData, piece.x, piece.y) : 0;
    const level = (x, y) => !!mapData && Math.abs(this.pieceBaseAt(mapData, x, y) - here) < 0.02;
    if (piece.kind === "floor") {
        // A slab is laid under every wall of a plan, so a doorway has a
        // threshold and a cut wall never shows the ground. Inside a wall it
        // is never seen, and its sides would fight the wall's own faces for
        // the bottom tenth of a tile: a band of floorboard round the foot of
        // every building. A side against a neighbouring slab at the same
        // level is a seam inside one floor, and a side against a
        // neighbouring wall is covered by it. The underside stays wherever
        // nothing stands beneath: that is the ceiling of the room below.
        const stackHere = mapData ? this.piecesAt(mapData, piece.x, piece.y) : null;
        const enclosed = !!stackHere && stackHere.some(other => (other.kind === "wall" || other.kind === "block") && other.z === piece.z);
        const covered = (x, y) => {
            const stack = mapData ? this.piecesAt(mapData, x, y) : null;
            return !!stack && stack.some(other => other.z === piece.z && (other.kind === "floor" || other.kind === "wall" || other.kind === "block"));
        };
        return {
            east: enclosed || (level(piece.x + 1, piece.y) && covered(piece.x + 1, piece.y)),
            west: enclosed || (level(piece.x - 1, piece.y) && covered(piece.x - 1, piece.y)),
            south: enclosed || (level(piece.x, piece.y + 1) && covered(piece.x, piece.y + 1)),
            north: enclosed || (level(piece.x, piece.y - 1) && covered(piece.x, piece.y - 1)),
            top: enclosed,
            bottom: piece.z === 0 || stoneUnder(piece.x, piece.y, piece.z)
        };
    }
    // Rotation does not change a cube, so the faces are named in world terms and the cube is emitted unturned.
    return {
        east: level(piece.x + 1, piece.y) && solidAt(piece.x + 1, piece.y, piece.z, height),
        west: level(piece.x - 1, piece.y) && solidAt(piece.x - 1, piece.y, piece.z, height),
        south: level(piece.x, piece.y + 1) && solidAt(piece.x, piece.y + 1, piece.z, height),
        north: level(piece.x, piece.y - 1) && solidAt(piece.x, piece.y - 1, piece.z, height),
        top: stoneAt(piece.x, piece.y, piece.z + height),
        // The bottom stays on the ground too: it is what a cut wall shows from above, else the ground.
        bottom: stoneUnder(piece.x, piece.y, piece.z)
    };
};

/** A geometry of the given pieces, each on its own cell's ground. */
/** The ways a fence joins its neighbours (see pieceShapes): [dx, dz] world steps, the four sides first. */
Reactor3D.FENCE_JOINS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
Reactor3D.fenceJoins = function(piece, index) {
    const at = (dx, dz) => index.cells.get((piece.y + dz) * 65536 + piece.x + dx) || [];
    const fenceAt = (dx, dz) => at(dx, dz).some(other => other.kind === "fence" && Math.abs(other.z - piece.z) < 0.01);
    const solidAt = (dx, dz) => at(dx, dz).some(other => (other.kind === "wall" || other.kind === "pillar" || other.kind === "glass" || other.kind === "window")
        && other.z <= piece.z + 0.01 && other.z + this.pieceHeight(other.kind, other) > piece.z + 0.5);
    const out = [];
    for (const [dx, dz] of this.FENCE_JOINS) {
        if (dx && dz) { if (fenceAt(dx, dz) && !fenceAt(dx, 0) && !fenceAt(0, dz)) out.push([dx, dz]); }
        else if (fenceAt(dx, dz) || solidAt(dx, dz)) out.push([dx, dz]);
    }
    // Joined only to walls, it stands as it was laid.
    return out.some(([dx, dz]) => fenceAt(dx, dz)) ? out : [];
};

/**
 * Pieces about to be laid at `at` (a cell and a level; the pieces are counted from it), as they will be drawn
 * there: each is told what the laid one would find on the map and beside it in the run. A ladder's level joins
 * the level beside it, a fence joins the fences and walls round it, a raised stair's support stops on what is
 * under it, and each stands on its own cell's ground (`previewBase`, from the ground at `at`). The answer is
 * for `pieceGeometry(pieces, null)`: a preview is drawn with no map, so found none of this (a ladder 3 wide
 * previewed as three ladders, owner, 2026-11-13).
 */
Reactor3D.previewPieces = function(pieces, mapData, at) {
    const index = mapData ? this.pieceIndex(mapData) : null, cells = new Map();
    const az = Number(at.z) || 0;
    const stackAt = key => { let stack = cells.get(key); if (!stack) cells.set(key, stack = index ? (index.cells.get(key) || []).slice() : []); return stack; };
    const placed = pieces.map(piece => Object.assign({}, piece, { x: piece.x + at.x, y: piece.y + at.y, z: (piece.z || 0) + az }));
    for (const piece of placed) stackAt(piece.y * 65536 + piece.x).push(piece);
    const both = { cells: { get: stackAt } };
    const ground = mapData ? this.pieceBaseAt(mapData, at.x, at.y) : 0;
    return pieces.map((piece, i) => {
        const here = placed[i], more = {};
        if (piece.kind === "ladder") {
            const join = {};
            for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const local = this.pieceLocal(here, 0.5 + ox, 0.5 + oy);
                if (Math.abs(local.u - 0.5) < 0.9) continue; // along the climb, not beside it
                if (stackAt((here.y + oy) * 65536 + here.x + ox).some(other => other.kind === "ladder" && other.rot === here.rot && other.z === here.z)) join[local.u > 0.5 ? "hi" : "lo"] = true;
            }
            if (join.lo || join.hi) more.ladderJoin = join;
        }
        if (piece.kind === "fence") {
            const join = this.fenceJoins(here, both);
            if (join.length) { more.fenceJoin = join; more.rot = 0; }
        }
        if (piece.kind === "stair" && here.z > 0) {
            let top = 0;
            for (const other of stackAt(here.y * 65536 + here.x)) {
                if (other === here || other.kind === "ladder" || other.z >= here.z) continue;
                top = Math.max(top, Math.min(here.z, this.pieceTop(other, 0.5, 0.5)));
            }
            // (Counted from the level it is laid at, as the preview's pieces are: under it, so negative; the ground when nothing is.)
            more.supportTop = top - az;
        }
        if (mapData) { const lift = this.pieceBaseAt(mapData, here.x, here.y) - ground; if (Math.abs(lift) > 1e-4) more.previewBase = Math.round(lift * 1000) / 1000; }
        return Object.keys(more).length ? Object.assign({}, piece, more) : piece;
    });
};

Reactor3D.pieceGeometry = function(pieces, mapData, indexed) {
    const steps = this.pieceGeometrySteps(pieces, mapData, indexed);
    for (;;) { const step = steps.next(); if (step.done) return step.value; }
};

/**
 * pieceGeometry, resting after each piece: a maker with little time (layQueuedPieces) stops there and goes on
 * in a later frame. One chunk's worth of a material held a frame for up to 16 ms on a fast machine.
 */
Reactor3D.pieceGeometrySteps = function* (pieces, mapData, indexed) {
    const rocks = pieces.filter(piece => piece.kind === "rock");
    const out = { positions: [], uvs: [], colors: [], normals: rocks.length ? null : [], indices: indexed && !rocks.length ? [] : null };
    const index = mapData ? this.pieceIndex(mapData) : null;
    if (rocks.length) {
        const frames = rocks.map(piece => this.rockFrame(piece, mapData ? this.pieceBaseAt(mapData, piece.x, piece.y) : 0));
        const box = frames.reduce((b, f) => ({ x0: Math.min(b.x0, f.min[0]), z0: Math.min(b.z0, f.min[2]), x1: Math.max(b.x1, f.max[0]), z1: Math.max(b.z1, f.max[2]) }), { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity });
        this.rockMesh(frames, { x0: Math.floor(box.x0), z0: Math.floor(box.z0), x1: Math.ceil(box.x1), z1: Math.ceil(box.z1) }, () => out);
        pieces = pieces.filter(piece => piece.kind !== "rock");
    }
    for (let piece of pieces) {
        // (With no map, a preview: its pieces say how far over the first one's ground each stands, previewPieces.)
        const base = mapData ? this.pieceBaseAt(mapData, piece.x, piece.y) : (piece.previewBase || 0);
        // A ladder level beside another (same turn, same level): the two draw as one wide ladder.
        if (piece.kind === "ladder" && index) {
            const join = {};
            for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const local = this.pieceLocal(piece, 0.5 + ox, 0.5 + oy);
                if (Math.abs(local.u - 0.5) < 0.9) continue; // along the climb, not beside it
                const stack = index.cells.get((piece.y + oy) * 65536 + piece.x + ox) || [];
                if (stack.some(other => other.kind === "ladder" && other.rot === piece.rot && other.z === piece.z)) join[local.u > 0.5 ? "hi" : "lo"] = true;
            }
            if (join.lo || join.hi) piece = Object.assign({}, piece, { ladderJoin: join });
        }
        // A fence joins what stands beside it at its level: a fence on any of its four sides, a wall, pane or pillar
        // it runs into, and a fence on a diagonal when neither cell between them is fence (a run laid corner to corner).
        if (piece.kind === "fence" && index) {
            const join = this.fenceJoins(piece, index);
            if (join.length) piece = Object.assign({}, piece, { fenceJoin: join, rot: 0 });
        }
        // A raised stair's support stops on the highest piece top under it in its cell.
        if (piece.kind === "stair" && piece.z > 0 && index) {
            const stack = index.cells.get(piece.y * 65536 + piece.x) || [];
            let top = 0;
            for (const other of stack) {
                if (other === piece || other.id === piece.id || other.kind === "ladder" || other.z >= piece.z) continue;
                top = Math.max(top, Math.min(piece.z, this.pieceTop(other, 0.5, 0.5)));
            }
            if (top > 0) piece = Object.assign({}, piece, { supportTop: top });
        }
        const hidden = this.hiddenFacesOf(piece, mapData);
        const from = out.positions.length;
        // A cube's hidden faces are named in world terms and it is emitted unturned; a ramp's in its own.
        this.emitPiece(hidden && piece.kind !== "ramp" ? Object.assign({}, piece, { rot: 0 }) : piece, base, out, hidden);
        // A ladder's level as drawn: narrowed across its cell (`span`), cut short (`rise`), shifted over (`offset`).
        if (piece.kind === "ladder" && (piece.offset || piece.span || piece.rise)) {
            const [ax, ay] = this.stairAxis(piece.rot), lx = -ay, lz = ax;
            const cx = piece.x + 0.5, cz = piece.y + 0.5, narrow = (piece.span || 1) - 1;
            const [ox, oz] = piece.offset || [0, 0];
            let bottom = Infinity;
            for (let i = from + 1; i < out.positions.length; i += 3) bottom = Math.min(bottom, out.positions[i]);
            for (let i = from; i < out.positions.length; i += 3) {
                const across = ((out.positions[i] - cx) * lx + (out.positions[i + 2] - cz) * lz) * narrow;
                out.positions[i] += lx * across + ox;
                out.positions[i + 2] += lz * across + oz;
                if (piece.rise) out.positions[i + 1] = bottom + (out.positions[i + 1] - bottom) * piece.rise;
            }
        }
        yield;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(out.positions), 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(out.uvs), 2));
    geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(out.colors), 3));
    if (out.normals && out.normals.length === out.positions.length) {
        geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(out.normals), 3));
    } else {
        geometry.computeVertexNormals();
    }
    if (out.indices && out.indices.length) {
        const vCount = out.positions.length / 3;
        geometry.setIndex(new THREE.BufferAttribute(vCount > 65535 ? new Uint32Array(out.indices) : new Uint16Array(out.indices), 1));
    }
    geometry.computeBoundingSphere();
    return geometry;
};

//-----------------------------------------------------------------------------
// Rocks
//
// A rock is a shape piece (`kind: "rock"`, a box of its `size`, turned and
// placed like any shape) that is never drawn as a box. Every rock of the map
// is one field of rounded boxes, melted together where they meet and made
// craggy by a noise fixed to the world, and meshed a chunk at a time: rocks
// laid side by side and stacked are one cliff, and the chunk edges never
// show. `rough` (0-1) is how craggy. A rock is stood on and blocks where it
// is drawn (rockColumns); selection and plans use the box of its size.

/** The mesh grid, in tiles. */
Reactor3D.ROCK_STEP = 0.5;
/** Optional coarser rock mesh step on weak GPUs (0 keeps authored ROCK_STEP = 0.5 so cliffs never tear at chunk seams or coarsen beside waterfalls). */
Reactor3D.WEAK_ROCK_STEP = 0;
/** Skip negligible triplanar texture taps (< 0.02 weight) on rock faces. */
Reactor3D.TRIPLANAR_FAST = true;
Reactor3D.rockMeshStep = function() {
    return this.WEAK_ROCK_STEP > 0 && typeof ConfigManager !== "undefined" && this.tier && this.tier() === "weak" ? this.WEAK_ROCK_STEP : this.ROCK_STEP;
};
/** How far neighbouring rocks melt into one another, in tiles. */
Reactor3D.ROCK_BLEND = 1.6;
/** How far a rock standing on the ground reaches down into it, so no bump lifts its foot off a slope. */
Reactor3D.ROCK_SINK = 1;
/** How far the world bends under a rock's outline, in tiles. */
Reactor3D.ROCK_WARP = 1.4;
/** Tiles per repeat of a rock's material image, and of its top's. */
Reactor3D.ROCK_UV = 5;
Reactor3D.ROCK_CAP_UV = 3;
/** The cap that wears the map's own floor (the room's floor image, at its own scale). */
Reactor3D.ROCK_GROUND = "ground";
/** The gap under a rock a character walks into: its own height (three tiles); a lower gap is solid rock. */
Reactor3D.ROCK_HEADROOM = 3;

/** Smooth value noise fixed to the world, about -1..1; three octaves, or one for a slow bend. */
// The noise's lattice: a whole-number corner hashed to 0..1, and one octave smoothly between corners.
// Plain functions of the closure, so a mesh's hundreds of thousands of samples make no garbage.
const rockHash = (i, j, k) => {
    let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 2147483587);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
const rockOctave = (x, y, z) => {
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const fx = x - ix, fy = y - iy, fz = z - iz;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
    const a0 = rockHash(ix, iy, iz), a1 = rockHash(ix + 1, iy, iz), b0 = rockHash(ix, iy + 1, iz), b1 = rockHash(ix + 1, iy + 1, iz);
    const c0 = rockHash(ix, iy, iz + 1), c1 = rockHash(ix + 1, iy, iz + 1), d0 = rockHash(ix, iy + 1, iz + 1), d1 = rockHash(ix + 1, iy + 1, iz + 1);
    const x00 = a0 + (a1 - a0) * ux, x10 = b0 + (b1 - b0) * ux, x01 = c0 + (c1 - c0) * ux, x11 = d0 + (d1 - d0) * ux;
    const y0 = x00 + (x10 - x00) * uy, y1 = x01 + (x11 - x01) * uy;
    return (y0 + (y1 - y0) * uz) * 2 - 1;
};
Reactor3D.rockNoise = function(x, y, z, octaves) {
    if (octaves === 1) return rockOctave(x, y, z);
    return rockOctave(x, y, z) * 0.57 + rockOctave(x * 2.03 + 17.1, y * 2.03 + 3.7, z * 2.03 + 9.2) * 0.29 + rockOctave(x * 4.11 + 5.3, y * 4.11 + 11.9, z * 4.11 + 1.3) * 0.14;
};

/** A rock's rounded box, as a signed distance from a world point (no bend, no noise). */
const rockBoxDistance = (f, x, y, z) => {
    const px = x - f.c[0], py = y - f.c[1], pz = z - f.c[2], r = f.round, a = f.axes;
    const qx = Math.abs(px * a[0][0] + py * a[0][1] + pz * a[0][2]) - (f.half[0] - r);
    const qy = Math.abs(px * a[1][0] + py * a[1][1] + pz * a[1][2]) - (f.half[1] - r);
    const qz = Math.abs(px * a[2][0] + py * a[2][1] + pz * a[2][2]) - (f.half[2] - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
};

/**
 * A rock as the field reads it: its middle, its three axes (unit vectors),
 * its half size along them, how round its edges are and how rough it is,
 * and the world box it can reach. A rock on the ground (under a quarter
 * tile up, not tilted) reaches `ROCK_SINK` further down.
 */
Reactor3D.rockFrame = function(piece, base) {
    if (piece.solid) return this.solidRockFrame(piece);
    const at = this.shapePlacer(piece, base);
    const c = at(0.5, 0.5, 0.5);
    const axis = (u, y, v) => { const p = at(u, y, v); return [p[0] - c[0], p[1] - c[1], p[2] - c[2]]; };
    const ex = axis(1, 0.5, 0.5), ey = axis(0.5, 1, 0.5), ez = axis(0.5, 0.5, 1);
    const half = [Math.hypot(...ex), Math.hypot(...ey), Math.hypot(...ez)];
    const unit = (v, n) => n > 1e-9 ? [v[0] / n, v[1] / n, v[2] / n] : [0, 0, 0];
    const axes = [unit(ex, half[0]), unit(ey, half[1]), unit(ez, half[2])];
    const sink = (Number(piece.z) || 0) < 0.25 && !this.shapeTurned(piece) ? this.ROCK_SINK : 0;
    if (sink) { c[1] -= sink / 2; half[1] += sink / 2; }
    const rough = Number.isFinite(Number(piece.rough)) ? Math.max(0, Math.min(1, Number(piece.rough))) : this.SHAPE_PARAMS.rock.rough;
    const round = Math.min(0.3, Math.min(half[0], half[1], half[2]) * 0.5);
    const amp = 0.3 + 1.1 * rough;
    const reach = [0, 1, 2].map(i => Math.abs(axes[0][i]) * half[0] + Math.abs(axes[1][i]) * half[1] + Math.abs(axes[2][i]) * half[2]);
    const pad = amp + this.ROCK_BLEND + this.ROCK_WARP;
    const tint = piece.tint ? [1, 3, 5].map(i => parseInt(piece.tint.slice(i, i + 2), 16) / 255) : null;
    // The bend where the rock stands: taken off its reading, so the bend shapes its outline and never
    // moves the rock itself away from where it was laid (up to a tile and a half, otherwise).
    const W = this.ROCK_WARP;
    const warp = [W * this.rockNoise(c[0] * 0.16 + 3.1, c[1] * 0.1, c[2] * 0.16, 1), W * 0.3 * this.rockNoise(c[0] * 0.2 + 11, c[1] * 0.2, c[2] * 0.2 + 2, 1), W * this.rockNoise(c[0] * 0.16, c[1] * 0.1 + 5.7, c[2] * 0.16 + 8.3, 1)];
    return {
        piece, c, axes, half, round, rough, amp, tint, warp, top: c[1] + half[1] * Math.abs(axes[1][1]),
        min: [c[0] - reach[0] - pad, c[1] - reach[1] - pad, c[2] - reach[2] - pad],
        max: [c[0] + reach[0] + pad, c[1] + reach[1] + pad, c[2] + reach[2] + pad]
    };
};

//-----------------------------------------------------------------------------
// Solid rock and tunnels
//
// `solidRock` in the sidecar fills the whole map with rock, and its `runs` are
// the tunnels dug through it: { points: [[x, y, floor, wide], ...], width,
// height, rough }, x and y in tiles, `floor` the world height of the tunnel's
// floor there and `wide` its width there beside the run's own (1 the same).
// The rock is part of the rock field above, as a mass with the tunnels taken
// out of it, so only a tunnel's own walls and roof are ever meshed: rock with
// nothing dug through it costs nothing. Its floor is the map's ground, which
// the editor's Tunnel tool shapes as it digs. The mass is seen from inside
// only, so a view from above looks down into the tunnels.

/** How far a tunnel's hollow goes down under its floor, so the ground and never the rock is what is stood on. */
Reactor3D.TUNNEL_SINK = 1.5;

/** The solid rock of a map as the field reads it: a segment for every step of every tunnel or indoor hallway. */
Reactor3D.solidRockFrame = function(piece) {
    const segs = [], n = (v, or) => { const k = Number(v); return Number.isFinite(k) ? k : or; };
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    const defaultProfile = piece && piece.solid && (piece.solid.profile === "hall" || piece.solid.profile === "vault") ? piece.solid.profile : "cave";
    for (const run of Array.isArray(piece.solid.runs) ? piece.solid.runs : []) {
        const points = Array.isArray(run && run.points) ? run.points.filter(p => Array.isArray(p) && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1]))) : [];
        const profile = run && (run.profile === "hall" || run.profile === "vault" || run.profile === "cave") ? run.profile : defaultProfile;
        const half = Math.max(1, n(run && run.width, 5) / 2), high = Math.max(this.ROCK_HEADROOM + 0.5, n(run && run.height, 5));
        const rough = Math.max(0, Math.min(1, n(run && run.rough, profile === "hall" ? 0 : profile === "vault" ? 0.1 : 0.45)));
        const amp = profile === "hall" ? 0 : profile === "vault" ? rough * 0.3 : (0.15 + 0.95 * rough);
        const depth = run && Number.isFinite(Number(run.depth)) ? Math.max(1, Number(run.depth) / 2) : half;
        for (let i = 0; i < points.length; i++) {
            const a = points[i], b = points[i + 1] || a;
            if (b === a && i > 0) break;
            const r0 = half * Math.max(0.3, n(a[3], 1)), r1 = half * Math.max(0.3, n(b[3], 1)), f0 = n(a[2], 0), f1 = n(b[2], 0);
            // Wide places are higher too, by half as much (caves); flat indoor hallways hold exact ceiling height.
            const h0 = profile === "hall" ? high : high * (0.5 + 0.5 * Math.max(1, n(a[3], 1)));
            const h1 = profile === "hall" ? high : high * (0.5 + 0.5 * Math.max(1, n(b[3], 1)));
            // A wide, low hollow's bumps reach out by as much more as it is wide.
            const wide = Math.max(r0, r1, depth), low = Math.max(1, Math.min(wide, high * 0.6)), pad = wide + amp * 1.6 * wide / low + 2, x0 = Number(a[0]), z0 = Number(a[1]), x1 = Number(b[0]), z1 = Number(b[1]);
            const seg = { x0, z0, x1, z1, f0, f1, r0, r1, h0, h1, amp, profile, depth, sink: this.TUNNEL_SINK, overpass: false,
                // The noise may push the rock in only so far: a way through stays, wide and high enough to walk.
                give: Math.max(0.15, Math.min(Math.min(r0, r1) - 1.2, high - this.ROCK_HEADROOM - 0.6, low * 0.5)),
                min: [Math.min(x0, x1) - pad, Math.min(f0, f1) - this.TUNNEL_SINK - 2, Math.min(z0, z1) - pad],
                max: [Math.max(x0, x1) + pad, Math.max(f0 + h0, f1 + h1) + amp * 1.6 + 2, Math.max(z0, z1) + pad] };
            segs.push(seg);
            for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], seg.min[k]); max[k] = Math.max(max[k], seg.max[k]); }
        }
    }
    // Tag overpass segments that cross over a lower tunnel (either another run or a lower loop of a spiral):
    // keeping sink = 0 on those segments makes marching cubes form a solid walkable rock floor at y = f(t)
    // and a clean rock ceiling over the lower tunnel, instead of punching down through the lower ceiling.
    for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        const sLow = Math.min(s.f0, s.f1);
        for (let j = 0; j < segs.length; j++) {
            if (i === j) continue;
            const o = segs[j];
            if (Math.max(o.f0, o.f1) >= sLow - 2.0) continue;
            // Generous horizontal overlap (+1.5 margin) so the overpass deck seals smoothly into its approach ramps.
            const padX = Math.max(s.r0, s.r1, s.depth) + Math.max(o.r0, o.r1, o.depth) + 1.5;
            const mx = (s.x0 + s.x1) * 0.5 - (o.x0 + o.x1) * 0.5;
            const mz = (s.z0 + s.z1) * 0.5 - (o.z0 + o.z1) * 0.5;
            const reach = padX + 0.5 * (Math.hypot(s.x1 - s.x0, s.z1 - s.z0) + Math.hypot(o.x1 - o.x0, o.z1 - o.z0));
            if (mx * mx + mz * mz <= reach * reach) {
                s.overpass = true;
                s.sink = 0;
                s.min[1] = Math.min(s.f0, s.f1) - 1.5;
                break;
            }
        }
    }
    if (!segs.length) { min.fill(0); max.fill(0); }
    const tint = piece.tint ? [1, 3, 5].map(i => parseInt(piece.tint.slice(i, i + 2), 16) / 255) : null;
    return { piece, segs, c: [0, 0, 0], axes: null, half: null, round: 0, rough: 0, amp: 0, tint, warp: null, top: 1e6, min, max };
};

/** The solid rock as one chunk needs it: the tunnels near `box`, in rock that has no sides. */
Reactor3D.solidRockNear = function(frame, box, pad, whole) {
    const segs = frame.segs.filter(s => s.max[0] >= box.x0 - pad && s.min[0] <= box.x1 + pad && s.max[2] >= box.z0 - pad && s.min[2] <= box.z1 + pad);
    // A mesh spans the tunnels here and no more; the columns (`whole`) all reach one top.
    let lo = frame.max[1], hi = whole || !segs.length ? frame.max[1] : -Infinity;
    for (const s of segs) { lo = Math.min(lo, s.min[1]); hi = Math.max(hi, s.max[1]); }
    return Object.assign({}, frame, { segs, sig: null, min: [-1e9, lo, -1e9], max: [1e9, hi, 1e9] });
};

/** The solid rock's field: negative in the solid mass, positive in a carved tunnel, hallway, or room. */
Reactor3D.solidRockField = function(frame, x, y, z) {
    const segs = frame.segs;
    let d = Infinity, bestD = Infinity, best = null;
    for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        if (x < s.min[0] || x > s.max[0] || y < s.min[1] || y > s.max[1] || z < s.min[2] || z > s.max[2]) continue;
        const vx = s.x1 - s.x0, vz = s.z1 - s.z0, lenSq = vx * vx + vz * vz;
        const tRaw = lenSq > 0 ? ((x - s.x0) * vx + (z - s.z0) * vz) / lenSq : 0;
        const t = Math.max(0, Math.min(1, tRaw));
        const wide = s.r0 + (s.r1 - s.r0) * t, high = s.h0 + (s.h1 - s.h0) * t;
        // On a sloped overpass, extrapolate the floor plane along the segment grade so capsule end-caps
        // never scoop dips into the uphill floor behind/ahead of them.
        const tFloor = s.overpass && lenSq > 0 ? Math.max(-4, Math.min(5, tRaw)) : t;
        const up = y - (s.f0 + (s.f1 - s.f0) * tFloor);
        const sink = s.sink !== undefined ? s.sink : 1.5;
        let di, k;
        if (s.profile === "hall") {
            // Crisp architectural hallway or rectangular room: flat vertical walls, flat ceiling, sharp 90° joins.
            let dh;
            if (lenSq <= 1e-6) {
                const dep = s.depth || wide;
                dh = Math.max(Math.abs(x - s.x0) - wide, Math.abs(z - s.z0) - dep);
            } else {
                const len = Math.sqrt(lenSq), ux = vx / len, uz = vz / len;
                const dx = x - s.x0, dz = z - s.z0;
                const along = dx * ux + dz * uz;
                const perp = Math.abs(-dx * uz + dz * ux);
                const end = Math.max(0, -along, along - len);
                dh = Math.max(perp - wide, end - wide);
            }
            di = Math.max(dh, up - high, -up - sink);
            k = 0;
        } else if (s.profile === "vault") {
            // Carved vaulted stone corridor: crisp flat walls up to 60% height + barrel-vault arch ceiling.
            let dh;
            if (lenSq <= 1e-6) {
                const dep = s.depth || wide;
                dh = Math.max(Math.abs(x - s.x0) - wide, Math.abs(z - s.z0) - dep);
            } else {
                const len = Math.sqrt(lenSq), ux = vx / len, uz = vz / len;
                const dx = x - s.x0, dz = z - s.z0;
                const along = dx * ux + dz * uz;
                const perp = Math.abs(-dx * uz + dz * ux);
                const end = Math.max(0, -along, along - len);
                dh = Math.max(perp - wide, end - wide);
            }
            const spring = high * 0.58, arch = Math.max(0.25, high - spring);
            const over = Math.max(0, up - spring) / arch;
            const sideRatio = Math.max(0, (dh + wide) / Math.max(0.001, wide));
            const vaultD = over > 0 ? (Math.hypot(sideRatio, over) - 1) * Math.min(wide, arch) : dh;
            di = Math.max(dh, vaultD, -up - sink);
            k = 0.12;
        } else {
            const r = Math.hypot(x - s.x0 - vx * t, z - s.z0 - vz * t);
            // Upright sides to two fifths of its height, an arch over them, and on down under the floor.
            const spring = high * 0.4, arch = high - spring;
            const over = Math.max(0, up - spring) / arch;
            di = Math.max((Math.hypot(r / wide, over) - 1) * Math.min(wide, arch), -up - sink);
            k = s.overpass ? 0.25 : 1.2;
        }
        if (di < bestD) { bestD = di; best = s; }
        if (d === Infinity) d = di;
        else if (k > 0) { const h = Math.max(k - Math.abs(d - di), 0) / k; d = Math.min(d, di) - h * h * k * 0.25; }
        else { d = Math.min(d, di); }
    }
    if (!best) return -1e3;
    if (!(best.amp > 0)) return -d;
    const far = best.amp * 1.6 + 0.6;
    if (d > far || d < -far) return -d;
    // On an overpass floor (sink === 0), taper rock noise smoothly to zero near the deck so the upper floor walks flat.
    let noiseScale = 1;
    if (best.overpass) {
        const vx = best.x1 - best.x0, vz = best.z1 - best.z0, lenSq = vx * vx + vz * vz;
        const tRaw = lenSq > 0 ? ((x - best.x0) * vx + (z - best.z0) * vz) / lenSq : 0;
        const tFloor = lenSq > 0 ? Math.max(-4, Math.min(5, tRaw)) : 0;
        const upBest = y - (best.f0 + (best.f1 - best.f0) * tFloor);
        if (upBest < 0.8) noiseScale = Math.max(0, Math.min(1, (upBest - 0.12) / 0.68));
    }
    if (noiseScale <= 0) return -d;
    // The same lumps, creases and ledges a rock has.
    const lumps = this.rockNoise(x * 0.22, y * 0.4, z * 0.22);
    const ridges = 0.5 - Math.abs(this.rockNoise(x * 0.75 + 31, y * 1.1, z * 0.75 + 17));
    return -d + noiseScale * Math.max(-best.give, Math.min(best.amp * 1.5, -best.amp * (0.8 * lumps + 0.8 * ridges)));
};

/**
 * The rock field at a world point: negative inside. `near` receives the
 * index of the rock that decides the point (its material and roughness).
 * Solid rock, when the map has it, is the last frame.
 */
Reactor3D.rockField = function(frames, x, y, z, near) {
    const last = frames.length - 1;
    if (last < 0 || !frames[last].segs) return this.rockPiecesField(frames, last + 1, x, y, z, near);
    const mass = this.solidRockField(frames[last], x, y, z);
    if (last > 0) { const rock = this.rockPiecesField(frames, last, x, y, z, near); if (rock < mass) return rock; }
    if (near) near.index = last;
    return mass;
};

/** The field of the first `count` rocks laid as pieces. */
Reactor3D.rockPiecesField = function(frames, count, x, y, z, near) {
    const k = this.ROCK_BLEND;
    // Nowhere near a rock (most of a chunk's grid): nothing to bend or roughen. Far outside
    // every rock, or deep in one, only the side of the surface matters to the mesh: the plain
    // boxes say it, past the most the bend, the blend and the noise could move it.
    let plain = Infinity, amp = 0, closest = -1;
    for (let i = 0; i < count; i++) {
        const f = frames[i];
        if (x < f.min[0] || x > f.max[0] || y < f.min[1] || y > f.max[1] || z < f.min[2] || z > f.max[2]) continue;
        const di = rockBoxDistance(f, x, y, z);
        if (di < plain) { plain = di; closest = i; }
        if (f.amp > amp) amp = f.amp;
    }
    if (closest < 0) return 1e3;
    const margin = 1.6 * this.ROCK_WARP + amp + k * 0.25 + 0.3;
    if (plain > margin || plain < -margin) { if (near) near.index = closest; return plain; }
    // The boxes are read through a slow bend of the world, across more than up, so a row of
    // them is an outcrop and not a wall of bricks; the tops stay level.
    const W = this.ROCK_WARP;
    const wx = x + W * this.rockNoise(x * 0.16 + 3.1, y * 0.1, z * 0.16, 1), wz = z + W * this.rockNoise(x * 0.16, y * 0.1 + 5.7, z * 0.16 + 8.3, 1);
    const wy = y + W * 0.3 * this.rockNoise(x * 0.2 + 11, y * 0.2, z * 0.2 + 2, 1);
    x = wx; z = wz; const yy = wy;
    let d = Infinity, best = -1, bestD = Infinity;
    for (let i = 0; i < count; i++) {
        const f = frames[i];
        if (x < f.min[0] || x > f.max[0] || yy < f.min[1] || yy > f.max[1] || z < f.min[2] || z > f.max[2]) continue;
        const di = rockBoxDistance(f, x - f.warp[0], yy - f.warp[1], z - f.warp[2]);
        if (di < bestD) { bestD = di; best = i; }
        if (d === Infinity) d = di;
        else { const h = Math.max(k - Math.abs(d - di), 0) / k; d = Math.min(d, di) - h * h * k * 0.25; }
    }
    if (best < 0) return 1e3;
    if (near) near.index = best;
    const f = frames[best];
    // Craggy sides, a nearly flat top: the noise fades over the top tile of a rock.
    const fromTop = f.top - y;
    const craggy = fromTop >= 1.5 ? 1 : 0.2 + 0.8 * Math.max(0, fromTop) / 1.5;
    // Broad lumps, sharp ridges (the folded noise creases), and ledges: every band of
    // height (wandering a little) is cut back toward its top, so a cliff steps.
    const lumps = this.rockNoise(x * 0.22, y * 0.4, z * 0.22);
    const ridges = 0.5 - Math.abs(this.rockNoise(x * 0.75 + 31, y * 1.1, z * 0.75 + 17));
    const band = y * 0.55 + 0.7 * this.rockNoise(x * 0.12 + 7, 0, z * 0.12 + 3, 1);
    const cut = band - Math.floor(band);
    const ledge = cut > 0.72 ? (cut - 0.72) / 0.28 : 0;
    return d + f.amp * craggy * (0.8 * lumps + 0.8 * ridges + 0.6 * ledge * ledge);
};

/**
 * Mesh the rocks `frames` inside the world box {x0, z0, x1, z1} (whole
 * tiles, x1 and z1 exclusive) by surface nets on the ROCK_STEP grid. Each
 * face goes into `bucketFor(frame, capped)`'s arrays (positions, uvs,
 * colors), so a chunk can split them by material and cap. Faces are owned by the box they start
 * in, so boxes side by side mesh one seamless surface. With `groundFloor` (rockGroundFloor), a
 * face lower than the ground of every cell it spans is left out: a rock's foot reaches a tile into it.
 */
Reactor3D.rockMesh = function(frames, box, bucketFor, groundFloor) {
    if (!frames.length) return;
    const s = this.rockMeshStep ? this.rockMeshStep() : this.ROCK_STEP;
    const pad = Math.max(1, Math.ceil(s * 2));
    const live = frames.filter(f => f.max[0] >= box.x0 - pad && f.min[0] <= box.x1 + pad && f.max[2] >= box.z0 - pad && f.min[2] <= box.z1 + pad);
    if (!live.length) return;
    const ylo = Math.floor(Math.min(...live.map(f => f.min[1])) / s) * s - s, yhi = Math.ceil(Math.max(...live.map(f => f.max[1])) / s) * s + s;
    const nx = Math.round((box.x1 - box.x0) / s), nz = Math.round((box.z1 - box.z0) / s), ny = Math.round((yhi - ylo) / s);
    // Grid points from one step before the box to two after it: the cubes either side of every owned edge.
    const X = nx + 3, Y = ny + 1, Z = nz + 3;
    const gx = i => box.x0 + (i - 1) * s, gy = j => ylo + j * s, gz = k => box.z0 + (k - 1) * s;
    const values = new Float32Array(X * Y * Z), owner = new Int16Array(X * Y * Z);
    const near = { index: -1 };
    // The rocks each column of the grid can meet (with room for a crack's look along a slope):
    // a sample weighs those, not every rock of the chunk.
    live.forEach((f, i) => { f.live = i; });
    const reachOf = new Array(X * Z);
    for (let k = 0; k < Z; k++) for (let i = 0; i < X; i++) {
        const x = gx(i), z = gz(k);
        reachOf[k * X + i] = live.filter(f => x >= f.min[0] - 2 && x <= f.max[0] + 2 && z >= f.min[2] - 2 && z <= f.max[2] + 2);
    }
    let any = false;
    for (let k = 0; k < Z; k++) for (let i = 0; i < X; i++) {
        const column = reachOf[k * X + i];
        for (let j = 0; j < Y; j++) {
            const at = (k * Y + j) * X + i;
            if (!column.length) { values[at] = 1e3; owner[at] = -1; continue; }
            near.index = -1;
            const v = this.rockField(column, gx(i), gy(j), gz(k), near);
            values[at] = v; owner[at] = near.index >= 0 ? column[near.index].live : -1;
            if (v < 0) any = true;
        }
    }
    if (!any) return;
    const id = (i, j, k) => (k * Y + j) * X + i;
    // One vertex per cube the surface crosses: where its crossing edges meet, on average.
    const cubeVertex = new Int32Array((X - 1) * (Y - 1) * (Z - 1)).fill(-1);
    const verts = [];
    const corners = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
    const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
    const v = new Float64Array(8);
    const vertexOf = (i, j, k) => {
        const key = (k * (Y - 1) + j) * (X - 1) + i;
        if (cubeVertex[key] >= 0) return cubeVertex[key];
        for (let c = 0; c < 8; c++) v[c] = values[id(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))];
        let sx = 0, sy = 0, sz = 0, n = 0;
        for (const [a, b] of edges) {
            if ((v[a] < 0) === (v[b] < 0)) continue;
            const t = v[a] / (v[a] - v[b]);
            const pa = corners[a], pb = corners[b];
            sx += pa[0] + (pb[0] - pa[0]) * t; sy += pa[1] + (pb[1] - pa[1]) * t; sz += pa[2] + (pb[2] - pa[2]) * t; n++;
        }
        const p = [gx(i) + (sx / n) * s, gy(j) + (sy / n) * s, gz(k) + (sz / n) * s];
        // Its shade: darker in a crack (how open the field is along its slope, read off the
        // cube's own corners), a little mottled.
        const gxv = v[1] - v[0] + v[3] - v[2] + v[5] - v[4] + v[7] - v[6];
        const gyv = v[2] - v[0] + v[3] - v[1] + v[6] - v[4] + v[7] - v[5];
        const gzv = v[4] - v[0] + v[5] - v[1] + v[6] - v[2] + v[7] - v[3];
        const gl = Math.hypot(gxv, gyv, gzv) || 1;
        const nrm = [gxv / gl, gyv / gl, gzv / gl];
        const column = reachOf[k * X + i];
        const open1 = this.rockField(column, p[0] + nrm[0] * 0.6, p[1] + nrm[1] * 0.6, p[2] + nrm[2] * 0.6) / 0.6;
        const open2 = this.rockField(column, p[0] + nrm[0] * 1.5, p[1] + nrm[1] * 1.5, p[2] + nrm[2] * 1.5) / 1.5;
        const ao = Math.max(0.45, Math.min(1, 0.4 + 0.6 * (Math.max(0, open1) + Math.max(0, open2)) / 2));
        const mottle = 0.9 + 0.1 * rockOctave(p[0] * 1.7 + 40, p[1] * 1.7, p[2] * 1.7);
        verts.push({ p, n: nrm, shade: Math.min(1, ao * mottle) });
        cubeVertex[key] = verts.length - 1;
        return verts.length - 1;
    };
    // Each face lit by its own facing, as a cut stone is: tops bright, overhangs dark, the sides by their turn.
    // A face turned up far enough wears the rock's cap (the edge wanders, so a top is not cut
    // square), mapped from above; a rock's tint colours the rest.
    const tri = (frame, a, b, c) => {
        if (groundFloor) {
            // Under the ground of every cell the face spans: never seen.
            const top = Math.max(a.p[1], b.p[1], c.p[1]) + 0.05;
            let under = true;
            const x1 = Math.floor(Math.max(a.p[0], b.p[0], c.p[0])), z1 = Math.floor(Math.max(a.p[2], b.p[2], c.p[2]));
            for (let cz = Math.floor(Math.min(a.p[2], b.p[2], c.p[2])); under && cz <= z1; cz++) {
                for (let cx = Math.floor(Math.min(a.p[0], b.p[0], c.p[0])); under && cx <= x1; cx++) if (!(top < groundFloor(cx, cz))) under = false;
            }
            if (under) return;
        }
        const ux = b.p[0] - a.p[0], uy = b.p[1] - a.p[1], uz = b.p[2] - a.p[2];
        const vx = c.p[0] - a.p[0], vy = c.p[1] - a.p[1], vz = c.p[2] - a.p[2];
        let cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
        // A face folded over at a crease looks the other way from the field's slope at its
        // corners: turned back, it is lit and wound as the surface round it.
        if (cx * (a.n[0] + b.n[0] + c.n[0]) + cy * (a.n[1] + b.n[1] + c.n[1]) + cz * (a.n[2] + b.n[2] + c.n[2]) < 0) { const t = b; b = c; c = t; cx = -cx; cy = -cy; cz = -cz; }
        const nx = Math.abs(cx), ny = Math.abs(cy), nz = Math.abs(cz);
        const len = Math.hypot(cx, cy, cz) || 1;
        // Lit half by its own facing (the cut look) and half by the surface round it, so a sliver
        // at a crease takes the light of its neighbours instead of going black.
        const sx = cx / len + (a.n[0] + b.n[0] + c.n[0]) / 3, sy = cy / len + (a.n[1] + b.n[1] + c.n[1]) / 3, sz = cz / len + (a.n[2] + b.n[2] + c.n[2]) / 3;
        const sl = Math.hypot(sx, sy, sz) || 1;
        const fx = sx / sl, fy = sy / sl, fz = sz / sl;
        const side = 0.6 + 0.2 * (fx * 0.5 + 0.5) + 0.12 * (fz * 0.5 + 0.5);
        const facing = fy > 0 ? side + (1 - side) * Math.min(1, fy * 1.25) : side * (1 + 0.5 * fy);
        // Near a rock's top it wears the cap wherever it faces up; lower down, only a ledge that
        // faces nearly straight up does, so a craggy side is not speckled with it.
        const my = (a.p[1] + b.p[1] + c.p[1]) / 3;
        const edge = 0.22 * rockOctave((a.p[0] + b.p[0] + c.p[0]) * 0.2, my * 0.6, (a.p[2] + b.p[2] + c.p[2]) * 0.2);
        const capped = !!frame.piece.cap && fy > (frame.top - my < 1.5 ? 0.5 : 0.86) + edge;
        const bucket = bucketFor(frame, capped);
        const U = capped ? (frame.piece.cap === this.ROCK_GROUND ? 1 : this.ROCK_CAP_UV) : this.ROCK_UV;
        // A side wears the rock's tint; a top capped with a painted ground wears that ground's.
        const tint = capped ? frame.capTint : frame.tint;
        for (const q of [a, b, c]) {
            bucket.positions.push(q.p[0], q.p[1], q.p[2]);
            if (capped || (ny >= nx && ny >= nz)) bucket.uvs.push(q.p[0] / U, q.p[2] / U);
            else if (nx >= nz) bucket.uvs.push(q.p[2] / U, q.p[1] / U);
            else bucket.uvs.push(q.p[0] / U, q.p[1] / U);
            const shade = Math.max(0.3, Math.min(1, q.shade * facing));
            if (tint) bucket.colors.push(shade * tint[0], shade * tint[1], shade * tint[2]);
            else bucket.colors.push(shade, shade, shade);
            if (bucket.normals) bucket.normals.push(q.n[0], q.n[1], q.n[2]);
        }
    };
    // A face for every owned grid edge the surface crosses, joining the four cubes round it,
    // wound to face out of the rock.
    for (let k = 1; k < Z - 1; k++) for (let j = 1; j < Y - 1; j++) for (let i = 1; i < X - 1; i++) {
        const here = values[id(i, j, k)];
        for (let axis = 0; axis < 3; axis++) {
            const ni = i + (axis === 0), nj = j + (axis === 1), nk = k + (axis === 2);
            // Owned by this box: an edge starting inside it across the ground; every height is this box's.
            if (i > nx || k > nz) continue;
            const there = values[id(ni, nj, nk)];
            if ((here < 0) === (there < 0)) continue;
            // The four cubes sharing this edge, round the two other axes.
            const [a1, a2] = axis === 0 ? [1, 2] : axis === 1 ? [2, 0] : [0, 1];
            const cube = (d1, d2) => { const o = [i, j, k]; o[a1] -= d1; o[a2] -= d2; return o; };
            const quad = [cube(1, 1), cube(0, 1), cube(0, 0), cube(1, 0)];
            if (quad.some(([ci, cj, ck]) => ci < 0 || cj < 0 || ck < 0 || ci >= X - 1 || cj >= Y - 1 || ck >= Z - 1)) continue;
            const v = quad.map(([ci, cj, ck]) => verts[vertexOf(ci, cj, ck)]);
            const inside = here < 0 ? id(i, j, k) : id(ni, nj, nk);
            const frame = live[Math.max(0, owner[inside])];
            // The quad faces the way out of the rock across its edge; both halves turn together.
            const d1 = [v[2].p[0] - v[0].p[0], v[2].p[1] - v[0].p[1], v[2].p[2] - v[0].p[2]], d2 = [v[3].p[0] - v[1].p[0], v[3].p[1] - v[1].p[1], v[3].p[2] - v[1].p[2]];
            const facing = [d1[1] * d2[2] - d1[2] * d2[1], d1[2] * d2[0] - d1[0] * d2[2], d1[0] * d2[1] - d1[1] * d2[0]][axis] * (here < 0 ? 1 : -1);
            if (facing >= 0) { tri(frame, v[0], v[1], v[2]); tri(frame, v[0], v[2], v[3]); }
            else { tri(frame, v[0], v[2], v[1]); tri(frame, v[0], v[3], v[2]); }
        }
    }
};

/**
 * A material whose image is laid from all three sides by world position and
 * blended by the surface's facing, `tiles` world tiles to a repeat: a rock's
 * crags turn every way, and a face's own projection jumped between neighbours.
 */
Reactor3D.triplanarMaterial = function(material, tiles) {
    if (!material || material.__reactorTriplanar) return material;
    material.__reactorTriplanar = 1 / (tiles || 1);
    const earlier = material.onBeforeCompile;
    material.onBeforeCompile = function(shader, renderer) {
        if (typeof earlier === "function") earlier.call(this, shader, renderer);
        if (Reactor3D.MipBias) Reactor3D.MipBias.install();
        shader.uniforms.rrTriScale = this.__rrTriScale || (this.__rrTriScale = { value: this.__reactorTriplanar });
        shader.vertexShader = shader.vertexShader
            .replace("#include <common>", "#include <common>\nvarying vec3 vRRTriPos;\nvarying vec3 vRRTriNormal;")
            .replace("#include <project_vertex>", "#include <project_vertex>\nvRRTriPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvRRTriNormal = normalize(mat3(modelMatrix) * normal);");
        const triFast = Reactor3D.TRIPLANAR_FAST !== false;
        shader.fragmentShader = shader.fragmentShader
            .replace("#include <common>", "#include <common>\nvarying vec3 vRRTriPos;\nvarying vec3 vRRTriNormal;\nuniform float rrTriScale;")
            .replace("#include <map_fragment>", (triFast ? [
                "#ifdef USE_MAP",
                "\tvec3 rrTriW = pow(abs(normalize(vRRTriNormal)), vec3(4.0));",
                "\trrTriW /= max(rrTriW.x + rrTriW.y + rrTriW.z, 1e-4);",
                "\tvec3 rrTriP = vRRTriPos * rrTriScale;",
                "\tfloat rrTriMip = exp2(rrMipBias);",
                "\tvec3 rrTriDx = dFdx(rrTriP) * rrTriMip, rrTriDy = dFdy(rrTriP) * rrTriMip;",
                "\tvec4 sampledDiffuseColor = vec4(0.0);",
                "\tif (rrTriW.x > 0.02) sampledDiffuseColor += textureGrad(map, rrTriP.zy, rrTriDx.zy, rrTriDy.zy) * rrTriW.x;",
                "\tif (rrTriW.y > 0.02) sampledDiffuseColor += textureGrad(map, rrTriP.xz, rrTriDx.xz, rrTriDy.xz) * rrTriW.y;",
                "\tif (rrTriW.z > 0.02) sampledDiffuseColor += textureGrad(map, rrTriP.xy, rrTriDx.xy, rrTriDy.xy) * rrTriW.z;",
                "\tdiffuseColor *= sampledDiffuseColor;",
                "#endif"
            ] : [
                "#ifdef USE_MAP",
                "\tvec3 rrTriW = pow(abs(normalize(vRRTriNormal)), vec3(4.0));",
                "\trrTriW /= max(rrTriW.x + rrTriW.y + rrTriW.z, 1e-4);",
                "\tvec4 sampledDiffuseColor = texture2D(map, vRRTriPos.zy * rrTriScale, rrMipBias) * rrTriW.x + texture2D(map, vRRTriPos.xz * rrTriScale, rrMipBias) * rrTriW.y + texture2D(map, vRRTriPos.xy * rrTriScale, rrMipBias) * rrTriW.z;",
                "\tdiffuseColor *= sampledDiffuseColor;",
                "#endif"
            ]).join("\n"));
    };
    const earlierKey = material.customProgramCacheKey;
    material.customProgramCacheKey = function() { return (typeof earlierKey === "function" ? earlierKey.call(this) : "") + "|triplanar"; };
    return material;
};

/**
 * The lowest the drawn ground goes in a cell (x, y): the least of its four corners plus its
 * elevation, however the cell's ground is cut into triangles. Off the map there is no ground to
 * hide anything: -Infinity.
 */
Reactor3D.rockGroundFloor = function(mapData) {
    if (!mapData || !(mapData.width > 0) || !(mapData.height > 0)) return null;
    const W = mapData.width, H = mapData.height, grid = this.terrainOf(mapData);
    const cellMin = new Float64Array(W * H).fill(NaN);
    const corner = (x, y) => (grid ? Number(grid[y * (W + 1) + x]) || 0 : 0);
    return (x, y) => {
        if (x < 0 || y < 0 || x >= W || y >= H) return -Infinity;
        const i = y * W + x;
        if (Number.isNaN(cellMin[i])) cellMin[i] = this.elevationAt(mapData, x, y) + Math.min(corner(x, y), corner(x + 1, y), corner(x, y + 1), corner(x + 1, y + 1));
        return cellMin[i];
    };
};

/** A rock as a key: where it stands and what shapes it, its ground included. */
Reactor3D.rockSignature = function(f) {
    if (f.segs) return f.sig || (f.sig = "solid" + JSON.stringify([f.piece.material, f.piece.tint, f.max[1], f.segs.map(s => [s.x0, s.z0, s.x1, s.z1, s.f0, s.f1, s.r0, s.r1, s.h0, s.h1, s.amp])]));
    return f.sig || (f.sig = JSON.stringify([f.piece.x, f.piece.y, f.piece.z, f.piece.size, f.piece.angle, f.piece.tilt, f.piece.roll, f.piece.offset, f.piece.rough, f.piece.material, f.piece.finish, f.piece.surface, f.piece.cap, f.piece.tint, f.c[1]]));
};

/**
 * Where the rocks stand, cell by cell, as the rock is drawn: at each cell's
 * middle, the top of the rock mass there (found from above, then halved in)
 * and how far down it goes before it opens, so a party stands on the rock it
 * sees, is stopped by a bulge past a rock's box, and walks under an arch.
 * Each entry is {x, y, piece (the rock whose surface it is), top (over that
 * rock's own ground, as a shape's top is), z (the mass's foot over the
 * cell's ground; 0 when it reaches the ground)}. Measured a chunk at a time
 * and kept by the rocks that reach it, so an edit measures only its chunks.
 */
Reactor3D.rockColumns = function(mapData, rocks) {
    const { chunks } = this.rockColumnPlan(mapData, rocks);
    const cache = this._rockColumnCache || (this._rockColumnCache = new Map());
    if (cache.size > 4096) cache.clear();
    const out = [];
    for (const { key, box, reaching, sig } of chunks) {
        let known = this.rockColumnsKnown(key, sig);
        if (!known) known = this.keepRockColumns(key, sig, this.rockColumnsFinish(mapData, reaching, this.rockChunkColumns(reaching, box, mapData ? mapData.width : Infinity, mapData ? mapData.height : Infinity)));
        for (const c of known.columns) out.push(Object.assign({}, c, { piece: reaching[c.owner].piece }));
    }
    return out;
};

/**
 * Measured columns are kept by chunk place and, there, by the rocks that reach the chunk: maps standing side by
 * side (a neighbor's world beside the map played) have chunks at the same places, and one map's measuring must
 * not throw away another's (the map left over a border was measured again in the frames after the crossing).
 */
Reactor3D.ROCK_COLUMN_KEEP = 4;
Reactor3D.rockColumnsKnown = function(key, sig) {
    const kept = this._rockColumnCache && this._rockColumnCache.get(key);
    if (!kept) return null;
    for (const entry of kept) if (entry.sig === sig) return entry;
    return null;
};
Reactor3D.keepRockColumns = function(key, sig, columns) {
    const cache = this._rockColumnCache || (this._rockColumnCache = new Map());
    let kept = cache.get(key);
    if (!kept) cache.set(key, kept = []);
    const at = kept.findIndex(entry => entry.sig === sig);
    if (at >= 0) kept.splice(at, 1);
    const entry = { sig, columns };
    kept.unshift(entry);
    if (kept.length > this.ROCK_COLUMN_KEEP) kept.length = this.ROCK_COLUMN_KEEP;
    return entry;
};

/** The chunks rockColumns measures, each with the rocks that reach it and what it was measured from. */
Reactor3D.rockColumnPlan = function(mapData, rocks) {
    const frames = rocks.map(piece => this.rockFrame(piece, this.pieceBaseAt(mapData, piece.x, piece.y)));
    const size = this.PIECE_CHUNK;
    const keys = new Set();
    for (const f of frames) {
        // Solid rock stands in every cell of the map.
        if (f.segs && mapData) {
            for (let cy = 0; cy * size < mapData.height; cy++) for (let cx = 0; cx * size < mapData.width; cx++) keys.add(cx * 65536 + cy);
            continue;
        }
        for (let cy = Math.floor(Math.max(0, f.min[2]) / size); cy <= Math.floor(Math.max(0, f.max[2]) / size); cy++) {
            for (let cx = Math.floor(Math.max(0, f.min[0]) / size); cx <= Math.floor(Math.max(0, f.max[0]) / size); cx++) keys.add(cx * 65536 + cy);
        }
    }
    const chunks = [];
    for (const key of keys) {
        const kx = Math.floor(key / 65536), ky = key % 65536;
        const box = { x0: kx * size, z0: ky * size, x1: kx * size + size, z1: ky * size + size };
        const reaching = frames.filter(f => f.segs || (f.max[0] >= box.x0 && f.min[0] <= box.x1 && f.max[2] >= box.z0 && f.min[2] <= box.z1))
            .map(f => f.segs ? this.solidRockNear(f, box, 0, true) : f);
        chunks.push({ key, box, reaching, sig: (mapData && mapData.id) + "|" + reaching.map(f => this.rockSignature(f)).sort().join("|") });
    }
    return { frames, chunks };
};

/**
 * A chunk's columns as the field gives them, before the ground is taken off: for each cell of `box`
 * (inside a map `W` by `H`) a rock reaches, `{ x, y, owner, top, foot }`, `owner` the index in
 * `reaching` of the rock whose surface it is and `top` and `foot` world heights. Reads nothing but
 * its arguments and the field, so a worker runs it as written (rockWorkerSource).
 */
Reactor3D.rockChunkColumns = function(reaching, box, W, H) {
    const out = [];
    const near = { index: -1 };
    for (let y = box.z0; y < Math.min(box.z1, H); y++) for (let x = box.x0; x < Math.min(box.x1, W); x++) {
        const cx = x + 0.5, cz = y + 0.5;
        const here = reaching.filter(f => cx >= f.min[0] && cx <= f.max[0] && cz >= f.min[2] && cz <= f.max[2]);
        if (!here.length) continue;
        let hi = -Infinity, lo = Infinity;
        for (const f of here) { hi = Math.max(hi, f.max[1]); lo = Math.min(lo, f.min[1]); }
        const hasSolid = !!here[here.length - 1].segs;
        let wy = hi;
        let slabIdx = 0;
        while (wy >= lo) {
            let inside = null, outside = wy;
            for (; wy >= lo; wy -= 0.5) {
                if (this.rockField(here, cx, wy, cz) < 0) { inside = wy; break; }
                outside = wy;
            }
            if (inside === null) break;
            // Refine top of this solid rock interval with 6 bisection steps.
            let loT = inside, hiT = outside;
            for (let i = 0; i < 6; i++) { const m = (loT + hiT) / 2; if (this.rockField(here, cx, m, cz) < 0) loT = m; else hiT = m; }
            const top = loT;
            let foot = top;
            let opens = false;
            for (wy = top - 0.5; wy >= lo; wy -= 0.5) {
                if (this.rockField(here, cx, wy, cz) >= 0) { opens = true; break; }
                foot = wy;
            }
            if (opens) {
                // Refine bottom (ceiling) of this solid rock interval with 4 bisection steps.
                let hiF = foot, loF = wy;
                for (let i = 0; i < 4; i++) { const m = (hiF + loF) / 2; if (this.rockField(here, cx, m, cz) < 0) hiF = m; else loF = m; }
                foot = hiF;
            } else if (hasSolid) {
                // Solid rock with no tunnel under it goes all the way down.
                foot = -1e6;
            }
            near.index = -1;
            this.rockField(here, cx, top - 0.05, cz, near);
            const isBridge = hasSolid && slabIdx > 0;
            out.push({ x, y, owner: reaching.indexOf(here[Math.max(0, near.index)]), top, foot, bridge: isBridge });
            slabIdx++;
            if (!opens || !hasSolid) break;
            // Continue scanning downward past this open tunnel to find any overpass bridge slabs below!
            wy -= 0.5;
        }
    }
    return out;
};

/** A chunk's columns as the cell stacks keep them: the top over its rock's own ground, the foot over the cell's. */
Reactor3D.rockColumnsFinish = function(mapData, reaching, raw) {
    const out = [];
    for (const { x, y, owner, top, foot, bridge } of raw) {
        const piece = reaching[owner].piece;
        const cellBase = mapData ? this.pieceBaseAt(mapData, x, y) : 0;
        const anchorBase = mapData ? this.pieceBaseAt(mapData, piece.x, piece.y) : 0;
        // Skip sub-terrain bedrock below the ground floor (only keep internal bridge slabs above cellBase).
        if (bridge && foot <= -1e5 && top <= cellBase + 0.25) continue;
        // A gap under the mass too low for a character to walk into is rock down to the ground.
        const zVal = foot < cellBase + this.ROCK_HEADROOM ? 0 : Math.round((foot - cellBase) * 100) / 100;
        const rockFoot = zVal > 0 ? Math.round((foot - anchorBase) * 100) / 100 : undefined;
        out.push({
            x, y, owner,
            top: Math.round((top - anchorBase) * 100) / 100,
            z: zVal,
            rockFoot,
            bridge: !!bridge
        });
    }
    return out;
};

/**
 * Measure a map's rock columns on the background meshers before the map is laid (Reactor3D.beginPrepare
 * waits for it), so the cell stacks find every chunk measured: a map with a few hundred rocks no longer
 * spends its first frame finding where they stand. Null when there is nothing to wait for: no rock left to
 * measure, or no workers (rockColumns then measures them where it is asked, as before).
 */
Reactor3D.prepareRockColumns = function(mapData) {
    const rocks = this.rockPiecesOf(mapData);
    if (!rocks.length) return null;
    const { chunks } = this.rockColumnPlan(mapData, rocks);
    const missing = chunks.filter(chunk => !this.rockColumnsKnown(chunk.key, chunk.sig));
    const pool = missing.length ? this.rockWorkerPool() : null;
    if (!pool) return null;
    const W = mapData.width, H = mapData.height;
    return Promise.all(missing.map(chunk => new Promise(resolve => {
        const frames = chunk.reaching.map(f => ({ c: f.c, axes: f.axes, half: f.half, round: f.round, amp: f.amp, warp: f.warp, top: f.top, min: f.min, max: f.max, segs: f.segs }));
        pool.submit({ kind: "columns", frames, box: chunk.box, W, H }, data => {
            try { this.keepRockColumns(chunk.key, chunk.sig, this.rockColumnsFinish(mapData, chunk.reaching, data.columns)); } catch (error) { /* measured where it is asked */ }
            resolve();
        }, () => this.rockChunkColumns(chunk.reaching, chunk.box, W, H), resolve);
    })));
};

/** A map's rocks as the piece index holds them, in the same order, read without building the index (which measures them). */
Reactor3D.rockPiecesOf = function(mapData) {
    const raw = this.piecesRaw(mapData);
    if (!Array.isArray(raw) || !(mapData.width > 0)) return [];
    const rocks = [];
    for (const entry of raw) {
        if (!entry || entry.kind !== "rock") continue;
        const piece = this.normalizePiece(entry, mapData);
        if (piece) rocks.push(piece);
    }
    return rocks;
};

/**
 * The rock chunks within ROCK_NEAR of `focus` meshed on the background meshers, into a cache a scene
 * built from `mapData` lays from (MapScene option `rockChunkCache`): the chunks a map meshes before it
 * shows, meshed while it loads. Resolves with the cache; with no workers, empty.
 */
Reactor3D.prepareNearRockChunks = function(mapData, focus) {
    const cache = new Map(), rocks = this.rockPiecesOf(mapData);
    const pool = rocks.length && focus ? this.rockWorkerPool() : null;
    if (!pool) return Promise.resolve(cache);
    const { chunks, floor } = this.rockChunkPlan(mapData, rocks, null);
    const near = chunks.filter(({ box }) => Math.hypot(Math.max(box.x0 - focus.x, 0, focus.x - box.x1), Math.max(box.z0 - focus.z, 0, focus.z - box.z1)) <= this.ROCK_NEAR);
    return Promise.all(near.map(job => new Promise(resolve => {
        const { payload, unpack } = this.rockChunkJob(job, floor);
        pool.submit(payload, data => { try { cache.set(job.key, unpack(data)); } catch (error) { /* meshed when laid */ } resolve(); },
            () => this.rockChunkBuckets(job.reaching, job.box, floor), resolve);
    }))).then(() => cache);
};

/**
 * A map opened in the game is laid over the frames of its loading wait instead of in one: its rocks are
 * measured, and those round the arrival point meshed, on the background meshers while the map loads
 * (Reactor3D.beginPrepare waits for them, then builds the cell index on a frame of its own); the scene is
 * built without its pieces and water, and each frame of the wait (Scene_Map.isReady,
 * Spriteset_Map.updateReactor3DArrival) lays a part: its pieces a few chunks at a time, its water, the land
 * past the border, the plants; then its models are asked for and built a few a frame, and the world is drawn
 * unseen until its programs and pictures are ready (`WARM_MS` at most). The map starts once it stands whole:
 * nothing appears after it shows that one frame used to lay. The fade-in that follows plays at full rate.
 * A map crossed into over a border is already built (Reactor3D.Neighbors).
 */
Reactor3D.Arrival = {
    /** Off: the whole map is laid in the frame it opens. */
    enabled: true,
    /** Milliseconds of laying a frame of the wait (one chunk at least). Higher while loading behind a dark screen so maps open faster while the spinner stays smooth. */
    BUDGET_MS: 56,
    /** Defer neighbor-map loading during unseen arrival draws so the current map opens first. */
    SKIP_NEIGHBORS_WARM: true,
    /** The longest the wait holds for the background measuring; past it the map is laid without it. */
    PREPARE_MS: 6000,
    _ready: true,
    _token: null,
    _rocks: null,
    /** Where the player will stand on the map being opened (a transfer's destination). */
    focus() {
        const player = typeof $gamePlayer !== "undefined" ? $gamePlayer : null;
        if (!player) return null;
        if (player.isTransferring && player.isTransferring() && Number.isFinite(player._newX)) return { x: player._newX + 0.5, z: player._newY + 0.5 };
        return Number.isFinite(player._realX) ? { x: player._realX + 0.5, z: player._realY + 0.5 } : null;
    },
    /**
     * The background work for `mapData`, started once as the map loads; then, on a frame of its own, the
     * piece index (the cells' stacks, with the rocks just measured), which the first update reads.
     */
    prepare(mapData) {
        const token = this._token = {};
        this._ready = false;
        this._rocks = null;
        this._index = null;
        const done = () => { if (this._token === token && !this._ready) { this._ready = true; this._index = mapData; } };
        const near = Reactor3D.prepareNearRockChunks(mapData, this.focus()).then(cache => { if (this._token === token) this._rocks = { map: mapData, cache }; });
        Promise.all([Reactor3D.prepareRockColumns(mapData), near]).then(done, done);
        setTimeout(done, this.PREPARE_MS);
    },
    ready() {
        if (this._ready === false) return false;
        if (this._index) {
            // (On a frame's last update: a slow frame's catch-up would put it in one frame with the map's opening.)
            const manager = typeof SceneManager !== "undefined" ? SceneManager : null;
            if (manager && manager.isFinalUpdateOfFrame && !manager.isFinalUpdateOfFrame()) return false;
            const map = this._index;
            this._index = null;
            Reactor3D.pieceIndex(map);
            return false;
        }
        return true;
    },
    /** The scene options for `mapData`'s scene: built without its pieces and water, with the rocks meshed for it. */
    options(mapData) {
        const rocks = this._rocks && this._rocks.map === mapData ? this._rocks.cache : null;
        this._rocks = null;
        return rocks && rocks.size ? { staged: true, rockChunkCache: rocks } : { staged: true };
    },
    /** The longest the wait holds for the models the map has asked for (each is built the moment its files are in). */
    MODELS_MS: 8000,
    /**
     * The longest the world is drawn unseen once laid, for its programs and pictures to be ready before the
     * map shows (Spriteset_Map.updateReactor3DWarm); 0 draws nothing before the map starts.
     */
    WARM_MS: 1500,
    /**
     * Past WARM_MS the unseen draws go on while what waits keeps getting fewer (`ShaderWarmup.lastHidden` fell
     * within WARM_STALL_MS), up to WARM_HOLD_MS in all; the loading spinner turns meanwhile. A machine that builds
     * its programs one at a time (no parallel compile: Intel's OpenGL on Windows) showed the first Reactor room
     * after 1.5 s with most of its 87 programs still to build, and played it at 0 to 11 frames a second for about
     * 25 s while they were built, a frame of up to 4 s now and then (the Iris Xe laptop, 2026-11-18). 0: WARM_MS alone.
     */
    WARM_HOLD_MS: 30000,
    WARM_STALL_MS: 3000,
    /** Safety ceiling while shaders/textures are actively compiling or uploading so slow cold FXC batches never prematurely abort arrival with missing meshes. */
    WARM_STALL_ACTIVE_MS: 12000,
    /** Programs started a draw at most during those unseen draws (Reactor3D.ShaderWarmup.COMPILES_PER_FRAME in play). */
    WARM_COMPILES: 16,
    /** The same for a driver that builds them one at a time (ShaderWarmup.SERIAL_COMPILES_PER_FRAME in play): nothing is seen to stop. */
    WARM_SERIAL_COMPILES: 12,
    /**
     * The next of a staged scene's parts, within `budget` milliseconds: its pieces a few chunks at a
     * time, then its water, then what follows the water (followUp), a part a frame; then its models are
     * asked for (`job.models`) and waited for, built where they stand, so none of them appears after the
     * map shows. `job` is `{ map, load, models, stage }`. True once all of it stands.
     */
    step(scene, job, budget) {
        if (!scene || !scene._scene) { this.pacing = false; return true; }
        const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
        if (job.since === undefined) job.since = clock();
        if (job.stage === 0) {
            // Mark Arrival.pacing immediately at Stage 0 so syncCharacterModels, ModelDownloads, and LayeredParts
            // know we are behind the dark loading screen: near-player models load at full parallel speed (limit=6)
            // while distant small NPCs/props (>45 tiles) wait until after entry to stream outward without hitching!
            this.pacing = true;
            // Kick off async GLB fetches & off-thread worker parses right at Stage 0 so model I/O overlaps 100% with terrain/piece/water laying!
            if (job.models && !job.modelsStarted) { job.modelsStarted = true; try { job.models(); } catch (_) {} }
            scene.addPieces(job.map, job.load, true);
            job.stage = 1;
            return false;
        }
        if (job.stage === 1) { if (scene.layQueuedPieces(budget)) job.stage = 2; return false; }
        if (job.stage === 2) { scene._followUps = []; scene.addWater(job.map, job.load); job.stage = 3; return false; }
        if (job.stage === 3) {
            // The land past the border and the plants, each on a frame of its own.
            if (scene.runFollowUp()) { scene._followUps = null; job.stage = 4; }
            return false;
        }
        // (Built a few a frame meanwhile, Reactor3D.ModelJoins: several landing together were one long frame.)
        // (The wait for them is counted from here: counted from the first step, a machine that took MODELS_MS over the
        // land had none of it left, and the map showed with its models unbuilt.)
        if (job.stage === 4) { this.pacing = true; if (job.models && !job.modelsStarted) { job.modelsStarted = true; job.models(); } job.since = clock(); job.stage = 5; return false; }
        const joins = Reactor3D.ModelJoins;
        if (joins) joins.drain();
        const held = scene._modelInstances;
        const focus = this.focus();
        const waitedMs = clock() - job.since;
        // Hold the dark loading screen for:
        //  1) Player & party + large landmarks (buildings/skyscrapers >= 12 tiles) up to MODELS_MS
        //  2) Nearby props & NPCs within 36 tiles of spawn up to 1800 ms (remaining distant/heavy NPCs stream in smoothly via ModelJoins!)
        let waiting = !!(joins && joins.queue.length);
        if (held && !waiting) {
            for (const holder of held.values()) {
                if (holder.object || holder.settled) continue;
                const ch = holder.character;
                if (!ch || !focus || (Reactor3D.partyCharacter && Reactor3D.partyCharacter(ch))) { waiting = true; break; }
                const prop = ch._reactorProp || (ch.event && ch.event() && ch.event().reactorProp);
                const size = prop ? (Number(prop.size) || 0) : 0;
                if (size >= 10) { waiting = true; break; }
                if (waitedMs < 2400) {
                    const dx = (ch._realX || ch._x || 0) - focus.x, dz = (ch._realY || ch._y || 0) - focus.z;
                    if (dx * dx + dz * dz <= 56 * 56) { waiting = true; break; }
                }
            }
        }
        if (waiting && waitedMs < this.MODELS_MS) return false;
        this.pacing = false;
        return true;
    },
    /** Whether new models are being built a few a frame (Reactor3D.ModelJoins) because a map is being laid. */
    pacing: false,
    /** A staged scene whose laying failed part way: what was kept to follow the water is done now, and nothing is kept again. */
    abandon(scene) {
        this.pacing = false;
        const rest = scene && scene._followUps;
        if (!rest) return;
        scene._followUps = null;
        for (const work of rest) { try { work(); } catch (error) { /* told of where it failed */ } }
    }
};

// The map's rocks are worked out on the background meshers while it loads (Reactor3D.Arrival).
if (typeof Reactor3D.beginPrepare === "function" && !Reactor3D.beginPrepare.__rrArrival) {
    const beginPrepare = Reactor3D.beginPrepare, isPrepared = Reactor3D.isPrepared;
    Reactor3D.beginPrepare = function(mapData) {
        beginPrepare.apply(this, arguments);
        const A = this.Arrival, crossing = this.Neighbors && this.Neighbors.crossing;
        A._ready = true;
        A._index = null;
        if (this._prepared === false && A.enabled && !crossing && mapData) A.prepare(mapData);
    };
    Reactor3D.isPrepared = function() {
        return isPrepared.apply(this, arguments) && this.Arrival.ready();
    };
    Reactor3D.beginPrepare.__rrArrival = true;
}

/** Whether a map has any rock. */
Reactor3D.hasRocks = function(mapData) {
    return this.piecesOf(mapData).some(piece => piece.kind === "rock");
};

/**
 * A tileset tile worn as a material: `tile:<sheet>:<x>,<y>,<w>,<h>`, the sheet under img/tilesets and the tile's
 * square on it in pixels (an autotile's seamless middle where the picker chose one). The tile is cut out of its
 * sheet into a picture of its own, which repeats across a piece like any material; it has no normal map, roughness
 * or settings file. Picked from the Build bar's Tileset tab (editor/src/utils/MaterialPopup.js).
 */
Reactor3D.TILE_MATERIAL = /^tile:([^:/\\]+):(\d+),(\d+),(\d+),(\d+)$/;
Reactor3D.tileMaterial = function(name) {
    const found = this.TILE_MATERIAL.exec(String(name || ""));
    if (!found) return null;
    const [x, y, w, h] = found.slice(2).map(Number);
    return w > 0 && h > 0 ? { sheet: found[1], x, y, w, h } : null;
};
Reactor3D.tileMaterialName = function(sheet, x, y, w, h) {
    return "tile:" + sheet + ":" + [x, y, w, h].map(v => Math.max(0, Math.round(v))).join(",");
};
/** The tile's square of `source` (an image or a canvas) as a canvas of its own. */
Reactor3D.cropTileMaterial = function(source, tile) {
    const canvas = document.createElement("canvas");
    canvas.width = tile.w; canvas.height = tile.h;
    const context = canvas.getContext("2d");
    context.imageSmoothingEnabled = false;
    context.drawImage(source, tile.x, tile.y, tile.w, tile.h, 0, 0, tile.w, tile.h);
    return canvas;
};
/**
 * A picture of the tile, shaped as a game Bitmap is to the texture that wears it: ready once `sheet` (a Bitmap, or
 * `{ image }` already loaded) has loaded and the tile is cut out; `isError` when the sheet could not load.
 */
Reactor3D.tileMaterialBitmap = function(sheet, tile) {
    const out = { canvas: null, width: tile.w, height: tile.h };
    const waiting = [];
    const cut = () => {
        if (out.canvas) return;
        const source = sheet && (sheet.image || sheet._image || sheet.canvas);
        if (!source) return;
        out.canvas = this.cropTileMaterial(source, tile);
        for (const listener of waiting.splice(0)) listener(out);
    };
    out.isReady = () => !!out.canvas;
    out.isError = () => !!(sheet && sheet.isError && sheet.isError());
    out.addLoadListener = listener => { if (out.canvas) listener(out); else waiting.push(listener); };
    if (!sheet) return out;
    if (sheet.isReady && !sheet.isReady()) { if (sheet.addLoadListener) sheet.addLoadListener(cut); } else cut();
    return out;
};

Reactor3D.defaultMaterialLoader = function(name) {
    if (!name || typeof ImageManager === "undefined" || !ImageManager || typeof ImageManager.loadBitmap !== "function") return null;
    // A tileset tile: cut from its sheet (img/tilesets), not looked for under img/materials.
    const tile = this.tileMaterial(name);
    if (tile) return typeof ImageManager.loadTileset === "function" ? this.tileMaterialBitmap(ImageManager.loadTileset(tile.sheet), tile) : null;
    // A `…Glow` material needs no image: one that is not there shines its own colour instead of stopping the game.
    if (this.materialLook(name).glow && typeof this.materialFileExists === "function" && !this.materialFileExists(name)) return null;
    return ImageManager.loadBitmap("img/materials/", name);
};

/** The group the pieces stand in: part of the world, drawn with the ground pass. */
Reactor3D.MapScene.prototype.piecesGroup = function() {
    if (!this._piecesGroup) {
        this._piecesGroup = new THREE.Group();
        this._piecesGroup.name = "pieces";
        Reactor3D.StillGroup.holdStatic(this._piecesGroup);
        this._scene.add(this._piecesGroup);
    }
    return this._piecesGroup;
};

/**
 * A material's texture, repeating, made once per scene. A bitmap still
 * loading (the game's ImageManager hands those out) fills the texture when
 * it arrives; the wall is drawn plain until then and textured a frame later.
 */
Reactor3D.MapScene.prototype.materialTexture = function(name, load) {
    if (!name) return null;
    if (!this._materialTextures) this._materialTextures = {};
    if (this._materialTextures[name] !== undefined) return this._materialTextures[name];
    let bitmap = null;
    try { bitmap = typeof load === "function" ? load(name) : null; } catch (error) { bitmap = null; }
    if (!bitmap) { this._materialTextures[name] = null; return null; }
    const texture = new THREE.Texture();
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    // A tileset tile is pixel art: its texels stay square up close.
    texture.magFilter = Reactor3D.tileMaterial(name) ? THREE.NearestFilter : THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    if (THREE.SRGBColorSpace) texture.colorSpace = THREE.SRGBColorSpace;
    const fill = () => {
        delete texture.userData.rrPending;
        delete texture.userData.rrPendingCheck;
        const source = bitmap.image || bitmap.canvas;
        if (!source) return;
        texture.image = source;
        // A rock's "ground" cap is mapped in tiles: its image repeats at the room floor's scale.
        if (name === Reactor3D.ROCK_GROUND && this._roomFloor) texture.repeat.set(48 / (source.width || 48), 48 / (source.height || 48));
        texture.needsUpdate = true;
        if (this._drawBatches) this._drawBatches.tick = -1;
    };
    if (bitmap.isReady && !bitmap.isReady()) {
        const started = typeof performance !== "undefined" ? performance.now() : Date.now();
        texture.userData.rrPending = true;
        texture.userData.rrPendingCheck = () => (bitmap.isReady && bitmap.isReady())
            || (bitmap.isError && bitmap.isError())
            || ((typeof performance !== "undefined" ? performance.now() : Date.now()) - started > 3000);
        if (typeof bitmap.addLoadListener === "function") bitmap.addLoadListener(fill);
    } else {
        fill();
    }
    this._textures.push(texture);
    this._materialTextures[name] = texture;
    return texture;
};

/**
 * A material's companions beside its image under img/materials, each optional:
 * `<Name>_normal.png` (a normal map, OpenGL convention: green up),
 * `<Name>_rough.png` (roughness, white rough, read from red) and `<Name>.json`
 * (`{ "scale", "gloss", "reflect", "normalStrength" }`, see
 * normalizeMaterialSettings). With either map the surface takes its relief
 * from the key light (the map's sun, else a light from above) and a modest
 * sheen where it is smooth, pixel by pixel; with neither it draws as before.
 * The two maps are packed into one texture (normal in rgb, roughness in a).
 */
Reactor3D.MATERIAL_DETAIL = true;
Reactor3D.MATERIAL_NORMAL = "_normal";
Reactor3D.MATERIAL_ROUGH = "_rough";
/** The largest side a packed normal and roughness texture keeps, by GPU tier. */
Reactor3D.MATERIAL_DETAIL_SIZE = { full: 1024, weak: 512 };

/** Whether an image under img/materials is another material's normal or roughness map, not a material. */
Reactor3D.isMaterialCompanion = function(name) {
    return /_(normal|rough)$/i.test(String(name || ""));
};

/**
 * A material's settings, each kept in range: `scale` the tiles one repeat of its
 * image covers (null: a box piece's one per tile, a rock's ROCK_UV), `gloss` how
 * smooth its smoothest parts are (0 matte, 1 polished), `reflect` how much sky
 * a smooth part mirrors at a glancing angle, `normalStrength` how deep the
 * normal map's relief reads.
 */
Reactor3D.normalizeMaterialSettings = function(raw) {
    const out = { scale: null, gloss: 0, reflect: 0.5, normalStrength: 1 };
    if (!raw || typeof raw !== "object") return out;
    const number = (value, min, max, fallback) => {
        const n = Number(value);
        return value === null || value === "" || !Number.isFinite(n) ? fallback : Math.max(min, Math.min(max, n));
    };
    const scale = Number(raw.scale);
    if (raw.scale !== null && raw.scale !== "" && Number.isFinite(scale) && scale > 0) out.scale = Math.max(0.25, Math.min(32, scale));
    out.gloss = number(raw.gloss, 0, 1, 0);
    out.reflect = number(raw.reflect, 0, 1, 0.5);
    out.normalStrength = number(raw.normalStrength, 0, 3, 1);
    return out;
};

/** Whether img/materials holds `<name>.json`, by disk or a web build's file index. */
Reactor3D.materialSettingsExist = function(name) {
    if (!name || typeof Utils === "undefined" || this.tileMaterial(name)) return false;
    const file = "img/materials/" + name + ".json";
    try {
        if (Utils.isNwjs && Utils.isNwjs() && typeof require === "function") {
            const fs = require("fs"), path = require("path");
            return fs.existsSync(path.join(path.dirname(process.mainModule.filename), file)) || !!Utils.correctFileCase(file);
        }
        if (Utils.loadWebFileIndex) Utils.loadWebFileIndex();
        return !!Utils._webFileIndex && Utils._webFileIndex.has(file.toLowerCase());
    } catch (error) {
        return false;
    }
};

/** The game's reading of `<name>.json`: at once off disk, in a browser when it arrives; null when there is none. */
Reactor3D.readMaterialSettings = function(name, done) {
    if (!this.materialSettingsExist(name)) { done(null); return; }
    const file = "img/materials/" + name + ".json";
    try {
        if (Utils.isNwjs && Utils.isNwjs() && typeof require === "function") {
            const fs = require("fs"), path = require("path");
            const base = path.dirname(process.mainModule.filename);
            const full = fs.existsSync(path.join(base, file)) ? path.join(base, file) : path.join(base, Utils.correctFileCase(file));
            done(JSON.parse(fs.readFileSync(full, "utf8")));
            return;
        }
        fetch(file).then(response => (response.ok ? response.json() : null)).then(done, () => done(null));
    } catch (error) {
        console.warn(`Reactor3D: ${file} could not be read.`, error);
        done(null);
    }
};

/** A texture of no relief and no roughness: what a detail map shows until its own arrives. */
Reactor3D.neutralDetailTexture = function() {
    if (!this._neutralDetail) {
        this._neutralDetail = new THREE.DataTexture(new Uint8Array([128, 128, 255, 0]), 1, 1, THREE.RGBAFormat);
        this._neutralDetail.needsUpdate = true;
    }
    return this._neutralDetail;
};

/**
 * One texture of a normal map (rgb) and a roughness map (a, from its red), either
 * of which may be missing, at most `maxSize` on a side. Rows are stored bottom up,
 * so it lines up with the material's own image (three flips that one on upload).
 */
Reactor3D.packMaterialDetail = function(normal, rough, maxSize) {
    // One texture for the same pictures at the same size, whichever scene asks: every neighboring map's world
    // packed its cliff's maps again, 7 ms of a 20 ms frame as the party rode toward a border (2026-11-07).
    const cacheKey = normal || rough;
    if (cacheKey && typeof cacheKey === "object") {
        const cache = this._packedDetails || (this._packedDetails = new WeakMap());
        let bySize = cache.get(cacheKey);
        if (!bySize) cache.set(cacheKey, bySize = new Map());
        const key = (maxSize || 1024) + "|" + (normal && rough ? this._detailId(rough) : "");
        const kept = bySize.get(key);
        if (kept && kept.image) return kept;
        const made = this._packMaterialDetail(normal, rough, maxSize);
        if (made) { made.userData = made.userData || {}; made.userData.rrSharedDetail = true; bySize.set(key, made); }
        return made;
    }
    return this._packMaterialDetail(normal, rough, maxSize);
};
Reactor3D._detailId = function(object) {
    const ids = this._detailIds || (this._detailIds = new WeakMap());
    if (!ids.has(object)) { this._detailSerial = (this._detailSerial || 0) + 1; ids.set(object, this._detailSerial); }
    return ids.get(object);
};
Reactor3D._packMaterialDetail = function(normal, rough, maxSize) {
    const source = normal || rough;
    if (!source || typeof document === "undefined" || !document) return null;
    const width = source.naturalWidth || source.width, height = source.naturalHeight || source.height;
    if (!(width > 0) || !(height > 0)) return null;
    const fit = Math.min(1, (maxSize || 1024) / Math.max(width, height));
    const w = Math.max(1, Math.round(width * fit)), h = Math.max(1, Math.round(height * fit));
    const reuseCanvas = typeof window !== "undefined" && typeof HTMLCanvasElement !== "undefined";
    const canvas = reuseCanvas ? (this._packDetailCanvas || (this._packDetailCanvas = document.createElement("canvas"))) : document.createElement("canvas");
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const canFlip = !!(typeof context.save === "function" && typeof context.translate === "function" && typeof context.scale === "function" && typeof context.restore === "function");
    // Flip bottom-up on the 2D canvas when supported so getImageData rows already match Three.js DataTexture row order.
    const read = image => {
        const src = (image && image.__rrBitmap) || image;
        context.clearRect(0, 0, w, h);
        if (canFlip) {
            context.save();
            context.translate(0, h);
            context.scale(1, -1);
            context.drawImage(src, 0, 0, w, h);
            context.restore();
        } else {
            context.drawImage(src, 0, 0, w, h);
        }
        return context.getImageData(0, 0, w, h).data;
    };
    const n = normal ? read(normal) : null, r = rough ? read(rough) : null;
    const len = w * h * 4;
    const data = new Uint8Array(len);
    if (canFlip) {
        if (n && r) {
            data.set(n);
            for (let i = 0; i < len; i += 4) data[i + 3] = r[i];
        } else if (n) {
            data.set(n);
            for (let i = 3; i < len; i += 4) data[i] = 0;
        } else {
            for (let i = 0; i < len; i += 4) {
                data[i] = 128; data[i + 1] = 128; data[i + 2] = 255; data[i + 3] = r ? r[i] : 0;
            }
        }
    } else {
        for (let y = 0; y < h; y++) {
            const from = (h - 1 - y) * w * 4, to = y * w * 4;
            for (let x = 0; x < w * 4; x += 4) {
                data[to + x] = n ? n[from + x] : 128;
                data[to + x + 1] = n ? n[from + x + 1] : 128;
                data[to + x + 2] = n ? n[from + x + 2] : 255;
                data[to + x + 3] = r ? r[from + x] : 0;
            }
        }
    }
    const texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    return texture;
};

/**
 * A material's detail, made once per scene: its packed maps (`map`, neutral until
 * they arrive), `params` (normal strength, gloss, reflect, 1 once the maps are in),
 * and the repeat of a box piece (`uvScale`) and of a rock (`triScale`) from its
 * settings. Null when the material has no companions. The game asks the disk
 * which companions exist (an image that is not there would stop it); the editor's
 * loader answers null for one it has not got.
 */
Reactor3D.MapScene.prototype.materialDetail = function(name, load) {
    if (!Reactor3D.MATERIAL_DETAIL || !name || name === Reactor3D.ROCK_GROUND || Reactor3D.isMaterialCompanion(name) || Reactor3D.tileMaterial(name) || typeof THREE === "undefined") return null;
    if (!this._materialDetails) this._materialDetails = new Map();
    if (this._materialDetails.has(name)) return this._materialDetails.get(name);
    const probe = this._materialProbe;
    const companion = suffix => {
        if (probe && !probe(name + suffix)) return null;
        try { return typeof load === "function" ? load(name + suffix) || null : null; } catch (error) { return null; }
    };
    const normal = companion(Reactor3D.MATERIAL_NORMAL), rough = companion(Reactor3D.MATERIAL_ROUGH);
    const own = this._materialSettingsLoad;
    const settings = own ? own(name) : null;
    const pending = !own && Reactor3D.materialSettingsExist(name);
    if (!normal && !rough && !settings && !pending) { this._materialDetails.set(name, null); return null; }
    const detail = {
        name,
        maps: !!(normal || rough),
        map: { value: Reactor3D.neutralDetailTexture() },
        params: { value: new THREE.Vector4(1, 0, 0.5, 0) },
        uvScale: { value: 1 },
        triScale: { value: 1 / Reactor3D.ROCK_UV },
        settings: null
    };
    const apply = raw => {
        const s = detail.settings = Reactor3D.normalizeMaterialSettings(raw);
        detail.params.value.x = s.normalStrength;
        detail.params.value.y = s.gloss;
        detail.params.value.z = s.reflect;
        detail.uvScale.value = s.scale ? 1 / s.scale : 1;
        detail.triScale.value = 1 / (s.scale || Reactor3D.ROCK_UV);
        if (this._layeredPieces) this._layeredPieces.paramsDirty = true;
    };
    apply(settings);
    const build = this._build;
    if (pending) Reactor3D.readMaterialSettings(name, raw => { if (raw && this._build === build) apply(raw); });
    if (detail.maps) {
        const bitmaps = [normal, rough].filter(Boolean);
        const imageOf = bitmap => (bitmap ? bitmap.image || bitmap.canvas || null : null);
        let detailPacked = false;
        const runPack = () => {
            if (detailPacked || this._build !== build || !bitmaps.every(b => !(b.isReady && !b.isReady()) && imageOf(b))) return;
            detailPacked = true;
            let texture = null;
            try {
                texture = Reactor3D.packMaterialDetail(imageOf(normal), imageOf(rough), Reactor3D.MATERIAL_DETAIL_SIZE[Reactor3D.isWeakGpu() ? "weak" : "full"]);
            } catch (error) {
                console.warn(`Reactor3D: the maps of material "${name}" could not be read.`, error);
            }
            if (!texture) return;
            // (Shared between scenes, it is not this scene's to dispose of.)
            if (!(texture.userData && texture.userData.rrSharedDetail)) this._textures.push(texture);
            detail.map.value = texture;
            detail._hasTexture = true;
            const on = !Reactor3D.Quality || !Reactor3D.Quality.detailMaps || Reactor3D.Quality.detailMaps();
            detail.params.value.w = on ? 1 : 0;
            if (!Reactor3D._activeDetails) Reactor3D._activeDetails = new Set();
            Reactor3D._activeDetails.add(detail);
            if (this._layeredPieces) { this._layeredPieces.detailDirty = true; if (this._drawBatches) this._drawBatches.tick = -1; }
        };
        const pack = () => {
            if (detailPacked || this._build !== build || !bitmaps.every(b => !(b.isReady && !b.isReady()) && imageOf(b))) return;
            const nowP = typeof performance !== "undefined" ? performance.now() : Date.now();
            const unseenP = !!(Reactor3D.ShaderWarmup && Reactor3D.ShaderWarmup.unseenUntil > nowP);
            if (!unseenP && typeof requestAnimationFrame === "function") {
                const q = Reactor3D._groundPackQueue || (Reactor3D._groundPackQueue = []);
                q.push(runPack);
                if (q.length === 1) {
                    const pumpDet = () => {
                        const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
                        const FB = Reactor3D.FrameBudget;
                        if (FB && !FB.canRun("groundPack", 0.5)) { if (q.length) requestAnimationFrame(pumpDet); return; }
                        const task = q.shift();
                        if (task) task();
                        if (FB) FB.spend("groundPack", (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0);
                        if (q.length) requestAnimationFrame(pumpDet);
                    };
                    requestAnimationFrame(pumpDet);
                }
            } else {
                runPack();
            }
        };
        for (const bitmap of bitmaps) if (bitmap.isReady && !bitmap.isReady() && typeof bitmap.addLoadListener === "function") bitmap.addLoadListener(pack);
        pack();
    }
    this._materialDetails.set(name, detail);
    return detail;
};

/**
 * The detail stage's functions: a projection's normal-map texel laid onto the
 * surface (a whiteout blend; axis 0 lays the image by z and y, 1 by x and z, 2
 * by x and y, as the pieces' own mapping does), and the colour it gives: relief
 * against the key light, as the light on the bumps against the light on the
 * face, then where the surface is smooth a highlight and a glancing sheen of the
 * sky's colour. Before the light: the light multiplies all of it.
 */
Reactor3D.DETAIL_FUNCTIONS_GLSL = [
    "#ifndef RR_DETAIL_FUNCTIONS",
    "#define RR_DETAIL_FUNCTIONS",
    "vec3 rrDetailAxis(vec4 c, vec3 n, int axis, float strength) {",
    "\tvec3 t = c.xyz * 2.0 - 1.0;",
    "\tt.xy *= strength;",
    "\tif (axis == 0) { vec3 b = vec3(t.xy + n.zy, abs(t.z) * n.x); return b.zyx; }",
    "\tif (axis == 1) { vec3 b = vec3(t.xy + n.xz, abs(t.z) * n.y); return b.xzy; }",
    "\treturn vec3(t.xy + n.xy, abs(t.z) * n.z);",
    "}",
    "vec3 rrDetailShade(vec3 col, vec3 ng, vec3 nd, float rough, vec3 p, vec4 params) {",
    "\tvec3 v = normalize(cameraPosition - p);",
    "\tvec3 l = rrKeyLight.w > 0.5 ? normalize(rrKeyLight.xyz - p) : normalize(rrKeyLight.xyz);",
    "\tfloat lg = max(dot(ng, l), 0.0), ln = max(dot(nd, l), 0.0);",
    "\tcol *= (0.45 + 0.55 * ln) / (0.45 + 0.55 * lg);",
    "\tfloat smoothness = params.y * (1.0 - rough);",
    "\tif (smoothness > 0.002) {",
    "\t\tvec3 h = normalize(l + v);",
    "\t\tfloat spec = pow(max(dot(nd, h), 0.0), mix(8.0, 64.0, smoothness)) * ln;",
    "\t\tfloat fres = 0.04 + 0.96 * pow(1.0 - max(dot(nd, v), 0.0), 5.0);",
    "\t\tvec3 sky = rrAmbient / max(max(rrAmbient.r, max(rrAmbient.g, rrAmbient.b)), 0.001);",
    "\t\tcol = mix(col, sky * 0.75, clamp(fres * params.z * smoothness, 0.0, 0.6));",
    "\t\tcol += vec3(spec * smoothness * 0.4);",
    "\t}",
    "\treturn col;",
    "}",
    // Three projections by world position (`p` already scaled to repeats, `dx` and `dy` its screen
    // derivatives, taken where every pixel runs), blended by `w`; roughness in `rough`.
    "vec3 rrDetailTriplanar(sampler2D m, vec3 p, vec3 dx, vec3 dy, vec3 n, vec3 w, float strength, out float rough) {",
    "\tvec3 sum = vec3(0.0);",
    "\tfloat r = 0.0, total = 0.0;",
    "\tif (w.x > 0.02) { vec4 c = textureGrad(m, p.zy, dx.zy, dy.zy); sum += rrDetailAxis(c, n, 0, strength) * w.x; r += c.a * w.x; total += w.x; }",
    "\tif (w.y > 0.02) { vec4 c = textureGrad(m, p.xz, dx.xz, dy.xz); sum += rrDetailAxis(c, n, 1, strength) * w.y; r += c.a * w.y; total += w.y; }",
    "\tif (w.z > 0.02) { vec4 c = textureGrad(m, p.xy, dx.xy, dy.xy); sum += rrDetailAxis(c, n, 2, strength) * w.z; r += c.a * w.z; total += w.z; }",
    "\trough = r / max(total, 1e-4);",
    "\treturn normalize(sum);",
    "}",
    "#endif"
].join("\n");

/**
 * A lit material's detail (the material's `userData.rrDetail`, from
 * materialDetail): a box piece's repeat from its settings, a rock's through its
 * triplanar scale, and, when it has maps, the relief and sheen after its colour
 * is set (before the light, so a material the light is worked out apart from —
 * HalfLight — keeps it).
 */
/** Sync painted ground detail maps with Quality.detailMaps() on weak GPUs. */
Reactor3D.GROUND_DETAIL_SYNC = true;

Reactor3D.syncMaterialDetails = function() {
    const on = !this.Quality || !this.Quality.detailMaps || this.Quality.detailMaps();
    if (this._detailsLastOn === on) return;
    this._detailsLastOn = on;
    const list = this._activeDetails;
    if (list && list.size) {
        for (const detail of list) {
            if (detail && detail.params && detail.params.value) detail.params.value.w = (on && detail._hasTexture) ? 1 : 0;
        }
    }
    if (this._groundDetailOn) this._groundDetailOn.value = (on || !this.GROUND_DETAIL_SYNC) ? 1 : 0;
    if (this.LayeredPieces && this.LayeredPieces.syncDetail) this.LayeredPieces.syncDetail(on);
};

Reactor3D.injectMaterialDetail = function(material, shader) {
    const detail = material && material.userData && material.userData.rrDetail;
    if (!detail || shader.fragmentShader.indexOf("uniform vec4 rrDetailParams;") >= 0) return;
    const triplanar = !!material.__reactorTriplanar;
    if (triplanar) shader.uniforms.rrTriScale = detail.triScale;
    else if (material.userData.rrDetailUv !== false) {
        shader.uniforms.rrUvScale = detail.uvScale;
        shader.vertexShader = "uniform float rrUvScale;\n" + shader.vertexShader.replace("#include <uv_vertex>", "#include <uv_vertex>\n#ifdef USE_MAP\n\tvMapUv *= rrUvScale;\n#endif");
    }
    if (!detail.maps) return;
    shader.uniforms.rrDetailMap = detail.map;
    shader.uniforms.rrDetailParams = detail.params;
    const body = triplanar ? [
        "if (rrDetailParams.w > 0.5) {",
        "\tvec3 rrDNg = normalize(vRRTriNormal);",
        "\tif (dot(rrDNg, cameraPosition - vRRTriPos) < 0.0) rrDNg = -rrDNg;",
        "\tvec3 rrDW = pow(abs(rrDNg), vec3(4.0));",
        "\trrDW /= max(rrDW.x + rrDW.y + rrDW.z, 1e-4);",
        "\tfloat rrDR;",
        "\tvec3 rrDP = vRRTriPos * rrTriScale;",
        "\tvec3 rrDN = rrDetailTriplanar(rrDetailMap, rrDP, dFdx(rrDP), dFdy(rrDP), rrDNg, rrDW, rrDetailParams.x, rrDR);",
        "\tdiffuseColor.rgb = rrDetailShade(diffuseColor.rgb, rrDNg, rrDN, rrDR, vRRTriPos, rrDetailParams);",
        "}"
    ] : [
        "#ifdef USE_MAP",
        "if (rrDetailParams.w > 0.5) {",
        // The face's own facing (a box face is flat): which way its image was laid.
        "\tvec3 rrDNg = normalize(cross(dFdx(vRRWorldPos), dFdy(vRRWorldPos)));",
        "\tif (dot(rrDNg, cameraPosition - vRRWorldPos) < 0.0) rrDNg = -rrDNg;",
        "\tvec4 rrDC = texture2D(rrDetailMap, vMapUv);",
        "\tvec3 rrDA = abs(rrDNg);",
        "\tint rrDAxis = rrDA.y >= rrDA.x && rrDA.y >= rrDA.z ? 1 : rrDA.x >= rrDA.z ? 0 : 2;",
        "\tvec3 rrDN = normalize(rrDetailAxis(rrDC, rrDNg, rrDAxis, rrDetailParams.x));",
        "\tdiffuseColor.rgb = rrDetailShade(diffuseColor.rgb, rrDNg, rrDN, rrDC.a, vRRWorldPos, rrDetailParams);",
        "}",
        "#endif"
    ];
    // After three's common chunk, which follows the light's declarations (rrKeyLight, rrAmbient) that the functions read.
    shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform sampler2D rrDetailMap;\nuniform vec4 rrDetailParams;\n" + Reactor3D.DETAIL_FUNCTIONS_GLSL)
        .replace("#include <color_fragment>", "#include <color_fragment>\n" + body.join("\n"));
};

/** A detail's part in a program's key: whether it scales, has maps, and how it is laid. */
Reactor3D.detailProgramKey = function(material) {
    const detail = material && material.userData && material.userData.rrDetail;
    if (!detail) return "";
    return "|detail" + (detail.maps ? "m" : "") + (material.__reactorTriplanar ? "t" : material.userData.rrDetailUv === false ? "c" : "b");
};

/**
 * Pieces are laid in chunks: one mesh per material per PIECE_CHUNK-cell
 * square of the map. A chunk off screen is culled whole, and an edit
 * relays only the chunks it touches — on a ten-thousand-piece map that is
 * a few milliseconds instead of fifty.
 */
Reactor3D.PIECE_CHUNK = 16;

Reactor3D.pieceChunkKey = function(x, y) {
    return Math.floor(x / this.PIECE_CHUNK) * 65536 + Math.floor(y / this.PIECE_CHUNK);
};

/** A piece's surface: its own, else its finish's, else none. */
Reactor3D.pieceSurface = function(piece) {
    return (piece && (piece.surface || (piece.finish && this.PIECE_FINISHES[piece.finish]))) || null;
};

/** A surface as a key: pieces shining alike share a draw. */
Reactor3D.surfaceKey = function(surface) {
    return surface ? [surface.reflect, surface.gloss, surface.metal, surface.texture || 0, surface.tint || "#ffffff"].join(",") : "";
};

/**
 * One material's material object (in a surface, when it has one), shared by every chunk that
 * wears it. `both` draws both faces: a rock's mesh can fold a face over at a crease.
 */
Reactor3D.MapScene.prototype.pieceMaterial = function(name, load, surface, both) {
    if (!this._pieceMaterials) this._pieceMaterials = new Map();
    if (typeof surface === "string") surface = Reactor3D.PIECE_FINISHES[surface] || null;
    const shine = Reactor3D.surfaceKey(surface);
    const key = (shine ? name + "\u0001" + shine : name) + (both ? "\u0002" + both : "");
    let material = this._pieceMaterials.get(key);
    if (material) return material;
    const look = Reactor3D.materialLook(name);
    const texture = look.glass ? null : this.materialTexture(name, load);
    material = new THREE.MeshBasicMaterial({
        map: texture || null,
        color: texture ? 0xffffff : look.glass ? 0xbfe6ff : look.glow ? Reactor3D.glowColour(name) : 0x9a9a9a,
        vertexColors: true,
        side: look.glass || (both && both !== "solid") ? THREE.DoubleSide : THREE.FrontSide,
        transparent: look.glass,
        opacity: look.glass ? 0.32 : 1,
        depthWrite: !look.glass
    });
    // Glass in one draw, both faces: three draws a see-through two-sided material twice, marking it
    // changed between the two, so every pane looked its program up again twice a draw in every pass.
    if (look.glass) material.forceSinglePass = true;
    material.__reactorShaded = true;
    material.__reactorPieces = true;
    // A rock's faces (and its caps): many small facets, lit by the sun whichever way each turns (no RR_SUN_FACING).
    if (both === "rock" || both === "both" || both === "solid") material.__reactorRock = true;
    material.__reactorSelfLit = look.glow;
    // Its normal and roughness maps and settings, when it has any; a rock's cap keeps its own repeat.
    const detail = texture && !look.glow ? this.materialDetail(name, load) : null;
    if (detail) { material.userData.rrDetail = detail; material.userData.rrDetailUv = both !== "both"; }
    if (both === "rock" || both === "solid") Reactor3D.triplanarMaterial(material, Reactor3D.ROCK_UV);
    Reactor3D.litMaterial(material);
    if (surface && Reactor3D.setMaterialShine) Reactor3D.setMaterialShine(material, surface);
    this._materials.push(material);
    this._pieceMaterials.set(key, material);
    return material;
};

/**
 * Caps over the cut: a top laid over every wall-high piece the cut plane
 * passes through inside `box` (x0, z0, x1, z1 in world tiles), so the
 * storey the player stands in reads as though it had no floor above it.
 * One mesh per material in the pieces group, wearing the piece material
 * (its top mapping: the image by world x and z); made again when the cut
 * changes and dropped when it ends. A doorway's header sits under the
 * plane, so a doorway gets none and stays an opening.
 */
Reactor3D.MapScene.prototype.updateCutCaps = function(mapData, cutTop, box) {
    for (const mesh of this._cutCaps || []) { if (mesh.parent) mesh.parent.remove(mesh); mesh.geometry.dispose(); }
    this._cutCaps = [];
    if (!mapData || !Number.isFinite(cutTop) || cutTop >= 1e8 || !box || !this._scene) return;
    const index = Reactor3D.pieceIndex(mapData);
    if (!index) return;
    const byMaterial = new Map();
    for (const piece of index.list) {
        if (!Reactor3D.CAPPED_KINDS.includes(piece.kind) || Reactor3D.unseenPiece(piece)) continue;
        if (piece.x + 1 < box[0] || piece.x > box[2] || piece.y + 1 < box[1] || piece.y > box[3]) continue;
        const base = Reactor3D.pieceBaseAt(mapData, piece.x, piece.y) + piece.z;
        if (!(base < cutTop - 1e-6 && base + Reactor3D.pieceHeight(piece.kind, piece) > cutTop + 1e-6)) continue;
        let list = byMaterial.get(piece.material);
        if (!list) byMaterial.set(piece.material, list = []);
        list.push(piece);
    }
    const group = this.piecesGroup();
    // A hair under the plane, so the cut itself never takes the cap.
    const y = cutTop - 0.01;
    for (const [name, list] of byMaterial) {
        const positions = [], uvs = [], colors = [];
        for (const piece of list) {
            const x0 = piece.x, x1 = piece.x + 1, z0 = piece.y, z1 = piece.y + 1;
            for (const [x, z] of [[x0, z0], [x0, z1], [x1, z1], [x0, z0], [x1, z1], [x1, z0]]) { positions.push(x, y, z); uvs.push(x, z); colors.push(1, 1, 1); }
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3));
        geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvs), 2));
        geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(colors), 3));
        geometry.computeVertexNormals();
        geometry.computeBoundingSphere();
        const mesh = new THREE.Mesh(geometry, this.pieceMaterial(name, null));
        mesh.userData.pieceCap = true;
        mesh.renderOrder = -5;
        group.add(mesh);
        mesh.updateMatrix();
        mesh.matrixAutoUpdate = false;
        this._cutCaps.push(mesh);
    }
};
/** The kinds a cap is laid over: full-cell pieces a storey tall or stacked to one. */
Reactor3D.CAPPED_KINDS = ["wall", "block", "window", "glass"];

/** The see-through twin of a piece material: what the sight corridor holds is drawn with this, at a third. */
Reactor3D.MapScene.prototype.pieceGhostMaterial = function(name, load) {
    if (!this._pieceGhostMaterials) this._pieceGhostMaterials = new Map();
    let material = this._pieceGhostMaterials.get(name);
    if (material) return material;
    const look = Reactor3D.materialLook(name);
    const texture = look.glass ? null : this.materialTexture(name, load);
    material = new THREE.MeshBasicMaterial({
        map: texture || null,
        color: texture ? 0xffffff : look.glass ? 0xbfe6ff : look.glow ? Reactor3D.glowColour(name) : 0x9a9a9a,
        vertexColors: true, side: THREE.FrontSide, transparent: true, opacity: Reactor3D.GHOST_OPACITY, depthWrite: false
    });
    material.__reactorShaded = true;
    material.__reactorPieces = true;
    material.__reactorGhost = true;
    material.__reactorSelfLit = look.glow;
    // Laid at the wall's own repeat, so the wall seen through keeps its stones where they were.
    const detail = texture && !look.glow ? this.materialDetail(name, load) : null;
    if (detail) material.userData.rrDetail = detail;
    Reactor3D.litMaterial(material);
    this._materials.push(material);
    this._pieceGhostMaterials.set(name, material);
    return material;
};
/** How much of a wall in the way is still seen. */
Reactor3D.GHOST_OPACITY = 0.35;

/** Lay the pieces of the chunks named in `keys` (every chunk when null). */
Reactor3D.MapScene.prototype.layPieceChunks = function(mapData, load, keys) {
    const { byChunk, rocks } = Reactor3D.pieceChunkLists(mapData, keys ? new Set(keys) : null);
    for (const [key, byMaterial] of byChunk) this.layPieceChunk(key, byMaterial, mapData, load);
    if (rocks.length) this.layRockChunks(mapData, load, rocks, keys ? new Set(keys) : null);
};

/**
 * The pieces of the chunks in `wanted` (all when null) by chunk and, in each, by material and surface
 * (a mirror wall is its own draw), in the order they are laid; the rocks apart, which are meshed by the
 * rock field. Door casings and window frames are laid with the pieces, in their own materials
 * (reactor_3d_doors.js).
 */
Reactor3D.pieceChunkLists = function(mapData, wanted) {
    const trims = this.pieceTrims ? this.pieceTrims(mapData) : [];
    const pieces = trims.length ? this.piecesOf(mapData).concat(trims) : this.piecesOf(mapData);
    const byChunk = new Map();
    const rocks = [];
    for (const piece of pieces) {
        if (this.unseenPiece(piece)) continue;
        if (piece.kind === "rock") { rocks.push(piece); continue; }
        const key = this.pieceChunkKey(piece.x, piece.y);
        if (wanted && !wanted.has(key)) continue;
        let byMaterial = byChunk.get(key);
        if (!byMaterial) byChunk.set(key, byMaterial = new Map());
        const shine = this.surfaceKey(this.pieceSurface(piece));
        const look = shine ? piece.material + "\u0001" + shine : piece.material;
        let list = byMaterial.get(look);
        if (!list) byMaterial.set(look, list = []);
        list.push(piece);
    }
    return { byChunk, rocks };
};

/** One chunk's pieces other than rocks: a mesh per material and surface. */
Reactor3D.MapScene.prototype.layPieceChunk = function(key, byMaterial, mapData, load) {
    for (const list of byMaterial.values()) this.addPieceChunkMesh(key, list[0].material, Reactor3D.pieceSurface(list[0]), Reactor3D.pieceGeometry(list, mapData, true), load);
};

/** Shared chunk boundaries and signatures for synchronous and worker builds. */
Reactor3D.rockChunkPlan = function(mapData, rocks, wanted) {
    const frames = rocks.map(piece => Reactor3D.rockFrame(piece, Reactor3D.pieceBaseAt(mapData, piece.x, piece.y)));
    if (Reactor3D.hasGround(mapData)) for (const frame of frames) Reactor3D.rockGroundCap(mapData, frame);
    const size = Reactor3D.PIECE_CHUNK;
    const keys = new Set();
    for (const f of frames) {
        for (let cy = Math.floor(Math.max(0, f.min[2]) / size); cy <= Math.floor(Math.max(0, f.max[2]) / size); cy++) {
            for (let cx = Math.floor(Math.max(0, f.min[0]) / size); cx <= Math.floor(Math.max(0, f.max[0]) / size); cx++) keys.add(cx * 65536 + cy);
        }
    }
    const signature = f => Reactor3D.rockSignature(f);
    const floor = Reactor3D.rockGroundFloor(mapData);
    const chunks = [];
    for (const key of keys) {
        if (wanted && !wanted.has(key)) continue;
        const cx = Math.floor(key / 65536), cy = key % 65536;
        const box = { x0: cx * size, z0: cy * size, x1: cx * size + size, z1: cy * size + size };
        const pad = Math.max(1, Math.ceil((Reactor3D.rockMeshStep ? Reactor3D.rockMeshStep() : Reactor3D.ROCK_STEP) * 2));
        const reaching = frames.filter(f => f.max[0] >= box.x0 - pad && f.min[0] <= box.x1 + pad && f.max[2] >= box.z0 - pad && f.min[2] <= box.z1 + pad)
            .map(f => f.segs ? Reactor3D.solidRockNear(f, box, pad + 2) : f).filter(f => !f.segs || f.segs.length);
        const sig = reaching.map(signature).sort().join("|") + "|" + Reactor3D.rockGroundSignature(floor, box);
        chunks.push({ key, box, reaching, sig });
    }
    return { chunks, floor };
};

/**
 * The rocks of the chunks in `wanted` (every chunk a rock reaches when
 * null): each chunk meshes the rock field over its own cells, from every
 * rock that reaches it, one mesh per material and per cap. A chunk whose
 * rocks are the same as when it was last meshed (an edit beside it, an
 * undo) takes its arrays again instead of meshing.
 */
Reactor3D.MapScene.prototype.layRockChunks = function(mapData, load, rocks, wanted) {
    const { chunks, floor } = Reactor3D.rockChunkPlan(mapData, rocks, wanted);
    const cache = this._rockChunkCache || (this._rockChunkCache = new Map());
    const pending = this._rockPending || (this._rockPending = new Map());
    // A whole map laid in the game: the chunks round the player now, the rest in the background,
    // nearest first. An edit relays its own chunks at once.
    const pool = !wanted && this._rockWorkers ? Reactor3D.rockWorkerPool() : null;
    const focus = pool ? (this._rockFocus || Reactor3D.rockFocus(mapData)) : null;
    const jobs = [];
    for (const chunk of chunks) {
        const { key, box, reaching, sig } = chunk;
        if (wanted && !wanted.has(key)) continue;
        pending.delete(key);
        // The ground decides which faces are buried, so it is part of what the chunk was meshed from.
        let buckets = cache.get(key);
        if (!buckets || buckets.sig !== sig) {
            const rawDist = focus ? Math.hypot(Math.max(box.x0 - focus.x, 0, focus.x - box.x1), Math.max(box.z0 - focus.z, 0, focus.z - box.z1)) : 0;
            const distance = this._rockStreamAll ? Infinity : rawDist;
            // A neighboring map's rocks are all meshed in the background: the chunks near the party lie by the
            // border it rides toward, and meshing them here was one frame of a quarter second (2026-11-07).
            if (pool && (this._staged || distance > Reactor3D.ROCK_NEAR)) { jobs.push({ key, box, reaching, sig, distance: rawDist }); continue; }
            buckets = Reactor3D.rockChunkBuckets(reaching, box, floor);
            buckets.sig = sig;
            cache.set(key, buckets);
        }
        this.addRockChunk(key, buckets, load);
    }
    if (jobs.length) this.queueRockChunks(pool, jobs, load, floor);
};

/** Chunks this near the player (tiles from its edge) are meshed before the map shows; the rest after. */
Reactor3D.ROCK_NEAR = 24;
/** Background meshing on; the editor also uses these workers to prepare complete maps. */
Reactor3D.ROCK_WORKERS = true;

/** What a rock face is drawn with: its bucket's key, material or cap, and surface. */
Reactor3D.rockLook = function(frame, capped) {
    const piece = frame.piece, cap = capped ? piece.cap : null;
    const surface = cap ? null : this.pieceSurface(piece);
    const shine = this.surfaceKey(surface);
    // Seen from inside only (addRockChunk), so a look of its own beside a rock of the same material.
    if (piece.solid) return { look: "\u0004" + piece.material, name: piece.material, surface: null, cap: false, solid: true };
    return { look: cap ? "\u0003" + cap : shine ? piece.material + "\u0001" + shine : piece.material, name: cap || piece.material, surface, cap: !!cap };
};

/**
 * A rock capped with "ground" on a map with ground types wears the ground painted under its
 * middle: that type's material and tint. Where none is painted it keeps the room's floor.
 */
Reactor3D.rockGroundCap = function(mapData, frame) {
    if (!frame || !frame.piece || frame.piece.cap !== this.ROCK_GROUND) return frame;
    const ground = this.groundAt(mapData, frame.c[0], frame.c[2]);
    if (ground.type < 0) return frame;
    frame.piece = Object.assign({}, frame.piece, { cap: ground.material });
    frame.capTint = ground.tint ? [1, 3, 5].map(i => parseInt(ground.tint.slice(i, i + 2), 16) / 255) : null;
    frame.looks = null;
    // What it was meshed from: the same rock on another ground is meshed again.
    frame.sig = null;
    frame.sig = this.rockSignature(frame) + "|" + ground.material + ground.tint;
    return frame;
};

/** A chunk's rock faces, meshed here: one bucket of arrays per material and cap. */
Reactor3D.rockChunkBuckets = function(reaching, box, floor) {
    const made = new Map();
    const bucketFor = (frame, capped) => {
        const looks = frame.looks || (frame.looks = [this.rockLook(frame, false), this.rockLook(frame, true)]);
        const look = looks[capped ? 1 : 0];
        let bucket = made.get(look.look);
        if (!bucket) made.set(look.look, bucket = { positions: [], uvs: [], colors: [], normals: [], name: look.name, surface: look.surface, cap: look.cap, solid: look.solid });
        return bucket;
    };
    this.rockMesh(reaching, box, bucketFor, floor);
    return [...made.values()].filter(b => b.positions.length).map(b => ({ name: b.name, surface: b.surface, cap: b.cap, solid: b.solid,
        positions: new Float32Array(b.positions), uvs: new Float32Array(b.uvs), colors: new Float32Array(b.colors), normals: new Float32Array(b.normals) }));
};

/** The ground under and round a chunk as a number, so a terrain edit there meshes it again. */
Reactor3D.rockGroundSignature = function(floor, box) {
    if (!floor) return "0";
    let h = 0;
    for (let z = box.z0 - 2; z < box.z1 + 2; z++) for (let x = box.x0 - 2; x < box.x1 + 2; x++) {
        const v = floor(x, z);
        h = (Math.imul(h, 31) + (v === -Infinity ? 7919 : Math.round(v * 100))) | 0;
    }
    return String(h);
};

/** Where the player stands, for which rocks to mesh first; the map's middle without one. */
Reactor3D.rockFocus = function(mapData) {
    const player = typeof $gamePlayer !== "undefined" ? $gamePlayer : null;
    if (player && Number.isFinite(player._realX) && Number.isFinite(player._realY)) return { x: player._realX + 0.5, z: player._realY + 0.5 };
    return { x: (mapData && mapData.width || 0) / 2, z: (mapData && mapData.height || 0) / 2 };
};

/** Lay a chunk's meshed rock faces into the scene. */
Reactor3D.MapScene.prototype.addRockChunk = function(key, buckets, load) {
    for (const bucket of buckets) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(bucket.positions, 3));
        geometry.setAttribute("uv", new THREE.BufferAttribute(bucket.uvs, 2));
        geometry.setAttribute("color", new THREE.BufferAttribute(bucket.colors, 3));
        // The field's own slope, smooth across faces: what the rock's image is blended by.
        geometry.setAttribute("normal", new THREE.BufferAttribute(bucket.normals, 3));
        geometry.computeBoundingSphere();
        const ground = bucket.cap && bucket.name === Reactor3D.ROCK_GROUND;
        this.addPieceChunkMesh(key, ground ? Reactor3D.ROCK_GROUND : bucket.name, bucket.surface, geometry, ground ? this.groundLoader() : load, bucket.cap ? "both" : bucket.solid ? "solid" : "rock").userData.rocks = true;
    }
};

/** The common worker payload and material lookup, also used by editor preloading. */
Reactor3D.rockChunkJob = function(job, floor) {
    const looks = new Map();
    const frames = job.reaching.map(f => {
        const pair = f.looks || (f.looks = [Reactor3D.rockLook(f, false), Reactor3D.rockLook(f, true)]);
        for (const look of pair) looks.set(look.look, look);
        return { piece: { cap: f.piece.cap || "" }, c: f.c, axes: f.axes, half: f.half, round: f.round, rough: f.rough, amp: f.amp, tint: f.tint, capTint: f.capTint || null, warp: f.warp, top: f.top, segs: f.segs, min: f.min, max: f.max, lookKeys: [pair[0].look, pair[1].look] };
    });
    // The ground the faces are judged against, over the chunk and two tiles round it.
    const g = { x0: job.box.x0 - 2, z0: job.box.z0 - 2, w: job.box.x1 - job.box.x0 + 4, h: job.box.z1 - job.box.z0 + 4, values: null };
    g.values = new Float64Array(g.w * g.h);
    for (let z = 0; z < g.h; z++) for (let x = 0; x < g.w; x++) g.values[z * g.w + x] = floor ? floor(g.x0 + x, g.z0 + z) : -Infinity;
    return { payload: { frames, box: job.box, ground: g }, unpack: data => {
        // A worker's buckets name their look; one meshed here already carries it.
        const buckets = (data.buckets || []).map(b => {
            const look = b.look ? looks.get(b.look) : b;
            return { name: look.name, surface: look.surface, cap: look.cap, solid: look.solid, positions: b.positions, uvs: b.uvs, colors: b.colors, normals: b.normals };
        });
        buckets.sig = job.sig;
        return buckets;
    } };
};

/** Prepare reusable arrays off the main thread, before a host constructs the scene. */
Reactor3D.prepareRockChunks = async function(mapData, cache = new Map()) {
    const { chunks, floor } = this.rockChunkPlan(mapData, this.piecesOf(mapData).filter(piece => piece.kind === "rock"));
    const pending = cache._pending || (cache._pending = new Map());
    // Deleted/moved rocks must not leave arrays in a map's retained cache forever.
    const keys = new Set(chunks.map(chunk => chunk.key));
    for (const key of cache.keys()) if (!keys.has(key)) cache.delete(key);
    for (const key of pending.keys()) if (!keys.has(key)) pending.delete(key);
    const pool = chunks.some(chunk => cache.get(chunk.key)?.sig !== chunk.sig) ? this.rockWorkerPool() : null;
    await Promise.all(chunks.map(job => {
        const previous = pending.get(job.key);
        if (cache.get(job.key)?.sig === job.sig) {
            if (previous && previous.sig !== job.sig) pending.delete(job.key);
            return;
        }
        if (previous?.sig === job.sig) return previous.promise;
        pending.delete(job.key);
        if (!pool) {
            const buckets = this.rockChunkBuckets(job.reaching, job.box, floor);
            buckets.sig = job.sig;
            cache.set(job.key, buckets);
            return;
        }
        const { payload, unpack } = this.rockChunkJob(job, floor);
        const task = { sig: job.sig };
        pending.set(job.key, task);
        task.promise = new Promise((resolve, reject) => pool.submit(payload, data => {
            try {
                // An edit or a later preload may already want a different chunk.
                if (pending.get(job.key) === task) cache.set(job.key, unpack(data));
                resolve();
            } catch (error) { reject(error); }
        }, () => this.rockChunkBuckets(job.reaching, job.box, floor), reject)).finally(() => {
            if (pending.get(job.key) === task) pending.delete(job.key);
        });
        return task.promise;
    }));
    return cache;
};

/** Lay worker results only into the build and chunk that still want them. */
Reactor3D.MapScene.prototype.queueRockChunks = function(pool, jobs, load, floor) {
    const generation = this._rockGeneration;
    jobs.sort((a, b) => a.distance - b.distance);
    for (const job of jobs) {
        const { payload, unpack } = Reactor3D.rockChunkJob(job, floor);
        this._rockPending.set(job.key, job.sig);
        pool.submit(payload, data => {
            if (!this._scene || this._rockGeneration !== generation || this._rockPending.get(job.key) !== job.sig) return;
            this._rockPending.delete(job.key);
            const buckets = unpack(data);
            this._rockChunkCache.set(job.key, buckets);
            this.addRockChunk(job.key, buckets, load);
            if (this._onRockChunkReady) this._onRockChunkReady(this._rockPending.size);
            // The static shadow rows take the new rock once the arrivals settle, not once per chunk.
            clearTimeout(this._rockShadowTimer);
            this._rockShadowTimer = setTimeout(() => { if (Reactor3D.Shadows && Reactor3D.Shadows.invalidate) Reactor3D.Shadows.invalidate(); }, 150);
        }, () => Reactor3D.rockChunkBuckets(job.reaching, job.box, floor));
    }
};

/** The worker's whole program: the field, the mesher and the column measure, as written above, and its message loop. */
Reactor3D.rockWorkerSource = function() {
    const kernel = fn => "const " + fn.name + " = " + fn.toString() + ";";
    const R = {};
    for (const name of ["ROCK_STEP", "ROCK_BLEND", "ROCK_WARP", "ROCK_UV", "ROCK_CAP_UV", "ROCK_GROUND"]) R[name] = this[name];
    R.ROCK_MESH_STEP = this.rockMeshStep ? this.rockMeshStep() : this.ROCK_STEP;
    return [
        "'use strict';",
        kernel(rockHash), kernel(rockOctave), kernel(rockBoxDistance),
        "const R = " + JSON.stringify(R) + ";",
        "R.rockMeshStep = function() { return R.ROCK_MESH_STEP; };",
        "R.rockNoise = " + this.rockNoise.toString() + ";",
        "R.rockField = " + this.rockField.toString() + ";",
        "R.rockPiecesField = " + this.rockPiecesField.toString() + ";",
        "R.solidRockField = " + this.solidRockField.toString() + ";",
        "R.rockMesh = " + this.rockMesh.toString() + ";",
        "R.rockChunkColumns = " + this.rockChunkColumns.toString() + ";",
        "self.onmessage = function(event) {",
        "    if (event.data.kind === 'columns') { const job = event.data; self.postMessage({ id: job.id, columns: R.rockChunkColumns(job.frames, job.box, job.W, job.H) }); return; }",
        "    const job = event.data, made = new Map();",
        "    const bucketFor = (frame, capped) => { const look = frame.lookKeys[capped ? 1 : 0]; let b = made.get(look); if (!b) made.set(look, b = { look, positions: [], uvs: [], colors: [], normals: [] }); return b; };",
        "    const g = job.ground;",
        "    const floor = (x, z) => { const ix = x - g.x0, iz = z - g.z0; return ix >= 0 && iz >= 0 && ix < g.w && iz < g.h ? g.values[iz * g.w + ix] : -Infinity; };",
        "    R.rockMesh(job.frames, job.box, bucketFor, floor);",
        "    const buckets = [], transfer = [];",
        "    for (const b of made.values()) {",
        "        if (!b.positions.length) continue;",
        "        const out = { look: b.look, positions: new Float32Array(b.positions), uvs: new Float32Array(b.uvs), colors: new Float32Array(b.colors), normals: new Float32Array(b.normals) };",
        "        buckets.push(out); transfer.push(out.positions.buffer, out.uvs.buffer, out.colors.buffer, out.normals.buffer);",
        "    }",
        "    self.postMessage({ id: job.id, buckets }, transfer);",
        "};"
    ].join("\n");
};

/**
 * The background meshers, shared by every map: up to three workers (one core is the game's), made
 * on first use. Null where workers cannot run. A worker that fails hands its work back: the rest
 * is meshed here, a chunk a turn. While the game in play is short of its frames (Reactor3D.FramePressure)
 * the work is handed to one mesher at a time, until what is queued is done: three beside the game were
 * more threads than a four-core processor had to give, and it was the game that waited.
 */
Reactor3D.rockWorkerPool = function() {
    if (this._rockPool !== undefined) return this._rockPool && !this._rockPool.broken ? this._rockPool : null;
    this._rockPool = null;
    if (!this.ROCK_WORKERS || typeof Worker !== "function" || typeof Blob !== "function" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return null;
    let url;
    try { url = URL.createObjectURL(new Blob([this.rockWorkerSource()], { type: "text/javascript" })); } catch (e) { return null; }
    const cores = typeof navigator !== "undefined" && navigator.hardwareConcurrency > 0 ? navigator.hardwareConcurrency : 2;
    const pool = { broken: false, queue: [], jobs: new Map(), idle: [], next: 1 };
    const runHere = () => {
        // Off the workers: one chunk a turn, so the frames go on between them.
        const job = pool.queue.shift();
        if (!job) return;
        try { job.done(job.payload && job.payload.kind === "columns" ? { columns: job.fallback() } : { buckets: job.fallback() }); } catch (e) {
            if (job.failed) job.failed(e);
            else console.warn("Reactor3D: a rock chunk could not be meshed —", e);
        }
        setTimeout(runHere, 0);
    };
    // The meshers rest once a map's rocks are laid (Reactor3D.IdleWorkers): the next map makes them again.
    const rest = () => Reactor3D.IdleWorkers?.touch("rock", () => pool.queue.length > 0 || pool.jobs.size > 0, () => {
        for (const worker of pool.idle) worker.terminate();
        pool.idle.length = 0;
        pool.rested = true;
        if (this._rockPool === pool) this._rockPool = undefined;
        try { URL.revokeObjectURL(url); } catch (e) { /* never made */ }
    });
    const pump = () => {
        if (pool.broken) { runHere(); return; }
        if (!pool.queue.length && !pool.jobs.size) pool.pressed = false;
        else if (!pool.pressed && Reactor3D.FramePressure && Reactor3D.FramePressure.short()) pool.pressed = true;
        const most = pool.pressed ? 1 : Infinity;
        while (pool.idle.length && pool.queue.length && pool.jobs.size < most) {
            const worker = pool.idle.pop(), job = pool.queue.shift();
            pool.jobs.set(job.id, job);
            job.worker = worker;
            worker.postMessage(Object.assign({ id: job.id }, job.payload));
        }
        rest();
    };
    const fail = error => {
        if (pool.broken) return;
        console.warn("Reactor3D: background rock meshing is off —", error && (error.message || error));
        pool.broken = true;
        // Whatever was out on a worker is meshed here instead.
        for (const job of pool.jobs.values()) pool.queue.unshift(job);
        pool.jobs.clear();
        runHere();
    };
    try {
        // Each mesher is a heap of its own: a low-memory machine keeps one.
        const meshers = typeof this.lowMemory === "function" && this.lowMemory() ? 1 : Math.max(1, Math.min(3, cores - 1));
        for (let i = 0; i < meshers; i++) {
            const worker = new Worker(url);
            worker.onmessage = event => {
                const job = pool.jobs.get(event.data && event.data.id);
                if (job) { pool.jobs.delete(job.id); try { job.done(event.data); } catch (e) { console.warn("Reactor3D: a rock chunk could not be laid —", e); } }
                pool.idle.push(worker);
                pump();
            };
            worker.onerror = event => { if (event && event.preventDefault) event.preventDefault(); fail(event); };
            pool.idle.push(worker);
        }
    } catch (e) { return null; }
    pool.submit = (payload, done, fallback, failed) => {
        // A pool that rested hands its work to the one made after it.
        if (pool.rested) {
            const next = Reactor3D.rockWorkerPool();
            if (next && next !== pool) return next.submit(payload, done, fallback, failed);
            pool.broken = true;
        }
        pool.queue.push({ id: pool.next++, payload, done, fallback, failed });
        pump();
    };
    this._rockPool = pool;
    return pool;
};

/**
 * The loader a rock's "ground" cap reads with: the room's floor image, by
 * the loader the room was laid with; with no floor, the Grass material.
 */
Reactor3D.MapScene.prototype.groundLoader = function() {
    const floor = this._roomFloor, load = this._roomLoad;
    return () => {
        if (floor && typeof load === "function") return load(floor);
        return Reactor3D.defaultMaterialLoader("Grass");
    };
};

/** One chunk's mesh of one material (and its ghost for the cut), laid in the pieces group. */
Reactor3D.MapScene.prototype.addPieceChunkMesh = function(key, name, surface, geometry, load, both) {
    const group = this.piecesGroup();
    const mesh = new THREE.Mesh(geometry, this.pieceMaterial(name, load, surface, both));
    mesh.userData.pieces = true;
    mesh.userData.pieceMaterial = name;
    if (surface) mesh.userData.pieceFinish = Reactor3D.surfaceKey(surface);
    mesh.userData.pieceChunk = key;
    // Glass draws after everything solid, so what is behind it shows through.
    mesh.renderOrder = Reactor3D.materialLook(name).glass ? 5 : -5;
    group.add(mesh);
    group.__rrBundleDirty = true;
    if (this._scene) this._scene.__rrBundleDirty = true;
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    this._meshes.push(mesh);
    this._pieceMeshes.push(mesh);
    // A mirror finish: its picture is drawn only while some of it shows, asked after the walls before it are down.
    if (surface && Reactor3D.WaterSight && !Reactor3D.materialLook(name).glass && Reactor3D.isMirrorFinish(mesh)) {
        mesh.renderOrder = -4;
        Reactor3D.WaterSight.watch(mesh);
    }
    if (Reactor3D.Shadows && Reactor3D.Shadows.markCaster) Reactor3D.Shadows.markCaster(mesh, false);
    if (Reactor3D.DrawBatches) Reactor3D.DrawBatches.add(this, mesh, Math.floor(key / 65536) * Reactor3D.PIECE_CHUNK, (key % 65536) * Reactor3D.PIECE_CHUNK);
    // The chunk again for the ghost pass: the same geometry, drawn translucent where a wall is in the way, shown only while a cut is on.
    if (!Reactor3D.materialLook(name).glass) {
        const ghost = new THREE.Mesh(geometry, this.pieceGhostMaterial(name, load));
        ghost.userData.pieceGhost = true;
        ghost.userData.pieceChunk = key;
        ghost.renderOrder = 4;
        ghost.visible = !!this._cutLook;
        // Group all ghosts under one hidden group so inactive ghosts are skipped in O(1) during scene traversal.
        if (!this._pieceGhostGroup || this._pieceGhostGroup.parent !== group) {
            this._pieceGhostGroup = new THREE.Group();
            this._pieceGhostGroup.name = "piece-ghosts";
            this._pieceGhostGroup.visible = !!this._cutLook;
            this._pieceGhostGroup.matrixAutoUpdate = false;
            this._pieceGhostGroup.updateMatrix();
            group.add(this._pieceGhostGroup);
            this._pieceGhostGroup.updateWorldMatrix(true, false);
        }
        this._pieceGhostGroup.add(ghost);
        ghost.updateMatrix();
        ghost.matrixAutoUpdate = false;
        ghost.updateWorldMatrix(true, false);
        (this._pieceGhosts = this._pieceGhosts || []).push(ghost);
    }
    return mesh;
};

//-----------------------------------------------------------------------------
// Draw batches
//
// The pieces are laid and edited a chunk at a time (PIECE_CHUNK cells, a mesh
// per material), and the plants likewise (FOLIAGE_CHUNK, a mesh per layer).
// Drawn as laid, North Haven was some 600 draw calls a frame across its
// passes, and three's cost per draw (its walk, the program, the uniforms), not
// the GPU, set the frame: a 144 Hz laptop held 72 fps. Here the chunk meshes of
// one material in a REGION-cell square are drawn as one, their arrays copied
// end to end into a mesh of the region standing in the same group. The chunks
// stay where they are, hidden (`userData.rrBatchedIn`), for what reads them:
// the editor's picks, the ghosts sharing their geometry, the mirrors, the edit
// that lays a chunk again. A chunk laid or taken away makes its region's mesh
// again from the arrays, with no meshing, before the next frame draws
// (`flush`, from prepareWorldFrame and the editor's frame). A mirror or shiny
// finish, glass and anything see-through keep their own draws.
// North Haven at 144 Hz: 605 to 211 draws a frame, frame median 13.9 to 6.9 ms.

/**
 * Merges opaque textured piece chunks across materials in the same region into
 * one draw per surface mode (standard, double-sided cap, triplanar rock) using
 * WebGL2 `sampler2DArray` atlases for albedo and optional detail maps.
 */
Reactor3D.LayeredPieces = {
    /** The kill switch: false falls back to per-material DrawBatches on the next flush. */
    enabled: true,
    /** Texture layer side in pixels (power of two). */
    MAX_SIZE: 512,
    /** Region side in tiles for layered piece super-batches (96 collapses town buildings to ~10 draws; 128 on >300 maps). */
    get REGION() { const map = typeof $dataMap !== "undefined" ? $dataMap : null; return map && Math.max(map.width, map.height) > 300 ? 128 : 96; },
    /** Region side in tiles for batched glass pieces. */
    GLASS_REGION: 96,
    /** Maximum distinct piece materials packed per scene atlas (excess stay per-material; matches WebGPU 64-layer UBO). */
    MAX_LAYERS: 64,
    /** Cache resampled RGBA layer bytes per source image so atlas growth and map revisits do not redraw on 2D canvas. */
    CACHE_LAYERS: true,
    _active: new Set(),
    _layerCache: new WeakMap(),
    _detailCache: new WeakMap(),

    supported() {
        return !!(this.enabled && typeof THREE !== "undefined" && typeof THREE.DataArrayTexture === "function" && typeof document !== "undefined");
    },

    dummyMap() {
        if (this._dummyMap) return this._dummyMap;
        const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
        t.needsUpdate = true;
        return (this._dummyMap = t);
    },

    eligible(mesh, mapScene) {
        if (!this.supported() || !mesh || !mesh.userData) return false;
        if (!mesh.userData.pieces || mesh.userData.rrFoliageChunk || mesh.userData.rrBushChunk !== undefined) return false;
        const m = this.own(mesh.material);
        if (!m || (!m.isMeshBasicMaterial && !m.isMeshBasicNodeMaterial) || !m.__reactorPieces || m.transparent || m.__reactorSelfLit) return false;
        if (m.color && (m.color.r !== 1 || m.color.g !== 1 || m.color.b !== 1)) return false;
        if (Reactor3D.shineOf && Reactor3D.shineOf(m)) return false;
        const map = m.map;
        if (!map || !map.isTexture || map.isCompressedTexture || map.isDataArrayTexture || map.isCubeTexture || map.isVideoTexture) return false;
        const img = map.image;
        if (!img || !((img.naturalWidth || img.width) > 0) || !((img.naturalHeight || img.height) > 0)) return false;
        const lp = mapScene && mapScene._layeredPieces;
        if (lp && !lp.byMat.has(m) && lp.list.length >= this.MAX_LAYERS) return false;
        return true;
    },

    /**
     * The material a piece was laid with. WebGPU puts its own in its place once the chunk was drawn, and that one
     * doesn't say how a rock is laid: a rock batched after it lost its own way of laying its picture (it was
     * stretched over the slopes), and its batch was made twice. Batches are told apart by what was laid.
     */
    own(material) { return (material && material.__rrSrcMat) || material; },

    /**
     * A material's picture as its file has it. While it goes up to the GPU the texture holds a decoded copy that is
     * flipped already: packed from that one, the picture stood on its head in its layer, on a slow load and not on a fast one.
     */
    picture(map) {
        const W = Reactor3D.ShaderWarmup;
        return map ? (W && typeof W.sourceImage === "function" ? W.sourceImage(map) : map.image) : null;
    },

    modeOf(mesh) {
        const m = this.own(mesh.material);
        // Solid rock (4) is laid as a rock is, and seen from inside its tunnels only.
        if (m.__reactorTriplanar) return m.side === THREE.DoubleSide ? 2 : 4;
        if (m.side === THREE.DoubleSide) return m.__reactorRock ? 3 : 1;
        return 0;
    },

    stateOf(mapScene) {
        let lp = mapScene._layeredPieces;
        if (lp) return lp;
        const max = this.MAX_LAYERS;
        const on = !Reactor3D.Quality || !Reactor3D.Quality.detailMaps || Reactor3D.Quality.detailMaps();
        lp = mapScene._layeredPieces = {
            list: [],
            byMat: new Map(),
            size: this.MAX_SIZE,
            albedo: null,
            detail: null,
            albedoCount: 0,
            detailCount: 0,
            detailDirty: true,
            paramsDirty: true,
            wantDetail: !!on,
            uniforms: {
                rrPieceMaps: { value: new THREE.DataArrayTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, 1) },
                rrPieceDetails: { value: new THREE.DataArrayTexture(new Uint8Array([128, 128, 255, 0]), 1, 1, 1) },
                rrPieceUvXform: { value: (() => { const a = new Float32Array(max * 4); for (let i = 0; i < max; i++) { a[i * 4] = 1; a[i * 4 + 1] = 1; } return a; })() },
                rrPieceDetParams: { value: (() => { const a = new Float32Array(max * 4); for (let i = 0; i < max; i++) { a[i * 4] = 1; a[i * 4 + 2] = 0.5; } return a; })() },
                rrPieceTriScale: { value: new Float32Array(max).fill(1 / (Reactor3D.ROCK_UV || 2)) },
                rrPieceDetailOn: { value: on ? 1 : 0 }
            },
            materials: [null, null, null, null]
        };
        lp.uniforms.rrPieceMaps.value.colorSpace = THREE.SRGBColorSpace;
        lp.uniforms.rrPieceMaps.value.needsUpdate = true;
        lp.uniforms.rrPieceDetails.value.needsUpdate = true;
        this._active.add(lp);
        return lp;
    },

    register(mapScene, material) {
        const lp = this.stateOf(mapScene);
        material = this.own(material);
        let idx = lp.byMat.get(material);
        if (idx !== undefined) return idx;
        if (lp.list.length >= this.MAX_LAYERS) return -1;
        idx = lp.list.length;
        lp.list.push(material);
        lp.byMat.set(material, idx);
        lp.detailDirty = true;
        lp.paramsDirty = true;
        return idx;
    },

    _canvas(size) {
        if (!this._scratchCanvas) this._scratchCanvas = document.createElement("canvas");
        const c = this._scratchCanvas;
        if (c.width !== size || c.height !== size) { c.width = size; c.height = size; }
        return c;
    },

    syncParams(lp) {
        const u = lp.uniforms, uv = u.rrPieceUvXform.value, dp = u.rrPieceDetParams.value;
        for (let i = 0; i < lp.list.length; i++) {
            const m = lp.list[i], map = m.map, detail = m.userData && m.userData.rrDetail;
            const uvScale = (detail && m.userData.rrDetailUv !== false && detail.uvScale) ? detail.uvScale.value : 1;
            const rx = map && map.repeat ? map.repeat.x : 1, ry = map && map.repeat ? map.repeat.y : 1;
            const ox = map && map.offset ? map.offset.x : 0, oy = map && map.offset ? map.offset.y : 0;
            const k = i * 4;
            uv[k] = rx * uvScale; uv[k + 1] = ry * uvScale; uv[k + 2] = ox; uv[k + 3] = oy;
            if (detail && detail.params && detail.params.value) {
                const p = detail.params.value;
                dp[k] = p.x; dp[k + 1] = p.y; dp[k + 2] = p.z; dp[k + 3] = detail._hasTexture ? 1 : 0;
            } else {
                dp[k] = 1; dp[k + 1] = 0; dp[k + 2] = 0.5; dp[k + 3] = 0;
            }
            u.rrPieceTriScale.value[i] = (detail && detail.triScale) ? detail.triScale.value : (m.__reactorTriplanar || (1 / (Reactor3D.ROCK_UV || 2)));
        }
        const stamp = (lp._paramStamp = (lp._paramStamp || 0) + 1);
        u.rrPieceDetParams.value.__rrStamp = stamp;
        u.rrPieceTriScale.value.__rrStamp = stamp;
        u.rrPieceUvXform.value.__rrStamp = stamp;
        lp.paramsDirty = false;
    },

    /**
     * Incrementally populate `_layerCache` (and `_detailCache` for resized details) for all
     * materials registered in `mapScene._layeredPieces` within `budgetMs` per frame so live
     * `syncTextures` only does fast typed-array copies instead of 20–40 ms synchronous canvas readbacks.
     * Returns true when every registered layer is cached (or caching is disabled).
     */
    /** Lazy singleton OffscreenCanvas Web Worker for zero-stall off-thread albedo decode/resize/flipY/readback. */
    _getCacheWorker() {
        if (this._lpWorker !== undefined) return this._lpWorker;
        if (typeof Worker !== "function" || typeof OffscreenCanvas !== "function" || typeof Blob !== "function" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
            return (this._lpWorker = null);
        }
        try {
            const code = `"use strict";
let oc = null, ctx = null, ocSize = 0;
self.onmessage = async (ev) => {
    const { id, url, blob, size } = ev.data;
    try {
        const b = blob || (url ? await fetch(url).then(r => (r && r.ok ? r.blob() : null)) : null);
        if (!b) { self.postMessage({ id, ok: false }); return; }
        const bmp = await createImageBitmap(b, { resizeWidth: size, resizeHeight: size, resizeQuality: "medium", imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" });
        if (!oc || ocSize !== size) { oc = new OffscreenCanvas(size, size); ctx = oc.getContext("2d", { willReadFrequently: true }); ocSize = size; }
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(bmp, 0, 0, size, size);
        try { bmp.close(); } catch (_) {}
        const imgData = ctx.getImageData(0, 0, size, size);
        const bytes = new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength);
        const out = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
        self.postMessage({ id, ok: true, size, bytes: out }, [out.buffer]);
    } catch (_) {
        self.postMessage({ id, ok: false });
    }
};`;
            const blobUrl = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
            const w = new Worker(blobUrl);
            URL.revokeObjectURL(blobUrl);
            this._lpPending = new Map();
            this._lpSeq = 0;
            w.onmessage = ev => {
                const d = ev && ev.data;
                if (!d) return;
                const entry = this._lpPending.get(d.id);
                if (!entry) return;
                this._lpPending.delete(d.id);
                const img = entry.img;
                img.__rrLpBmpPending = 0;
                if (d.ok && d.bytes) {
                    this._layerCache.set(img, { size: d.size, bytes: d.bytes });
                } else {
                    img.__rrLpBmpFailed = entry.size;
                }
            };
            w.onerror = () => {
                if (this._lpPending) {
                    for (const entry of this._lpPending.values()) {
                        if (entry && entry.img) { entry.img.__rrLpBmpPending = 0; entry.img.__rrLpBmpFailed = entry.size; }
                    }
                    this._lpPending.clear();
                }
                this._lpWorker = null;
            };
            this._lpWorker = w;
            return w;
        } catch (_) {
            return (this._lpWorker = null);
        }
    },

    prepareCache(mapScene, budgetMs) {
        const lp = mapScene && mapScene._layeredPieces;
        if (!lp || !lp.list.length || !this.CACHE_LAYERS) return true;
        const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
        const started = clock(), limit = Math.max(0.5, budgetMs || 1.5);
        const size = lp.size, layerBytes = size * size * 4;
        const maxLive = limit <= 4 ? 1 : Infinity;
        let ctx = null, worked = 0;
        for (let i = 0; i < lp.list.length; i++) {
            const img = this.picture(lp.list[i].map);
            if (!img || typeof img !== "object") continue;
            const cached = this._layerCache.get(img);
            if (cached && cached.size === size && cached.bytes && cached.bytes.byteLength === layerBytes) continue;
            if (worked >= maxLive || (worked > 0 && clock() - started >= limit)) return false;
            // On live frames, decode + resize + flipY + getImageData 100% off the main thread in a dedicated
            // OffscreenCanvas Web Worker (0.00 ms main-thread cost vs 250-470 ms main-thread GPU readback stall!).
            const srcUrl = img.tagName === "IMG" && typeof img.src === "string" ? img.src : "";
            const srcBlob = (Reactor3D.ImageWorker && Reactor3D.ImageWorker.blobs && Reactor3D.ImageWorker.blobs.get(img)) || null;
            const canWorker = limit <= 4 && (srcBlob || (srcUrl && (srcUrl.startsWith("chrome-extension:") || srcUrl.startsWith("blob:") || srcUrl.startsWith("http://") || srcUrl.startsWith("https://"))));
            if (canWorker && img.__rrLpBmpFailed !== size) {
                if (img.__rrLpBmpPending === size) return false;
                const worker = this._getCacheWorker();
                if (worker) {
                    img.__rrLpBmpPending = size;
                    const id = ++this._lpSeq;
                    this._lpPending.set(id, { img, size });
                    worker.postMessage({ id, url: srcBlob ? "" : srcUrl, blob: srcBlob || null, size });
                    return false;
                }
            }
            if (!ctx) {
                const canvas = this._canvas(size);
                ctx = canvas.getContext("2d", { willReadFrequently: true });
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = "medium";
            }
            ctx.clearRect(0, 0, size, size);
            ctx.save();
            ctx.translate(0, size);
            ctx.scale(1, -1);
            ctx.drawImage(img.__rrBitmap || img, 0, 0, size, size);
            ctx.restore();
            const pixels = ctx.getImageData(0, 0, size, size).data;
            this._layerCache.set(img, { size, bytes: new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength).slice() });
            worked++;
            if (worked >= maxLive || clock() - started >= limit) return false;
        }
        const wantDetail = lp.wantDetail !== undefined ? lp.wantDetail : lp.uniforms.rrPieceDetailOn.value > 0.5;
        if (wantDetail) {
            const detSize = Math.min(size, Reactor3D.MATERIAL_DETAIL_SIZE ? Reactor3D.MATERIAL_DETAIL_SIZE[Reactor3D.isWeakGpu() ? "weak" : "full"] : 512);
            const detBytes = detSize * detSize * 4;
            let dCtx = null;
            for (let i = 0; i < lp.list.length; i++) {
                const detail = lp.list[i].userData && lp.list[i].userData.rrDetail;
                const tex = detail && detail._hasTexture && detail.map && detail.map.value;
                const img = tex && tex.image;
                if (!img || !img.data || !(img.width > 0) || !(img.height > 0) || (img.width === detSize && img.height === detSize)) continue;
                const cached = this._detailCache.get(img);
                if (cached && cached.size === detSize && cached.bytes && cached.bytes.byteLength === detBytes) continue;
                if (worked > 0 && clock() - started >= limit) return false;
                // Pure CPU bilinear downscale of Uint8Array detail map (~1 ms vs 40+ ms DOM canvas GPU readback!)
                const sw = img.width, sh = img.height, sData = img.data;
                const out = new Uint8Array(detBytes);
                const sxScale = sw / detSize, syScale = sh / detSize;
                for (let y = 0; y < detSize; y++) {
                    const sy = Math.min(sh - 1, Math.floor((y + 0.5) * syScale));
                    const sRow = sy * sw * 4, dRow = y * detSize * 4;
                    for (let x = 0; x < detSize; x++) {
                        const sx = Math.min(sw - 1, Math.floor((x + 0.5) * sxScale));
                        const si = sRow + sx * 4, di = dRow + x * 4;
                        out[di] = sData[si]; out[di + 1] = sData[si + 1]; out[di + 2] = sData[si + 2]; out[di + 3] = sData[si + 3];
                    }
                }
                this._detailCache.set(img, { size: detSize, bytes: out });
                worked++;
                if (clock() - started >= limit && i + 1 < lp.list.length) return false;
            }
        }
        return true;
    },

    // (Named here, not written where the arrays are made: a function made there holds the array made before it, and that
    // one the one before: every array of every map visited stayed in memory, 2027-01-01.)
    _albedoSent(texture) { if (!(Reactor3D.isWebGPU && Reactor3D.isWebGPU()) && texture.image) texture.image.data = null; },
    _detailSent(texture) { if (texture.image) texture.image.data = null; },
    /** An array let go of: a program kept for later maps may still know it, never its pixels. */
    _arrayGone(event) { if (event.target.image) event.target.image.data = null; },

    syncTextures(mapScene) {
        const lp = mapScene._layeredPieces;
        if (!lp || !lp.list.length) return;
        const count = lp.list.length, size = lp.size;
        let albedoBuilt = false;
        if (lp.albedoCount !== count) {
            albedoBuilt = true;
            const layerBytes = size * size * 4;
            const data = new Uint8Array(layerBytes * count);
            let ctx = null;
            for (let i = 0; i < count; i++) {
                const img = this.picture(lp.list[i].map);
                const cached = this.CACHE_LAYERS && img && typeof img === "object" ? this._layerCache.get(img) : null;
                if (cached && cached.size === size && cached.bytes && cached.bytes.byteLength === layerBytes) {
                    data.set(cached.bytes, i * layerBytes);
                } else {
                    if (!ctx) {
                        const canvas = this._canvas(size);
                        ctx = canvas.getContext("2d", { willReadFrequently: true });
                        ctx.imageSmoothingEnabled = true;
                        ctx.imageSmoothingQuality = "medium";
                    }
                    ctx.clearRect(0, 0, size, size);
                    if (img) {
                        ctx.save();
                        ctx.translate(0, size);
                        ctx.scale(1, -1);
                        ctx.drawImage(img.__rrBitmap || img, 0, 0, size, size);
                        ctx.restore();
                    }
                    const pixels = ctx.getImageData(0, 0, size, size).data;
                    data.set(pixels, i * layerBytes);
                    if (this.CACHE_LAYERS && img && typeof img === "object") {
                        this._layerCache.set(img, { size, bytes: new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength).slice() });
                    }
                }
            }
            const old = lp.albedo;
            const arr = new THREE.DataArrayTexture(data, size, size, count);
            arr.format = THREE.RGBAFormat;
            arr.type = THREE.UnsignedByteType;
            arr.colorSpace = THREE.SRGBColorSpace;
            arr.wrapS = arr.wrapT = THREE.RepeatWrapping;
            arr.magFilter = THREE.LinearFilter;
            arr.minFilter = THREE.LinearMipmapLinearFilter;
            arr.generateMipmaps = true;
            arr.flipY = false;
            arr.onUpdate = this._albedoSent;
            arr.addEventListener("dispose", this._arrayGone);
            arr.needsUpdate = true;
            lp.albedo = arr;
            lp.albedoCount = count;
            lp.uniforms.rrPieceMaps.value = arr;
            if (old) setTimeout(() => { try { old.dispose(); } catch (_) {} }, 100);
        }
        const wantDetail = lp.wantDetail !== undefined ? lp.wantDetail : lp.uniforms.rrPieceDetailOn.value > 0.5;
        if (wantDetail && (lp.detailDirty || lp.detailCount !== count)) {
            // During live play, avoid rebuilding and uploading both 2D texture arrays (albedo + detail)
            // in the same frame; defer detail sync by one tick so mipmap generation does not stack.
            const now = typeof performance !== "undefined" ? performance.now() : Date.now();
            const unseen = !!(Reactor3D.ShaderWarmup && Reactor3D.ShaderWarmup.unseenUntil > now);
            if (albedoBuilt && !unseen) { lp.needDetailSync = true; return; }
            const detSize = Math.min(size, Reactor3D.MATERIAL_DETAIL_SIZE ? Reactor3D.MATERIAL_DETAIL_SIZE[Reactor3D.isWeakGpu() ? "weak" : "full"] : 512);
            const layerBytes = detSize * detSize * 4;
            const data = new Uint8Array(layerBytes * count);
            let anyDetail = false;
            let ctx = null;
            for (let i = 0; i < count; i++) {
                const detail = lp.list[i].userData && lp.list[i].userData.rrDetail;
                const tex = detail && detail._hasTexture && detail.map && detail.map.value;
                const img = tex && tex.image;
                const off = i * layerBytes;
                if (img && img.data && img.width === detSize && img.height === detSize) {
                    data.set(img.data, off);
                    anyDetail = true;
                } else if (img && img.data && img.width > 0 && img.height > 0) {
                    const cached = this.CACHE_LAYERS ? this._detailCache.get(img) : null;
                    if (cached && cached.size === detSize && cached.bytes && cached.bytes.byteLength === layerBytes) {
                        data.set(cached.bytes, off);
                    } else {
                        // Pure-CPU downscale of Uint8Array detail map (~1 ms vs 40+ ms DOM canvas putImageData/getImageData stall!).
                        const sw = img.width, sh = img.height, sData = img.data;
                        const out = this.CACHE_LAYERS ? new Uint8Array(layerBytes) : null;
                        const dst = out || data;
                        const dstBase = out ? 0 : off;
                        const sxScale = sw / detSize, syScale = sh / detSize;
                        for (let y = 0; y < detSize; y++) {
                            const sy = Math.min(sh - 1, Math.floor((y + 0.5) * syScale));
                            const sRow = sy * sw * 4, dRow = dstBase + y * detSize * 4;
                            for (let x = 0; x < detSize; x++) {
                                const sx = Math.min(sw - 1, Math.floor((x + 0.5) * sxScale));
                                const si = sRow + sx * 4, di = dRow + x * 4;
                                dst[di] = sData[si]; dst[di + 1] = sData[si + 1]; dst[di + 2] = sData[si + 2]; dst[di + 3] = sData[si + 3];
                            }
                        }
                        if (out) {
                            data.set(out, off);
                            this._detailCache.set(img, { size: detSize, bytes: out });
                        }
                    }
                    anyDetail = true;
                } else {
                    for (let p = off; p < off + layerBytes; p += 4) { data[p] = 128; data[p + 1] = 128; data[p + 2] = 255; data[p + 3] = 0; }
                }
            }
            const old = lp.detail;
            if (anyDetail) {
                const arr = new THREE.DataArrayTexture(data, detSize, detSize, count);
                arr.format = THREE.RGBAFormat;
                arr.type = THREE.UnsignedByteType;
                arr.wrapS = arr.wrapT = THREE.RepeatWrapping;
                arr.magFilter = THREE.LinearFilter;
                arr.minFilter = THREE.LinearMipmapLinearFilter;
                arr.generateMipmaps = true;
                arr.flipY = false;
                arr.onUpdate = this._detailSent;
                arr.addEventListener("dispose", this._arrayGone);
                arr.needsUpdate = true;
                lp.detail = arr;
                lp.uniforms.rrPieceDetails.value = arr;
                lp.uniforms.rrPieceDetailOn.value = wantDetail ? 1 : 0;
                if (old) setTimeout(() => { try { old.dispose(); } catch (_) {} }, 100);
            } else {
                lp.uniforms.rrPieceDetailOn.value = 0;
            }
            lp.hasAnyDetail = anyDetail;
            lp.detailCount = count;
            lp.detailDirty = false;
        } else if (wantDetail && lp.hasAnyDetail === false) {
            lp.uniforms.rrPieceDetailOn.value = 0;
        }
        if (lp.paramsDirty) this.syncParams(lp);
    },

    materialFor(mapScene, mode) {
        const lp = this.stateOf(mapScene);
        if (lp.materials[mode]) return lp.materials[mode];
        const triplanar = mode === 2 || mode === 4;
        const doubleSide = mode !== 0 && mode !== 4;
        const rock = mode >= 2;
        const max = this.MAX_LAYERS;
        const u = lp.uniforms;
        const mat = new THREE.MeshBasicMaterial({
            map: this.dummyMap(),
            color: 0xffffff,
            vertexColors: true,
            side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
            transparent: false,
            depthWrite: true
        });
        mat.__reactorShaded = true;
        mat.__reactorPieces = true;
        mat.__reactorLayeredPieces = true;
        mat.userData.rrPieceAtlasUniforms = u;
        mat.userData.rrPieceAtlasMax = max;
        if (rock) mat.__reactorRock = true;
        if (triplanar) mat.__reactorTriplanar = 1 / (Reactor3D.ROCK_UV || 2);
        const triFast = Reactor3D.TRIPLANAR_FAST !== false;
        mat.onBeforeCompile = function(shader) {
            if (Reactor3D.MipBias) Reactor3D.MipBias.install();
            shader.uniforms.rrPieceMaps = u.rrPieceMaps;
            shader.uniforms.rrPieceDetails = u.rrPieceDetails;
            shader.uniforms.rrPieceDetParams = u.rrPieceDetParams;
            shader.uniforms.rrPieceDetailOn = u.rrPieceDetailOn;
            if (triplanar) {
                shader.uniforms.rrPieceTriScale = u.rrPieceTriScale;
                shader.vertexShader = shader.vertexShader
                    .replace("#include <common>", "#include <common>\nattribute float rrPieceLayer;\nvarying float vRRPieceLayer;\nvarying vec3 vRRTriPos;\nvarying vec3 vRRTriNormal;")
                    .replace("#include <project_vertex>", "#include <project_vertex>\nvRRPieceLayer = rrPieceLayer;\nvRRTriPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvRRTriNormal = normalize(mat3(modelMatrix) * normal);");
                shader.fragmentShader = shader.fragmentShader
                    .replace("#include <common>", "#include <common>\nuniform highp sampler2DArray rrPieceMaps;\nuniform highp sampler2DArray rrPieceDetails;\nuniform vec4 rrPieceDetParams[" + max + "];\nuniform float rrPieceTriScale[" + max + "];\nuniform float rrPieceDetailOn;\nvarying float vRRPieceLayer;\nvarying vec3 vRRTriPos;\nvarying vec3 vRRTriNormal;\n" + Reactor3D.DETAIL_FUNCTIONS_GLSL)
                    .replace("#include <map_fragment>", [
                        "#ifdef USE_MAP",
                        "\tint rrPL = int(vRRPieceLayer + 0.5);",
                        "\tfloat rrPLf = float(rrPL);",
                        "\tvec3 rrTriNg = normalize(vRRTriNormal);",
                        "\tvec3 rrTriW = pow(abs(rrTriNg), vec3(4.0));",
                        "\trrTriW /= max(rrTriW.x + rrTriW.y + rrTriW.z, 1e-4);",
                        "\tvec3 rrTriP = vRRTriPos * rrPieceTriScale[rrPL];",
                        "\tvec3 rrTriDx = dFdx(rrTriP), rrTriDy = dFdy(rrTriP);",
                        "\tvec4 sampledDiffuseColor = vec4(0.0);",
                        triFast ? "\tif (rrTriW.x > 0.02) sampledDiffuseColor += textureGrad(rrPieceMaps, vec3(rrTriP.zy, rrPLf), rrTriDx.zy, rrTriDy.zy) * rrTriW.x;" : "\tsampledDiffuseColor += textureGrad(rrPieceMaps, vec3(rrTriP.zy, rrPLf), rrTriDx.zy, rrTriDy.zy) * rrTriW.x;",
                        triFast ? "\tif (rrTriW.y > 0.02) sampledDiffuseColor += textureGrad(rrPieceMaps, vec3(rrTriP.xz, rrPLf), rrTriDx.xz, rrTriDy.xz) * rrTriW.y;" : "\tsampledDiffuseColor += textureGrad(rrPieceMaps, vec3(rrTriP.xz, rrPLf), rrTriDx.xz, rrTriDy.xz) * rrTriW.y;",
                        triFast ? "\tif (rrTriW.z > 0.02) sampledDiffuseColor += textureGrad(rrPieceMaps, vec3(rrTriP.xy, rrPLf), rrTriDx.xy, rrTriDy.xy) * rrTriW.z;" : "\tsampledDiffuseColor += textureGrad(rrPieceMaps, vec3(rrTriP.xy, rrPLf), rrTriDx.xy, rrTriDy.xy) * rrTriW.z;",
                        "\tdiffuseColor *= sampledDiffuseColor;",
                        "#endif"
                    ].join("\n"))
                    .replace("#include <color_fragment>", [
                        "#include <color_fragment>",
                        "#ifdef USE_MAP",
                        "if (rrPieceDetailOn > 0.5) {",
                        "\tvec4 rrDP = rrPieceDetParams[rrPL];",
                        "\tif (rrDP.w > 0.5) {",
                        "\t\tvec3 rrDNg = dot(rrTriNg, cameraPosition - vRRTriPos) < 0.0 ? -rrTriNg : rrTriNg;",
                        "\t\tvec3 rrDSum = vec3(0.0); float rrDR = 0.0, rrDTot = 0.0;",
                        "\t\tif (rrTriW.x > 0.02) { vec4 rrC = textureGrad(rrPieceDetails, vec3(rrTriP.zy, rrPLf), rrTriDx.zy, rrTriDy.zy); rrDSum += rrDetailAxis(rrC, rrDNg, 0, rrDP.x) * rrTriW.x; rrDR += rrC.a * rrTriW.x; rrDTot += rrTriW.x; }",
                        "\t\tif (rrTriW.y > 0.02) { vec4 rrC = textureGrad(rrPieceDetails, vec3(rrTriP.xz, rrPLf), rrTriDx.xz, rrTriDy.xz); rrDSum += rrDetailAxis(rrC, rrDNg, 1, rrDP.x) * rrTriW.y; rrDR += rrC.a * rrTriW.y; rrDTot += rrTriW.y; }",
                        "\t\tif (rrTriW.z > 0.02) { vec4 rrC = textureGrad(rrPieceDetails, vec3(rrTriP.xy, rrPLf), rrTriDx.xy, rrTriDy.xy); rrDSum += rrDetailAxis(rrC, rrDNg, 2, rrDP.x) * rrTriW.z; rrDR += rrC.a * rrTriW.z; rrDTot += rrTriW.z; }",
                        "\t\tdiffuseColor.rgb = rrDetailShade(diffuseColor.rgb, rrDNg, normalize(rrDSum), rrDR / max(rrDTot, 1e-4), vRRTriPos, rrDP);",
                        "\t}",
                        "}",
                        "#endif"
                    ].join("\n"));
            } else {
                shader.uniforms.rrPieceUvXform = u.rrPieceUvXform;
                shader.vertexShader = shader.vertexShader
                    .replace("#include <common>", "#include <common>\nattribute float rrPieceLayer;\nuniform vec4 rrPieceUvXform[" + max + "];\nvarying float vRRPieceLayer;")
                    .replace("#include <uv_vertex>", "#include <uv_vertex>\nvRRPieceLayer = rrPieceLayer;\n#ifdef USE_MAP\n\tvec4 rrUX = rrPieceUvXform[int(rrPieceLayer + 0.5)];\n\tvMapUv = vMapUv * rrUX.xy + rrUX.zw;\n#endif");
                shader.fragmentShader = shader.fragmentShader
                    .replace("#include <common>", "#include <common>\nuniform highp sampler2DArray rrPieceMaps;\nuniform highp sampler2DArray rrPieceDetails;\nuniform vec4 rrPieceDetParams[" + max + "];\nuniform float rrPieceDetailOn;\nvarying float vRRPieceLayer;\n" + Reactor3D.DETAIL_FUNCTIONS_GLSL)
                    .replace("#include <map_fragment>", [
                        "#ifdef USE_MAP",
                        "\tint rrPL = int(vRRPieceLayer + 0.5);",
                        "\tvec4 sampledDiffuseColor = texture(rrPieceMaps, vec3(vMapUv, float(rrPL)), rrMipBias);",
                        "\tdiffuseColor *= sampledDiffuseColor;",
                        "#endif"
                    ].join("\n"))
                    .replace("#include <color_fragment>", [
                        "#include <color_fragment>",
                        "#ifdef USE_MAP",
                        "if (rrPieceDetailOn > 0.5) {",
                        "\tvec4 rrDP = rrPieceDetParams[rrPL];",
                        "\tif (rrDP.w > 0.5) {",
                        "\t\tvec3 rrDNg = normalize(cross(dFdx(vRRWorldPos), dFdy(vRRWorldPos)));",
                        "\t\tif (dot(rrDNg, cameraPosition - vRRWorldPos) < 0.0) rrDNg = -rrDNg;",
                        "\t\tvec4 rrDC = texture(rrPieceDetails, vec3(vMapUv, float(rrPL)));",
                        "\t\tvec3 rrDA = abs(rrDNg);",
                        "\t\tint rrDAxis = rrDA.y >= rrDA.x && rrDA.y >= rrDA.z ? 1 : rrDA.x >= rrDA.z ? 0 : 2;",
                        "\t\tvec3 rrDN = normalize(rrDetailAxis(rrDC, rrDNg, rrDAxis, rrDP.x));",
                        "\t\tdiffuseColor.rgb = rrDetailShade(diffuseColor.rgb, rrDNg, rrDN, rrDC.a, vRRWorldPos, rrDP);",
                        "\t}",
                        "}",
                        "#endif"
                    ].join("\n"));
            }
        };
        mat.customProgramCacheKey = function() { return "rr-layered-pieces-" + mode + (triFast ? "-f" : ""); };
        Reactor3D.litMaterial(mat);
        lp.materials[mode] = mat;
        return mat;
    },

    syncDetail(on) {
        const val = on ? 1 : 0;
        for (const lp of this._active) {
            lp.wantDetail = !!on;
            lp.uniforms.rrPieceDetailOn.value = (on && lp.hasAnyDetail !== false) ? val : 0;
            if (on && lp.detailDirty) lp.needDetailSync = true;
        }
    },

    dispose(mapScene) {
        const lp = mapScene && mapScene._layeredPieces;
        if (!lp) return;
        this._active.delete(lp);
        if (lp.albedo) lp.albedo.dispose();
        if (lp.detail) lp.detail.dispose();
        for (const m of lp.materials) if (m) m.dispose();
        mapScene._layeredPieces = null;
    }
};

Reactor3D.DrawBatches = {
    /** The kill switch: false draws every chunk as laid (the batches are taken apart on the next frame). */
    enabled: true,
    /** Move hidden batched piece chunks into one `visible = false` holder group so Three.js skips them in O(1). */
    HIDE_IN_GROUP: true,
    /** The side of a region, in cells: a multiple of PIECE_CHUNK and FOLIAGE_CHUNK. 128 drew more off-screen than it saved. */
    get REGION() { const map = typeof $dataMap !== "undefined" ? $dataMap : null; return map && Math.max(map.width, map.height) > 300 ? 128 : 64; },
    COALESCE_STREAMING: true,
    /** The scenes holding chunk meshes that may be batched. */
    _scenes: new Set(),
    _serial: 0,
    _buildGen: 0,

    /**
     * `mesh`, a chunk of `mapScene` whose corner is cell (x, y), may be drawn in
     * its region's batch. `sort` names an instanced attribute and component the
     * instances are kept in order by (the foliage's thinning share).
     */
    add(mapScene, mesh, x, y, sort) {
        if (!mapScene || !mesh || !mesh.userData) return;
        const state = mapScene._drawBatches || (mapScene._drawBatches = { batches: new Map(), fresh: [], counts: new Map(), tick: 0 });
        mesh.userData.rrBatchCell = { x, y, sort: sort || null };
        state.fresh.push(mesh);
        this._scenes.add(mapScene);
    },

    /** The material a chunk was laid with (see LayeredPieces.own). */
    own(material) { return (material && material.__rrSrcMat) || material; },

    /** Whether a chunk mesh can be drawn with others of its kind. */
    eligible(mesh) {
        if (!mesh.isMesh || mesh.isInstancedMesh || mesh.isSkinnedMesh || mesh.isBatchedMesh) return false;
        const material = mesh.material, geometry = mesh.geometry;
        if (!material || Array.isArray(material) || !geometry || !geometry.attributes.position) return false;
        // See-through piece chunks without depthWrite & with NormalBlending (flat architectural windows/glass):
        // safe to merge per-region (preserving per-pane color/opacity via RGBA vertex colors) because opaque
        // walls already occlude rear panes via depthTest.
        if (material.transparent && (material.depthWrite || material.blending !== THREE.NormalBlending || !mesh.userData.pieces || (material.map && !material.__reactorPieces))) return false;
        // A mirror or shiny finish is found and measured as its own mesh (mirrorCandidates, the reflection holders).
        if (mesh.userData.pieceFinish || (Reactor3D.shineOf && Reactor3D.shineOf(material))) return false;
        if (geometry.groups.length || geometry.drawRange.start !== 0 || geometry.drawRange.count !== Infinity) return false;
        for (const k in geometry.morphAttributes) if (geometry.morphAttributes[k] && geometry.morphAttributes[k].length) return false;
        for (const k in geometry.attributes) if (geometry.attributes[k].isInterleavedBufferAttribute) return false;
        if (mesh.matrixAutoUpdate || !mesh.matrix.equals(this._identity || (this._identity = new THREE.Matrix4()))) return false;
        if (geometry.isInstancedBufferGeometry) {
            const sort = mesh.userData.rrBatchCell && mesh.userData.rrBatchCell.sort;
            if (!sort || !geometry.attributes[sort.name] || !geometry.attributes[sort.name].isInstancedBufferAttribute) return false;
        }
        return true;
    },

    /** True for transparent glass/window piece chunks (untextured or same-map) that can merge into ONE RGBA vertex-colored super-batch per region. */
    isColorGlass(mesh) {
        if (!mesh || !mesh.userData || !mesh.userData.pieces) return false;
        const m = this.own(mesh.material), g = mesh.geometry;
        if (!m || !g || (!m.isMeshBasicMaterial && !m.isMeshBasicNodeMaterial)) return false;
        if (!m.transparent || m.depthWrite || m.vertexColors || m.blending !== THREE.NormalBlending) return false;
        if (m.map && (!m.__reactorPieces || m.map.isVideoTexture || m.map.isDataArrayTexture || m.map.isCubeTexture)) return false;
        if (m.__reactorSelfLit || (Reactor3D.shineOf && Reactor3D.shineOf(m))) return false;
        if (g.attributes && g.attributes.color) return false;
        return true;
    },

    /** Shared RGBA vertex-colored glass super-batch material keyed by (mapId, side, lit, pieces). */
    colorGlassMaterialFor(firstMat) {
        const map = firstMat.map || null;
        const key = (map ? map.id : 0) + "|" + (firstMat.side | 0) + "|" + (firstMat.__reactorLit ? 1 : 0) + "|" + (firstMat.__reactorPieces ? 1 : 0);
        const cache = this._glassMaterials || (this._glassMaterials = new Map());
        let mat = cache.get(key);
        if (mat) return mat;
        mat = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            opacity: 1,
            map: map,
            transparent: true,
            depthWrite: false,
            vertexColors: true,
            side: firstMat.side,
            blending: THREE.NormalBlending
        });
        if (firstMat.__reactorPieces) mat.__reactorPieces = true;
        if (firstMat.__reactorLit && Reactor3D.litMaterial) Reactor3D.litMaterial(mat);
        cache.set(key, mat);
        return mat;
    },

    /** What must match for chunk meshes to share a draw: group, region, material, order, layers, shadow, hooks and array layout. */
    keyOf(mesh, mapScene) {
        const cell = mesh.userData.rrBatchCell, region = this.REGION;
        const geometry = mesh.geometry;
        let layout = geometry.isInstancedBufferGeometry ? "i" : geometry.index ? "x" : "n";
        for (const name of Object.keys(geometry.attributes).sort()) {
            const a = geometry.attributes[name];
            layout += "|" + name + ":" + a.itemSize + (a.normalized ? "n" : "") + (a.array && a.array.constructor.name)
                // An instanced geometry's shared template is the same object in every chunk of its kind.
                + (geometry.isInstancedBufferGeometry && !a.isInstancedBufferAttribute ? "#" + this.idOf(a) : "");
        }
        if (geometry.isInstancedBufferGeometry && geometry.index) layout += "|index#" + this.idOf(geometry.index);
        const hook = mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender ? this.idOf(mesh.onBeforeRender) : 0;
        const LP = Reactor3D.LayeredPieces;
        const material = this.own(mesh.material);
        const layered = !!(LP && LP.eligible(mesh, mapScene));
        const colorGlass = !layered && this.isColorGlass(mesh);
        const glass = !layered && material && material.transparent && mesh.userData && mesh.userData.pieces && LP && LP.GLASS_REGION > 0;
        // Cap instanced foliage batch regions at 48x48 so distance-rank instanceCount thinning stays sharp!
        const isFoliageInst = !!(mesh.userData && mesh.userData.rrFoliageChunk);
        const useRegion = isFoliageInst ? (this.REGION_FOLIAGE || 48) : (layered && LP.REGION > 0 ? LP.REGION : glass ? LP.GLASS_REGION : region);
        const matKey = layered
            ? ("LP:" + LP.modeOf(mesh))
            : colorGlass
                ? ("GLASS:" + (material.map ? material.map.id : 0) + ":" + (material.side | 0) + ":" + (material.__reactorLit ? 1 : 0) + ":" + (material.__reactorPieces ? 1 : 0))
                : material.id;
        return mesh.parent.id + "/" + Math.floor(cell.x / useRegion) + "," + Math.floor(cell.y / useRegion) + "/" + matKey + "/" + mesh.renderOrder
            + "/" + mesh.layers.mask + "/" + (mesh.castShadow ? 1 : 0) + (mesh.receiveShadow ? 1 : 0) + "/" + mesh.frustumCulled + "/" + hook + "/" + layout;
    },
    idOf(object) {
        if (!this._ids) this._ids = new WeakMap();
        let id = this._ids.get(object);
        if (id === undefined) this._ids.set(object, id = ++this._serial);
        return id;
    },

    /**
     * A batch's own arrays are let go of once the GPU has them (the chunks
     * keep theirs, and a batch is made again from those): drawn from the GPU's
     * copy alone, the batches cost no memory twice. A context that comes back
     * after a loss has none of them, so every batch is made again before the
     * next draw (`watch`). False keeps the arrays.
     */
    FREE_ARRAYS: true,

    /**
     * Every scene's batches brought up to date with its chunks: before a
     * frame's first draw. `renderer` is the one about to draw them.
     */
    flush(renderer) {
        if (renderer) this.watch(renderer);
        const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now()), started = clock();
        const unseenWarm = !!(Reactor3D.ShaderWarmup && Reactor3D.ShaderWarmup.unseenUntil > started);
        const weakGpuB = !!(Reactor3D.isWeakGpu && Reactor3D.isWeakGpu());
        const FB = Reactor3D.FrameBudget;
        if (!unseenWarm && FB && !FB.canRun("drawBatches", weakGpuB ? 1.2 : 0.5)) return;
        const liveMs = weakGpuB ? Math.min(this.BUILD_MS, 1.2) : this.BUILD_MS;
        const ownMs = unseenWarm && this.UNSEEN_BUILD_MS > 0 ? this.UNSEEN_BUILD_MS : liveMs;
        const buildMs = !unseenWarm && FB ? FB.budgetFor("drawBatches", ownMs) : ownMs;
        const shared = { started, buildMs, made: 0 };
        for (const mapScene of this._scenes) this.flushScene(mapScene, shared);
        if (FB && !unseenWarm && shared.made > 0) FB.spend("drawBatches", clock() - started);
    },

    /** True while any tracked scene (or a specific THREE.Scene when `threeScene` is passed) still has pending batch/texture work. */
    hasMore(threeScene) {
        for (const mapScene of this._scenes) {
            if (threeScene && mapScene._scene !== threeScene) continue;
            const state = mapScene._drawBatches;
            if (!state) continue;
            if (state.more || state.fresh.length) return true;
            const lp = mapScene._layeredPieces;
            if (lp && lp.list.length > 0 && (lp.albedoCount !== lp.list.length || lp.needDetailSync || lp.paramsDirty)) return true;
        }
        return false;
    },

    /** Mark the root-level scene child holding `parent` dirty so WebGPU prepareScene discovers depth-3+ batch changes immediately. */
    _markWebGpuGroupDirty(parent) {
        if (!parent) return;
        let node = parent, topChild = parent;
        while (node && node.parent) { topChild = node; node = node.parent; }
        if (topChild) topChild.__rrGroupDirty = true;
    },

    /** A renderer's canvas watched for its context coming back. */
    watch(renderer) {
        const canvas = renderer.domElement;
        if (!canvas || typeof canvas.addEventListener !== "function" || canvas.__rrBatchesWatched) return;
        canvas.__rrBatchesWatched = true;
        canvas.addEventListener("webglcontextrestored", () => this.restored());
    },

    /**
     * The context is back: every batch goes at once, its chunks drawn as themselves until it is made again. Its
     * arrays were let go once sent (FREE_ARRAYS) and the new context has nothing of it. Done here and not at the next
     * `flush`: a screen faster than the game's 60 draws refreshes between two updates, which flush nothing, and the
     * first of them read the missing arrays and stopped the game (owner's 144 Hz laptop, 2026-12-22).
     */
    restored() {
        for (const mapScene of this._scenes) {
            const state = mapScene._drawBatches;
            if (!state) continue;
            for (const batch of state.batches.values()) {
                if (batch.mesh) { this.drop(batch); for (const member of batch.members) this.reveal(member); }
                batch.dirty = true;
                batch.lost = false;
            }
            state.tick = -1;
            // The pieces' packed pictures as well: their pixels were let go once sent (syncTextures), so they drew black.
            const lp = mapScene._layeredPieces;
            if (lp) { lp.albedoCount = 0; lp.detailDirty = true; }
        }
    },

    /** An attribute's `onUploadCallback`: its array let go of, the GPU's copy kept. */
    _dropArray() {
        this.array = null;
    },

    flushScene(mapScene, shared) {
        const state = mapScene._drawBatches;
        if (!state || !mapScene._scene) { this.release(mapScene, true); return; }
        if (!this.enabled || typeof THREE === "undefined") {
            if (state.batches.size) this.release(mapScene, false);
            return;
        }
        const LP = Reactor3D.LayeredPieces;
        const lpOn = !!(LP && LP.supported());
        if (state.layeredOn !== lpOn) {
            state.layeredOn = lpOn;
            if (state.batches.size) this.release(mapScene, false);
        }
        const pieceQueue = this.COALESCE_STREAMING && mapScene._pieceQueue;
        const pieceStreaming = !!(pieceQueue && (pieceQueue.active || (pieceQueue.chunks && pieceQueue.chunks.length > 0) || (pieceQueue.rocks && pieceQueue.rocks.length > 0)));
        const pieceDone = !!(state.pendingPieces && !pieceStreaming);
        if (pieceStreaming) state.pendingPieces = true;
        else if (pieceDone) state.pendingPieces = false;
        if (lpOn && !pieceStreaming && mapScene._layeredPieces) {
            const lp = mapScene._layeredPieces;
            if ((lp.needDetailSync || lp.albedoCount !== lp.list.length) && lp.list.length > 0) {
                const nowLP = typeof performance !== "undefined" ? performance.now() : Date.now();
                const unseenLP = !!(Reactor3D.ShaderWarmup && Reactor3D.ShaderWarmup.unseenUntil > nowLP);
                if (!unseenLP && LP.prepareCache && !LP.prepareCache(mapScene, 2.0)) {
                    lp.needDetailSync = true;
                } else {
                    lp.needDetailSync = false;
                    LP.syncTextures(mapScene);
                }
            } else if (lp.paramsDirty && lp.albedoCount === lp.list.length) {
                LP.syncParams(lp);
            }
        }
        // Looked over only when something may have changed: chunks laid, a group holding batches gained or
        // lost a child (a chunk taken away, a batch's mesh removed with the plants), and once a second
        // whatever happened (a chunk given another material). Looking every frame cost 0.2 ms a refresh.
        const queue = this.COALESCE_STREAMING && mapScene._foliageQueue;
        const queueLength = queue ? queue.length : 0;
        const advanced = state.pending && (state.pendingQueue !== queue || state.pendingLength !== queueLength);
        if (!state.fresh.length && !advanced && !pieceDone && !state.more && ++state.tick % this.CHECK_EVERY !== 0 && !this.groupsChanged(state)) return;
        state.pending = false;
        state.more = false;
        state.pendingQueue = queue;
        state.pendingLength = queueLength;
        // A chunk taken away (an edit, the plants laid again) or given another material leaves its batch.
        for (const batch of state.batches.values()) {
            const members = batch.members;
            const hiddenGroup = batch.parent && batch.parent._rrBatchedChunks;
            let kept = 0;
            for (let i = 0; i < members.length; i++) {
                const m = members[i], own = this.own(m.material);
                const inParent = m.parent === batch.parent || (hiddenGroup && m.parent === hiddenGroup);
                const matOk = batch.layered
                    ? (m.userData.rrBatchedMat === own && lpOn && LP.eligible(m, mapScene))
                    : batch.colorGlass
                        ? (m.userData.rrBatchedMat === own && this.isColorGlass(m))
                        : (own === batch.material && !(lpOn && LP.eligible(m, mapScene)));
                if (inParent && matOk && m.userData.rrBatchedIn === batch) { members[kept++] = m; continue; }
                this.leave(m, batch);
                batch.dirty = true;
                batch.lost = true;
                batch.job = null;
                // Still standing (a new material, or texture finished loading for LayeredPieces): it may join another batch.
                if (m.parent) state.fresh.push(m);
            }
            members.length = kept;
            if (batch.mesh && batch.mesh.parent !== batch.parent) batch.dirty = true;
        }
        if (state.fresh.length) {
            const fresh = state.fresh;
            state.fresh = [];
            for (const m of fresh) {
                if (!m.parent || m.userData.rrBatchedIn || !this.eligible(m)) continue;
                const layered = lpOn && LP.eligible(m, mapScene);
                const colorGlass = !layered && this.isColorGlass(m);
                const key = this.keyOf(m, mapScene);
                let batch = state.batches.get(key);
                if (!batch) state.batches.set(key, batch = { key, parent: m.parent, material: this.own(m.material), layered, colorGlass, mode: layered ? LP.modeOf(m) : -1, members: [], mesh: null, dirty: true });
                batch.members.push(m);
                m.userData.rrBatchedIn = batch;
                m.userData.rrBatchedMat = this.own(m.material);
                batch.dirty = true;
                batch.job = null;
            }
        }
        // The regions the queue still has plants to lay in, each as one number (no text made for every job), in a set kept for this.
        const regionKey = (rx, ry) => (rx + 32768) * 65536 + (ry + 32768);
        const folReg = this.REGION_FOLIAGE || 32;
        let pendingRegions = null, pendingFolRegions = null;
        if (queue && queue.length) {
            pendingRegions = state.pendingRegions || (state.pendingRegions = new Set());
            pendingRegions.clear();
            pendingFolRegions = state.pendingFolRegions || (state.pendingFolRegions = new Set());
            pendingFolRegions.clear();
            for (const job of queue) {
                pendingRegions.add(regionKey(Math.floor(job[0] * Reactor3D.FOLIAGE_CHUNK / this.REGION), Math.floor(job[1] * Reactor3D.FOLIAGE_CHUNK / this.REGION)));
                pendingFolRegions.add(regionKey(Math.floor(job[0] * Reactor3D.FOLIAGE_CHUNK / folReg), Math.floor(job[1] * Reactor3D.FOLIAGE_CHUNK / folReg)));
            }
        }
        let made = 0, built = 0;
        const builtMeshes = [];
        const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
        const started = shared ? shared.started : clock();
        const unseenWarm = !!(Reactor3D.ShaderWarmup && Reactor3D.ShaderWarmup.unseenUntil > started);
        const buildMs = shared ? shared.buildMs : (unseenWarm && this.UNSEEN_BUILD_MS > 0 ? this.UNSEEN_BUILD_MS : this.BUILD_MS);
        // Pre-register every dirty layered batch's materials up front so LayeredPieces reaches its final
        // layer count once instead of rebuilding 15+ MB DataArrayTextures multiple times as batches trickle in.
        let layeredCacheReady = true;
        if (lpOn && !pieceStreaming) {
            let hasDirtyLayered = false;
            for (const batch of state.batches.values()) {
                if (!batch.dirty || !batch.layered || batch.members.length < 2) continue;
                hasDirtyLayered = true;
                for (let i = 0; i < batch.members.length; i++) LP.register(mapScene, batch.members[i].material);
            }
            if (hasDirtyLayered && !unseenWarm && LP.prepareCache) {
                const frame = typeof Graphics !== "undefined" && Graphics ? Graphics.frameCount : 0;
                const neighborBusy = !!(Reactor3D.Neighbors && frame > 0 && Reactor3D.Neighbors._builtAt === frame);
                if (neighborBusy) {
                    layeredCacheReady = false;
                    state.more = true;
                } else {
                    const remain = Math.max(0.5, buildMs - (clock() - started));
                    if (!LP.prepareCache(mapScene, remain)) {
                        layeredCacheReady = false;
                        state.more = true;
                        if (shared) shared.made++;
                    }
                }
            }
        }
        for (const [key, batch] of state.batches) {
            if (!batch.dirty) continue;
            // While piece chunks are actively streaming into a neighbor/arrival scene, wait until the piece queue
            // finishes before merging piece batches or building LayeredPieces texture arrays (avoids O(N^2) rebuilds).
            const first = batch.members[0], cell = first && first.userData.rrBatchCell;
            if (pieceStreaming && (batch.layered || (first && first.userData && first.userData.pieces))) {
                if (batch.mesh && batch.lost) { this.drop(batch); for (const member of batch.members) this.reveal(member); }
                continue;
            }
            if (!layeredCacheReady && batch.layered) {
                if (batch.mesh && batch.lost) { this.drop(batch); for (const member of batch.members) this.reveal(member); }
                continue;
            }
            // At most BUILD_MS of merging a refresh (one batch at least): after a border crossing every region's
            // batches were made again in one frame, 8 to 19 ms a frame for several frames (2026-11-07). One left
            // for a later frame draws as it did, or, having lost a chunk, as its chunks until it is made again.
            const anyMade = shared ? shared.made : made;
            if (anyMade && clock() - started >= buildMs) {
                if (batch.mesh && batch.lost) { this.drop(batch); for (const member of batch.members) this.reveal(member); }
                state.more = true;
                continue;
            }
            if (batch.members.length > 1 && first.userData.rrFoliageChunk && pendingFolRegions
                && pendingFolRegions.has(regionKey(Math.floor(cell.x / folReg), Math.floor(cell.y / folReg)))) {
                if (batch.mesh) { this.drop(batch); for (const member of batch.members) this.reveal(member); }
                state.pending = true;
                continue;
            }
            if (batch.members.length > 1 && first.userData.rrBushChunk !== undefined && pendingRegions
                && pendingRegions.has(regionKey(Math.floor(cell.x / this.REGION), Math.floor(cell.y / this.REGION)))) {
                if (batch.mesh) { this.drop(batch); for (const member of batch.members) this.reveal(member); }
                state.pending = true;
                continue;
            }
            // Plants merge as a job over as many refreshes as it takes (mergeInstancedJob), their chunks drawn
            // as themselves meanwhile if the batch lost one, else under the batch as it stood.
            let ready = null;
            if (batch.members.length > 1 && batch.members[0].geometry.isInstancedBufferGeometry) {
                if (batch.mesh && batch.lost) { this.drop(batch); for (const member of batch.members) this.reveal(member); batch.lost = false; }
                if (!batch.job) batch.job = this.mergeInstancedJob(batch.members);
                made++;
                if (shared) shared.made++;
                if (!batch.job.step(started + buildMs)) { state.more = true; continue; }
                ready = batch.job.geometry;
                batch.job = null;
            }
            batch.dirty = false;
            batch.lost = false;
            const hidden = !!batch.mesh;
            this.drop(batch);
            if (!batch.members.length) { state.batches.delete(key); continue; }
            // One chunk alone in its region is drawn as itself, and stays listed for a neighbour to join.
            if (batch.members.length < 2) { if (hidden) this.reveal(batch.members[0]); continue; }
            this.build(batch, ready, mapScene);
            made++;
            if (shared) shared.made++;
            built++;
            if (batch.mesh) builtMeshes.push(batch.mesh);
        }
        if (lpOn && !pieceStreaming && layeredCacheReady && mapScene._layeredPieces) {
            const lp = mapScene._layeredPieces;
            const needAlbedo = lp.albedoCount !== lp.list.length;
            // During live play, wait until all dirty batches finish registering materials (!state.more) before
            // rebuilding & mipmapping the full 2D DataArrayTexture so neighbor streaming builds it ONCE instead of 5-10x!
            if (!unseenWarm && state.more && (needAlbedo || lp.detailDirty || lp.detailCount !== lp.list.length)) {
                lp.needDetailSync = true;
            } else if (!needAlbedo && !unseenWarm && built > 0 && clock() - started >= buildMs) {
                lp.needDetailSync = true;
                state.more = true;
            } else {
                LP.syncTextures(mapScene);
            }
        }
        if (builtMeshes.length && Reactor3D.Shadows && Reactor3D.Shadows.invalidate) Reactor3D.Shadows.invalidate(builtMeshes);
        if (built) state.builds = (state.builds || 0) + built;
        state.counts.clear();
        for (const batch of state.batches.values()) {
            state.counts.set(batch.parent, batch.parent.children.length);
            if (batch.parent._rrBatchedChunks) state.counts.set(batch.parent._rrBatchedChunks, batch.parent._rrBatchedChunks.children.length);
        }
    },

    /** Refreshes between looks at a scene's batches when nothing seemed to change. */
    CHECK_EVERY: 60,
    /** Foliage instanced batch region size in tiles (48 balances low draw calls with sharp distance-rank culling). */
    REGION_FOLIAGE: 48,
    /** Milliseconds of batches made in one refresh; the rest on the refreshes after. */
    BUILD_MS: 2,
    /** Milliseconds of batching per frame during unseen arrival loads so LayeredPieces packs in 1-2 passes instead of 30+ (0: BUILD_MS). */
    UNSEEN_BUILD_MS: 48,

    /** Whether a group holding batches has another number of children than at the last look, or has left its scene. */
    groupsChanged(state) {
        for (const [group, count] of state.counts) if (group.children.length !== count || !group.parent) return true;
        return false;
    },

    /** A batch's mesh made from its members' arrays, the members hidden. */
    build(batch, made, mapScene) {
        const members = batch.members, first = members[0];
        let material = batch.material;
        let layerIds = null;
        if (batch.layered && mapScene && Reactor3D.LayeredPieces) {
            const LP = Reactor3D.LayeredPieces;
            layerIds = new Int16Array(members.length);
            let ok = true;
            for (let i = 0; i < members.length; i++) {
                const id = LP.register(mapScene, members[i].material);
                if (id < 0) { ok = false; break; }
                layerIds[i] = id;
            }
            if (ok) material = LP.materialFor(mapScene, batch.mode);
            else layerIds = null;
        } else if (batch.colorGlass) {
            material = this.colorGlassMaterialFor(this.own(first.material));
        }
        const geometry = made || (first.geometry.isInstancedBufferGeometry ? this.mergeInstanced(members) : this.merge(members, layerIds, !!batch.colorGlass));
        if (this.FREE_ARRAYS) {
            // Only the batch's own arrays: an instanced template is the chunks' shared one.
            for (const name in geometry.attributes) {
                const a = geometry.attributes[name];
                if (!first.geometry.isInstancedBufferGeometry || a.isInstancedBufferAttribute) a.onUploadCallback = this._dropArray;
            }
            if (geometry.index && !first.geometry.isInstancedBufferGeometry) geometry.index.onUploadCallback = this._dropArray;
        }
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = first.name || "batch";
        mesh.renderOrder = first.renderOrder;
        mesh.layers.mask = first.layers.mask;
        mesh.castShadow = first.castShadow;
        mesh.receiveShadow = first.receiveShadow;
        mesh.frustumCulled = first.frustumCulled;
        if (first.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender) mesh.onBeforeRender = first.onBeforeRender;
        // Picks, sight lines and the editor's ray find the chunks, never their copy.
        mesh.raycast = function() {};
        mesh.userData.rrBatch = batch;
        if (first.userData.pieces) { mesh.userData.pieces = true; mesh.userData.pieceMaterial = first.userData.pieceMaterial; }
        if (first.userData.rrBushChunk !== undefined) {
            const info = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity, y0: Infinity, y1: -Infinity };
            for (const m of members) {
                const c = m.userData.rrBushBounds;
                if (!c) continue;
                info.x0 = Math.min(info.x0, c.x0); info.z0 = Math.min(info.z0, c.z0); info.x1 = Math.max(info.x1, c.x1); info.z1 = Math.max(info.z1, c.z1);
                info.y0 = Math.min(info.y0, c.y0); info.y1 = Math.max(info.y1, c.y1);
            }
            if (Number.isFinite(info.x0)) mesh.userData.rrBushBounds = info;
        }
        if (first.userData.rrFoliageChunk) {
            // The region's footprint, for the distance cull and the thinning (key -1: no chunk's, so an edit's removal by key passes it by).
            const info = { count: geometry.instanceCount, x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity, y0: Infinity, y1: -Infinity, layer: first.userData.rrFoliageChunk.layer, key: -1 };
            for (const m of members) {
                const c = m.userData.rrFoliageChunk;
                info.x0 = Math.min(info.x0, c.x0); info.z0 = Math.min(info.z0, c.z0); info.x1 = Math.max(info.x1, c.x1); info.z1 = Math.max(info.z1, c.z1);
                info.y0 = Math.min(info.y0, c.y0); info.y1 = Math.max(info.y1, c.y1);
            }
            mesh.userData.rrFoliageChunk = info;
        }
        mesh.matrixAutoUpdate = false;
        batch.parent.add(mesh);
        // Forced: a mesh that never had its matrix made is not marked for an update, and three's walk passes it by
        // in a world that stands still (Reactor3D.Neighbors.still): unforced, a neighbour's batch stood at the map's
        // own origin, its rocks inside the map played (owner, 2026-12-09).
        mesh.updateWorldMatrix(true, false, true);
        batch.mesh = mesh;
        const S = Reactor3D.Shadows;
        const casts = first.userData.reactorShadowCaster === "static" && S && S.markCaster;
        if (casts) S.markCaster(mesh, false);
        const hideInGroup = this.HIDE_IN_GROUP && first.userData.pieces && !first.userData.rrFoliageChunk && first.userData.rrBushChunk === undefined;
        let holder = null;
        if (hideInGroup) {
            holder = batch.parent._rrBatchedChunks;
            if (!holder || holder.parent !== batch.parent) {
                holder = batch.parent._rrBatchedChunks = new THREE.Group();
                holder.name = "batched-chunks";
                holder.visible = false;
                holder.matrixAutoUpdate = false;
                holder.updateMatrix();
                batch.parent.add(holder);
                holder.updateMatrixWorld(true);
                holder.matrixWorldAutoUpdate = false;
            }
        }
        for (const m of members) {
            m.visible = false;
            // Its batch draws it: three's walk of the scene's matrices passes it by until it is drawn as itself again
            // (`reveal`). North Haven holds 1,476 such chunks, each a call of that walk every frame for a matrix that
            // never moves (the laptop, 2026-11-08). Its world matrix is brought up to date first.
            m.updateMatrixWorld(true);
            m.matrixWorldAutoUpdate = false;
            if (holder && m.parent === batch.parent) {
                m.userData.rrBatchOrigin = batch.parent;
                holder.add(m);
            }
            if (casts && S._static) S._static.delete(m);
        }
        this._markWebGpuGroupDirty(batch.parent);
        this._buildGen = ((this._buildGen || 0) + 1) | 0;
    },

    /** A batch's mesh taken out and let go of; the members stay hidden until `show`. */
    drop(batch) {
        const mesh = batch.mesh;
        if (!mesh) return;
        this._markWebGpuGroupDirty(mesh.parent || batch.parent);
        batch.mesh = null;
        if (mesh.parent) mesh.parent.remove(mesh);
        if (Reactor3D.Shadows && Reactor3D.Shadows._static) Reactor3D.Shadows._static.delete(mesh);
        mesh.geometry.dispose();
        this._buildGen = ((this._buildGen || 0) + 1) | 0;
    },

    /** A chunk out of its batch, drawn as itself again if the batch's mesh stood for it. */
    leave(m, batch) {
        if (m.userData.rrBatchedIn === batch) delete m.userData.rrBatchedIn;
        if (batch.mesh) this.reveal(m);
    },

    /** A chunk drawn as itself, and casting as itself. */
    reveal(m) {
        const origin = m.userData && m.userData.rrBatchOrigin;
        if (origin && m.parent && m.parent === origin._rrBatchedChunks) {
            origin.add(m);
        }
        if (m.userData && m.userData.rrBatchOrigin) delete m.userData.rrBatchOrigin;
        m.visible = true;
        if (m.matrixWorldAutoUpdate === false) { m.matrixWorldAutoUpdate = true; m.updateMatrixWorld(true); }
        const S = Reactor3D.Shadows;
        if (m.parent && m.userData.reactorShadowCaster === "static" && S && S._static) { S._static.add(m); if (S.invalidate) S.invalidate(m); }
    },

    /** Every batch of a scene taken apart: its chunks drawn as themselves (`forget`: the scene is going, and nothing is kept). */
    release(mapScene, forget) {
        const state = mapScene && mapScene._drawBatches;
        if (state) {
            for (const batch of state.batches.values()) {
                // A scene that is going keeps nothing: its chunks are not shown again, nor handed back to the shadows'
                // list of still casters (they were, after the shadows had already forgotten the scene, and stayed).
                for (const m of batch.members) {
                    if (forget) { if (m.userData.rrBatchedIn === batch) delete m.userData.rrBatchedIn; continue; }
                    this.leave(m, batch);
                    if (m.parent) state.fresh.push(m);
                }
                this.drop(batch);
            }
            state.batches.clear();
            state.pending = false;
            state.pendingQueue = null;
            if (forget) state.fresh.length = 0;
        }
        if (forget) { if (mapScene) mapScene._drawBatches = null; this._scenes.delete(mapScene); }
    },

    /** Plain meshes end to end: each attribute copied, an index offset by the vertices before it. */
    merge(members, layerIds, bakeGlass) {
        const first = members[0].geometry, names = Object.keys(first.attributes);
        let vertices = 0, indices = 0, anyIndex = false;
        for (const m of members) { vertices += m.geometry.attributes.position.count; if (m.geometry.index) anyIndex = true; }
        const geometry = new THREE.BufferGeometry();
        for (const name of names) {
            const a = first.attributes[name];
            const array = new a.array.constructor(vertices * a.itemSize);
            let at = 0;
            for (const m of members) { const src = m.geometry.attributes[name].array; array.set(src.length === m.geometry.attributes[name].count * a.itemSize ? src : src.subarray(0, m.geometry.attributes[name].count * a.itemSize), at); at += m.geometry.attributes[name].count * a.itemSize; }
            geometry.setAttribute(name, new THREE.BufferAttribute(array, a.itemSize, a.normalized));
        }
        if (bakeGlass) {
            const rgba = new Float32Array(vertices * 4);
            let at = 0;
            for (let i = 0; i < members.length; i++) {
                const m = members[i], mat = m.material, count = m.geometry.attributes.position.count;
                const r = mat && mat.color ? mat.color.r : 1, g = mat && mat.color ? mat.color.g : 1, b = mat && mat.color ? mat.color.b : 1;
                const op = mat && mat.opacity !== undefined ? mat.opacity : 1;
                for (let k = 0; k < count; k++) {
                    rgba[at++] = r; rgba[at++] = g; rgba[at++] = b; rgba[at++] = op;
                }
            }
            geometry.setAttribute("color", new THREE.BufferAttribute(rgba, 4));
        }
        if (layerIds) {
            const layers = new Float32Array(vertices);
            let at = 0;
            for (let i = 0; i < members.length; i++) {
                const count = members[i].geometry.attributes.position.count;
                layers.fill(layerIds[i], at, at + count);
                at += count;
            }
            geometry.setAttribute("rrPieceLayer", new THREE.BufferAttribute(layers, 1));
        }
        if (anyIndex) {
            for (const m of members) indices += m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count;
            const index = vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
            let at = 0, base = 0;
            for (const m of members) {
                const vCount = m.geometry.attributes.position.count;
                if (m.geometry.index) {
                    const src = m.geometry.index.array, n = m.geometry.index.count;
                    if (base === 0) index.set(n === src.length ? src : src.subarray(0, n), 0);
                    else for (let i = 0; i < n; i++) index[at + i] = src[i] + base;
                    at += n;
                } else {
                    for (let i = 0; i < vCount; i++) index[at + i] = base + i;
                    at += vCount;
                }
                base += vCount;
            }
            geometry.setIndex(new THREE.BufferAttribute(index, 1));
        }
        this.bound(geometry, members);
        return geometry;
    },

    /**
     * Instanced chunks of one template end to end, the instances in order of
     * the sort component (each chunk's already are: a k-way merge), so a
     * share of the region drawn from the front is the same share of each.
     */
    /** The members' instances in one geometry, in order of their thinning share: the whole job at once. */
    mergeInstanced(members) {
        const job = this.mergeInstancedJob(members);
        job.step(Infinity);
        return job.geometry;
    },

    /**
     * The same merge as a job that can stop and go on (`step(deadline)`, true once done, then `geometry`): each
     * chunk is in order already, so a heap of the chunks' next shares picks the next instance; the order is worked
     * out first and each attribute copied after. A region of grass was 9 to 11 ms in one frame, frame after frame
     * after a border crossing (2026-11-07).
     */
    mergeInstancedJob(members) {
        const first = members[0].geometry, sort = members[0].userData.rrBatchCell.sort;
        const n = members.length, counts = new Int32Array(n), at = new Int32Array(n), keys = [];
        let total = 0;
        for (let j = 0; j < n; j++) { const a = members[j].geometry.attributes[sort.name]; counts[j] = a.count; keys.push(a.array); total += a.count; }
        const stride = first.attributes[sort.name].itemSize, c = sort.component;
        const heap = new Int32Array(n), value = new Float64Array(n);
        let size = 0;
        const less = (x, y) => value[x] < value[y] || (value[x] === value[y] && x < y);
        const down = i => {
            for (;;) {
                const l = 2 * i + 1, r = l + 1;
                let m = i;
                if (l < size && less(heap[l], heap[m])) m = l;
                if (r < size && less(heap[r], heap[m])) m = r;
                if (m === i) return;
                const t = heap[i]; heap[i] = heap[m]; heap[m] = t; i = m;
            }
        };
        for (let j = 0; j < n; j++) if (counts[j] > 0) { value[j] = keys[j][c]; heap[size++] = j; }
        for (let i = (size >> 1) - 1; i >= 0; i--) down(i);
        const fromList = new Uint16Array(total), fromIndex = new Int32Array(total);
        const names = Object.keys(first.attributes).filter(name => first.attributes[name].isInstancedBufferAttribute);
        let k = 0, attribute = 0, copied = 0, done = false, built = null;
        const outs = names.map(name => { const a = first.attributes[name]; return { name, a, size: a.itemSize, src: members.map(m => m.geometry.attributes[name].array), array: new a.array.constructor(total * a.itemSize) }; });
        const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
        const job = {
            members: members.slice(),
            geometry: null,
            step(deadline) {
                if (done) return true;
                // The order, a thousand instances between looks at the clock.
                while (k < total) {
                    const end = Math.min(total, k + 1024);
                    for (; k < end; k++) {
                        const j = heap[0];
                        fromList[k] = j; fromIndex[k] = at[j]++;
                        if (at[j] < counts[j]) value[j] = keys[j][at[j] * stride + c];
                        else heap[0] = heap[--size];
                        down(0);
                    }
                    if (k < total && clock() >= deadline) return false;
                }
                // Each attribute after it.
                while (attribute < outs.length) {
                    const o = outs[attribute], w = o.size, src = o.src, array = o.array;
                    const end = Math.min(total, copied + 8192);
                    for (; copied < end; copied++) {
                        const s = src[fromList[copied]], f = fromIndex[copied] * w, t = copied * w;
                        for (let q = 0; q < w; q++) array[t + q] = s[f + q];
                    }
                    if (copied >= total) { attribute++; copied = 0; }
                    if (attribute < outs.length && clock() >= deadline) return false;
                }
                const geometry = new THREE.InstancedBufferGeometry();
                for (const name of Object.keys(first.attributes)) if (!first.attributes[name].isInstancedBufferAttribute) geometry.setAttribute(name, first.attributes[name]);
                if (first.index) geometry.setIndex(first.index);
                for (const o of outs) geometry.setAttribute(o.name, new THREE.InstancedBufferAttribute(o.array, o.size, o.a.normalized, o.a.meshPerAttribute));
                geometry.instanceCount = total;
                Reactor3D.DrawBatches.bound(geometry, members);
                job.geometry = geometry;
                done = true;
                return true;
            }
        };
        return job;
    },

    /** The merged bounds: the members' boxes joined (each measured once). */
    bound(geometry, members) {
        const box = new THREE.Box3();
        for (const m of members) {
            if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
            box.union(m.geometry.boundingBox);
        }
        geometry.boundingBox = box;
        geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    },

    /** Draws and batches standing now, for the perf tools. */
    stats() {
        let batches = 0, members = 0;
        for (const mapScene of this._scenes) {
            const state = mapScene._drawBatches;
            if (!state) continue;
            for (const batch of state.batches.values()) if (batch.mesh) { batches++; members += batch.members.length; }
        }
        return { batches, members };
    }
};

// A scene cleared lets go of its batches' meshes (the chunks go with `_meshes`).
if (typeof Reactor3D.MapScene.prototype.clear === "function" && !Reactor3D.MapScene.prototype.clear.__rrBatches) {
    const clear = Reactor3D.MapScene.prototype.clear;
    Reactor3D.MapScene.prototype.clear = function() {
        Reactor3D.DrawBatches.release(this, true);
        if (Reactor3D.LayeredPieces) Reactor3D.LayeredPieces.dispose(this);
        return clear.apply(this, arguments);
    };
    Reactor3D.MapScene.prototype.clear.__rrBatches = true;
}

/**
 * Lay every piece down, cast into the static shadow rows. `later`: the chunks are only listed, in the
 * order they would have been laid, and layQueuedPieces lays them a few a frame (a map opened in the game,
 * a neighbor's world): a village of a few thousand pieces is otherwise one long frame.
 */
Reactor3D.MapScene.prototype.addPieces = function(mapData, load, later) {
    this._pieceMeshes = this._pieceMeshes || [];
    // A new build: rock chunks still meshing for the last one are not laid into this one.
    this._rockGeneration = (this._rockGeneration || 0) + 1;
    this._rockPending = new Map();
    this._pieceQueue = null;
    if (!Reactor3D.hasPieces(mapData)) return;
    if (!later) { this.layPieceChunks(mapData, load, null); return; }
    const { byChunk, rocks } = Reactor3D.pieceChunkLists(mapData, null);
    this._pieceQueue = { mapData, load, chunks: Array.from(byChunk), rocks };
};

/**
 * Lay queued chunks (addPieces with `later`) until `budget` milliseconds have gone, one at least; the
 * rocks after the rest, as a whole map's are laid (those round the player meshed now, the rest on the
 * background meshers). True when nothing is left to lay.
 */
Reactor3D.MapScene.prototype.layQueuedPieces = function(budget) {
    const queue = this._pieceQueue;
    if (!queue || !this._scene) { this._pieceQueue = null; return true; }
    const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
    const start = clock();
    const limit = budget || 0;
    let laidAny = false;
    // The index every piece asks of its neighbors, a part at a time too.
    if (limit > 0 && queue.mapData && !Reactor3D.stepPieceIndex(queue.mapData, limit)) return false;
    while (queue.active || queue.chunks.length) {
        if (!queue.active) {
            const [key, byMaterial] = queue.chunks.shift();
            if (limit > 0 && byMaterial && byMaterial.size) {
                queue.active = { key, lists: Array.from(byMaterial.values()), index: 0 };
            } else {
                this.layPieceChunk(key, byMaterial, queue.mapData, queue.load);
                laidAny = true;
                if (queue.chunks.length && clock() - start >= limit) return false;
                continue;
            }
        }
        const act = queue.active;
        while (act.index < act.lists.length) {
            const list = act.lists[act.index];
            const making = act.making || (act.making = Reactor3D.pieceGeometrySteps(list, queue.mapData, true));
            let made = making.next();
            while (!made.done) {
                if (limit > 0 && clock() - start >= limit) return false;
                made = making.next();
            }
            act.making = null; act.index++;
            this.addPieceChunkMesh(act.key, list[0].material, Reactor3D.pieceSurface(list[0]), made.value, queue.load);
            laidAny = true;
            if ((act.index < act.lists.length || queue.chunks.length) && clock() - start >= limit) {
                if (act.index >= act.lists.length) queue.active = null;
                return false;
            }
        }
        queue.active = null;
        if (queue.chunks.length && clock() - start >= limit) return false;
    }
    if (queue.rocks.length) {
        if (laidAny && limit > 0 && clock() - start >= limit) return false;
        this._pieceQueue = null;
        this.layRockChunks(queue.mapData, queue.load, queue.rocks, null);
        return true;
    }
    this._pieceQueue = null;
    return true;
};

/**
 * Lay the pieces down again after an edit. Only the chunks `region`
 * (cell bounds {x0, y0, x1, y1}, inclusive; null for all) touches are
 * dropped and laid again; the tiles, ground, room, sky and every other
 * chunk stay as they are. Returns the meshes laid.
 */
Reactor3D.MapScene.prototype.updatePieces = function(mapData, load, region) {
    let keys = null;
    // A rock melts into its neighbours a little past its own box: relay the chunks that far round an edit.
    if (region && Reactor3D.hasRocks(mapData)) region = { x0: region.x0 - 3, y0: region.y0 - 3, x1: region.x1 + 3, y1: region.y1 + 3 };
    if (region) {
        keys = [];
        const size = Reactor3D.PIECE_CHUNK;
        for (let cy = Math.floor(Math.max(0, region.y0) / size); cy <= Math.floor(Math.max(0, region.y1) / size); cy++) {
            for (let cx = Math.floor(Math.max(0, region.x0) / size); cx <= Math.floor(Math.max(0, region.x1) / size); cx++) keys.push(cx * 65536 + cy);
        }
    }
    const wanted = keys ? new Set(keys) : null;
    const ghosts = [];
    for (const ghost of this._pieceGhosts || []) {
        if (wanted && !wanted.has(ghost.userData.pieceChunk)) { ghosts.push(ghost); continue; }
        if (ghost.parent) ghost.parent.remove(ghost);
    }
    this._pieceGhosts = ghosts;
    const kept = [];
    for (const mesh of this._pieceMeshes || []) {
        if (wanted && !wanted.has(mesh.userData.pieceChunk)) { kept.push(mesh); continue; }
        if (mesh.parent) mesh.parent.remove(mesh);
        if (mesh.userData.rrSight) Reactor3D.WaterSight.forget(mesh);
        mesh.geometry.dispose();
        const at = this._meshes.indexOf(mesh);
        if (at >= 0) this._meshes.splice(at, 1);
        if (Reactor3D.Shadows && Reactor3D.Shadows._static) Reactor3D.Shadows._static.delete(mesh);
    }
    this._pieceMeshes = kept;
    if (this._piecesGroup) this._piecesGroup.__rrBundleDirty = true;
    if (this._scene) this._scene.__rrBundleDirty = true;
    const before = kept.length;
    if (Reactor3D.hasPieces(mapData)) this.layPieceChunks(mapData, load, keys);
    if (Reactor3D.Shadows && Reactor3D.Shadows.invalidate) Reactor3D.Shadows.invalidate();
    return this._pieceMeshes.slice(before);
};

/** The one clock every water sheet reads. */
Reactor3D.waterUniforms = function() {
    if (!this._waterUniforms) this._waterUniforms = { rrWaveTime: { value: 0 } };
    return this._waterUniforms;
};

/**
 * A river's image, in place of three's plain lookup: sampled at the world
 * point carried back along the flow twice, half a cycle apart, and faded
 * from one to the other (a flow map), so it runs downstream forever without
 * stretching. One image per tile, as a pond's. It is the surface's detail,
 * not its colour (RIVER_SHADE_GLSL colours it by depth): `rrBright` is how
 * light the running image is against its own average, `rrLines` the
 * current's streaks, `rrFoam` the white water where it runs fast, and
 * `rrRipple` a slope worked out from the running image, which tilts the
 * surface so the sun's glints ride downstream with it.
 */
Reactor3D.RIVER_MAP_GLSL = [
    "float rrFoam = 0.0, rrBright = 0.5, rrLines = 0.0;",
    "vec2 rrRipple = vec2(0.0);",
    "#ifdef USE_MAP",
    "{",
    "\tfloat rrCycle = rrWaveTime * 0.5;",
    "\tfloat rrPhaseA = fract(rrCycle), rrPhaseB = fract(rrCycle + 0.5);",
    "\tfloat rrFade = abs(1.0 - 2.0 * rrPhaseA);",
    // Two seconds a cycle: the image moves the flow's speed times two in one.
    "\tvec2 rrRun = vec2(vRRFlow.x, -vRRFlow.y) * 2.0;",
    "\tvec2 rrBase = vec2(vRRWorldPos.x, -vRRWorldPos.z);",
    "\tvec4 rrA = texture2D(map, rrBase - rrRun * rrPhaseA);",
    "\tvec4 rrB = texture2D(map, rrBase - rrRun * rrPhaseB + vec2(0.37, 0.61));",
    "\tvec4 rrRunning = mix(rrA, rrB, rrFade);",
    // The current's lines: the same image drawn out three times longer along the flow and
    // carried down it, its bright parts kept as streaks; none where the water stands still.
    "\tfloat rrSpeed = length(vRRFlow);",
    "\tvec2 rrAlong = rrSpeed > 0.01 ? rrRun / (2.0 * rrSpeed) : vec2(1.0, 0.0);",
    "\tvec2 rrAcross = vec2(-rrAlong.y, rrAlong.x);",
    "\tvec2 rrDrawn = vec2(dot(rrBase, rrAlong) * 0.33, dot(rrBase, rrAcross) * 1.4);",
    "\tfloat rrShift = rrSpeed * 2.0 * 0.33;",
    "\tfloat rrLineA = dot(texture2D(map, rrDrawn - vec2(rrShift * rrPhaseA, 0.0) + vec2(0.13, 0.29)).rgb, vec3(0.3, 0.59, 0.11));",
    "\tfloat rrLineB = dot(texture2D(map, rrDrawn - vec2(rrShift * rrPhaseB, 0.0) + vec2(0.71, 0.47)).rgb, vec3(0.3, 0.59, 0.11));",
    // Brightness against the image's own average (its smallest mip), so any water picture foams alike.
    "\tfloat rrMean = dot(textureLod(map, vec2(0.5), 12.0).rgb, vec3(0.3, 0.59, 0.11));",
    "\tfloat rrLineRaw = 0.5 + (mix(rrLineA, rrLineB, rrFade) - rrMean) * 5.0;",
    "\trrLines = smoothstep(0.6, 0.85, rrLineRaw) * smoothstep(0.02, 0.4, rrSpeed);",
    "\trrBright = clamp(0.5 + (dot(rrRunning.rgb, vec3(0.3, 0.59, 0.11)) - rrMean) * 5.0, 0.0, 1.0);",
    // Ripples: three crossing wave trains, carried downstream as the image is (two phases, faded),
    // their slope worked out exactly, so a glint is a smooth highlight that rides the current.
    "\tvec2 rrWA = rrBase - rrRun * rrPhaseA, rrWB = rrBase - rrRun * rrPhaseB + vec2(0.71, 0.29);",
    "\tvec2 rrK1 = rrAlong * 4.2 + rrAcross * 1.3, rrK2 = rrAlong * 2.6 - rrAcross * 3.4, rrK3 = rrAlong * 7.1 + rrAcross * 5.2;",
    "\tvec2 rrSlopeA = rrK1 * cos(dot(rrK1, rrWA)) * 0.5 + rrK2 * cos(dot(rrK2, rrWA) + 1.7) * 0.35 + rrK3 * cos(dot(rrK3, rrWA) + 0.4) * 0.15;",
    "\tvec2 rrSlopeB = rrK1 * cos(dot(rrK1, rrWB)) * 0.5 + rrK2 * cos(dot(rrK2, rrWB) + 1.7) * 0.35 + rrK3 * cos(dot(rrK3, rrWB) + 0.4) * 0.15;",
    // Calm water barely ripples; it roughens as it runs.
    "\trrRipple = mix(rrSlopeA, rrSlopeB, rrFade) * vec2(1.0, -1.0) * (0.25 + 0.75 * smoothstep(0.1, 1.2, rrSpeed));",
    // White water only where it is fast, and only its brightest, so rapids break up rather than turn white.
    "\trrFoam = clamp(vRRRapid * 0.8 * smoothstep(0.55, 0.85, rrBright + 0.1 * vRRRapid) + rrLines * 0.45 * vRRRapid, 0.0, 1.0);",
    "}",
    "#endif"
].join("\n");

/**
 * A river's colour and clarity, in place of a pond's: the water's own colour
 * by its depth (clear and green-brown over the shallows, so the bed shows,
 * dark blue-green in the middle of the channel), the running image as light
 * and shade on it, the current's streaks a little lighter, the sky caught at
 * a glancing angle (more as the eye drops toward the water), the sun's
 * glints riding the ripples downstream, a lacy foam where it laps the bank
 * and white water where it runs fast. Sets the names the shared tail reads:
 * rrTint, rrViewDir, rrWaveN, rrGlint, rrFresnel.
 */
Reactor3D.RIVER_SHADE_GLSL = [
    // The colours are before the light, which a sunny map lays on at two to three times: dark here is dark there.
    "\tvec3 rrShallow = vec3(0.10, 0.155, 0.105), rrDeep = vec3(0.008, 0.034, 0.04);",
    // A liquid of its own colour: lighter in the shallows. What a glowing one shines is added after the
    // map's light (rrWaterEmit), so this is the liquid as the light finds it.
    "\tif (rrWaterColour.w > 0.5) { rrShallow = rrWaterColour.rgb * 0.5; rrDeep = rrWaterColour.rgb * 0.22; }",
    "\tfloat rrDeepness = smoothstep(0.05, 1.1, vRRDepth);",
    "\tvec3 rrTint = mix(rrShallow, rrDeep, rrDeepness);",
    // A low sun to the north, the way the camera looks: its glints gather in a glittering path across
    // the water ahead, and only a ripple tilted well toward it flashes seen from above (an overhead
    // light glinted everywhere at once, and the river read as frosted glass).
    "\tvec3 rrLightDir = normalize(vec3(0.12, 0.55, -0.83));",
    "\tvec3 rrViewDir = normalize(cameraPosition - vRRWorldPos);",
    "\tfloat rrFar = smoothstep(25.0, 80.0, distance(cameraPosition, vRRWorldPos));",
    // The swell's slope and the running ripples', both fading out with distance.
    // How much it ripples follows the liquid's waves: tar barely stirs.
    "\tvec3 rrWaveN = normalize(mix(vRRWaveNormal + vec3(-rrRipple.x, 0.0, -rrRipple.y) * 0.035 * rrWaterForm.y, vec3(0.0, 1.0, 0.0), rrFar));",
    "\tvec3 rrHalf = normalize(rrLightDir + rrViewDir);",
    "\tfloat rrNdotH = max(dot(rrWaveN, rrHalf), 0.0);",
    // A tight sun glint, and a sparkle of points where the ripples face it just so.
    "\tfloat rrGlint = pow(rrNdotH, 500.0) * 1.4 + pow(rrNdotH, 60.0) * 0.12;",
    "\tfloat rrFresnel = 0.03 + 0.97 * pow(1.0 - max(dot(rrWaveN, rrViewDir), 0.0), 5.0);",
    // The body: the running image as light and shade, the streaks lighter.
    "\tvec3 rrBody = rrTint * (0.7 + 0.6 * rrBright) + vec3(0.03, 0.04, 0.04) * rrLines;",
    // The sky it catches: pale toward the horizon, deeper overhead.
    "\tvec3 rrSky = mix(vec3(0.24, 0.28, 0.31), vec3(0.11, 0.16, 0.23), clamp(reflect(-rrViewDir, rrWaveN).y, 0.0, 1.0));",
    "\tdiffuseColor.rgb = mix(rrBody, rrSky, clamp(rrFresnel * 0.7, 0.0, 0.6));",
    // Lace along the bank: where it is shallowest, broken up by the running image.
    "\tfloat rrShore = 1.0 - smoothstep(0.02, 0.2, vRRDepth);",
    // Water's own: a liquid of its own colour (tar, lava, slime) does not foam white at its edge.
    "\tfloat rrLace = rrShore * smoothstep(0.35, 0.7, rrBright + 0.35 * rrShore) * smoothstep(-0.02, 0.03, vRRDepth) * (1.0 - rrWaterColour.w);",
    "\tfloat rrWhite = clamp(max(rrFoam, rrLace * 0.75), 0.0, 1.0);",
    "\tdiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.44, 0.44), rrWhite) + vec3(rrGlint * 0.6) * (1.0 - rrWaterForm.z);",
    // Clear over the shallows, near opaque over the deep; the sky and the foam are not seen through.
    "\tfloat rrOpacity = mix(0.32, 0.95, rrDeepness);",
    // That is water's own clarity (0.6). The light let through moves in step with the slider: none at no
    // clarity (tar, lava), water's own at 0.6, more past it, on one straight line, so every part of the
    // slider shows wherever water lets any light through. Past water's own clarity a further share is let
    // through that grows from nothing (no corner where it begins): deep water, which lets little through,
    // opens as the clarity nears full.
    "\tfloat rrClearX = rrWaterForm.x / 0.6, rrClearOver = max(rrClearX - 1.0, 0.0) * 1.5;",
    "\tfloat rrThrough = (1.0 - rrOpacity) * rrClearX;",
    "\trrThrough += (1.0 - rrThrough) * 0.25 * rrClearOver * rrClearOver;",
    "\trrOpacity = 1.0 - clamp(rrThrough, 0.0, 1.0);",
    "\trrOpacity = max(rrOpacity, max(min(rrFresnel, 0.85), max(rrWhite, min(rrGlint, 1.0))));",
    // Gone over a third of a tile of depth: an opaque liquid's edge would show the cells' steps on a shorter one.
    "\tdiffuseColor.a *= rrOpacity * smoothstep(0.0, 0.3, vRRDepth) * vRREdge;"
].join("\n");

/**
 * The numbers of a glowing sheet's shine: WATER_GLOW_GLSL is written from
 * them and `waterGlowShine` works them outside a shader.
 */
Reactor3D.WATER_GLOW = {
    /** The liquid at rest, as a share of the look's shine (`waterShade().emit`). */
    base: 0.52,
    /** As much more on a crest of its swell, as much less in a trough. */
    swell: 0.16,
    /** More in the bright veins that wander over it, and their average where they are too fine for the picture's pixels. */
    vein: 0.8,
    veinFar: 0.125,
    /** How fast the veins wander on a liquid of full waves (a slow shimmer: they are well changed in three seconds, not in half a one). */
    stir: 0.14,
    /** The spread between ripples facing one way and the other, near the eye. */
    ripple: 0.16,
    /** The slow bands of brighter and dimmer liquid that drift through it. */
    drift: 0.16,
    /** How hot a vein burns at full glow, and the hottest. */
    hot: 0.42,
    hotMost: 0.55,
    /**
     * What heat does to the colour: each channel rises toward full by its own
     * strength (the power falls from 1 by `heat` times the heat), so the next
     * strongest comes up first (lava's veins go orange and yellow, not pink),
     * with `pale` times the heat of white in it.
     */
    heat: 1.3,
    pale: 0.3,
    /** How much of the lit liquid stands back at full glow, and how far what is left of it and what it mirrors take the glow's colour. */
    body: 0.6,
    tint: 0.85,
    /** How much harder it shines under a noon sky than at night: beside sunlit ground the same shine would look dull. */
    day: 0.35
};

/**
 * One point of a glowing sheet's shine as the shader works it: `swell` from
 * -1 (a trough) to 1 (a crest), `vein` from 0 to 1.4 (in a vein's core),
 * `drift` from -1 to 1, `facet` 0 to 1 (0.5 where no ripple shows). Into
 * `out`: `shine` (times the look's `emit`) and `hot` (its heat, times the glow).
 */
Reactor3D.waterGlowShine = function(swell, vein, drift, facet = 0.5, out = {}) {
    const g = this.WATER_GLOW;
    out.shine = (g.base + g.swell * swell + g.vein * vein) * (1 - g.ripple / 2 + g.ripple * facet) * (1 + g.drift * drift);
    out.hot = Math.min(g.hotMost, g.hot * vein);
    return out;
};

/** The colour a glowing liquid of colour `neon` ([r, g, b], its strongest channel 1) burns at heat `hot`, into `out`. */
Reactor3D.waterGlowHeated = function(neon, hot, out = [0, 0, 0]) {
    const g = this.WATER_GLOW;
    for (let i = 0; i < 3; i++) { const v = Math.pow(Math.max(neon[i], 1e-4), 1 - g.heat * hot); out[i] = v + (1 - v) * g.pale * hot; }
    return out;
};

/**
 * What a glowing sheet shines, after RIVER_SHADE_GLSL has coloured it. The
 * glow takes the sheet over as it rises: what the map's light makes of the
 * liquid stands back (a noon sun on it would wash the shine pale), and what
 * is left of that, the sky it catches and the world it mirrors, takes the
 * glow's colour, so the sheet stays one saturated colour at any time of day.
 * The surface is read in the shine itself: dimmer in the troughs of its
 * swell and brighter on the crests and on the ripples that face one way;
 * bright veins wander over it as light does over the bed of a pool, slower
 * on a liquid that barely stirs, and burn hot at their cores (paler, each
 * channel up by its own strength: purple toward lilac, lava toward orange
 * and yellow); slow bands of brighter liquid drift through it; and under a bright
 * sky it shines harder, so it still stands over sunlit ground. The veins are
 * worked out in the map's own tiles, turned off its grid and pushed about by
 * a wide slow wave so their repeat is never seen as one, and give way to
 * their average where they would be finer than the picture's pixels. Sets
 * `rrWaterEmit` (added once the map's light is laid on: shineAfterLight),
 * `rrGlowTint` for the mirror and `rrMirrorShare`, which the mirror writes:
 * where the surface mirrors, that much less of the shine comes through it.
 * With no glow every factor here is one, the shine nothing, and none of the
 * veins' arithmetic is run.
 */
Reactor3D.WATER_GLOW_GLSL = (g => [
    "\tvec3 rrGlowTint = mix(vec3(1.0), rrWaterGlow.rgb, " + g.tint.toFixed(2) + " * rrWaterForm.w);",
    "\tdiffuseColor.rgb *= rrGlowTint * (1.0 - " + g.body.toFixed(2) + " * rrWaterForm.w);",
    "\tfloat rrMirrorShare = 0.0;",
    "\tif (rrWaterGlow.w > 0.0) {",
    "\t\tvec2 rrAt = vRRWorldPos.xz;",
    "\t\tvec2 rrU = vec2(0.891 * rrAt.x - 0.454 * rrAt.y, 0.454 * rrAt.x + 0.891 * rrAt.y) * 0.42",
    "\t\t\t+ 0.9 * vec2(sin(dot(rrAt, vec2(0.071, 0.113)) + rrWaveTime * 0.05), cos(dot(rrAt, vec2(0.127, -0.059)) - rrWaveTime * 0.04));",
    "\t\tfloat rrFine = 1.0 - smoothstep(0.1, 0.4, length(fwidth(rrU)));",
    "\t\tfloat rrVein = " + g.veinFar.toFixed(3) + ";",
    "\t\tif (rrFine > 0.0) {",
    // How fast it stirs follows the liquid's waves: lava's veins crawl.
    "\t\t\tfloat rrStir = (rrWaveTime + 40.0) * " + g.stir.toFixed(2) + " * mix(0.25, 1.0, clamp(rrWaterForm.y, 0.0, 1.0));",
    "\t\t\tvec2 rrP = mod(rrU, 6.2831853) - 250.0, rrI = rrP;",
    "\t\t\tfloat rrC = 1.0;",
    "\t\t\tfor (int n = 0; n < 4; n++) {",
    "\t\t\t\tfloat rrTn = rrStir * (1.0 - 3.5 / float(n + 1));",
    "\t\t\t\trrI = rrP + vec2(cos(rrTn - rrI.x) + sin(rrTn + rrI.y), sin(rrTn - rrI.y) + cos(rrTn + rrI.x));",
    "\t\t\t\trrC += 1.0 / length(vec2(rrP.x / (sin(rrI.x + rrTn) / 0.005), rrP.y / (cos(rrI.y + rrTn) / 0.005)));",
    "\t\t\t}",
    "\t\t\trrVein = mix(rrVein, min(pow(abs(1.17 - pow(rrC * 0.25, 1.4)), 8.0), 1.4), rrFine);",
    "\t\t}",
    // The ripples fade out with distance, as the surface's slope does.
    "\t\tfloat rrFacet = mix(clamp(0.5 + dot(rrRipple, vec2(0.6, -0.8)) * 0.6 * rrWaterForm.y, 0.0, 1.0), 0.5, rrFar);",
    "\t\tfloat rrDrift = sin(dot(rrAt, vec2(0.13, 0.09)) + rrWaveTime * 0.31) * sin(dot(rrAt, vec2(-0.07, 0.16)) - rrWaveTime * 0.23);",
    "\t\tfloat rrShine = (" + g.base.toFixed(2) + " + " + g.swell.toFixed(2) + " * vRRSwell + " + g.vein.toFixed(2) + " * rrVein) * (" + (1 - g.ripple / 2).toFixed(2) + " + " + g.ripple.toFixed(2) + " * rrFacet) * (1.0 + " + g.drift.toFixed(2) + " * rrDrift);",
    "\t\tfloat rrHot = rrWaterForm.z * min(" + g.hotMost.toFixed(2) + ", " + g.hot.toFixed(2) + " * rrVein);",
    // The brighter the map's own light, the harder it shines (`rrAmbient` is the light's: night to noon).
    "\t\tfloat rrByDay = 1.0 + " + g.day.toFixed(2) + " * smoothstep(0.2, 1.0, dot(rrAmbient, vec3(0.3, 0.59, 0.11)));",
    // Paler where it foams: the foam reads.
    "\t\tvec3 rrHeated = mix(pow(max(rrWaterGlow.rgb, vec3(0.0001)), vec3(1.0 - " + g.heat.toFixed(2) + " * rrHot)), vec3(1.0), " + g.pale.toFixed(2) + " * rrHot);",
    "\t\trrWaterEmit = rrHeated * (rrWaterGlow.w * rrShine * rrByDay * (1.0 - 0.6 * rrWhite));",
    "\t}"
].join("\n"))(Reactor3D.WATER_GLOW);

/**
 * Waves in the sheet's own shader: two swells cross the surface and lift
 * the vertices, and the fragment is shaded by RIVER_MAP_GLSL and
 * RIVER_SHADE_GLSL, a still sheet as a river with a breath of wind across
 * it: coloured by its depth, mirroring by its Fresnel term (and toward a
 * full mirror as `reflect` rises past water's 0.45), glinting off its
 * ripples, fading out where the ground rises to meet it, so a shore is a
 * shore. A liquid's `colour`, `clear`, `waves` and `glow` say what it is.
 */
Reactor3D.waterMaterial = function(texture, look) {
    const material = new THREE.MeshBasicMaterial({
        map: texture || null, color: 0xffffff, transparent: true, opacity: 1,
        depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true
    });
    material.__reactorShaded = true;
    material.__reactorWater = true;
    const shared = this.waterUniforms();
    // Its look lives in these, written by applyWaterLook: reflect and roughness, the tint the reflection takes;
    // the liquid's colour; its clarity, waves, glow and cover; what it shines (colour, strength); the water seen
    // through (colour, density); and the haze over it.
    const data = material.userData;
    data.rrWaterLook = new THREE.Vector4(0, 0.15, 0, 0);
    data.rrWaterTint = new THREE.Color(0xffffff);
    data.rrWaterColour = new THREE.Vector4(0, 0, 0, 0);
    data.rrWaterForm = new THREE.Vector4(0.6, 1, 0, 0);
    data.rrWaterGlow = new THREE.Vector4(0, 0, 0, 0);
    data.rrFallTint = new THREE.Color(0.05, 0.1, 0.11);
    data.rrWaterFog = new THREE.Vector4(this.WATER_FOG[0], this.WATER_FOG[1], this.WATER_FOG[2], this.WATER_FOG[3]);
    data.rrWaterHaze = { colour: { value: new THREE.Color(0, 0, 0) }, strength: { value: 0 } };
    data.rrWaterHalo = { colour: { value: new THREE.Color(0, 0, 0) }, strength: { value: 0 } };
    this.applyWaterLook(material, look);
    const reflect = data.rrWaterLook.x;
    // A river: its image runs along it (the vertices carry the way and speed) and whitens in rapids.
    const flowing = !!(look && Array.isArray(look.path));
    if (reflect > 0 && this.Reflections) { this.Reflections.wanted = true; this.Reflections.hook(material); }
    const env = this.Reflections ? this.Reflections.uniforms() : null;
    material.onBeforeCompile = function(shader) {
        shader.uniforms.rrWaveTime = shared.rrWaveTime;
        shader.uniforms.rrWaterLook = { value: material.userData.rrWaterLook };
        shader.uniforms.rrWaterTint = { value: material.userData.rrWaterTint };
        shader.uniforms.rrWaterColour = { value: material.userData.rrWaterColour };
        shader.uniforms.rrWaterForm = { value: material.userData.rrWaterForm };
        shader.uniforms.rrWaterGlow = { value: material.userData.rrWaterGlow };
        if (env) { shader.uniforms.rrEnvMap = env.rrEnvMap; shader.uniforms.rrEnvMaxLod = env.rrEnvMaxLod; shader.uniforms.rrEnvFlip = env.rrEnvFlip; }
        const mirror = env && Reactor3D.Mirrors ? Reactor3D.Mirrors.uniforms() : null;
        if (mirror) for (const name of Object.keys(mirror)) shader.uniforms[name] = mirror[name];
        shader.vertexShader = "uniform float rrWaveTime;\nuniform vec4 rrWaterForm;\nattribute float rrDepth;\nvarying float vRRDepth;\nvarying vec3 vRRWaveNormal;\nvarying float vRRSwell;\n"
            + (flowing ? "attribute vec2 rrFlow;\nattribute float rrRapid;\nvarying vec2 vRRFlow;\nvarying float vRRRapid;\n" : "attribute float rrEdge;\nvarying float vRREdge;\n") + shader.vertexShader.replace(
            "#include <begin_vertex>",
            [
                "#include <begin_vertex>",
                "{",
                "\tvec2 rrP = vec2(position.x, position.z);",
                "\tvec2 rrK1 = vec2(0.9, 0.45), rrK2 = vec2(-0.35, 0.8);",
                // How much it waves: higher and quicker for more, low and sluggish for tar.
                // A river's swell is smaller: its surface is read by the image running down it.
                "\tfloat rrA1 = " + (flowing ? "0.035" : "0.07") + " * rrWaterForm.y, rrA2 = " + (flowing ? "0.025" : "0.045") + " * rrWaterForm.y;",
                "\tfloat rrPace = mix(0.25, 1.0, clamp(rrWaterForm.y, 0.0, 1.0));",
                "\tfloat rrPh1 = dot(rrK1, rrP) - rrWaveTime * 1.1 * rrPace, rrPh2 = dot(rrK2, rrP) - rrWaveTime * 1.7 * rrPace;",
                "\tfloat rrLift = rrA1 * sin(rrPh1) + rrA2 * sin(rrPh2);",
                "\tfloat rrDx = rrA1 * cos(rrPh1) * rrK1.x + rrA2 * cos(rrPh2) * rrK2.x;",
                "\tfloat rrDz = rrA1 * cos(rrPh1) * rrK1.y + rrA2 * cos(rrPh2) * rrK2.y;",
                "\t// Waves die out in the shallows, so the sheet meets the shore flat.",
                "\tfloat rrCalm = smoothstep(0.0, 0.8, rrDepth);",
                "\ttransformed.y += rrLift * rrCalm;",
                "\tvRRWaveNormal = normalize(vec3(-rrDx * rrCalm, 1.0, -rrDz * rrCalm));",
                // Where on the swell the vertex rides, -1 in a trough to 1 on a crest: a glowing sheet is read by it.
                "\tvRRSwell = rrLift / max(rrA1 + rrA2, 0.0001) * rrCalm;",
                "\tvRRDepth = rrDepth;",
                flowing ? "\tvRRFlow = rrFlow;\n\tvRRRapid = rrRapid;" : "\tvRREdge = rrEdge;",
                "}"
            ].join("\n")
        );
        shader.fragmentShader = "varying float vRRDepth;\nvarying vec3 vRRWaveNormal;\nvarying float vRRSwell;\nuniform vec4 rrWaterLook;\nuniform vec3 rrWaterTint;\nuniform vec4 rrWaterColour;\nuniform vec4 rrWaterForm;\n"
            // What the sheet shines, worked out with its colour and added once the map's light has been laid on.
            + "uniform vec4 rrWaterGlow;\nvec3 rrWaterEmit = vec3(0.0);\n"
            // A level sheet is shaded as a river is, still but for a breath of wind across it.
            + "uniform float rrWaveTime;\n" + (flowing ? "varying vec2 vRRFlow;\nvarying float vRRRapid;\nconst float vRREdge = 1.0;\n" : "const vec2 vRRFlow = vec2(0.16, 0.07);\nconst float vRRRapid = 0.0;\nvarying float vRREdge;\n")
            + (env ? "uniform samplerCube rrEnvMap;\nuniform float rrEnvMaxLod;\nuniform float rrEnvFlip;\n" + Reactor3D.SRGB_DECODE_GLSL + "\n" : "")
            + (mirror ? Reactor3D.mirrorUniformDeclarations() + "\nuniform float rrMirrorTolerance;\n" : "")
            + shader.fragmentShader.replace(
            "#include <map_fragment>",
            [
                Reactor3D.RIVER_MAP_GLSL,
                "{",
                Reactor3D.RIVER_SHADE_GLSL,
                Reactor3D.WATER_GLOW_GLSL,
                // A reflective sheet mirrors the world through its waves, more at a
                // glancing angle, and turns opaque as it does: mercury is a mirror.
                env ? [
                    // From under the water (the eye below the sheet) the surface is a window to the sky, as
                    // Snell's window is, opened wider than nature's 49 degrees so a third-person camera
                    // (which looks up only so far) sees the sky; only toward the horizon does the surface
                    // mirror the underwater world back, faintly. It had mirrored the lakebed overhead.
                    "\tif (rrViewDir.y < 0.0) {",
                    "\t\tfloat rrWindow = smoothstep(0.18, 0.4, -rrViewDir.y);",
                    "\t\tvec3 rrRb = reflect(-rrViewDir, -rrWaveN);",
                    "\t\trrRb.x *= rrEnvFlip;",
                    "\t\tvec3 rrUnder = textureLod(rrEnvMap, rrRb, 0.35 * rrEnvMaxLod).rgb;",
                    // A live capture holds sRGB (flip 1); the studio cube is decoded by the GPU.
                    "\t\tif (rrEnvFlip > 0.0) rrUnder = rrSRGBToLinear(rrUnder);",
                    "\t\trrUnder *= rrTint;",
                    "\t\tdiffuseColor.rgb = mix(diffuseColor.rgb, rrUnder, 0.6 * (1.0 - rrWindow));",
                    "\t\tdiffuseColor.a = mix(max(diffuseColor.a, 0.9), 0.12, rrWindow);",
                    "\t} else if (rrWaterLook.x > 0.0) {",
                    "\t\tvec3 rrR = reflect(-rrViewDir, rrWaveN);",
                    "\t\trrR.x *= rrEnvFlip;",
                    "\t\tvec3 rrEnvC = textureLod(rrEnvMap, rrR, rrWaterLook.y * rrEnvMaxLod).rgb;",
                    "\t\tif (rrEnvFlip > 0.0) rrEnvC = rrSRGBToLinear(rrEnvC);",
                    "\t\trrEnvC *= rrWaterTint * rrGlowTint;",
                    // The sheet's own mirror picture when it is one of the frame's mirrors: the world sharp and
                    // in place, rippled by the waves (and blurred a little as the water roughens).
                    mirror ? [
                        "\t\tvec2 rrRipple = rrWaveN.xz * (0.035 + 0.1 * rrWaterLook.y);",
                        Reactor3D.mirrorLookup("rrEnvC", slot => "rrMirrorPlane" + slot + ".y > 0.9 && abs(vRRWorldPos.y - rrMirrorPlane" + slot + ".w) < 0.4", "rrRipple", "rrWaterTint")
                    ].join("\n") : "",
                    // Glancing light is reflected, light from above goes in: a dark liquid stays dark seen from
                    // above (tar is black, not sky blue) and mirrors the world toward the horizon; only a full
                    // mirror (mercury) reflects as strongly straight down.
                    // Water mirrors by its Fresnel term (fully at water's own reflect, 0.45, and up); a reflect
                    // past that raises a floor toward a full mirror, as mercury is. The world it mirrors is
                    // taken down by the light the map lays on after it.
                    "\t\tfloat rrBase = min(rrWaterLook.x / 0.45, 1.0) * rrFresnel * 0.9;",
                    "\t\tfloat rrFloor = pow(smoothstep(0.45, 1.0, rrWaterLook.x), 1.5) * mix(0.75, 0.95, 1.0 - rrWaterLook.y);",
                    "\t\tfloat rrMirror = clamp(rrFloor + (1.0 - rrFloor) * rrBase, 0.0, 0.97);",
                    "\t\trrMirrorShare = rrMirror;",
                    "\t\tdiffuseColor.rgb = mix(diffuseColor.rgb, rrEnvC * 0.4, rrMirror) + vec3(rrGlint * 0.4 * rrMirror);",
                    // Opaque as a mirror, but still gone where the ground rises over it (the shore cells).
                    "\t\tdiffuseColor.a = max(diffuseColor.a, rrMirror * smoothstep(0.0, 0.3, vRRDepth) * vRREdge);",
                    "\t}"
                ].join("\n") : "",
                // Where the surface mirrors the world, less of the shine comes through it: the reflection still shows.
                "\trrWaterEmit *= 1.0 - " + Reactor3D.WATER_GLOW_MIRROR.toFixed(2) + " * rrMirrorShare;",
                // The shine is seen over the shallows too: a strong glow hides the bed, still gone at the shore.
                "\tdiffuseColor.a = max(diffuseColor.a, rrWaterForm.w * smoothstep(0.0, 0.3, vRRDepth) * vRREdge);",
                "}"
            ].join("\n")
        );
    };
    // Not drawn inside the map under this one (a lake's sheet ran on under a hill, through the room inside it).
    Reactor3D.keepOutOfLevel(material);
    material.customProgramCacheKey = function() { return "reactor3d-water" + (env ? "|env|mirror" : "") + (flowing ? "|river" : ""); };
    this.litMaterial(material);
    // The sheet takes the map's light as any surface does (its reflections with it: a night sky stays dark
    // in it); what it shines is added after that light, in its own colour.
    return this.shineAfterLight(material);
};

/** The heights over a shining sheet its haze hangs at, and each layer's share of it. */
Reactor3D.WATER_HAZE_LAYERS = [[0.2, 1], [0.7, 0.6], [1.5, 0.3]];

/**
 * One layer of the glow that hangs over a shining sheet: the sheet's own
 * surface lifted a little, in its colour, thicker seen along the water than
 * down onto it and gone at the shore. Drawn with the lights' haze (at a
 * quarter size, behind whatever stands in front), so `shared` is the sheet's
 * `rrWaterHaze` (colour and strength, moved by applyWaterLook).
 */
Reactor3D.waterHazeMaterial = function(shared, lift, weight) {
    const haze = this.HalfHaze.uniforms();
    const material = new THREE.ShaderMaterial({
        uniforms: {
            rrHazeDepth: haze.rrHazeDepth, rrHazeDepthScale: haze.rrHazeDepthScale, rrHazeDepthPick: haze.rrHazeDepthPick, rrHazeDepthOn: haze.rrHazeDepthOn,
            colour: shared.colour, strength: shared.strength, rrLift: { value: lift }, rrWeight: { value: weight }
        },
        vertexShader: [
            "attribute float rrDepth;",
            "uniform float rrLift;",
            "varying float vRRDepth;",
            "varying vec3 vToEye;",
            "void main() {",
            "\tvec4 world = modelMatrix * vec4(position.x, position.y + rrLift, position.z, 1.0);",
            "\tvRRDepth = rrDepth;",
            "\tvToEye = cameraPosition - world.xyz;",
            "\tgl_Position = projectionMatrix * viewMatrix * world;",
            "}"
        ].join("\n"),
        fragmentShader: this.HalfHaze.shader([
            "uniform vec3 colour;",
            "uniform float strength;",
            "uniform float rrWeight;",
            "varying float vRRDepth;",
            "varying vec3 vToEye;",
            "void main() {",
            "\tfloat slant = min(1.0 / max(abs(normalize(vToEye).y), 0.25), 2.0);",
            // The blend multiplies by the alpha again: the root keeps the layer's share as set.
            "\tfloat a = sqrt(strength * rrWeight * slant * smoothstep(0.0, 0.6, vRRDepth));",
            "\tgl_FragColor = vec4(colour * a, a);",
            "}"
        ].join("\n")),
        blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: true,
        side: THREE.DoubleSide, forceSinglePass: true, fog: false
    });
    Reactor3D.HalfHaze.enableMapFog(material);
    material.userData.rrHaze = true;
    return material;
};

/**
 * Hang the haze over a sheet just laid (`mesh`): its layers stand with the
 * lights' glowing bodies, share the sheet's surface, and show only while the
 * sheet glows. Kept in `_waterHaze`. The same surface once more is what the
 * sheet gives the halo (`Reactor3D.Halo.feed`), kept in `_waterHalo` and
 * showing while the sheet's shine passes the halo's threshold. Both are taken
 * down when the water is laid again.
 */
Reactor3D.MapScene.prototype.addWaterHaze = function(mesh) {
    const data = mesh.material.userData;
    if (!data.rrWaterHaze || typeof this.lightBodies !== "function" || !Reactor3D.HalfHaze) return;
    const group = this.lightBodies().group;
    mesh.updateWorldMatrix(true, false);
    data.rrWaterHazeMeshes = [];
    this._waterHaze = this._waterHaze || [];
    for (const [lift, weight] of Reactor3D.WATER_HAZE_LAYERS) {
        const haze = new THREE.Mesh(mesh.geometry, Reactor3D.waterHazeMaterial(data.rrWaterHaze, lift, weight));
        haze.renderOrder = 11;
        haze.visible = data.rrWaterHaze.strength.value > 0;
        haze.matrix.copy(mesh.matrixWorld);
        haze.matrixAutoUpdate = false;
        group.add(haze);
        this._materials.push(haze.material);
        this._waterHaze.push(haze);
        data.rrWaterHazeMeshes.push(haze);
    }
    // The sheet's surface once more, as what it gives the halo: drawn by Reactor3D.Halo alone, never with the scene.
    if (Reactor3D.Halo && data.rrWaterHalo) {
        const source = Reactor3D.Halo.feed(group, mesh.geometry, Reactor3D.Halo.surfaceMaterial(data.rrWaterHalo), mesh.matrixWorld);
        source.visible = data.rrWaterHalo.strength.value > 0;
        this._materials.push(source.material);
        (this._waterHalo || (this._waterHalo = [])).push(source);
        data.rrWaterHaloMesh = source;
    }
};

/** Take the sheets' haze and what they give the halo down (the water laid again); the surface is the sheet's own and goes with the sheet. */
Reactor3D.MapScene.prototype.removeWaterHaze = function() {
    for (const list of [this._waterHaze || [], this._waterHalo || []]) {
        for (const haze of list) {
            if (haze.parent) haze.parent.remove(haze);
            const m = this._materials ? this._materials.indexOf(haze.material) : -1;
            if (m >= 0) this._materials.splice(m, 1);
            haze.material.dispose();
        }
    }
    this._waterHaze = [];
    this._waterHalo = [];
};

/**
 * A sheet's surface: one quad per cell the water covers, corners shared, a
 * vertex per tile corner so the waves and the shoreline have something to
 * move; each vertex knows how deep the water is under it (`rrDepth`). UVs run
 * over the sheet's box so the image repeats once per tile.
 *
 * The quads reach one cell past the wet cells (`shore`, on by default): a
 * bank cell is dry at its middle but its ground dips under the level toward
 * the pond, and the sheet must be there for the shoreline to be where the
 * ground crosses the water rather than a square cut at the cell's edge.
 * Where the bank stands above the level the ground hides the sheet. A cell
 * whose ground lies under the level all across is no bank: what holds the
 * water there is built (a fountain's basin, a tank's wall), and the sheet
 * stops at the wet cells instead of spilling past the wall onto the paving:
 * it runs into such a cell only where the cell lies wholly within the
 * water's edge and what is built (a round wall's foot over square cells).
 */
/** The most wet cells a pool laid in quarter tiles at a wall's foot may have (waterGeometry). */
Reactor3D.WATER_FINE_MAX = 1024;
Reactor3D.waterGeometry = function(region, mapData, shore = true, others = null) {
    if (region.path) return this.riverGeometry(region, mapData, shore, others);
    const w = region.x1 - region.x0 + 1, h = region.y1 - region.y0 + 1;
    const reach = shore && region.mask ? 1 : 0;
    const gw = w + 2 * reach, gh = h + 2 * reach;
    const positions = [], uvs = [], depth = [], edge = [], index = [];
    // Where a river leaves (or enters) the pond the ground runs on down its channel, so nothing fades
    // the pond's edge there: it would stand as a pane with a straight edge over the river. Each corner
    // touching a river cell outside the pond (at about the pond's level) fades it out (`rrEdge`).
    const rivers = others ? others.filter(other => other !== region && other.path) : [];
    const riverOut = (x, y) => !this.waterCovers(region, x, y) && rivers.some(river => this.waterCovers(river, x, y) && Math.abs(this.riverCellLevel(river, x, y) - region.level) < 0.6);
    const ids = new Map();
    const wet = (cx, cy) => cx >= 0 && cy >= 0 && cx < w && cy < h && (!region.mask || region.mask[cy * w + cx] === "1");
    // Whether a dry cell's ground reaches the level somewhere (its corners or its middle): a shore the sheet runs up to.
    const bank = (wx, wz) => {
        const lift = this.elevationAt(mapData, wx, wz);
        for (const [u, v] of [[0.5, 0.5], [0, 0], [1, 0], [0, 1], [1, 1]]) {
            const gx = Math.min(mapData.width - 1e-3, wx + u), gz = Math.min(mapData.height - 1e-3, wz + v);
            if (lift + this.terrainHeightAt(mapData, gx, gz) >= region.level - 1e-6) return true;
        }
        return false;
    };
    // Whether a point lies within something built that stands up through the water: a wall or block on the cell,
    // or inside the outline of an upright shape there (a round basin's wall, and the hollow it rings). The sheet
    // may run in there: under the wall it is hidden, inside the ring it is the pool.
    const pieces = reach ? this.pieceIndex(mapData) : null;
    const builtAt = (cellX, cellY, px, pz) => {
        const stack = pieces && pieces.cells.get(cellY * 65536 + cellX);
        if (!stack) return false;
        for (const piece of stack) {
            const anchor = Array.isArray(piece.anchor) ? piece.anchor : [piece.x, piece.y];
            const foot = this.pieceBaseAt(mapData, anchor[0], anchor[1]) + piece.z;
            if (piece.kind === "wall" || piece.kind === "block") {
                if (foot <= region.level && foot + this.pieceHeight(piece.kind, piece) > region.level) return true;
                continue;
            }
            if (!this.isShapeKind(piece.kind) || piece.kind === "rock" || this.shapeTurned(piece)) continue;
            const [sw, sh, sd] = this.shapeSize(piece);
            if (foot > region.level || foot + sh <= region.level) continue;
            const [cx, cz] = this.shapeCentre(piece);
            const turn = ((Number(piece.angle) || 0) + (Number(piece.rot) || 0) * 90) * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
            const qx = px - cx, qz = pz - cz, params = this.shapeParams(piece);
            // A tube's outline is its outer face: the hollow inside it holds the water too.
            const kind = piece.kind === "tube" ? "cylinder" : piece.kind;
            if (this.shapeSolidAt(kind, qx * cos + qz * sin, -qx * sin + qz * cos, sw / 2, sd / 2, 1e-3, params.sweep, params.thick)) return true;
        }
        return false;
    };
    // Whether a point of the sheet (in the box's own tiles) lies on a wet cell or its edge.
    const wetNear = (fx, fz) => {
        const xs = [Math.floor(fx - 1e-6), Math.floor(fx + 1e-6)], zs = [Math.floor(fz - 1e-6), Math.floor(fz + 1e-6)];
        return xs.some(cx => zs.some(cy => wet(cx, cy)));
    };
    // A dry cell beside the water with no bank, where the water meets the foot of a wall: the sheet runs into it
    // a quarter tile at a time, wherever each corner of the quarter is at the water's edge or within what is built,
    // so it fills to a round wall over square cells and never shows past the wall's outer face.
    const held = (cx, cy, fx, fz) => wetNear(fx, fz) || builtAt(region.x0 + cx, region.y0 + cy, region.x0 + fx, region.y0 + fz);
    const STEP = 4;
    const corner = (fx, fz) => {
        const key = Math.round((fz + reach) * STEP) * ((gw + 1) * STEP + 1) + Math.round((fx + reach) * STEP);
        let id = ids.get(key);
        if (id === undefined) {
            id = positions.length / 3;
            ids.set(key, id);
            const wx = region.x0 + fx, wz = region.y0 + fz;
            positions.push(wx, region.level, wz);
            // In tiles: the image repeats once per tile in the sheet's own UVs. The image itself is
            // shared by every sheet (and piece) of that material, so its repeat is left alone.
            uvs.push(fx + reach, gh - (fz + reach));
            const gx = Math.max(0, Math.min(mapData.width - 1e-3, wx)), gz = Math.max(0, Math.min(mapData.height - 1e-3, wz));
            // Over the bed, not over what stands up through the water (a jetty, a boat).
            depth.push(region.level - Reactor3D.waterBedAt(mapData, gx, gz, region.level));
            const ex = Math.round(wx), ez = Math.round(wz);
            edge.push(rivers.length && (riverOut(ex - 1, ez - 1) || riverOut(ex, ez - 1) || riverOut(ex - 1, ez) || riverOut(ex, ez)) ? 0 : 1);
        }
        return id;
    };
    const quad = (x0, z0, x1, z1) => { const a = corner(x0, z0), b = corner(x1, z0), c = corner(x1, z1), d = corner(x0, z1); index.push(a, d, b, b, d, c); };
    // Which cells are laid whole (`whole`) and which a quarter tile at a time (`fine`, each with its quarters).
    const whole = [], fine = [];
    let wetCount = 0;
    for (let cy = -reach; cy < h + reach; cy++) for (let cx = -reach; cx < w + reach; cx++) {
        const wx = region.x0 + cx, wz = region.y0 + cy;
        if (wx < 0 || wz < 0 || wx >= mapData.width || wz >= mapData.height) continue;
        if (wet(cx, cy)) { whole.push([cx, cy]); wetCount++; continue; }
        if (!(reach && (wet(cx - 1, cy) || wet(cx + 1, cy) || wet(cx, cy - 1) || wet(cx, cy + 1) || wet(cx - 1, cy - 1) || wet(cx + 1, cy - 1) || wet(cx - 1, cy + 1) || wet(cx + 1, cy + 1)))) continue;
        if (bank(wx, wz) || (held(cx, cy, cx, cy) && held(cx, cy, cx + 1, cy) && held(cx, cy, cx, cy + 1) && held(cx, cy, cx + 1, cy + 1))) { whole.push([cx, cy]); continue; }
        const parts = [];
        for (let j = 0; j < STEP; j++) for (let i = 0; i < STEP; i++) {
            const x0 = cx + i / STEP, z0 = cy + j / STEP, x1 = cx + (i + 1) / STEP, z1 = cy + (j + 1) / STEP;
            if (held(cx, cy, x0, z0) && held(cx, cy, x1, z0) && held(cx, cy, x0, z1) && held(cx, cy, x1, z1)) parts.push([x0, z0, x1, z1]);
        }
        if (parts.length) fine.push(parts);
    }
    // The waves lift each corner where it stands, so a quarter's corner partway along a whole cell's edge would
    // open a hairline there: a pool small enough (a fountain, a tank) is laid all in quarters once any part is.
    const quarters = fine.length && wetCount <= this.WATER_FINE_MAX;
    for (const [cx, cy] of whole) {
        if (!quarters) { quad(cx, cy, cx + 1, cy + 1); continue; }
        for (let j = 0; j < STEP; j++) for (let i = 0; i < STEP; i++) quad(cx + i / STEP, cy + j / STEP, cx + (i + 1) / STEP, cy + (j + 1) / STEP);
    }
    for (const parts of fine) for (const part of parts) quad(...part);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute("rrDepth", new THREE.Float32BufferAttribute(depth, 1));
    geometry.setAttribute("rrEdge", new THREE.Float32BufferAttribute(edge, 1));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    return geometry;
};

/**
 * A river's surface: a pond's (quads over the wet cells and one past them
 * for the shore), each corner at the river's height there, and carrying
 * the way and speed the water runs (`rrFlow`, tiles a second) and how much
 * white water it has (`rrRapid`). No quads where it falls (the curtain is
 * there) or where a level sheet as high stands over it (a lake it runs
 * into draws its own water, without the two fighting at one height).
 */
Reactor3D.RIVER_SUBDIVIDE = 3;
// The deepest a river stands over its own bed; deeper is a drop beside it, not river.
Reactor3D.RIVER_DEEP_MAX = 3;
Reactor3D.riverGeometry = function(region, mapData, shore = true, others = null) {
    const w = region.x1 - region.x0 + 1, h = region.y1 - region.y0 + 1;
    const reach = shore && region.mask ? 1 : 0;
    const gw = w + 2 * reach;
    const positions = [], uvs = [], depth = [], flow = [], rapid = [], index = [];
    const ids = new Map(), sample = {};
    const wet = (cx, cy) => cx >= 0 && cy >= 0 && cx < w && cy < h && (!region.mask || region.mask[cy * w + cx] === "1");
    const level = others ? others.filter(other => other !== region && !other.path) : [];
    // Within a quarter tile: the river's last cells, easing down to the lake's level, would stand just proud of it.
    // Its first cells inside the pool or lake (beside its own water outside it) are still drawn: the pool
    // fades out there (its `rrEdge`), and the two meet without a gap.
    const under = (wx, wz, here) => level.some(other => other.level >= here - 0.25 && this.waterCovers(other, wx, wz));
    const outside = (wx, wz, here) => this.waterCovers(region, wx, wz) && !under(wx, wz, here);
    const drowned = (wx, wz, here) => under(wx, wz, here) && !(outside(wx - 1, wz, here) || outside(wx + 1, wz, here) || outside(wx, wz - 1, here) || outside(wx, wz + 1, here)
        || outside(wx - 1, wz - 1, here) || outside(wx + 1, wz - 1, here) || outside(wx - 1, wz + 1, here) || outside(wx + 1, wz + 1, here));
    // Each cell is laid as SUB x SUB quads: the shore fade and the depth colour are worked out per
    // vertex, and over a whole cell a bank rising inside it (a gorge wall) faded along the
    // triangles' edges, drawing straight seams down the river's sides.
    const SUB = Reactor3D.RIVER_SUBDIVIDE, row = (gw * SUB + 1);
    const corner = (sx, sy) => {
        const key = (sy + reach * SUB) * row + (sx + reach * SUB);
        let id = ids.get(key);
        if (id === undefined) {
            id = positions.length / 3;
            ids.set(key, id);
            const cx = sx / SUB, cy = sy / SUB;
            const wx = region.x0 + cx, wz = region.y0 + cy;
            this.riverSample(region, wx, wz, sample);
            // A corner on a fall lies at its foot: the pool runs in under the curtain, which hides the drop.
            const surface = sample.fall ? sample.foot : sample.level;
            positions.push(wx, surface, wz);
            uvs.push(cx / gw, 1 - cy / gw);
            const gx = Math.max(0, Math.min(mapData.width - 1e-3, wx)), gz = Math.max(0, Math.min(mapData.height - 1e-3, wz));
            // How deep it stands where it is drawn: under the fall that is the foot, so the pool's
            // corners inside the cliff are below the ground there and fade out instead of showing as deep water.
            depth.push(surface - Reactor3D.waterBedAt(mapData, gx, gz, surface));
            const speed = sample.fall ? 0 : this.riverSpeed(sample.slope, region.flow);
            flow.push(sample.dx * speed, sample.dz * speed);
            rapid.push(Math.max(0, Math.min(1, (sample.slope - 0.06) * 5)) * (region.flow === 0 ? 0 : 1));
        }
        return id;
    };
    for (let cy = -reach; cy < h + reach; cy++) for (let cx = -reach; cx < w + reach; cx++) {
        const wx = region.x0 + cx, wz = region.y0 + cy;
        if (wx < 0 || wz < 0 || wx >= mapData.width || wz >= mapData.height) continue;
        if (!wet(cx, cy) && !(reach && (wet(cx - 1, cy) || wet(cx + 1, cy) || wet(cx, cy - 1) || wet(cx, cy + 1) || wet(cx - 1, cy - 1) || wet(cx + 1, cy - 1) || wet(cx - 1, cy + 1) || wet(cx + 1, cy + 1)))) continue;
        this.riverSample(region, wx + 0.5, wz + 0.5, sample);
        if (drowned(wx, wz, sample.level)) continue;
        for (let j = 0; j < SUB; j++) for (let i = 0; i < SUB; i++) {
            const sx = cx * SUB + i, sy = cy * SUB + j;
            const a = corner(sx, sy), b = corner(sx + 1, sy), c = corner(sx + 1, sy + 1), d = corner(sx, sy + 1);
            // The fall is the curtain's: a quad spanning it (a corner on the fall, which lies at its foot,
            // beside one above it) would stand as a steep sheet, the whole drop high, poking out past
            // the lip. Water the fall reaches into from below lies flat at its foot and stays.
            const ya = positions[a * 3 + 1], yb = positions[b * 3 + 1], yc = positions[c * 3 + 1], yd = positions[d * 3 + 1];
            if (Math.max(ya, yb, yc, yd) - Math.min(ya, yb, yc, yd) > 0.5) continue;
            // A river runs in a channel: water standing far over the ground at any corner is not in
            // one but out over a drop (beside a lip, where the cliff falls away), hanging in the air.
            if (Math.max(depth[a], depth[b], depth[c], depth[d]) > Reactor3D.RIVER_DEEP_MAX) continue;
            index.push(a, d, b, b, d, c);
        }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute("rrDepth", new THREE.Float32BufferAttribute(depth, 1));
    geometry.setAttribute("rrFlow", new THREE.Float32BufferAttribute(flow, 2));
    geometry.setAttribute("rrRapid", new THREE.Float32BufferAttribute(rapid, 1));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    return geometry;
};

/**
 * A waterfall's curtain: a sheet from the lip down to the foot, the full
 * width of the river, bowed out the way water leaves a ledge (it throws
 * forward and drops) and spreading a little as it falls. `rrCurtain` is
 * how far across (0-1) and how far down (0-1) each vertex is; the UVs
 * run a tile of image per tile of width and down the fall.
 */
Reactor3D.FALL_LEAD = 0.9;
Reactor3D.fallGeometry = function(fall) {
    const drop = Math.max(0.1, fall.top - fall.bottom);
    const rows = Math.max(6, Math.min(24, Math.ceil(drop * 1.5))), cols = Math.max(2, Math.min(24, Math.ceil(fall.half * 2 * 1.5)));
    const px = -fall.dz, pz = fall.dx;
    const throwOut = Math.min(1.4, 0.22 * Math.sqrt(drop));
    const positions = [], uvs = [], curtain = [], index = [];
    let down = 0, lastX = 0, lastY = 0, lastZ = 0;
    // A first row half a tile upstream of the lip, at the river's height: the curtain starts over the
    // last of the river's sheet (which stops short of the drop), so no ground shows between them.
    for (let i = -1; i <= rows; i++) {
        const u = Math.max(0, i / rows);
        const along = i < 0 ? -Reactor3D.FALL_LEAD : fall.run * u + throwOut * Math.sqrt(u);
        const y = fall.top + 0.03 + (fall.bottom - 0.15 - fall.top - 0.03) * u;
        const cx = fall.x0 + fall.dx * along + px * fall.offset, cz = fall.z0 + fall.dz * along + pz * fall.offset;
        if (i > 0) down += Math.hypot(cx - lastX, y - lastY, cz - lastZ);
        lastX = cx; lastY = y; lastZ = cz;
        const spread = fall.half * (1 + 0.25 * u);
        for (let j = 0; j <= cols; j++) {
            const v = j / cols, across = (v - 0.5) * 2 * spread;
            positions.push(cx + px * across, y, cz + pz * across);
            uvs.push(v * fall.half * 2, -down);
            curtain.push(v, u);
        }
    }
    for (let i = 0; i < rows + 1; i++) for (let j = 0; j < cols; j++) {
        const a = i * (cols + 1) + j, b = a + 1, c = a + cols + 1, d = c + 1;
        index.push(a, c, b, b, c, d);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    // Its own copy of the UVs: the material's image is shared with the ponds, whose repeat is theirs.
    geometry.setAttribute("rrFallUv", new THREE.Float32BufferAttribute(uvs.slice(), 2));
    geometry.setAttribute("rrCurtain", new THREE.Float32BufferAttribute(curtain, 2));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    return geometry;
};

/** Where a fall's water lands, and how wide the foam there is. */
Reactor3D.fallFoot = function(fall) {
    const drop = Math.max(0.1, fall.top - fall.bottom);
    const along = fall.run + Math.min(1.4, 0.22 * Math.sqrt(drop));
    return { x: fall.x0 + fall.dx * along - fall.dz * fall.offset, z: fall.z0 + fall.dz * along + fall.dx * fall.offset,
        y: fall.bottom, radius: fall.half * 1.35 + 0.6 + Math.min(1.5, drop * 0.05) };
};

/**
 * The curtain's material. Three layers of the image stream down at
 * different speeds and scales, with ropes of water across it at uneven
 * spacing; where they are thin the curtain is a dark, see-through sheet
 * over the rock, where they gather it is white. Glassy at the lip, which
 * catches the light; broken up and whiter as it falls; its sides ragged
 * and shifting, not a ruled edge. Lit like the rest of the water, and
 * shining as its river does: `sheet` is the river's own material, whose
 * colour and glow the curtain reads live (a look changed on the sheet shows
 * on its falls at once). One per fall (its speed is the drop's).
 */
Reactor3D.fallMaterial = function(texture, region, drop, sheet) {
    const material = new THREE.MeshBasicMaterial({ map: texture || null, color: 0xffffff, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
    material.__reactorShaded = true;
    material.__reactorWater = true;
    const shared = this.waterUniforms();
    const look = this.fallLook(region, sheet);
    // The curtain's dark water, before the light, which a sunny map lays on at two to three times.
    material.userData.rrFallTint = look.rrFallTint;
    material.userData.rrWaterGlow = look.rrWaterGlow;
    material.userData.rrWaterForm = look.rrWaterForm;
    // Water falling `drop` tiles reaches a few tiles a second; a still river (flow 0) falls all the same.
    material.userData.rrFallSpeed = 1.6 + Math.min(4, Math.sqrt(Math.max(0.1, drop)) * 0.9);
    material.onBeforeCompile = function(shader) {
        shader.uniforms.rrWaveTime = shared.rrWaveTime;
        shader.uniforms.rrFallTint = { value: material.userData.rrFallTint };
        shader.uniforms.rrFallSpeed = { value: material.userData.rrFallSpeed };
        shader.uniforms.rrWaterGlow = { value: material.userData.rrWaterGlow };
        shader.uniforms.rrWaterForm = { value: material.userData.rrWaterForm };
        shader.vertexShader = "attribute vec2 rrCurtain;\nattribute vec2 rrFallUv;\nvarying vec2 vRRCurtain;\nvarying vec2 vRRFallUv;\n" + shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n\tvRRCurtain = rrCurtain;\n\tvRRFallUv = rrFallUv;");
        shader.fragmentShader = "uniform float rrWaveTime;\nuniform vec3 rrFallTint;\nuniform float rrFallSpeed;\nuniform vec4 rrWaterGlow;\nuniform vec4 rrWaterForm;\nvec3 rrWaterEmit = vec3(0.0);\nvarying vec2 vRRCurtain;\nvarying vec2 vRRFallUv;\n" + shader.fragmentShader.replace(
            "#include <map_fragment>",
            [
                "{",
                "\tvec2 rrUv = vRRFallUv;",
                "\tfloat rrT = rrWaveTime * rrFallSpeed;",
                "\tfloat rrMean = 0.5, rrL1 = 0.5, rrL2 = 0.5, rrL3 = 0.5;",
                "#ifdef USE_MAP",
                "\trrMean = dot(textureLod(map, vec2(0.5), 12.0).rgb, vec3(0.3, 0.59, 0.11));",
                // Three sheets of water in one: slow and broad, quicker, quick and fine.
                "\trrL1 = dot(texture2D(map, vec2(rrUv.x * 0.45, rrUv.y * 0.2 + rrT * 0.2)).rgb, vec3(0.3, 0.59, 0.11));",
                "\trrL2 = dot(texture2D(map, vec2(rrUv.x * 0.9 + 0.31, rrUv.y * 0.33 + rrT * 0.31)).rgb, vec3(0.3, 0.59, 0.11));",
                "\trrL3 = dot(texture2D(map, vec2(rrUv.x * 1.8 + 0.57, rrUv.y * 0.55 + rrT * 0.47)).rgb, vec3(0.3, 0.59, 0.11));",
                "#endif",
                "\tfloat rrN1 = clamp(0.5 + (rrL1 - rrMean) * 4.0, 0.0, 1.0), rrN2 = clamp(0.5 + (rrL2 - rrMean) * 4.0, 0.0, 1.0), rrN3 = clamp(0.5 + (rrL3 - rrMean) * 4.0, 0.0, 1.0);",
                // Ropes of water: bands down the fall at uneven spacing, wavering a little.
                "\tfloat rrX = rrUv.x * 3.1;",
                "\tfloat rrRope = 0.5 + 0.5 * sin(rrX * 6.3 + sin(rrX * 2.1) * 2.4 + sin(rrX * 0.7 + rrWaveTime * 0.3));",
                "\tfloat rrFine = 0.5 + 0.5 * sin(rrUv.x * 13.0 + sin(rrUv.x * 5.3 + 1.7) * 1.8);",
                "\tfloat rrDown = vRRCurtain.y;",
                "\tfloat rrBreak = smoothstep(0.04, 0.55, rrDown);",
                // How much water there is: thin between the ropes, gathered in them, more as it breaks up.
                "\tfloat rrDensity = clamp(rrN1 * 0.4 + rrN2 * 0.3 + rrN3 * 0.2 + rrRope * 0.38 + rrFine * 0.12 - 0.42 + 0.3 * rrBreak, 0.0, 1.0);",
                "\tfloat rrWhite = smoothstep(0.42 - 0.2 * rrBreak, 0.82 - 0.22 * rrBreak, rrDensity);",
                "\tdiffuseColor.rgb = mix(rrFallTint * (0.55 + 0.6 * rrN2), vec3(0.42, 0.44, 0.45), rrWhite);",
                // The lip: glassy water bending over the edge, catching the light.
                "\tfloat rrLip = 1.0 - smoothstep(0.0, 0.07, rrDown);",
                "\tdiffuseColor.rgb += vec3(0.2, 0.22, 0.21) * rrLip * (0.4 + 0.6 * rrN3);",
                // Ragged, shifting sides.
                "\tfloat rrRag = 0.06 + 0.1 * rrN3 + 0.06 * rrN1;",
                "\tfloat rrSide = smoothstep(0.0, rrRag, vRRCurtain.x) * smoothstep(1.0, 1.0 - rrRag, vRRCurtain.x);",
                // Thin water is a dark film the rock shows through; gathered water hides it.
                // The lip is a lens of water bending over the edge: it hides the ground it pours over.
                "\tdiffuseColor.a = clamp(0.16 + 0.78 * rrDensity + 0.6 * rrLip, 0.0, 0.95) * rrSide * smoothstep(1.0, 0.86, rrDown);",
                // The top of a fall is one sheet of water, never seen through to the ledge it pours off; it
                // thins into ropes with gaps only lower down, as it breaks up.
                "\tdiffuseColor.a = max(diffuseColor.a, 0.92 * (1.0 - smoothstep(0.12, 0.4, rrDown)) * rrSide);",
                // A glowing river falls as light: the curtain shines in the river's colour, brightest in its ropes
                // and paler where it has turned white, and the shine fills the thin film between the ropes.
                "\trrWaterEmit = rrWaterGlow.rgb * (rrWaterGlow.w * (0.55 + 0.9 * rrDensity) * (1.0 - 0.6 * rrWhite));",
                "\tdiffuseColor.a = max(diffuseColor.a, rrWaterForm.w * 0.9 * rrSide * smoothstep(1.0, 0.86, rrDown));",
                "}"
            ].join("\n")
        );
    };
    // Not drawn inside the map under this one (a lake's sheet ran on under a hill, through the room inside it).
    Reactor3D.keepOutOfLevel(material);
    material.customProgramCacheKey = function() { return "reactor3d-waterfall"; };
    this.litMaterial(material);
    return this.shineAfterLight(material);
};

/**
 * What a fall reads of its river: the sheet's own live values when the
 * river's material is given (`rrFallTint`, `rrWaterGlow`, `rrWaterForm`,
 * each the very object the sheet's uniforms hold), else the same worked
 * from the region's look.
 */
Reactor3D.fallLook = function(region, sheet) {
    const data = sheet && sheet.userData;
    if (data && data.rrWaterGlow && data.rrFallTint && data.rrWaterForm) return data;
    const shade = this.waterShade(region);
    return {
        rrFallTint: region && region.colour ? new THREE.Color(region.colour).multiplyScalar(0.4) : new THREE.Color(0.05, 0.1, 0.11),
        rrWaterGlow: new THREE.Vector4(shade.neon[0], shade.neon[1], shade.neon[2], shade.emit),
        rrWaterForm: new THREE.Vector4(0.6, 1, shade.glow, shade.cover)
    };
};

/**
 * What a water material shines (`rrWaterEmit`, worked out in its own shader)
 * is added once the map's light has been laid on, so the night does not dim
 * it. Past full brightness a shining liquid goes pale and keeps its hue: cut
 * off at full channel by channel, a purple lake under a noon sun would come
 * out magenta. A material that shines nothing is left exactly as it was. For
 * a material already through `litMaterial`.
 */
Reactor3D.WATER_SHINE_GLSL = [
    "outgoingLight += rrWaterEmit;",
    "{",
    "\tfloat rrOver = max(outgoingLight.r, max(outgoingLight.g, outgoingLight.b));",
    "\tif (rrOver > 1.0 && rrWaterEmit.r + rrWaterEmit.g + rrWaterEmit.b > 0.0) outgoingLight = mix(outgoingLight / rrOver, vec3(1.0), min(0.6 * (rrOver - 1.0), 0.7));",
    "}"
].join("\n");
Reactor3D.shineAfterLight = function(material) {
    const lit = material.onBeforeCompile;
    material.onBeforeCompile = function(shader, renderer) {
        lit.call(this, shader, renderer);
        shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>", Reactor3D.WATER_SHINE_GLSL + "\n#include <opaque_fragment>");
    };
    return material;
};

/**
 * Where a fall lands: a disc of churning foam on the water below, thickest
 * in a ring where the curtain strikes, boiling outward in patches and
 * thinning out at the rim. Under a glowing river's fall it shines, pale, in
 * the river's colour (`region`, `sheet`: as fallMaterial takes them).
 */
Reactor3D.foamMaterial = function(texture, region, sheet) {
    const material = new THREE.MeshBasicMaterial({ map: texture || null, color: 0xffffff, transparent: true, depthWrite: false, forceSinglePass: true });
    material.__reactorShaded = true;
    material.__reactorWater = true;
    const shared = this.waterUniforms();
    material.userData.rrWaterGlow = this.fallLook(region, sheet).rrWaterGlow;
    material.onBeforeCompile = function(shader) {
        shader.uniforms.rrWaveTime = shared.rrWaveTime;
        shader.uniforms.rrWaterGlow = { value: material.userData.rrWaterGlow };
        shader.vertexShader = "attribute vec2 rrFoamUv;\nvarying vec2 vRRFoamUv;\n" + shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n\tvRRFoamUv = rrFoamUv;");
        shader.fragmentShader = "uniform float rrWaveTime;\nuniform vec4 rrWaterGlow;\nvec3 rrWaterEmit = vec3(0.0);\nvarying vec2 vRRFoamUv;\n" + shader.fragmentShader.replace(
            "#include <map_fragment>",
            [
                "{",
                "\tvec2 rrP = vRRFoamUv * 2.0 - 1.0;",
                "\tfloat rrR = length(rrP);",
                "\tfloat rrAngle = atan(rrP.y, rrP.x);",
                "\tfloat rrMean = 0.5, rrLA = 0.5, rrLB = 0.5;",
                "#ifdef USE_MAP",
                "\trrMean = dot(textureLod(map, vec2(0.5), 12.0).rgb, vec3(0.3, 0.59, 0.11));",
                "\trrLA = dot(texture2D(map, vec2(rrAngle * 1.3, rrR * 1.6 - rrWaveTime * 0.45)).rgb, vec3(0.3, 0.59, 0.11));",
                "\trrLB = dot(texture2D(map, vec2(rrAngle * 2.1 + 0.4, rrR * 2.3 - rrWaveTime * 0.7)).rgb, vec3(0.3, 0.59, 0.11));",
                "#endif",
                "\tfloat rrBright = clamp(0.5 + ((rrLA + rrLB) * 0.5 - rrMean) * 4.0, 0.0, 1.0);",
                // Thickest in a ring a third of the way out (where the curtain strikes), boiling outward in
                // broken rings, patchy beyond.
                "\tfloat rrRing = exp(-pow((rrR - 0.3) / 0.2, 2.0));",
                "\tfloat rrBoil = 0.5 + 0.5 * sin(rrR * 26.0 - rrWaveTime * 3.1 + 2.0 * sin(rrAngle * 5.0 + rrWaveTime * 0.7));",
                "\tfloat rrChurn = clamp(rrRing * (0.35 + 0.75 * rrBright) + smoothstep(0.5, 0.95, rrBoil * (0.45 + rrBright)) * (1.0 - rrR) * 0.9, 0.0, 1.0);",
                "\tdiffuseColor.rgb = vec3(0.42, 0.44, 0.45);",
                "\tdiffuseColor.a = rrChurn * (1.0 - smoothstep(0.5, 1.0, rrR)) * 0.88;",
                // Foam is white water: it takes the glow paler than the sheet does (as the sheet's own foam).
                "\trrWaterEmit = rrWaterGlow.rgb * (rrWaterGlow.w * 0.4 * (0.7 + 0.6 * rrBright));",
                "}"
            ].join("\n")
        );
    };
    // Not drawn inside the map under this one (a lake's sheet ran on under a hill, through the room inside it).
    Reactor3D.keepOutOfLevel(material);
    material.customProgramCacheKey = function() { return "reactor3d-fall-foam"; };
    this.litMaterial(material);
    return this.shineAfterLight(material);
};

/**
 * Spray and mist where a fall lands: points that move by themselves in the
 * vertex shader from a seed each (`rrSeed`: phase, heading, kind, size), so
 * nothing is touched per frame. Spray is flung out and up from the foot and
 * drops back; mist rises from it, drifting outward, swelling and fading. As
 * many as the fall is wide, a few dozen at most. Thrown up by a glowing
 * river they take its colour (`region`, `sheet`: as fallMaterial takes them).
 */
Reactor3D.FALL_SPRAY_MAX = 40;
Reactor3D.FALL_MIST_MAX = 24;
Reactor3D.fallSprayGeometry = function(fall, foot) {
    const width = fall.half * 2, drop = Math.max(0.1, fall.top - fall.bottom);
    const spray = Math.min(this.FALL_SPRAY_MAX, Math.round(10 + width * 5 + Math.min(10, drop)));
    const mist = Math.min(this.FALL_MIST_MAX, Math.round(6 + width * 2.5 + Math.min(8, drop * 0.5)));
    const seeds = [], positions = [];
    // A fixed scatter (no Math.random: the same fall looks the same each time it is built).
    let state = 1 + Math.floor((foot.x * 73 + foot.z * 37) % 1000);
    const next = () => { state = (state * 16807) % 2147483647; return (state - 1) / 2147483646; };
    // Headings away from the curtain, the way the water is thrown.
    const away = Math.atan2(fall.dz, fall.dx);
    for (let i = 0; i < spray + mist; i++) {
        const kind = i < spray ? 0 : 1;
        const heading = away + (next() - 0.5) * (kind ? Math.PI * 1.6 : Math.PI * 1.3);
        seeds.push(next(), heading, kind, next());
        positions.push(foot.x, foot.y, foot.z);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("rrSeed", new THREE.Float32BufferAttribute(seeds, 4));
    const reach = foot.radius * 1.4 + fall.half, rise = 2 + Math.min(4, drop * 0.25);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(foot.x, foot.y + rise / 2, foot.z), Math.hypot(reach, rise));
    return geometry;
};

Reactor3D.fallSprayMaterial = function(fall, foot, region, sheet) {
    const shared = this.waterUniforms();
    const drop = Math.max(0.1, fall.top - fall.bottom);
    const material = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false,
        uniforms: {
            rrWaveTime: shared.rrWaveTime,
            rrFoot: { value: new THREE.Vector3(foot.x, foot.y, foot.z) },
            rrAcross: { value: new THREE.Vector2(-fall.dz, fall.dx) },
            rrHalf: { value: fall.half },
            rrRadius: { value: foot.radius },
            rrDrop: { value: drop },
            rrViewH: { value: 720 },
            rrWaterGlow: { value: this.fallLook(region, sheet).rrWaterGlow }
        },
        vertexShader: [
            "attribute vec4 rrSeed;",
            "uniform float rrWaveTime, rrHalf, rrRadius, rrDrop, rrViewH;",
            "uniform vec3 rrFoot;",
            "uniform vec2 rrAcross;",
            "varying float vRRAlpha;",
            "varying float vRRKind;",
            "void main() {",
            "\tfloat kind = rrSeed.z;",
            "\tfloat period = kind < 0.5 ? 1.1 + rrSeed.w * 0.7 : 4.5 + rrSeed.w * 3.0;",
            "\tfloat t = fract(rrWaveTime / period + rrSeed.x);",
            "\tvec2 dir = vec2(cos(rrSeed.y), sin(rrSeed.y));",
            // Along the curtain's width at the foot, where its water strikes.
            "\tvec2 start = rrFoot.xz + rrAcross * (fract(rrSeed.w * 7.31 + rrSeed.x * 3.7) * 2.0 - 1.0) * rrHalf * 0.9;",
            "\tvec3 p; float size; float a;",
            "\tif (kind < 0.5) {",
            "\t\tfloat out_ = (0.6 + rrSeed.w * 1.3) * (1.0 + min(rrDrop * 0.04, 0.8));",
            "\t\tfloat up = 1.2 + fract(rrSeed.x * 5.3) * 1.4 + min(rrDrop * 0.07, 1.8);",
            "\t\tp = vec3(start.x + dir.x * out_ * t, rrFoot.y + up * t - (up + 0.3) * t * t, start.y + dir.y * out_ * t);",
            "\t\tsize = 0.16 + 0.18 * rrSeed.w;",
            "\t\ta = (1.0 - t) * smoothstep(0.0, 0.08, t) * 0.95;",
            "\t} else {",
            "\t\tfloat spread = rrRadius * (0.15 + 0.85 * t);",
            "\t\tp = vec3(start.x + dir.x * spread, rrFoot.y + 0.15 + t * (0.9 + min(rrDrop * 0.22, 3.5)), start.y + dir.y * spread);",
            "\t\tsize = 1.0 + (2.0 + min(rrDrop * 0.1, 2.0)) * t + rrSeed.w * 0.8;",
            "\t\ta = sin(3.14159 * t) * (0.26 + min(rrDrop * 0.015, 0.16));",
            "\t}",
            "\tvec4 mv = modelViewMatrix * vec4(p, 1.0);",
            "\tgl_Position = projectionMatrix * mv;",
            "\tgl_PointSize = clamp(size * projectionMatrix[1][1] * rrViewH * 0.5 / max(-mv.z, 0.1), 1.0, 256.0);",
            "\tvRRAlpha = a;",
            "\tvRRKind = kind;",
            "}"
        ].join("\n"),
        fragmentShader: [
            "uniform vec4 rrWaterGlow;",
            "varying float vRRAlpha;",
            "varying float vRRKind;",
            "void main() {",
            "\tvec2 c = gl_PointCoord * 2.0 - 1.0;",
            "\tfloat r2 = dot(c, c);",
            "\tif (r2 > 1.0) discard;",
            "\tfloat soft = vRRKind < 0.5 ? (1.0 - r2) : (1.0 - r2) * (1.0 - r2);",
            "\tvec3 white = vRRKind < 0.5 ? vec3(0.93, 0.96, 0.97) : vec3(0.84, 0.88, 0.9);",
            // Off a glowing river the drops and the mist carry its colour, the more the brighter it shines.
            "\tgl_FragColor = vec4(mix(white, rrWaterGlow.rgb, 0.65 * min(rrWaterGlow.w / " + this.WATER_SHINE.toFixed(2) + ", 1.0)), vRRAlpha * soft);",
            "}"
        ].join("\n")
    });
    material.__reactorWater = true;
    return material;
};

/** The points' size is in screen pixels: the height of whatever the pass draws into, read as it draws. */
Reactor3D.fallSprayBeforeRender = function(renderer, scene, camera, geometry, material) {
    const target = renderer.getRenderTarget();
    const size = Reactor3D._fallSpraySize || (Reactor3D._fallSpraySize = new THREE.Vector2());
    material.uniforms.rrViewH.value = target ? target.height : renderer.getDrawingBufferSize(size).y;
};

/**
 * Work that follows a step of the build (the land past the border and the plants, after the water): done
 * now, or, while the scene is laid over several frames (Reactor3D.Arrival sets `_followUps` to a list),
 * kept in order for the frames after (runFollowUp).
 */
Reactor3D.MapScene.prototype.followUp = function(work) {
    if (Array.isArray(this._followUps)) this._followUps.push(work); else work();
};

/** The next work kept by followUp (one that fails is told of and passed over). True when none is left. */
Reactor3D.MapScene.prototype.runFollowUp = function() {
    const list = this._followUps;
    if (!Array.isArray(list) || !list.length) return true;
    try { list.shift()(); } catch (error) { if (typeof console !== "undefined") console.warn("Reactor3D: part of the map could not be laid.", error); }
    return !list.length;
};

/** The water sheets: one waving translucent surface per sheet, in the world's own pass. */
Reactor3D.MapScene.prototype.addWaterRegion = function(region, mapData, load, all) {
    const geometry = Reactor3D.waterGeometry(region, mapData, true, all);
    // The image repeats once per tile (the sheet's UVs are in tiles), drifting.
    const texture = this.materialTexture(region.material, load);
    const material = Reactor3D.waterMaterial(texture, region);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.water = region;
    mesh.renderOrder = 6;
    this.piecesGroup().add(mesh);
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    this._materials.push(material);
    this._waterMeshes.push(mesh);
    if (Reactor3D.WaterSight) Reactor3D.WaterSight.watch(mesh);
    this.addWaterHaze(mesh);
    if (region.path) this.addFalls(region, load, material);
};

Reactor3D.MapScene.prototype.addWater = function(mapData, load, later) {
    this._waterMeshes = this._waterMeshes || [];
    this._waterFalls = this._waterFalls || [];
    this._waterQueue = null;
    // The haze of sheets a cleared scene took away, and what they gave the halo, went with its light bodies.
    if (!this._waterMeshes.length) { this._waterHaze = []; this._waterHalo = []; }
    const all = Reactor3D.waterOf(mapData);
    if (later && all.length > 0) {
        this._waterQueue = { mapData, load, all, index: 0 };
        return;
    }
    for (const region of all) this.addWaterRegion(region, mapData, load, all);
};

Reactor3D.MapScene.prototype.layQueuedWater = function(budget) {
    const queue = this._waterQueue;
    if (!queue || !this._scene) { this._waterQueue = null; return true; }
    const clock = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
    const start = clock(), limit = budget || 0;
    while (queue.index < queue.all.length) {
        this.addWaterRegion(queue.all[queue.index++], queue.mapData, queue.load, queue.all);
        if (queue.index < queue.all.length && clock() - start >= limit) return false;
    }
    this._waterQueue = null;
    return true;
};

/**
 * A river's waterfalls: a curtain down each, foam where it lands, and spray and mist rising there. Kept in
 * `_waterFalls`. `sheet` is the river's own material: its falls read its colour and glow live.
 */
Reactor3D.MapScene.prototype.addFalls = function(region, load, sheet) {
    for (const fall of Reactor3D.riverFalls(region)) {
        const texture = this.materialTexture(region.material, load);
        const curtain = new THREE.Mesh(Reactor3D.fallGeometry(fall), Reactor3D.fallMaterial(texture, region, fall.top - fall.bottom, sheet));
        curtain.renderOrder = 6;
        const foot = Reactor3D.fallFoot(fall);
        const disc = new THREE.CircleGeometry(foot.radius, 28);
        disc.rotateX(-Math.PI / 2);
        disc.setAttribute("rrFoamUv", disc.attributes.uv.clone());
        const foam = new THREE.Mesh(disc, Reactor3D.foamMaterial(this.materialTexture(region.material, load), region, sheet));
        foam.position.set(foot.x, foot.y + 0.06, foot.z);
        foam.renderOrder = 7;
        const spray = new THREE.Points(Reactor3D.fallSprayGeometry(fall, foot), Reactor3D.fallSprayMaterial(fall, foot, region, sheet));
        spray.onBeforeRender = Reactor3D.fallSprayBeforeRender;
        spray.renderOrder = 8;
        for (const mesh of [curtain, foam, spray]) {
            this.piecesGroup().add(mesh);
            mesh.updateMatrix();
            mesh.matrixAutoUpdate = false;
            mesh.updateWorldMatrix(true, false);
            this._materials.push(mesh.material);
            this._waterFalls.push(mesh);
        }
    }
};

/** Take the waterfalls down (a rebuild or a new map). */
Reactor3D.MapScene.prototype.removeFalls = function() {
    for (const mesh of this._waterFalls || []) {
        if (mesh.parent) mesh.parent.remove(mesh);
        mesh.geometry.dispose();
        const m = this._materials ? this._materials.indexOf(mesh.material) : -1;
        if (m >= 0) this._materials.splice(m, 1);
        mesh.material.dispose();
    }
    this._waterFalls = [];
};

/**
 * The scene's water sheets as volumes (world boxes and levels) for the
 * lit shader; the nearest four to `focus` (a world point: the player in the
 * game, the camera's target in the editor) when there are more. A level
 * sheet is one box. A river is a box per stretch, as wide as its water there
 * and as high as the stretch's lower end, so its dry banks (below the river
 * upstream, above it here) are never taken for water; falls have none.
 */
Reactor3D.MapScene.prototype.noteWaterVolume = function(focus) {
    const scene = this.scene && this.scene();
    if (!scene) return;
    const meshes = this._waterMeshes || [];
    if (!meshes.length) { scene.userData.rrWater = null; return; }
    if (this._waterVolumeFor !== meshes || this._waterVolumeCount !== meshes.length) {
        this._waterVolumeFor = meshes;
        this._waterVolumeCount = meshes.length;
        const a = new THREE.Vector3(), b = new THREE.Vector3();
        // Each volume carries its sheet's own colour and thickness (`fog`, the sheet's live value: a look changed in place shows at once),
        // and the sheet itself with the way from the world back into its cells (`region`, `inverse`): a box
        // holds dry land too, and which sheet the eye is in is asked of the sheet (Reactor3D.waterEyeSheet).
        let inverse = null;
        const box = (mesh, x0, z0, x1, z1, level) => {
            a.set(x0, level, z0).applyMatrix4(mesh.matrixWorld);
            b.set(x1, level, z1).applyMatrix4(mesh.matrixWorld);
            return { x0: Math.min(a.x, b.x), z0: Math.min(a.z, b.z), x1: Math.max(a.x, b.x), z1: Math.max(a.z, b.z), level: a.y,
                fog: mesh.material && mesh.material.userData ? mesh.material.userData.rrWaterFog || null : null,
                region: mesh.userData.water, inverse };
        };
        const all = [];
        for (const mesh of meshes) {
            const region = mesh.userData.water;
            mesh.updateMatrixWorld();
            inverse = new THREE.Matrix4().copy(mesh.matrixWorld).invert();
            if (!region.path) { all.push(box(mesh, region.x0, region.y0, region.x1 + 1, region.y1 + 1, region.level)); continue; }
            const profile = Reactor3D.riverProfile(region), path = region.path;
            for (let i = 0; i < profile.n; i++) {
                if (profile.fall[i]) continue;
                const half = Reactor3D.riverHalfWidth(region, (path[i][0] + path[i + 1][0]) / 2, (path[i][1] + path[i + 1][1]) / 2, profile.ux[i], profile.uz[i]);
                all.push(box(mesh, Math.min(path[i][0], path[i + 1][0]) - half, Math.min(path[i][1], path[i + 1][1]) - half,
                    Math.max(path[i][0], path[i + 1][0]) + half, Math.max(path[i][1], path[i + 1][1]) + half, Math.min(path[i][2], path[i + 1][2])));
            }
        }
        this._waterVolumeAll = all;
        this._waterVolumePick = all.length > Reactor3D.WATER_VOLUME_MAX ? all.slice(0, Reactor3D.WATER_VOLUME_MAX) : all;
        this._waterVolumeAt = null;
    }
    const all = this._waterVolumeAll;
    if (all.length > Reactor3D.WATER_VOLUME_MAX && focus) {
        // Chosen again only once the focus has moved a couple of tiles.
        const at = this._waterVolumeAt;
        if (!at || Math.abs(at.x - focus.x) + Math.abs(at.z - focus.z) > 2) {
            this._waterVolumeAt = { x: focus.x, z: focus.z };
            const away = entry => Math.hypot(Math.max(entry.x0 - focus.x, 0, focus.x - entry.x1), Math.max(entry.z0 - focus.z, 0, focus.z - entry.z1));
            const pick = this._waterVolumePick;
            pick.length = 0;
            for (const entry of all) {
                const d = away(entry);
                if (pick.length < Reactor3D.WATER_VOLUME_MAX) { pick.push(entry); entry._rrAway = d; continue; }
                let worst = 0;
                for (let i = 1; i < pick.length; i++) if (pick[i]._rrAway > pick[worst]._rrAway) worst = i;
                if (d < pick[worst]._rrAway) { pick[worst] = entry; entry._rrAway = d; }
            }
        }
    }
    scene.userData.rrWater = this._waterVolumePick;
};

/** How far a river's water reaches each way across its line at a point, on average (at least half a tile). */
Reactor3D.riverHalfWidth = function(region, x, z, ux, uz) {
    const px = -uz, pz = ux;
    let total = 0;
    for (const sign of [-1, 1]) {
        let d = 0;
        while (d < 12 && this.waterCovers(region, Math.floor(x + px * sign * (d + 0.25)), Math.floor(z + pz * sign * (d + 0.25)))) d += 0.25;
        total += d;
    }
    return Math.max(0.5, total / 2 + 0.5);
};

/** Each frame: the waves run and the image drifts. `focus` (a world point) picks the water volumes nearest it. */
Reactor3D.WATER_DETAIL_CULL = 70;
Reactor3D.MapScene.prototype.updateWater = function(frame, focus) {
    if (!focus && typeof $gamePlayer !== "undefined" && $gamePlayer && this._waterVolumeAll && this._waterVolumeAll.length > Reactor3D.WATER_VOLUME_MAX) {
        const point = this._waterFocusPoint || (this._waterFocusPoint = new THREE.Vector3());
        point.set($gamePlayer._realX + 0.5, 0, $gamePlayer._realY + 0.5).applyMatrix4(this.piecesGroup().matrixWorld);
        focus = point;
    }
    this.noteWaterVolume(focus);
    if (!this._waterMeshes || !this._waterMeshes.length || !Number.isFinite(frame)) return;
    Reactor3D.waterUniforms().rrWaveTime.value = frame / 60;
    for (const mesh of this._waterMeshes) {
        const texture = mesh.material.map;
        if (!texture) continue;
        texture.offset.x = (frame * 0.0015) % 1;
        texture.offset.y = (frame * 0.0009) % 1;
    }
    if (this._waterFalls && this._waterFalls.length) {
        const Q = Reactor3D.Quality;
        const cullDist = Reactor3D.WATER_DETAIL_CULL > 0 && Q && (Q.g >= 5 || Q.c >= 4) ? Reactor3D.WATER_DETAIL_CULL : 0;
        const vp = Reactor3D._viewport, cam = vp && vp.camera ? vp.camera() : null;
        if (cullDist > 0 && cam && cam.position) {
            const cx = cam.position.x, cy = cam.position.y, cz = cam.position.z, limSq = cullDist * cullDist;
            for (let i = 0; i < this._waterFalls.length; i++) {
                const m = this._waterFalls[i];
                if (m.renderOrder < 7) continue;
                const dx = m.position.x - cx, dy = m.position.y - cy, dz = m.position.z - cz;
                m.visible = dx * dx + dy * dy + dz * dz <= limSq;
            }
        } else {
            for (let i = 0; i < this._waterFalls.length; i++) {
                const m = this._waterFalls[i];
                if (m.renderOrder >= 7 && !m.visible) m.visible = true;
            }
        }
    }
};

/**
 * Rings on the water around swimmers: a wake while one swims, a slow ring
 * while one treads water, and a burst where one splashes in (the physics'
 * `_reactorSplash`). A small pool of flat rings, reused; in the game only.
 */
Reactor3D.RIPPLE_POOL = 24;
Reactor3D.MapScene.prototype.updateRipples = function(frame, characters) {
    if (!this._waterMeshes || !this._waterMeshes.length || !Number.isFinite(frame) || typeof THREE === "undefined") return;
    const ripples = this._ripples || (this._ripples = { live: [], free: [], geometry: null });
    const mapData = typeof $dataMap !== "undefined" ? $dataMap : null;
    const spawn = (x, z, y, size, life, strength) => {
        let mesh = ripples.free.pop();
        if (!mesh) {
            if (ripples.live.length >= Reactor3D.RIPPLE_POOL) return;
            if (!ripples.geometry) {
                ripples.geometry = new THREE.RingGeometry(0.42, 0.5, 40);
                ripples.geometry.rotateX(-Math.PI / 2);
            }
            mesh = new THREE.Mesh(ripples.geometry, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
            mesh.renderOrder = 7;
            if (!ripples.group) {
                ripples.group = new THREE.Group();
                ripples.group.name = "water-ripples";
                this.modelsGroup().add(ripples.group);
            }
            ripples.group.add(mesh);
        }
        mesh.visible = true;
        mesh.position.set(x, y, z);
        ripples.live.push({ mesh, born: frame, life, size, strength });
    };
    for (const character of characters || []) {
        if (!character || !mapData) continue;
        const splash = character._reactorSplash;
        const hasSplash = !!(splash && splash.frame !== character._reactorSplashSeen);
        const swimming = !!(character._reactorSwim && !((character._reactorDive || 0) > 0.3));
        if (!hasSplash && !swimming) continue;
        const x = character._realX + 0.5, z = character._realY + 0.5;
        const level = Reactor3D.waterLevelAt(mapData, Math.floor(x), Math.floor(z));
        if (level === null) continue;
        if (hasSplash) {
            character._reactorSplashSeen = splash.frame;
            const burst = Math.min(1, 0.4 + splash.speed * 2);
            spawn(x, z, level + 0.1, 2.6 * burst + 1, 50, 0.85);
            spawn(x, z, level + 0.1, 1.6 * burst + 0.8, 38, 0.7);
            character._reactorRippleAt = frame;
        }
        // Rings are the surface's: a diver under it leaves none.
        if (!swimming) continue;
        const moving = character.isMoving && character.isMoving();
        const every = moving ? 14 : 48;
        if (character._reactorRippleAt !== undefined && frame - character._reactorRippleAt < every && frame >= character._reactorRippleAt) continue;
        character._reactorRippleAt = frame;
        spawn(x, z, level + 0.1, moving ? 1.5 : 1.2, moving ? 40 : 70, moving ? 0.45 : 0.3);
    }
    for (let i = ripples.live.length - 1; i >= 0; i--) {
        const ripple = ripples.live[i];
        const t = (frame - ripple.born) / ripple.life;
        if (t >= 1 || t < 0) {
            ripple.mesh.visible = false;
            ripples.free.push(ripple.mesh);
            ripples.live.splice(i, 1);
            continue;
        }
        const scale = 0.5 + ripple.size * Math.sqrt(t);
        ripple.mesh.scale.set(scale, 1, scale);
        ripple.mesh.material.opacity = ripple.strength * (1 - t) * (1 - t);
    }
};

/** Lay the water again after an edit; the rest of the scene stays. */
Reactor3D.MapScene.prototype.updateWaterSheets = function(mapData, load) {
    this.removeFalls();
    this.removeWaterHaze();
    for (const mesh of this._waterMeshes || []) {
        if (mesh.parent) mesh.parent.remove(mesh);
        if (Reactor3D.WaterSight) Reactor3D.WaterSight.forget(mesh);
        mesh.geometry.dispose();
        const m = this._materials.indexOf(mesh.material);
        if (m >= 0) this._materials.splice(m, 1);
        mesh.material.dispose();
    }
    this._waterMeshes = [];
    this.addWater(mapData, load);
    return this._waterMeshes.slice();
};

//-----------------------------------------------------------------------------
// Ground types
//
// The room's floor is the map's base ground. `ground.types` paints others over
// it: each a material (img/materials) with a `tint`, a `scale` (tiles to one
// repeat of its image), `bare` (nothing grows on it) and `paint`, a level 0-9
// per cell, row by row, written as runs ("0x812 9x3 5": 812 cells of none,
// three at 9, one at 5; trailing none left off). A later type lies over an
// earlier one. A map without `ground` draws exactly as it did.

/**
 * How many ground types a map draws. The paint of four types is one layer of an array texture, and each type's
 * tint, scale and maps one column of a small data texture, so the floor's samplers and uniforms are the same however
 * many there are; types of one material share its picture. What a type costs is a fourth of a splat read where
 * anything is painted, and a picture's memory per material (GROUND_ARRAY_SIZE squared).
 */
Reactor3D.GROUND_TYPES_MAX = 64;
/** Tiles one repeat of a ground type's image covers, unless the type or its material says. */
Reactor3D.GROUND_TYPE_SCALE = 4;
/** The side each ground material's image is kept at on the GPU (they share one array texture), by tier. */
Reactor3D.GROUND_ARRAY_SIZE = { full: 512, weak: 256 };
/** A cell wears a type from this level up (what grows, what lies past the map's edge). */
Reactor3D.GROUND_SOLID_LEVEL = 5;

/** Runs to levels: one byte per cell, `size` of them. Unknown tokens read as none. */
Reactor3D.decodeGroundPaint = function(text, size) {
    const out = new Uint8Array(Math.max(0, size | 0));
    if (typeof text !== "string" || !text) return out;
    let i = 0;
    for (const token of text.split(/[\s,]+/)) {
        if (!token || i >= out.length) continue;
        const m = /^([0-9])(?:x(\d+))?$/.exec(token);
        if (!m) continue;
        const level = Number(m[1]), count = m[2] ? Math.min(Number(m[2]), out.length - i) : 1;
        if (level) out.fill(level, i, i + count);
        i += count;
    }
    return out;
};

/** Levels to runs, the trailing none left off. */
Reactor3D.encodeGroundPaint = function(levels) {
    const parts = [];
    let end = levels.length;
    while (end > 0 && !levels[end - 1]) end--;
    for (let i = 0; i < end;) {
        const level = levels[i];
        let j = i + 1;
        while (j < end && levels[j] === level) j++;
        parts.push(j - i > 1 ? level + "x" + (j - i) : String(level));
        i = j;
    }
    return parts.join(" ");
};

Reactor3D.normalizeGroundType = function(raw, mapData) {
    if (!raw || typeof raw !== "object") return null;
    const material = typeof raw.material === "string" ? raw.material.trim() : "";
    if (!material || Reactor3D.isMaterialCompanion(material)) return null;
    const size = mapData && mapData.width > 0 && mapData.height > 0 ? mapData.width * mapData.height : 0;
    const scale = Number(raw.scale);
    return {
        name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : material,
        material,
        tint: typeof raw.tint === "string" && /^#[0-9a-f]{6}$/i.test(raw.tint) ? raw.tint.toLowerCase() : "",
        scale: raw.scale !== null && raw.scale !== "" && Number.isFinite(scale) && scale > 0 ? Math.max(0.25, Math.min(32, scale)) : 0,
        bare: raw.bare === true,
        paint: Reactor3D.decodeGroundPaint(raw.paint, size)
    };
};

Reactor3D.normalizeGround = function(raw, mapData) {
    if (!raw || typeof raw !== "object") return null;
    const types = (Array.isArray(raw.types) ? raw.types : []).map(type => Reactor3D.normalizeGroundType(type, mapData)).filter(Boolean).slice(0, Reactor3D.GROUND_TYPES_MAX);
    return types.length ? { types } : null;
};

/** The map's ground types, normalized once per sidecar object (an edit writes a new one). */
Reactor3D.groundOf = function(mapData) {
    const raw = mapData && mapData.reactor3d && mapData.reactor3d.ground;
    if (!raw || typeof raw !== "object") return null;
    const memo = this._groundMemo || (this._groundMemo = new WeakMap());
    let known = memo.get(raw);
    if (known && known.width === mapData.width && known.height === mapData.height) return known.value;
    known = { width: mapData.width, height: mapData.height, value: Reactor3D.normalizeGround(raw, mapData) };
    memo.set(raw, known);
    return known.value;
};

Reactor3D.hasGround = function(mapData) { return !!this.groundOf(mapData); };

/**
 * The ground a cell wears: `{ type, name, material, tint, scale, bare, level }`, `type` its place
 * in `ground.types`, or -1 with the room's floor as `material` where none is painted solid.
 * Cells off the map answer for the nearest cell on it.
 */
Reactor3D.groundAt = function(mapData, x, y) {
    const ground = this.groundOf(mapData);
    const room = this.roomFor ? this.roomFor(mapData) : null;
    const base = { type: -1, name: "", material: room ? room.floor : "", tint: "", scale: 0, bare: false, level: 0 };
    if (!ground || !(mapData.width > 0) || !(mapData.height > 0)) return base;
    const cx = Math.max(0, Math.min(mapData.width - 1, Math.floor(x))), cy = Math.max(0, Math.min(mapData.height - 1, Math.floor(y)));
    const i = cy * mapData.width + cx;
    for (let t = ground.types.length - 1; t >= 0; t--) {
        const type = ground.types[t], level = type.paint[i];
        if (level >= this.GROUND_SOLID_LEVEL) return { type: t, name: type.name, material: type.material, tint: type.tint, scale: type.scale, bare: type.bare, level };
    }
    return base;
};

/** Whether a cell wears a ground nothing grows on. */
Reactor3D.groundBareAt = function(mapData, x, y) {
    const ground = this.groundOf(mapData);
    if (!ground) return false;
    const i = y * mapData.width + x;
    for (let t = ground.types.length - 1; t >= 0; t--) if (ground.types[t].paint[i] >= this.GROUND_SOLID_LEVEL) return ground.types[t].bare;
    return false;
};

/** Every material the ground types name, once each. */
Reactor3D.groundMaterialNames = function(mapData) {
    const ground = this.groundOf(mapData);
    return ground ? Array.from(new Set(ground.types.map(type => type.material))) : [];
};

/**
 * The ground types as the floor's shader reads them, made once per scene: the
 * paint as an array texture of RGBA layers (four types a layer, a channel each,
 * a texel a cell), each type's tint, scale, picture and maps as a column of a
 * small float texture (`info`), the materials' images as the layers of one
 * array texture and their normal and roughness maps as another (types of one
 * material share a layer), so the floor costs four or five samplers however
 * many types a map has. A layer is grey until its image arrives.
 */
Reactor3D.MapScene.prototype.groundLayers = function(mapData) {
    const ground = Reactor3D.groundOf(mapData);
    if (!ground || typeof THREE === "undefined" || !THREE.DataArrayTexture || typeof document === "undefined" || !document) return null;
    const W = mapData.width, H = mapData.height, count = ground.types.length, load = this._cliffLoad, build = this._build;
    const side = Reactor3D.GROUND_ARRAY_SIZE[Reactor3D.isWeakGpu && Reactor3D.isWeakGpu() ? "weak" : "full"];
    // Each material once: the types that wear it read the same layer.
    const materials = Array.from(new Set(ground.types.map(type => type.material))), layerOf = ground.types.map(type => materials.indexOf(type.material));
    const groups = Math.ceil(count / 4);
    const splat = () => {
        const texture = new THREE.DataArrayTexture(new Uint8Array(W * H * 4 * groups), W, H, groups);
        texture.format = THREE.RGBAFormat;
        texture.type = THREE.UnsignedByteType;
        texture.magFilter = THREE.LinearFilter;
        texture.minFilter = THREE.LinearFilter;
        texture.generateMipmaps = false;
        texture.needsUpdate = true;
        this._textures.push(texture);
        return texture;
    };
    // A column a type: its tint and repeat; whether its picture is in, which layer, whether it has maps; the maps' settings.
    const info = () => {
        const texture = new THREE.DataTexture(new Float32Array(count * 3 * 4), count, 3, THREE.RGBAFormat, THREE.FloatType);
        texture.magFilter = THREE.NearestFilter;
        texture.minFilter = THREE.NearestFilter;
        texture.generateMipmaps = false;
        texture.needsUpdate = true;
        this._textures.push(texture);
        return texture;
    };
    const layers = (srgb, kept) => {
        const depth = materials.length;
        const data = new Uint8Array(side * side * 4 * depth);
        if (srgb) data.fill(128); else for (let i = 0; i < data.length; i += 4) { data[i] = 128; data[i + 1] = 128; data[i + 2] = 255; }
        const texture = new THREE.DataArrayTexture(data, side, side, depth);
        texture.format = THREE.RGBAFormat;
        texture.type = THREE.UnsignedByteType;
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        texture.magFilter = THREE.LinearFilter;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.generateMipmaps = true;
        if (srgb && THREE.SRGBColorSpace) texture.colorSpace = THREE.SRGBColorSpace;
        texture.needsUpdate = true;
        if (!kept) this._textures.push(texture);
        return texture;
    };
    // In the game the pictures of a set of ground materials are read once and worn by every scene with the
    // same set: a map, and each neighboring map shown past its borders (Reactor3D.Neighbors).
    Reactor3D.releaseGroundArrays(this);
    const sharing = !!this._materialProbe && !this._materialSettingsLoad;
    const key = side + "|" + materials.join("|");
    let shared = sharing ? Reactor3D._groundArrays.get(key) : null;
    const first = !shared;
    if (first) {
        shared = { key, array: layers(true, sharing), detail: null, on: new Float32Array(materials.length), detailOn: new Array(materials.length).fill(0), users: new Set(), refs: 0 };
        if (sharing) Reactor3D._groundArrays.set(key, shared);
    }
    if (sharing) { shared.refs++; this._groundShared = shared; }
    const g = this._ground = {
        count, groups, width: W, height: H,
        materials: ground.types.map(type => type.material), layerOf,
        size: new THREE.Vector2(W, H),
        splat: splat(), info: info(),
        array: shared.array, detail: shared.detail,
        types: ground.types.map(() => new THREE.Vector4(1, 1, 1, 1 / Reactor3D.GROUND_TYPE_SCALE)),
        on: shared.on,
        detailParams: ground.types.map((type, index) => new THREE.Vector4(1, 0, 0.5, shared.detailOn[layerOf[index]])),
        settings: ground.types.map(() => null),
        /** The info texture written again from the types' tints and repeats, which pictures are in and the maps' settings. */
        sync() {
            const data = this.info.image.data, n = this.count;
            for (let i = 0; i < n; i++) {
                const t = this.types[i], d = this.detailParams[i], layer = this.layerOf[i];
                data.set([t.x, t.y, t.z, t.w], i * 4);
                data.set([this.on[layer] || 0, layer, d.w, 0], (n + i) * 4);
                data.set([d.x, d.y, d.z, d.w], (2 * n + i) * 4);
            }
            this.info.needsUpdate = true;
        }
    };
    shared.users.add(g);
    let canvas = null, context = null, canFlip = false;
    // Draw bottom-up directly on the 2D canvas when supported so getImageData matches Three.js DataArrayTexture row order
    // (keeping normal map green upright) and packs via native TypedArray.set instead of JS per-pixel row flips.
    const read = image => {
        const src = (image && image.__rrBitmap) || image;
        if (!canvas) {
            canvas = document.createElement("canvas"); canvas.width = side; canvas.height = side;
            context = canvas.getContext("2d", { willReadFrequently: true });
            canFlip = !!(context && typeof context.save === "function" && typeof context.translate === "function" && typeof context.scale === "function" && typeof context.restore === "function");
        }
        context.clearRect(0, 0, side, side);
        if (canFlip) {
            context.save();
            context.translate(0, side);
            context.scale(1, -1);
            context.drawImage(src, 0, 0, side, side);
            context.restore();
        } else {
            context.drawImage(src, 0, 0, side, side);
        }
        return context.getImageData(0, 0, side, side).data;
    };
    const imageOf = bitmap => (bitmap ? bitmap.image || bitmap.canvas || null : null);
    const ready = bitmap => !!bitmap && !(bitmap.isReady && !bitmap.isReady()) && !!imageOf(bitmap);
    const markLayerUpdated = (texture, index) => {
        if (!texture.__rrTrackUpload) {
            texture.__rrTrackUpload = true;
            const prevOnUpdate = texture.onUpdate;
            texture.onUpdate = function() {
                if (this.userData) this.userData.__rrUploaded = true;
                if (typeof prevOnUpdate === "function") prevOnUpdate.apply(this, arguments);
            };
        }
        let uploaded = !!(texture.userData && texture.userData.__rrUploaded);
        if (!uploaded && Reactor3D.isWebGPU && Reactor3D.isWebGPU()) {
            const vp = Reactor3D._viewport, b = vp && vp._renderer && vp._renderer.backend;
            const td = b && typeof b.get === "function" ? b.get(texture) : null;
            if (td && td.texture) { uploaded = true; if (texture.userData) texture.userData.__rrUploaded = true; }
        }
        if (uploaded && typeof texture.addLayerUpdate === "function") texture.addLayerUpdate(index);
        texture.needsUpdate = true;
    };
    const storeAlbedo = (texture, index, pixels) => {
        const data = texture.image.data, len = side * side * 4, base = index * len;
        if (canFlip) {
            data.set(pixels, base);
            for (let i = base + 3, end = base + len; i < end; i += 4) data[i] = 255;
        } else {
            for (let y = 0; y < side; y++) {
                const from = (side - 1 - y) * side * 4, to = base + y * side * 4;
                for (let x = 0; x < side * 4; x += 4) {
                    data[to + x] = pixels[from + x]; data[to + x + 1] = pixels[from + x + 1]; data[to + x + 2] = pixels[from + x + 2]; data[to + x + 3] = 255;
                }
            }
        }
        markLayerUpdated(texture, index);
    };
    const storeDetail = (texture, index, n, r) => {
        const data = texture.image.data, len = side * side * 4, base = index * len;
        if (canFlip) {
            if (n && r) {
                for (let p = 0, d = base; p < len; p += 4, d += 4) {
                    data[d] = n[p]; data[d + 1] = n[p + 1]; data[d + 2] = n[p + 2]; data[d + 3] = r[p];
                }
            } else if (n) {
                for (let p = 0, d = base; p < len; p += 4, d += 4) {
                    data[d] = n[p]; data[d + 1] = n[p + 1]; data[d + 2] = n[p + 2]; data[d + 3] = 0;
                }
            } else {
                for (let p = 0, d = base; p < len; p += 4, d += 4) {
                    data[d] = 128; data[d + 1] = 128; data[d + 2] = 255; data[d + 3] = r ? r[p] : 0;
                }
            }
        } else {
            for (let y = 0; y < side; y++) {
                const from = (side - 1 - y) * side * 4, to = base + y * side * 4;
                for (let x = 0; x < side * 4; x += 4) {
                    data[to + x] = n ? n[from + x] : 128; data[to + x + 1] = n ? n[from + x + 1] : 128; data[to + x + 2] = n ? n[from + x + 2] : 255; data[to + x + 3] = r ? r[from + x] : 0;
                }
            }
        }
        markLayerUpdated(texture, index);
    };
    const probe = this._materialProbe;
    const companion = name => {
        if (!Reactor3D.MATERIAL_DETAIL || (probe && !probe(name))) return null;
        try { return typeof load === "function" ? load(name) || null : null; } catch (error) { return null; }
    };
    // (A picture that arrives after the scene that asked for it was built again is still stored: the others wear it.)
    const live = () => (sharing ? shared.refs > 0 : this._build === build && this._ground === g);
    const isUnseen = () => {
        const now = typeof performance !== "undefined" ? performance.now() : Date.now();
        return !!(Reactor3D.ShaderWarmup && Reactor3D.ShaderWarmup.unseenUntil > now);
    };
    const canDefer = typeof requestAnimationFrame === "function";
    const enqueuePack = fn => {
        const q = Reactor3D._groundPackQueue || (Reactor3D._groundPackQueue = []);
        q.push(fn);
        if (q.length === 1) {
            const pump = () => {
                // Behind a dark loading screen drain swiftly; during live play coordinate with FrameBudget
                // and pack at most 1 ground layer per frame so arriving neighbor/level textures never stack stalls.
                const unseenNow = isUnseen();
                const FB = Reactor3D.FrameBudget;
                if (!unseenNow && FB && !FB.canRun("groundPack", 0.5)) {
                    if (q.length) requestAnimationFrame(pump);
                    return;
                }
                const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
                const limit = unseenNow ? 8 : 1;
                let ran = 0;
                for (let k = 0; k < limit && q.length; k++) {
                    const task = q.shift();
                    if (task) { task(); ran++; }
                }
                if (FB && !unseenNow && ran > 0) FB.spend("groundPack", (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0);
                if (q.length) requestAnimationFrame(pump);
            };
            requestAnimationFrame(pump);
        }
    };
    const whenRead = (bitmap, then) => {
        if (!bitmap) return;
        const run = () => {
            if (!live() || !ready(bitmap)) return;
            if (canDefer && !isUnseen()) enqueuePack(() => { if (live() && ready(bitmap)) then(); });
            else then();
        };
        if (ready(bitmap)) {
            if (this._staged && canDefer && !isUnseen()) enqueuePack(() => { if (live() && ready(bitmap)) then(); });
            else then();
        } else if (typeof bitmap.addLoadListener === "function") {
            bitmap.addLoadListener(run);
        }
    };
    // Every scene wearing these pictures learns a layer has come in.
    const tell = () => { for (const user of shared.users) if (typeof user.sync === "function") user.sync(); };
    if (first) materials.forEach((name, layer) => {
        let bitmap = null;
        try { bitmap = typeof load === "function" ? load(name) : null; } catch (error) { bitmap = null; }
        whenRead(bitmap, () => {
            try {
                const pixels = read(imageOf(bitmap));
                storeAlbedo(shared.array, layer, pixels);
                shared.on[layer] = 1;
                tell();
            } catch (error) {
                console.warn(`Reactor3D: ground material "${name}" could not be read.`, error);
            }
        });
        const normal = companion(name + Reactor3D.MATERIAL_NORMAL), rough = companion(name + Reactor3D.MATERIAL_ROUGH);
        if (normal || rough) {
            if (!shared.detail) { shared.detail = layers(false, sharing); for (const user of shared.users) user.detail = shared.detail; }
            let detailPacked = false;
            const pack = () => {
                if (detailPacked || ![normal, rough].filter(Boolean).every(ready)) return;
                detailPacked = true;
                try {
                    const n = normal ? read(imageOf(normal)).slice() : null, r = rough ? read(imageOf(rough)).slice() : null;
                    storeDetail(shared.detail, layer, n, r);
                    shared.detailOn[layer] = 1;
                    for (const user of shared.users) user.layerOf.forEach((at, i) => { if (at === layer) user.detailParams[i].w = 1; });
                    tell();
                } catch (error) {
                    console.warn(`Reactor3D: the maps of ground material "${name}" could not be read.`, error);
                }
            };
            whenRead(normal, pack); if (rough && rough !== normal) whenRead(rough, pack);
        }
    });
    ground.types.forEach((type, index) => {
        // The material's own settings: its repeat when the type gives none, and how its relief and sheen read.
        const apply = raw => {
            const s = g.settings[index] = Reactor3D.normalizeMaterialSettings(raw);
            g.detailParams[index].set(s.normalStrength, s.gloss, s.reflect, g.detailParams[index].w);
            this.updateGround(mapData);
        };
        const own = this._materialSettingsLoad;
        if (own) { const raw = own(type.material); if (raw) g.settings[index] = Reactor3D.normalizeMaterialSettings(raw); }
        else if (Reactor3D.materialSettingsExist && Reactor3D.materialSettingsExist(type.material)) Reactor3D.readMaterialSettings(type.material, raw => { if (raw && this._build === build && this._ground === g) apply(raw); });
        if (g.settings[index]) g.detailParams[index].set(g.settings[index].normalStrength, g.settings[index].gloss, g.settings[index].reflect, g.detailParams[index].w);
    });
    this.updateGround(mapData);
    return g;
};

/** The ground material pictures read so far, by their size and set: `{ array, detail, on, detailOn, users, refs }`. */
Reactor3D._groundArrays = new Map();

/** A scene no longer wears its ground pictures (built again, or gone): the last one to wear a set lets it go. */
Reactor3D.releaseGroundArrays = function(scene) {
    const shared = scene._groundShared;
    scene._groundShared = null;
    if (!shared) return;
    if (scene._ground) shared.users.delete(scene._ground);
    if (--shared.refs > 0) return;
    Reactor3D._groundArrays.delete(shared.key);
    shared.array.dispose();
    if (shared.detail) shared.detail.dispose();
};

/**
 * The ground types changed: the paint is written again (`region` in cells, or
 * all of it) and each type's tint and scale read again, in place. False when
 * the types themselves changed (another count or material): the scene is built again.
 */
Reactor3D.MapScene.prototype.updateGround = function(mapData, region) {
    const g = this._ground, ground = Reactor3D.groundOf(mapData);
    if (!g) return !ground;
    if (!ground || ground.types.length !== g.count || mapData.width !== g.width || mapData.height !== g.height
        || ground.types.some((type, i) => type.material !== g.materials[i])) return false;
    const W = g.width, H = g.height;
    const x0 = region ? Math.max(0, Math.floor(region.x0)) : 0, x1 = region ? Math.min(W - 1, Math.ceil(region.x1)) : W - 1;
    const y0 = region ? Math.max(0, Math.floor(region.y0)) : 0, y1 = region ? Math.min(H - 1, Math.ceil(region.y1)) : H - 1;
    const data = g.splat.image.data;
    ground.types.forEach((type, index) => {
        const base = (index >> 2) * W * H * 4, channel = index & 3, paint = type.paint;
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) data[base + (y * W + x) * 4 + channel] = Math.round(paint[y * W + x] * 255 / 9);
        const tint = type.tint, settings = g.settings[index];
        g.types[index].set(tint ? parseInt(tint.slice(1, 3), 16) / 255 : 1, tint ? parseInt(tint.slice(3, 5), 16) / 255 : 1, tint ? parseInt(tint.slice(5, 7), 16) / 255 : 1,
            1 / (type.scale || (settings && settings.scale) || Reactor3D.GROUND_TYPE_SCALE));
    });
    g.splat.needsUpdate = true;
    if (typeof g.sync === "function") g.sync();
    return true;
};

/** The shader's declarations for a scene's ground types (groundSlopeMaterial splices them in). */
Reactor3D.groundTypesHeaderGLSL = function(g) {
    const groups = g.groups || Math.ceil(g.count / 4);
    return [
        "#define RR_GROUND_COUNT " + g.count,
        "#define RR_GROUND_GROUPS " + groups,
        g.detail ? "#define RR_GROUND_DETAIL" : "",
        "precision highp sampler2DArray;",
        "uniform sampler2DArray rrGroundSplat;",
        "uniform sampler2DArray rrGroundArray;",
        "uniform highp sampler2D rrGroundInfo;",
        "uniform vec2 rrGroundSize;",
        "uniform vec4 rrGroundKey;",
        g.detail ? "uniform sampler2DArray rrGroundDetail;\nuniform float rrGroundDetailOn;\n" + Reactor3D.DETAIL_FUNCTIONS_GLSL : ""
    ].filter(Boolean).join("\n");
};

/**
 * The types laid over the floor, in their order. A texel of paint is a cell, read
 * between cells, so a border is soft; it is then drawn in with a wandering edge,
 * and a half-strength paint reads as patches, not as a wash. A type's image is laid
 * from above and, where the ground leans, from the sides, as the floor itself is.
 * Its tint and repeat (row 0 of rrGroundInfo), whether its picture is in and which
 * layer it is (row 1) and its maps' settings (row 2) are read only where it is painted.
 */
Reactor3D.groundTypesBodyGLSL = function(g) {
    return [
        "\t{",
        "\t\tvec2 rrSuv = rrGroundIn.xz / rrGroundSize;",
        "\t\tvec4 rrWs[RR_GROUND_GROUPS];",
        "\t\tfloat rrWT = 0.0, rrWE = 0.0;",
        // The wandering edge moves a weight only between none and whole (its term is rrW * (1 - rrW)), so the noise
        // is worked out only where some type is part-way: the inside of a painted ground skips it, to the same picture.
        "\t\tfor (int k = 0; k < RR_GROUND_GROUPS; k++) {",
        "\t\t\tvec4 rrWk = texture(rrGroundSplat, vec3(rrSuv, float(k)));",
        "\t\t\trrWs[k] = rrWk;",
        "\t\t\trrWT += rrWk.x + rrWk.y + rrWk.z + rrWk.w;",
        "\t\t\tvec4 rrWEk = rrWk * (1.0 - rrWk);",
        "\t\t\trrWE += rrWEk.x + rrWEk.y + rrWEk.z + rrWEk.w;",
        "\t\t}",
        "\t\tif (rrWT > 0.004) {",
        "\t\t\tfloat rrWn = 0.5;",
        "\t\t\tif (rrWE > 0.0) rrWn = rrGroundNoise(rrGroundAt.xz * 0.9) * 0.65 + rrGroundNoise(rrGroundAt.xz * 3.7) * 0.35;",
        // A painted ground is shaded by how it faces the key light, leaning a little to one side so a slope
        // reads under a sun straight overhead (a dune's slip face is darker than its back); level ground is as it was.
        "\t\t\tvec3 rrGL = normalize((rrGroundKey.w > 0.5 ? normalize(rrGroundKey.xyz - vRRGroundPos) : normalize(rrGroundKey.xyz)) + vec3(0.45, 0.0, 0.35));",
        "\t\t\tfloat rrGShade = clamp((0.35 + 0.65 * max(dot(rrGN, rrGL), 0.0)) / (0.35 + 0.65 * max(rrGL.y, 0.05)), 0.5, 1.25);",
        "\t\t\tfor (int i = 0; i < RR_GROUND_COUNT; i++) {",
        "\t\t\t\tfloat rrW = rrWs[i >> 2][i & 3];",
        "\t\t\t\tif (rrW < 0.004) continue;",
        "\t\t\t\tvec4 rrGI = texelFetch(rrGroundInfo, ivec2(i, 1), 0);",
        "\t\t\t\tif (rrGI.x < 0.5) continue;",
        "\t\t\t\trrW = smoothstep(0.38, 0.62, rrW + (rrWn - 0.5) * 1.6 * rrW * (1.0 - rrW));",
        "\t\t\t\tif (rrW < 0.004) continue;",
        "\t\t\t\tvec4 rrGT = texelFetch(rrGroundInfo, ivec2(i, 0), 0);",
        "\t\t\t\tfloat rrTS = rrGT.w, rrTL = rrGI.y;",
        "\t\t\t\tvec3 rrTP = rrGroundAt * rrTS, rrTdx = rrGdx * rrTS, rrTdy = rrGdy * rrTS;",
        "\t\t\t\tvec4 rrTC = textureGrad(rrGroundArray, vec3(rrTP.xz, rrTL), rrTdx.xz, rrTdy.xz);",
        "\t\t\t\tif (rrGW.x + rrGW.z > 0.01) rrTC = textureGrad(rrGroundArray, vec3(rrTP.zy, rrTL), rrTdx.zy, rrTdy.zy) * rrGW.x + rrTC * rrGW.y + textureGrad(rrGroundArray, vec3(rrTP.xy, rrTL), rrTdx.xy, rrTdy.xy) * rrGW.z;",
        "\t\t\t\trrTC.rgb *= rrGT.rgb * rrGShade;",
        g.detail ? [
            "\t\t\t\tif (rrGI.z > 0.5 && rrGroundDetailOn > 0.5) {",
            "\t\t\t\t\tvec4 rrGD = texelFetch(rrGroundInfo, ivec2(i, 2), 0);",
            "\t\t\t\t\tvec4 rrTD = textureGrad(rrGroundDetail, vec3(rrTP.xz, rrTL), rrTdx.xz, rrTdy.xz);",
            "\t\t\t\t\trrTC.rgb = rrDetailShade(rrTC.rgb, rrGN, normalize(rrDetailAxis(rrTD, rrGN, 1, rrGD.x)), rrTD.a, vRRGroundPos, rrGD);",
            "\t\t\t\t}"
        ].join("\n") : "",
        "\t\t\t\tsampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, rrTC.rgb, rrW);",
        "\t\t\t}",
        "\t\t}",
        "\t}"
    ].filter(Boolean).join("\n");
};

/** Streamlined front-to-back ground splat shader on weak GPUs (avoids dynamic temp arrays and explicit textureGrad on flat ground). */
Reactor3D.WEAK_FAST_GROUND = true;
Reactor3D.groundTypesFastBodyGLSL = function(g, flat) {
    const groups = g.groups || Math.ceil(g.count / 4);
    const lines = [
        "\t{",
        "\t\tvec2 rrSuv = rrGroundIn.xz / rrGroundSize;",
        "\t\tvec3 rrPaint = vec3(0.0);",
        "\t\tfloat rrRem = 1.0;",
        "\t\tbool rrHasWn = false;",
        "\t\tfloat rrWn = 0.5;",
        flat ? "\t\tfloat rrGShade = 1.0;" : [
            "\t\tvec3 rrGL = normalize((rrGroundKey.w > 0.5 ? normalize(rrGroundKey.xyz - vRRGroundPos) : normalize(rrGroundKey.xyz)) + vec3(0.45, 0.0, 0.35));",
            "\t\tfloat rrGShade = clamp((0.35 + 0.65 * max(dot(rrGN, rrGL), 0.0)) / (0.35 + 0.65 * max(rrGL.y, 0.05)), 0.5, 1.25);"
        ].join("\n"),
        "\t\tfor (int k = " + (groups - 1) + "; k >= 0; k--) {",
        "\t\t\tif (rrRem <= 0.004) break;",
        "\t\t\tvec4 rrWk = texture(rrGroundSplat, vec3(rrSuv, float(k)));",
        "\t\t\tif (rrWk.x + rrWk.y + rrWk.z + rrWk.w <= 0.004) continue;"
    ];
    const ch = ["w", "z", "y", "x"];
    for (let ci = 0; ci < 4; ci++) {
        const sub = 3 - ci;
        lines.push(
            "\t\t\tif (rrRem > 0.004 && rrWk." + ch[ci] + " > 0.004) {",
            "\t\t\t\tint rrIdx = k * 4 + " + sub + ";",
            "\t\t\t\tif (rrIdx < RR_GROUND_COUNT) {",
            "\t\t\t\t\tvec4 rrGI = texelFetch(rrGroundInfo, ivec2(rrIdx, 1), 0);",
            "\t\t\t\t\tif (rrGI.x >= 0.5) {",
            "\t\t\t\t\t\tfloat rrW = rrWk." + ch[ci] + ";",
            "\t\t\t\t\t\tif (rrW < 0.996) {",
            "\t\t\t\t\t\t\tif (!rrHasWn) { rrWn = rrGroundNoise(rrGroundAt.xz * 0.9) * 0.65 + rrGroundNoise(rrGroundAt.xz * 3.7) * 0.35; rrHasWn = true; }",
            "\t\t\t\t\t\t\trrW = smoothstep(0.38, 0.62, rrW + (rrWn - 0.5) * 1.6 * rrW * (1.0 - rrW));",
            "\t\t\t\t\t\t}",
            "\t\t\t\t\t\tif (rrW > 0.004) {",
            "\t\t\t\t\t\t\tvec4 rrGT = texelFetch(rrGroundInfo, ivec2(rrIdx, 0), 0);",
            "\t\t\t\t\t\t\tvec3 rrTP = rrGroundAt * rrGT.w;",
            flat
                ? "\t\t\t\t\t\t\tvec4 rrTC = texture(rrGroundArray, vec3(rrTP.xz, rrGI.y));"
                : "\t\t\t\t\t\t\tvec4 rrTC = texture(rrGroundArray, vec3(rrTP.xz, rrGI.y));\n\t\t\t\t\t\t\tif (rrGW.x + rrGW.z > 0.01) { vec3 rrTdx = rrGdx * rrGT.w, rrTdy = rrGdy * rrGT.w; rrTC = textureGrad(rrGroundArray, vec3(rrTP.zy, rrGI.y), rrTdx.zy, rrTdy.zy) * rrGW.x + rrTC * rrGW.y + textureGrad(rrGroundArray, vec3(rrTP.xy, rrGI.y), rrTdx.xy, rrTdy.xy) * rrGW.z; }",
            "\t\t\t\t\t\t\trrPaint += rrRem * rrW * (rrTC.rgb * rrGT.rgb * rrGShade);",
            "\t\t\t\t\t\t\trrRem *= (1.0 - rrW);",
            "\t\t\t\t\t\t}",
            "\t\t\t\t\t}",
            "\t\t\t\t}",
            "\t\t\t}"
        );
    }
    lines.push(
        "\t\t}",
        "\t\tif (rrRem > 0.004) sampledDiffuseColor.rgb = rrPaint + rrRem * sampledDiffuseColor.rgb;",
        "\t\telse sampledDiffuseColor.rgb = rrPaint;",
        "\t}"
    );
    return lines.join("\n");
};

/** A ground's uniforms on a compiled floor shader. */
Reactor3D.groundTypesUniforms = function(shader, g) {
    shader.uniforms.rrGroundSplat = { value: g.splat };
    shader.uniforms.rrGroundArray = { value: g.array };
    shader.uniforms.rrGroundInfo = { value: g.info };
    shader.uniforms.rrGroundSize = { value: g.size };
    // The key light the lit materials share (the map's sun, else a direction from above), under this shader's own name.
    const lights = Reactor3D.lightUniforms ? Reactor3D.lightUniforms() : null;
    shader.uniforms.rrGroundKey = { value: lights && lights.rrKeyLight ? lights.rrKeyLight.value : new Float32Array(Reactor3D.KEY_LIGHT_DEFAULT || [0.35, 1, 0.3, 0]) };
    if (g.detail) {
        shader.uniforms.rrGroundDetail = { value: g.detail };
        const on = !this.GROUND_DETAIL_SYNC || !this.Quality || !this.Quality.detailMaps || this.Quality.detailMaps();
        const uOn = this._groundDetailOn || (this._groundDetailOn = { value: on ? 1 : 0 });
        uOn.value = on ? 1 : 0;
        shader.uniforms.rrGroundDetailOn = uOn;
    }
};

//-----------------------------------------------------------------------------
// World lines
//
// What a shot, a look or a blow meets on its way: a segment tested against
// the world as it is drawn. The ground is the cell's elevation plus the
// terrain. A cell piece is its own boxes (a doorway only its lintel, a window
// its sill and header, a fence its posts and rails). A shape is its own
// outline and height in its own frame, turned, tilted and rolled as drawn, so
// a lamp post is a post and a stall's roof a slab with open air under it. A
// rock is the column of its mass over each cell. A door is its leaf while it
// stands shut. (`groundHeightAt` answers another question, where a body
// stands, and joins what hangs over a walker to the surface: a line under an
// awning read as in the ground.)
//
// A line is walked cell by cell. A cell's solids are worked out the first
// time a line crosses it and kept until the map's pieces or ground change, so
// a query touches only the cells it passes and makes no objects.

/** How a solid fills its frame (u across, y up, v along, each 0 to 1). */
const LINE_BOX = 0, LINE_WEDGE = 1, LINE_GABLE = 2, LINE_PYRAMID = 3, LINE_ROUND = 4, LINE_TUBE = 5, LINE_CONE = 6, LINE_DOME = 7,
    LINE_BALL = 8, LINE_ARCH = 9, LINE_RING = 10, LINE_TAPER = 11, LINE_CAPSULE = 12, LINE_DISH = 13, LINE_FIN = 14;
Reactor3D.LINE_CODES = { box: LINE_BOX, wedge: LINE_WEDGE, prism: LINE_GABLE, pyramid: LINE_PYRAMID, cylinder: LINE_ROUND, tube: LINE_TUBE, cone: LINE_CONE,
    dome: LINE_DOME, sphere: LINE_BALL, arch: LINE_ARCH, tunnel: LINE_ARCH, ring: LINE_RING, hull: LINE_TAPER, spike: LINE_TAPER, capsule: LINE_CAPSULE,
    dish: LINE_DISH, fin: LINE_FIN };
/** How far under the ground's surface a line may graze before the ground stops it, in tiles. */
Reactor3D.LINE_SKIN = 0.05;
/** What the last `worldRay` met: "" (nothing), "ground", "piece" or "edge" (the map's border). */
Reactor3D.lineMet = "";

/**
 * One solid as a line meets it: the frame that `place` maps the box (x0, y0, v0)-(x1, y1, v1) into,
 * and how the solid fills that frame (`code`, with its own two numbers). Kept as the rows that carry
 * a world point into the frame, so a test is three products and no object.
 */
Reactor3D.lineSolid = function(place, x0, y0, v0, x1, y1, v1, code, a, b) {
    const o = place(x0, y0, v0);
    const row = end => { const x = end[0] - o[0], y = end[1] - o[1], z = end[2] - o[2], n = x * x + y * y + z * z || 1; return [x / n, y / n, z / n, Math.sqrt(n)]; };
    const u = row(place(x1, y0, v0)), y = row(place(x0, y1, v0)), v = row(place(x0, y0, v1));
    // The thinnest part a line must not step over: a post's width, a hollow shape's wall, a bowl's shell.
    let fine = Math.min(u[3], v[3]);
    if (code === LINE_TUBE || code === LINE_RING) fine *= Math.max(0.04, a || 0.2) / 2;
    else if (code === LINE_DISH) fine = Math.min(fine, y[3] * 0.12);
    else if (code === LINE_ARCH) fine *= 0.15;
    return { code: code || LINE_BOX, ox: o[0], oy: o[1], oz: o[2], ux: u[0], uy: u[1], uz: u[2], yx: y[0], yy: y[1], yz: y[2], vx: v[0], vy: v[1], vz: v[2],
        a: a || 0, b: b || 0, step: Math.max(0.02, Math.min(0.08, fine / 5)), glass: false, door: null };
};

/** Whether a point of a solid's frame is in the solid. */
Reactor3D.lineInside = function(s, u, y, v) {
    const cu = u - 0.5, cv = v - 0.5;
    switch (s.code) {
        case LINE_WEDGE: return y <= v;
        case LINE_GABLE: return y <= 1 - Math.abs(2 * v - 1);
        case LINE_PYRAMID: return y <= 1 - 2 * Math.max(Math.abs(cu), Math.abs(cv));
        case LINE_ROUND: return cu * cu + cv * cv <= 0.25 && (s.b >= 360 || this.withinSweep(s.b, cu, cv, 0));
        case LINE_TUBE: {
            const r2 = cu * cu + cv * cv, inner = 0.5 * (1 - s.a);
            return r2 <= 0.25 && r2 >= inner * inner && (s.b >= 360 || this.withinSweep(s.b, cu, cv, 0));
        }
        case LINE_CONE: { const r = 0.5 * (1 - y); return cu * cu + cv * cv <= r * r; }
        case LINE_DOME: return 4 * (cu * cu + cv * cv) + y * y <= 1;
        case LINE_BALL: { const cy = y - 0.5; return cu * cu + cy * cy + cv * cv <= 0.25; }
        // A wall with a round-topped opening through it along v: posts either side, the band over the arc.
        case LINE_ARCH: return Math.abs(cu) >= 0.35 || y > 0.5 + Math.sqrt(0.1225 - cu * cu);
        case LINE_RING: {
            const half = s.a / 2, k = (Math.sqrt(cu * cu + cv * cv) - (0.5 - half)) / half, cy = (y - 0.5) * 2;
            return k * k + cy * cy <= 1 && (s.b >= 360 || this.withinSweep(s.b, cu, cv, 0));
        }
        case LINE_TAPER: {
            const k = 0.5 * (1 + (s.a - 1) * y);
            return s.b === 4 ? Math.max(Math.abs(cu), Math.abs(cv)) <= k : cu * cu + cv * cv <= k * k;
        }
        case LINE_CAPSULE: {
            const r2 = 4 * (cu * cu + cv * cv), k = y < 0.25 ? (0.25 - y) * 4 : y > 0.75 ? (y - 0.75) * 4 : 0;
            return r2 + k * k <= 1;
        }
        // A bowl's shell: over the outside of the bowl, under its inside.
        case LINE_DISH: { const q = 4 * (cu * cu + cv * cv); return q <= 1 && y >= q && y <= q + 0.12; }
        case LINE_FIN: return u >= (1 - s.a) * y;
        default: return true;
    }
};

/** Where a line, between `t0` and `t1` along it, enters a solid; -1 when it does not. */
Reactor3D.lineEnters = function(s, ox, oy, oz, dx, dy, dz, t0, t1) {
    const px = ox - s.ox, py = oy - s.oy, pz = oz - s.oz;
    const lu = px * s.ux + py * s.uy + pz * s.uz, du = dx * s.ux + dy * s.uy + dz * s.uz;
    let lo = t0, hi = t1;
    if (du > 1e-12 || du < -1e-12) {
        const a = -lu / du, b = (1 - lu) / du;
        if (a < b) { if (a > lo) lo = a; if (b < hi) hi = b; } else { if (b > lo) lo = b; if (a < hi) hi = a; }
        if (lo > hi) return -1;
    } else if (lu < 0 || lu > 1) return -1;
    const ly = px * s.yx + py * s.yy + pz * s.yz, dyy = dx * s.yx + dy * s.yy + dz * s.yz;
    if (dyy > 1e-12 || dyy < -1e-12) {
        const a = -ly / dyy, b = (1 - ly) / dyy;
        if (a < b) { if (a > lo) lo = a; if (b < hi) hi = b; } else { if (b > lo) lo = b; if (a < hi) hi = a; }
        if (lo > hi) return -1;
    } else if (ly < 0 || ly > 1) return -1;
    const lv = px * s.vx + py * s.vy + pz * s.vz, dv = dx * s.vx + dy * s.vy + dz * s.vz;
    if (dv > 1e-12 || dv < -1e-12) {
        const a = -lv / dv, b = (1 - lv) / dv;
        if (a < b) { if (a > lo) lo = a; if (b < hi) hi = b; } else { if (b > lo) lo = b; if (a < hi) hi = a; }
        if (lo > hi) return -1;
    } else if (lv < 0 || lv > 1) return -1;
    if (s.code === LINE_BOX) return lo;
    // Any other solid: along the part of the line inside its box in steps no longer than its thinnest part,
    // then halved back to where it was entered.
    const n = Math.max(1, Math.min(96, Math.ceil((hi - lo) / s.step)));
    let last = lo;
    for (let i = 0; i <= n; i++) {
        const t = lo + (hi - lo) * i / n;
        if (this.lineInside(s, lu + du * t, ly + dyy * t, lv + dv * t)) {
            if (i === 0) return t;
            let out = last, at = t;
            for (let k = 0; k < 5; k++) {
                const m = (out + at) / 2;
                if (this.lineInside(s, lu + du * m, ly + dyy * m, lv + dv * m)) at = m; else out = m;
            }
            return at;
        }
        last = t;
    }
    return -1;
};

/** What lines are tested against on a map: its shapes by the cells their boxes reach, and each cell's solids as lines come to them. */
Reactor3D.lineIndex = function(mapData) {
    const side = mapData.reactor3d || null;
    const raw = side && Array.isArray(side.pieces) ? side.pieces : null, terrain = side ? side.terrain : null, elevation = side ? side.elevation : null;
    const memo = this._lineIndexMemo || (this._lineIndexMemo = new WeakMap());
    let index = memo.get(mapData);
    if (index && index.raw === raw && index.terrain === terrain && index.elevation === elevation) return index;
    index = { raw, terrain, elevation, cells: new Map(), shapes: new Map(), flat: !this.terrainOf(mapData) };
    const pieces = this.pieceIndex(mapData);
    if (pieces) for (const piece of pieces.list) {
        // A rock is its columns (rockColumns), which the cells' own stacks carry.
        if (!this.isShapeKind(piece.kind) || piece.kind === "rock") continue;
        const place = this.shapePlacer(piece, this.pieceBaseAt(mapData, piece.x, piece.y));
        const params = this.shapeParams(piece);
        const isCurvedVp = piece.kind === "viewport" && params.style === "curved";
        const code = isCurvedVp ? LINE_TUBE : (this.LINE_CODES[piece.kind] || LINE_BOX);
        const solid = this.lineSolid(place, 0, 0, 0, 1, 1, 1, code,
            code === LINE_TAPER || code === LINE_FIN ? params.taper : params.thick,
            code === LINE_TAPER ? params.sides : params.sweep === undefined ? 360 : params.sweep);
        solid.glass = this.materialLook(piece.material).glass || piece.kind === "viewport";
        let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
        for (let corner = 0; corner < 8; corner++) {
            const q = place(corner & 1, (corner >> 1) & 1, (corner >> 2) & 1);
            if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[2] < z0) z0 = q[2]; if (q[2] > z1) z1 = q[2];
        }
        for (let y = Math.max(0, Math.floor(z0)); y <= Math.min(mapData.height - 1, Math.floor(z1)); y++) {
            for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(mapData.width - 1, Math.floor(x1)); x++) {
                const key = y * 65536 + x;
                let list = index.shapes.get(key);
                if (!list) index.shapes.set(key, list = []);
                list.push(solid);
            }
        }
    }
    memo.set(mapData, index);
    return index;
};

/** The solids of one cell piece, added to `list`. */
Reactor3D.lineCellPiece = function(mapData, piece, stack, list) {
    const S = this.PIECE_STOREY, kind = piece.kind, H = this.pieceHeight(kind, piece);
    const glass = this.materialLook(piece.material).glass;
    // A rock's column over this cell: from the mass's foot here to its top (a height over its own cell's ground).
    if (kind === "rock") {
        if (!Number.isFinite(piece.rockTop) || !Array.isArray(piece.anchor)) return;
        const foot = this.pieceBaseAt(mapData, piece.x, piece.y) + piece.z, top = this.pieceBaseAt(mapData, piece.anchor[0], piece.anchor[1]) + piece.rockTop;
        if (top > foot) list.push(this.lineSolid((u, y, v) => [piece.x + u, y, piece.y + v], 0, foot, 0, 1, top, 1, LINE_BOX));
        return;
    }
    // A door's leaves hang from its own cell's ground across every cell of its doorway.
    const anchor = Array.isArray(piece.anchor) ? piece.anchor : null;
    const cx = piece.x + 0.5, cz = piece.y + 0.5, rot = ((piece.rot | 0) % 4 + 4) % 4;
    const oy = this.pieceBaseAt(mapData, anchor ? anchor[0] : piece.x, anchor ? anchor[1] : piece.y) + piece.z;
    const place = (u, y, v) => {
        let dx = u - 0.5, dz = v - 0.5;
        for (let i = 0; i < rot; i++) { const next = -dz; dz = dx; dx = next; }
        return [cx + dx, oy + y, cz + dz];
    };
    const add = (x0, y0, v0, x1, y1, v1, code, a, b) => { const solid = this.lineSolid(place, x0, y0, v0, x1, y1, v1, code, a, b); solid.glass = glass; list.push(solid); return solid; };
    switch (kind) {
        case "wall": add(0, 0, 0, 1, H, 1); break;
        case "block": add(0, 0, 0, 1, 1, 1); break;
        case "floor": add(0, 0, 0, 1, this.PIECE_FLOOR_THICKNESS, 1); break;
        case "pillar": {
            const r = this.pillarThick(piece) / 2, b = Math.min(0.5, r + 0.06), c = Math.max(r, 0.2);
            add(0.5 - b, 0, 0.5 - b, 0.5 + b, 0.12, 0.5 + b);
            add(0.5 - c, 0.12, 0.5 - c, 0.5 + c, H - 0.12, 0.5 + c, LINE_ROUND, 0, 360);
            add(0.5 - b, H - 0.12, 0.5 - b, 0.5 + b, H, 0.5 + b);
            break;
        }
        case "stair": {
            for (let i = 0; i < 4; i++) add(0, 0, i * 0.25, 1, (i + 1) * 0.25, 1);
            // A raised stair stands on a solid down to what is under it, as it is drawn.
            let under = 0;
            if (piece.z > 0 && stack) for (const other of stack) {
                if (other === piece || other.id === piece.id || other.kind === "ladder" || other.z >= piece.z) continue;
                under = Math.max(under, Math.min(piece.z, this.pieceTop(other, 0.5, 0.5)));
            }
            if (piece.z > under) add(0, under - piece.z, 0, 1, 0, 1);
            break;
        }
        case "ramp": add(0, 0, 0, 1, 1, 1, LINE_WEDGE); break;
        case "roof": add(0, 0, 0, 1, H, 1, LINE_GABLE); break;
        case "doorway": add(0, Math.min(S, H) - 0.6, 0, 1, H, 1); break;
        case "window": {
            const [sill, top] = this.windowSpan(piece);
            add(0, 0, 0, 1, sill, 1);
            add(0, top, 0, 1, H, 1);
            // Shutters drawn shut fill the hole, on the cell's outer face where they hang.
            if (piece.frame && piece.frame.closed) add(0, sill, 0.94, 1, top, 1).glass = false;
            break;
        }
        case "glass": add(0, 0, 0.45, 1, H, 0.55).glass = true; break;
        case "fence": {
            // Joined (fenceJoins), as it is drawn: a post in the middle, rails toward each neighbour (a diagonal
            // rail as a few short pieces along it); else the rails across the cell as it was laid.
            const index = this.pieceIndex(mapData), join = index ? this.fenceJoins(piece, index) : [];
            const k = piece.height > 0 ? piece.height / Reactor3D.FENCE_HEIGHT : 1;
            if (join.length) {
                const at = (u, y, v) => [piece.x + u, oy + y, piece.y + v];
                const solid = (x0, y0, v0, x1, y1, v1) => { const one = this.lineSolid(at, x0, y0, v0, x1, y1, v1); one.glass = glass; list.push(one); };
                solid(0.42, 0, 0.42, 0.58, 1.5 * k, 0.58);
                for (const [dx, dz] of join) {
                    for (let i = 0; i < (dx && dz ? 4 : 1); i++) {
                        const t0 = dx && dz ? i / 4 : 0, t1 = dx && dz ? (i + 1) / 4 : 1;
                        const ua = 0.5 + dx * 0.5 * t0, ub = 0.5 + dx * 0.5 * t1, va = 0.5 + dz * 0.5 * t0, vb = 0.5 + dz * 0.5 * t1;
                        const u0 = Math.min(ua, ub) - (dx ? 0 : 0.05), u1 = Math.max(ua, ub) + (dx ? 0 : 0.05);
                        const v0 = Math.min(va, vb) - (dz ? 0 : 0.05), v1 = Math.max(va, vb) + (dz ? 0 : 0.05);
                        solid(u0, 0.5 * k, v0, u1, 0.5 * k + 0.12, v1); solid(u0, 1.15 * k, v0, u1, 1.15 * k + 0.12, v1);
                    }
                }
                break;
            }
            add(0.05, 0, 0.42, 0.15, 1.5 * k, 0.58); add(0.85, 0, 0.42, 0.95, 1.5 * k, 0.58);
            add(0, 0.5 * k, 0.45, 1, 0.5 * k + 0.12, 0.55); add(0, 1.15 * k, 0.45, 1, 1.15 * k + 0.12, 0.55);
            break;
        }
        // The leaf across this cell of the doorway, counted only while it stands shut (see worldRay).
        case "door": add(0, 0, 0.44, 1, this.doorLeafHeight ? this.doorLeafHeight(piece) : 3.6, 0.56).door = piece; break;
        // A ladder's rails and rungs stop nothing.
        default: break;
    }
};

/** The solids on a cell (null when it has none), built the first time a line comes to it. */
Reactor3D.lineCell = function(index, mapData, x, y) {
    const key = y * 65536 + x;
    let list = index.cells.get(key);
    if (list !== undefined) return list;
    list = [];
    const pieces = this.pieceIndex(mapData), stack = pieces ? pieces.cells.get(key) : null;
    if (stack) for (const piece of stack) {
        // A shape's stand-ins (and the shape itself) come from the shapes' own boxes below.
        if (this.isShapeKind(piece.kind) && piece.kind !== "rock") continue;
        this.lineCellPiece(mapData, piece, stack, list);
    }
    const shapes = index.shapes.get(key);
    if (shapes) for (const solid of shapes) list.push(solid);
    if (!list.length) list = null;
    index.cells.set(key, list);
    return list;
};

/**
 * How far along a line the world lets it go, at most `far`: from (ox, oy, oz) along the unit direction
 * (dx, dy, dz), in tiles, y up. Stopped by the ground, by a piece or shape where it is solid, by a shut
 * door and by the map's border; `sight` passes what is seen through (glass). `Reactor3D.lineMet` says what stopped it.
 *
 * `level`: a line drawn on a flat picture of the map (an aim taken on the ground from above, which has no
 * height of its own). It keeps its height over the ground it passes: the ground never stops it, and what is
 * built is met at that height over its own cell's ground, so a wall stops it up a slope as on the level and a
 * counter lower than the weapon does not.
 */
Reactor3D.worldRay = function(mapData, ox, oy, oz, dx, dy, dz, far, sight, level) {
    this.lineMet = "";
    if (!mapData || !(far > 0)) return far > 0 ? far : 0;
    const index = this.lineIndex(mapData), skin = this.LINE_SKIN;
    const width = mapData.width, height = mapData.height;
    let x = Math.floor(ox), z = Math.floor(oz);
    const stepX = dx > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
    const deltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity, deltaZ = dz !== 0 ? Math.abs(1 / dz) : Infinity;
    let nextX = dx > 0 ? (x + 1 - ox) / dx : dx < 0 ? (x - ox) / dx : Infinity;
    let nextZ = dz > 0 ? (z + 1 - oz) / dz : dz < 0 ? (z - oz) / dz : Infinity;
    const from = level && x >= 0 && z >= 0 && x < width && z < height ? this.pieceBaseAt(mapData, x, z) : 0;
    let t0 = 0;
    for (let guard = Math.ceil(far) * 2 + 4; guard > 0; guard--) {
        if (x < 0 || z < 0 || x >= width || z >= height) { this.lineMet = "edge"; return t0; }
        const t1 = Math.min(nextX, nextZ, far);
        let best = -1, lift = 0;
        if (level) lift = this.pieceBaseAt(mapData, x, z) - from;
        else {
            // The ground: the face of a cell that stands higher than the line comes in, then where the line comes down to it.
            const base = this.elevationAt(mapData, x, z), y0 = oy + dy * t0;
            if (index.flat) {
                if (y0 < base - skin) best = t0;
                else if (dy < 0) { const t = (base - skin - oy) / dy; if (t <= t1) best = Math.max(t0, t); }
            } else if (y0 < base + this.terrainHeightAt(mapData, ox + dx * t0, oz + dz * t0) - skin) best = t0;
            else {
                // Rolling ground: its middle and its far side, halved back to where the line went under.
                let clear = t0;
                for (let part = 1; part <= 2 && best < 0; part++) {
                    const t = t0 + (t1 - t0) * part / 2;
                    if (oy + dy * t >= base + this.terrainHeightAt(mapData, ox + dx * t, oz + dz * t) - skin) { clear = t; continue; }
                    let under = t;
                    for (let k = 0; k < 6; k++) {
                        const m = (clear + under) / 2;
                        if (oy + dy * m < base + this.terrainHeightAt(mapData, ox + dx * m, oz + dz * m) - skin) under = m; else clear = m;
                    }
                    best = under;
                }
            }
            if (best >= 0) this.lineMet = "ground";
        }
        const solids = index.cells.get(z * 65536 + x);
        const list = solids !== undefined ? solids : this.lineCell(index, mapData, x, z);
        if (list) for (let i = 0; i < list.length; i++) {
            const solid = list[i];
            if (sight && solid.glass) continue;
            if (solid.door && !(this.doorShut && this.doorShut(solid.door))) continue;
            const t = this.lineEnters(solid, ox, oy + lift, oz, dx, dy, dz, t0, best >= 0 ? best : t1);
            if (t >= 0 && (best < 0 || t < best)) { best = t; this.lineMet = "piece"; }
        }
        if (best >= 0) return best;
        if (t1 >= far) return far;
        t0 = t1;
        if (nextX < nextZ) { x += stepX; nextX += deltaX; } else { z += stepZ; nextZ += deltaZ; }
    }
    return far;
};

/**
 * Whether a world point is in the ground or in a solid part of what is built. `sight` passes glass;
 * `walker` passes every door (whether a door lets a body by is the walking rule's to say).
 */
Reactor3D.worldSolidAt = function(mapData, wx, wy, wz, sight, walker) {
    if (!mapData) return false;
    const x = Math.floor(wx), z = Math.floor(wz);
    if (x < 0 || z < 0 || x >= mapData.width || z >= mapData.height) return false;
    if (wy < this.elevationAt(mapData, x, z) + this.terrainHeightAt(mapData, wx, wz) - this.LINE_SKIN) return true;
    const index = this.lineIndex(mapData);
    const solids = index.cells.get(z * 65536 + x);
    const list = solids !== undefined ? solids : this.lineCell(index, mapData, x, z);
    if (list) for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (sight && s.glass) continue;
        if (s.door && (walker || !(this.doorShut && this.doorShut(s.door)))) continue;
        const px = wx - s.ox, py = wy - s.oy, pz = wz - s.oz;
        const u = px * s.ux + py * s.uy + pz * s.uz;
        if (u < 0 || u > 1) continue;
        const y = px * s.yx + py * s.yy + pz * s.yz;
        if (y < 0 || y > 1) continue;
        const v = px * s.vx + py * s.vy + pz * s.vz;
        if (v < 0 || v > 1) continue;
        if (this.lineInside(s, u, y, v)) return true;
    }
    return false;
};

// A scene cleared lets go of the ground pictures it shares.
if (Reactor3D.MapScene && !Reactor3D.MapScene.prototype.clear.__rrGroundArrays) {
    const clearScene = Reactor3D.MapScene.prototype.clear;
    Reactor3D.MapScene.prototype.clear = function() {
        Reactor3D.releaseGroundArrays(this);
        return clearScene.apply(this, arguments);
    };
    Object.assign(Reactor3D.MapScene.prototype.clear, clearScene);
    Reactor3D.MapScene.prototype.clear.__rrGroundArrays = true;
}

Reactor3D.World = { file: "reactor_3d_world.js" };
})(typeof globalThis !== "undefined" ? globalThis : this);
