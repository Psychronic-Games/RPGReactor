//=============================================================================
// reactor_vehicles_drive.js - the ride: free movement aboard a vehicle
//=============================================================================
//
// Aboard a vehicle (`$gamePlayer._vehicleType === "reactor"`) on a 3D map the
// player is moved freely: a place, a heading and a speed, stepped once per
// logic tick by `ReactorVehicles.Drive.tick`. The vehicle's event copies the
// player.
//
// One saved flag, `_rrFree`, on a character says "its `_realX`, `_realY` are
// where it is; nothing glides it": 1 it stands where it is (the player while
// riding and during the two hops, a vehicle parked by the mover), 2 it is
// carried (the ridden vehicle's event). The flag is data; the behavior is on
// the prototypes below, so a loaded save rides on.
//
// The tick: the keys and the pad as throttle, brake and steering (in the
// fixed views a held direction is driven toward) -> the handling step
// (`Reactor3D.Vehicles.step`) -> the turn, taken only where both axles'
// circles may swing to where it puts them -> the travel, tried whole and
// then on feelers turned to each side, so a wall is slid along -> each tile
// entered, in order: the party's walk, touch triggers, the encounter count
// -> the ground under the two axles and the middle: height, pitch, air,
// landing, water -> what is drawn (heading, pitch, lean, steering, travel),
// written to the vehicle's event.
//
// The body is three circles on its center line: one at each axle, one at its
// middle. What stops it: the map's border; ground more than a step over the
// ground its leading circle is on (a wall, a rock, a ledge), at three points
// of that circle's rim and under each circle's middle; a slope too steep to
// walk, at its foot; a big bush; anything built that stands between its
// bumper and its rider's head, as it is drawn; tiles RPG Maker's flags
// close; an event's body. Water stops nothing: it is ridden into. The
// circles behind the leading one, and both axles' circles in a turn, meet
// what is built, bushes and bodies as it does.
//
// Where it rests: on both wheels while the ground under its middle is about
// on the line between them; with a wheel over a drop, on the ground under
// its middle, the wheel hanging. So it is never drawn under the ground its
// middle is over, and a wheel swung or ridden over an edge or over water
// takes nothing down with it. A drop is ridden off: it is in the air once
// its middle is over the drop, until it meets the ground, and nobody is
// hurt. In water deeper than its wade, ridden into or come down in, the ride
// is over: its rider is in the water on foot and it goes down to the bed and
// stays there (ReactorVehicles.sink). Boarded there (`flooded`) it is walked
// along the bed, and runs again out of the water. Refused both ways with a key held, it
// is put back on the last place it could stand on and leave; stuck again
// soon after, on the one before, then where it was boarded.
//
// A forced move route on the riding player runs as tile steps from its first
// movement command; any RPG Maker mover on a parked vehicle gives it back to
// the grid. A transfer to another map parks the vehicle and lands the party
// on foot; one on the same map brings it along where it fits.
//
// Nothing is created per tick. On foot every wrapper here is one test of
// `_rrFree` on its own character.
//=============================================================================

(function(root) {
    "use strict";

    const ReactorVehicles = typeof root.ReactorVehicles !== "undefined" && root.ReactorVehicles
        ? root.ReactorVehicles : (root.ReactorVehicles = {});
    const Drive = ReactorVehicles.Drive = {};

    const DEG = Math.PI / 180, TAU = Math.PI * 2, DT = 1 / 60;

    /** The longest travel tested as one step, in tiles: a faster tick is cut into equal steps. */
    Drive.STEP_MAX = 0.4;
    /** The turns a refused step is tried at, in degrees, the smaller first. The last pair only under `BUMP_FROM`, or while already sliding on it. */
    Drive.FEELERS = Object.freeze([15, -15, 30, -30, 45, -45, 60, -60, 75, -75]);
    /** A dead stop from this speed up (tiles a second) is a hit: the thud and the sit back. Under it a stop is silent. */
    Drive.BUMP_FROM = 3;
    /** A hit from this speed up kicks the camera. */
    Drive.KICK_FROM = 6;
    /** Ticks between two notes of the last dry place. */
    Drive.DRY_EVERY = 30;
    /** Ticks refused both ways, with a key held, before the vehicle is put back on the last dry place. */
    Drive.RESCUE_AFTER = 30;
    /** Ticks ridden since it was last put back for being stuck, from which the next time counts as the first again. */
    Drive.CALM_AFTER = 3600;
    /** What refused a place, by the code `refuse` answers. */
    Drive.REFUSALS = Object.freeze(["", "border", "rise", "water", "steep", "tail", "bush", "solid", "tiles", "event"]);

    const FEEL_COS = new Float64Array(10), FEEL_SIN = new Float64Array(10);
    for (let i = 0; i < 10; i++) { FEEL_COS[i] = Math.cos(Drive.FEELERS[i] * DEG); FEEL_SIN[i] = Math.sin(Drive.FEELERS[i] * DEG); }
    const RIM_COS = Math.cos(35 * DEG), RIM_SIN = Math.sin(35 * DEG);
    const DIR8 = Object.freeze([8, 9, 6, 3, 2, 1, 4, 7]), DIR4 = Object.freeze([8, 6, 2, 4]);
    const YAW8 = Object.freeze([0, 5, 4, 3, 6, 0, 2, 7, 0, 1]);     // a facing (1..9) as eighths of a turn from north
    const HERE = Object.freeze([1, 2]), WITHIN = Object.freeze({ within: 1 }), AT_ONCE = Object.freeze({ instant: true });
    /** How far the heading may ease toward a slide in one tick, in radians (120 degrees a second). */
    const SWING = 120 * DEG * DT;

    /** The motorcycle's numbers, for a ride with no type record to read. */
    const DEFAULT_TYPE = Object.freeze({
        id: 0, kind: "motorcycle", medium: "ground", walks: true, leans: true, turnsInPlace: false, encounters: "none",
        model: Object.freeze({ size: 3.5 }),
        handling: Object.freeze({ speed: 20, toTopSpeed: 3, turnCircle: 3, jump: 0.75, brake: 0.67, coast: 2.5, reverse: 3, lean: 40,
            step: 0.75, wade: 0.45, turnInPlace: 0, grip: 32, turnRate: 150, crashSpeed: 10, crashDamage: 35 }),
        body: Object.freeze({ height: 2.6, radius: 0.45 })
    });

    //-------------------------------------------------------------------------
    // Scratch and one-ride counters. Numbers only; nothing here is saved.

    const IN = { gas: 0, brake: 0, steer: 0, jump: false, analog: false };
    const USED = { gas: 0, brake: 0, steer: 0, jump: false, analog: false };
    const ENV = { slope: 1, water: false, air: false, pitch: 0, alone: false, flooded: false };
    const SHAPE = { front: 1.225, rear: 1.225, radius: 0.45, height: 2.6 };
    /** What the last tick did, for a test or a harness: read it, do not keep it. */
    Drive.last = { entered: 0, slid: 0, stopped: 0, refused: 0, moved: 0, turned: 0, controls: 0, air: 0 };

    let seen = null, seenX = NaN, seenY = NaN;
    let wasGas = false;
    let stuckF = 0, stuckR = 0, scrapeWait = 0, dryWait = 0, lastRise = 0;
    let touchX = -1, touchY = -1, hitX = -1, hitY = -1;
    let passLead = 0, passTrail = 0, passMid = 0, swingF = 0, swingR = 0;
    // The ground under the middle where the vehicle is, when a step of this tick read it.
    let midNew = false, midRead = 0;
    // What `rest` answers: the vehicle's height, each axle's, and how far the ground under its middle holds it over its wheels.
    let restAlt = 0, restF = 0, restR = 0, restLift = 0;
    let clearX = NaN, clearY = NaN, clearYaw = 0, clearAlt = 0;
    // A vehicle parked for a transfer to another map, and the place off the strip it takes when this map is left.
    let parked = null, parkX = NaN, parkY = NaN, parkYaw = 0, parkAlt = 0;
    // Which remembered place the vehicle being put back is tried on first: 0 the newest, 4 the one before, 8 where it was boarded.
    let backFrom = 0;
    // The ride ended in the water on this tick.
    let sunk = false;
    // The last eight tiles a circle came onto and found no event's body on, and the tick it was (`tickNo`).
    const FREE_TILE = new Int32Array(8).fill(-1), FREE_AT = new Float64Array(8);
    let freeNext = 0, tickNo = 0;
    let S_step = 0.75, S_wade = 0.45, S_jump = 0, S_grav = 0.0045, S_wet = false, S_bush = false, S_debug = false;
    // How far over a flying body's keel the ground may stand before the body is in it: the type's step, and the
    // default's for a type that climbs none (the airship, the shuttle), which still skims a rise in the ground.
    let S_skim = 0.75;
    let wX = NaN, wY = NaN, wAlt = NaN, wYaw = NaN, wPitch = NaN, wRoll = NaN, wSteer = NaN, wTravel = NaN, wFoot = NaN;

    const finite = Number.isFinite;
    const world = () => typeof root.Reactor3D !== "undefined" ? root.Reactor3D : null;
    const physics = () => typeof root.ReactorPhysics !== "undefined" ? root.ReactorPhysics : null;

    /** An angle in 0 .. 2 pi. */
    function turnOf(angle) {
        angle %= TAU;
        return angle < 0 ? angle + TAU : angle;
    }

    /** The signed difference from one heading to another, -pi .. pi. */
    function arc(from, to) {
        let d = (to - from) % TAU;
        if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU;
        return d;
    }

    /** A facing (1..9) as a heading in radians: 8 is north (0), 6 east, 2 south, 4 west. */
    Drive.yawOf = function(direction) {
        return (YAW8[direction] || 0) * Math.PI / 4;
    };
    /** The nearest of the eight facings to a heading. */
    Drive.dir8Of = function(yaw) {
        return DIR8[Math.round(turnOf(yaw) / (Math.PI / 4)) & 7];
    };
    /** The nearest of the four directions to a heading. */
    Drive.dir4Of = function(yaw) {
        return DIR4[Math.round(turnOf(yaw) / (Math.PI / 2)) & 3];
    };

    //-------------------------------------------------------------------------
    // Who is ridden, and what kind of thing it is

    function riddenBy(player) {
        if (typeof ReactorVehicles.ridden === "function") return ReactorVehicles.ridden();
        const ride = player._rrRide, map = typeof root.$gameMap !== "undefined" ? root.$gameMap : null;
        if (!ride || !map || !map._events || ride.map !== map.mapId()) return null;
        const event = map._events[ride.id];
        return event && event._rrBoarded ? event : null;
    }

    function typeFor(event) {
        const id = event ? event._rrVehicle : 0;
        if (typeof ReactorVehicles.type === "function") { const type = ReactorVehicles.type(id); if (type) return type; }
        const R = world(), V = R && R.Vehicles;
        if (V && typeof V.typeOf === "function") {
            const list = typeof root.$dataReactorVehicles !== "undefined" ? root.$dataReactorVehicles : null;
            const type = V.typeOf((list && list[id]) || null);
            if (type) return type;
        }
        return DEFAULT_TYPE;
    }

    /**
     * Where a vehicle's two axles are, in tiles from its middle along its heading, and its circles' radius and
     * the room it needs overhead. Without the model's own answer: 35% of its length each way.
     */
    Drive.axles = function(event, type, out) {
        const size = type && type.model && type.model.size > 0 ? type.model.size : DEFAULT_TYPE.model.size;
        out.front = out.rear = size * 0.35;
        out.radius = type && type.body && type.body.radius > 0 ? type.body.radius : DEFAULT_TYPE.body.radius;
        out.height = type && type.body && type.body.height > 0 ? type.body.height : DEFAULT_TYPE.body.height;
        const R = world(), V = R && R.Vehicles;
        if (V && typeof V.axles === "function") V.axles(event, type, out);
        return out;
    };

    function emit(name, event, key, value) {
        const feed = typeof root.ReactorEvents !== "undefined" ? root.ReactorEvents : null;
        if (!feed || !feed._listeners || !feed._listeners[name] || !event) return;
        const mapId = typeof root.$gameMap !== "undefined" && root.$gameMap ? root.$gameMap.mapId() : 0;
        // The identity boarding reports: a database placement's and a visiting vehicle's are not this map's event id.
        const identity = typeof ReactorVehicles.idOf === "function" ? ReactorVehicles.idOf(event) : mapId + ":" + event._eventId;
        const payload = { vehicle: identity, type: event._rrVehicle, eventId: event._eventId };
        payload[key] = value;
        feed.emit(name, payload);
    }

    function feel() {
        return ReactorVehicles.Feel || null;
    }

    //-------------------------------------------------------------------------
    // The mover's state: `$gamePlayer._rrDrive`

    const NUMBERS = ["v", "steer", "yaw", "vz", "pitch", "roll", "travel", "rest", "foot", "grid", "turn", "go", "rate", "tilt", "squat",
        "air", "back", "fade", "slide", "resc", "calm", "fx", "fy", "fz", "ux", "uy", "uz", "thr", "fly", "fh", "fs", "wp", "wy", "wr", "rollHold", "sink", "warn"];

    /**
     * Every field the tick reads, a finite number: a state made by another file, or by an older save, is filled in.
     * `dry` is three remembered places of four numbers each (x, y, heading, height): the last one it could stand
     * on and leave, the one before that, and where it was boarded.
     */
    function complete(d) {
        for (let i = 0; i < NUMBERS.length; i++) if (!finite(d[NUMBERS[i]])) d[NUMBERS[i]] = 0;
        for (const name of ["alt", "gf", "gr", "peak"]) if (!finite(d[name])) d[name] = NaN;
        if (!finite(d.gm)) d.gm = d.alt;
        if (typeof d.leave !== "string") d.leave = d.leave ? "ok" : "";
        // The two countdowns never run longer than the longest dip to black.
        d.back = d.back > 20 ? 20 : d.back < 0 ? 0 : d.back;
        d.fade = d.fade > 20 ? 20 : d.fade < 0 ? 0 : d.fade;
        if (!Array.isArray(d.dry)) d.dry = [];
        const dry = d.dry;
        for (let i = 0; i < 12; i++) if (!finite(dry[i])) dry[i] = i >= 4 ? dry[i - 4] : i < 2 ? NaN : 0;
        return d;
    }

    function forget() {
        wasGas = false;
        stuckF = stuckR = scrapeWait = dryWait = lastRise = 0;
        touchX = touchY = -1;
        seenX = seenY = NaN;
        clearX = clearY = NaN;
        wX = NaN;
        // A state the tick has not met (a new ride, a loaded save): the aim cursor is not the last flight's, nor
        // the mouse's place, nor what was asked of the body.
        AIM.x = 0; AIM.y = 0; mouseYaw = NaN; mousePitch = NaN;
        ASKED.at = NaN; ROOF.at = NaN; MODELS.at = NaN; landAsked = false; downTold = false;
    }

    /**
     * Where the vehicle rests with its axles over ground `gF` and `gR` and its middle over `gM`: its height into
     * `restAlt`, each axle's into `restF` and `restR`. Both wheels stand on their ground while the ground under the
     * middle is no more than half a step over the line between them (a curb, a crest, a hillside). Over that the
     * lower wheel hangs: the vehicle lies on the ground under its middle, wholly from a full step over the line,
     * as level as the wheel that stands lets it.
     */
    function rest(gF, gM, gR) {
        const mean = (gF + gR) / 2, half = S_step / 2, sag = gM - mean;
        if (!(sag > half)) { restAlt = mean; restF = gF; restR = gR; restLift = 0; return; }
        const lift = sag >= S_step ? sag : sag * (sag - half) / half, alt = mean + lift, gap = gF > gR ? gF - gR : gR - gF;
        restAlt = alt; restLift = lift;
        if (gap <= 2 * lift) restF = restR = alt;
        else if (gF > gR) { restF = gF; restR = 2 * alt - gF; }
        else { restR = gR; restF = 2 * alt - gR; }
    }

    /** The ground under the middle and both axles at a place (`_realX`, `_realY`), read on the storey nearest `near`: at a standstill there. */
    function seatAt(d, x, y, near) {
        const R = world(), map = typeof root.$dataMap !== "undefined" ? root.$dataMap : null;
        d.air = 0; d.vz = 0; d.slide = 0;
        if (!R || !map || !R.isMap3D || !R.isMap3D(map) || !R.groundHeightAt) { d.alt = d.gf = d.gr = d.gm = d.peak = 0; return; }
        const cx = x + 0.5, cz = y + 0.5, hx = Math.sin(d.yaw), hz = -Math.cos(d.yaw);
        const mid = R.groundHeightAt(map, cx, cz, near);
        let gf = R.groundHeightAt(map, cx + hx * SHAPE.front, cz + hz * SHAPE.front, mid);
        let gr = R.groundHeightAt(map, cx - hx * SHAPE.rear, cz - hz * SHAPE.rear, mid);
        // An axle over something the middle could not have rolled onto (a wall it was authored beside) stands on the middle's ground.
        if (gf - mid > S_step) gf = mid;
        if (gr - mid > S_step) gr = mid;
        rest(gf, mid, gr);
        d.gf = restF; d.gr = restR; d.gm = mid; d.alt = d.peak = restAlt;
    }

    function shapeFor(event, type) {
        Drive.axles(event, type, SHAPE);
        const handling = type.handling || DEFAULT_TYPE.handling;
        // (A step of 0 is a type that climbs none: it was read as the default's 0.75.)
        S_step = handling.step >= 0 ? handling.step : DEFAULT_TYPE.handling.step;
        S_skim = S_step > 0 ? S_step : DEFAULT_TYPE.handling.step;
        S_wade = handling.wade >= 0 ? handling.wade : DEFAULT_TYPE.handling.wade;
    }

    /** The mover's state for a ride that begins on `event`: its heading, a standstill, the ground under it, the dry place here. */
    Drive.board = function(event) {
        const player = typeof root.$gamePlayer !== "undefined" ? root.$gamePlayer : null;
        if (!player || !event) return;
        let d = player._rrDrive;
        if (!d || typeof d !== "object") d = player._rrDrive = {};
        complete(d);
        d.yaw = turnOf(finite(event._rrYaw) ? event._rrYaw : Drive.yawOf(event._reactorDir8 || event._direction));
        d.v = 0; d.steer = 0; d.rest = 0; d.turn = 0; d.go = 0; d.rate = 0; d.squat = 0; d.roll = 0; d.back = 0; d.fade = 0; d.grid = 0; d.foot = 0;
        const type = typeFor(event);
        shapeFor(event, type);
        // A flying type rises to its own height over the ground (Jump and Dash change it); free flight starts on the ground.
        d.fh = type.medium === "air" && type.flight && type.flight.height >= 0 ? type.flight.height : 0; d.fly = 0; d.thr = 0;
        seatAt(d, event._realX, event._realY, finite(event._reactorGround) ? event._reactorGround : player._reactorGround);
        d.pitch = d.tilt = Math.atan2(d.gf - d.gr, SHAPE.front + SHAPE.rear);
        remember(d, event._realX, event._realY, 12);
        forget();
        clearX = event._realX; clearY = event._realY; clearYaw = d.yaw; clearAlt = d.alt;
        seen = d;
    };

    /** A place written to the first `count` numbers of the remembered places: the heading and the height are the state's. */
    function remember(d, x, y, count) {
        const dry = d.dry;
        for (let i = 0; i < count; i += 4) { dry[i] = x; dry[i + 1] = y; dry[i + 2] = d.yaw; dry[i + 3] = d.alt; }
    }

    /** After a transfer the places it is put back on are the one it arrived at: those it remembered are of where it was. */
    /** The game's updates so far (Graphics.frameCount counts them, several in a frame when the game catches up). */
    function updateCount() {
        return typeof root.Graphics !== "undefined" && root.Graphics && Number.isFinite(root.Graphics.frameCount) ? root.Graphics.frameCount : NaN;
    }

    /** Updates lost at a border crossing made up: at most this many (a crossing that waited longer is a stop, not a pause). */
    Drive.CROSS_CATCH_UP = 4;

    /**
     * The ride over a border moved on by the updates it stood through: those after the one it crossed in, this one
     * too (the ride does not tick in the update its transfer is made in), at its speed, on its heading: a tile is
     * `v` / 60 an update. (Seen in the game: two lost at each border, half a tile at 16 tiles a second.)
     */
    function catchUp(player, event, ride) {
        const lost = Math.min(Drive.CROSS_CATCH_UP, updateCount() - ride.at);
        if (!(lost > 0) || !(ride.v > 0) || !Number.isFinite(ride.yaw)) return;
        const step = ride.v / 60 * lost, dx = Math.sin(ride.yaw) * step, dy = -Math.cos(ride.yaw) * step;
        for (const who of [player, event]) {
            if (!who) continue;
            who._realX += dx; who._realY += dy;
            who._x = Math.round(who._realX); who._y = Math.round(who._realY);
        }
    }

    function arrived(player, d) {
        remember(d, player._realX, player._realY, 12);
        clearX = player._realX; clearY = player._realY; clearYaw = d.yaw; clearAlt = d.alt;
        dryWait = 0;
    }

    /** A vehicle that is parked or left: nothing of the ride stays on what is drawn of it. */
    Drive.leave = function(event) {
        if (!event) return;
        event._rrSpeed = 0; event._rrSteer = 0; event._rrLean = 0; event._rrFlyLift = 0;
        event._rrPose = ((event._rrPose | 0) + 1) % 1000000000;
    };

    /** The ground under both axles read again where the player is now, at a standstill (after `locate`, a transfer, a route). */
    Drive.seat = function(player) {
        player = player || (typeof root.$gamePlayer !== "undefined" ? root.$gamePlayer : null);
        const d = player && player._rrDrive;
        if (!d) return;
        complete(d);
        d.v = 0; d.steer = 0; d.rest = 0;
        seatAt(d, player._realX, player._realY, player._reactorGround);
        seenX = player._realX; seenY = player._realY;
    };

    /**
     * A custom opening (Reactor3D.Openings) in the wall the vehicle's nose meets, at the height it is at: it goes
     * through, as a walker does, its speed kept and its heading turned with the way out (Game_Player.
     * turnViewThroughOpening). `wx`, `wz`: its middle in world tiles (a tile's middle at +0.5); `fx`, `fz`: the way
     * it moves; `reach`: its middle to its nose that way. On the same map it comes out a body's length clear of the
     * wall; to another map it goes as the walker does (the ride carried as over a border). Until 2026-12-11 the walls
     * held every vehicle: the openings were tried only on a walker's tile steps.
     */
    /** Tiles past a vehicle's nose within which an opening it is held at takes it through. */
    Drive.OPENING_REACH = 2;
    /** Whether the ridden vehicle, wings and all, is no wider and no taller than an opening. */
    Drive.fitsOpening = function(player, end) {
        const event = riddenBy(player), wide = event && root.ReactorVehicles.widthOf ? root.ReactorVehicles.widthOf(typeFor(event)) : 0;
        return Math.max(wide, SHAPE.radius * 2) <= end.w && SHAPE.height <= end.h;
    };
    /**
     * `open`: nothing holds the vehicle here (a tunnel dug on behind its mouth): it goes in as its nose reaches the
     * opening. Tried only where a wall held it, it drove on behind the mouth, out of sight, to the end of the hollow
     * (owner, 2026-12-22). One too big for a plain opening is answered with "big": it stops at the mouth.
     */
    Drive.throughOpening = function(player, d, wx, wz, fx, fz, reach, alt, open) {
        const R = world(), O = R && R.Openings, map = typeof root.$dataMap !== "undefined" ? root.$dataMap : null;
        if (!O || !O.enabled || !map || !player || typeof player.enterOpening !== "function" || player.isTransferring()) return false;
        if (!O.here(map).length) return false;
        const n = Math.hypot(fx, fz);
        if (!(n > 1e-6)) return false;
        const ux = fx / n, uz = fz / n;
        // Along its middle line from its middle to `OPENING_REACH` past its nose, the first tile edge with an opening
        // there. (A long craft's nose is already past a wall when its wider body is held, and a craft's wider body
        // may be held short of an opening by what stands before it: the Shuttle is 13 tiles long and 4 wide.)
        let end = null, ix = Math.floor(wx), iz = Math.floor(wz), side = "";
        // (`reach` is to its front axle: its nose is a body's half width on. A wide one held at a wall, an MRAP or a tank,
        // found no opening within OPENING_REACH of the axle, though it stood against it.)
        const far = reach + (open ? SHAPE.radius : Math.max(Drive.OPENING_REACH, SHAPE.radius + 1));
        for (let t = 0.25; t <= far && !end; t += 0.25) {
            const ox = Math.floor(wx + ux * t), oz = Math.floor(wz + uz * t);
            if (ox === ix && oz === iz) continue;
            side = ox !== ix ? (ox > ix ? "east" : "west") : (oz > iz ? "south" : "north");
            end = O.wallAt(map, ix, iz, side, alt);
            if (!end && ox !== ix && oz !== iz) { const other = oz > iz ? "south" : "north"; end = O.wallAt(map, ix, iz, other, alt); if (end) side = other; }
            if (!end) { ix = ox; iz = oz; }
        }
        if (!end) return false;
        if (end.plain && !Drive.fitsOpening(player, end)) return open ? "big" : false;
        const body = { x: ix, y: iz, over: Math.max(0, alt - O.zOf(map, end)), vz: 0, d: O.WALLS[side][2] };
        // (Out clear of the wall at its speed, on this map or another: Game_Player.arriveByOpening, Drive.outOfOpening.
        // Kept aside: a ride carried to another map starts there at a standstill.)
        player._rrOpeningSpeed = d.v; player._rrOpeningAir = d.air;
        return !!player.enterOpening(end, body);
    };

    /**
     * Out of an opening's far end, ridden: the vehicle's tail just clear of the wall, at `speed` (the speed it went in),
     * heading out (turned on arrival, Game_Player.turnViewThroughOpening). The player stands a step out of the wall,
     * which is the vehicle's middle: to another map a Shuttle came out with its back half in the wall (owner,
     * 2026-12-11: "appeared halfway through the wall"). Game_Player.arriveByOpening for another map, the crossing above
     * for this one.
     */
    Drive.outOfOpening = function(player, speed) {
        const d = player && player._rrDrive, event = player ? riddenBy(player) : null;
        if (!d || !event) return false;
        shapeFor(event, typeFor(event));
        const out = { 8: [0, -1], 6: [1, 0], 2: [0, 1], 4: [-1, 0] }[player.direction()] || [0, 0];
        // (Its tail is a body's half width past its rear axle: without it an MRAP came out with its tail in the wall, held fast.)
        const clear = SHAPE.rear + SHAPE.radius + 0.3;
        player._realX += out[0] * clear; player._realY += out[1] * clear;
        player._x = Math.round(player._realX); player._y = Math.round(player._realY);
        // (A craft keeps its height out of the opening and its speed: seating it put it on the ground at a standstill.)
        // (Its flying is kept aside with its speed: on another map the ride starts on the ground.)
        const air = player._rrOpeningAir !== undefined ? player._rrOpeningAir : d.air;
        player._rrOpeningAir = undefined;
        const flying = !!air && Number.isFinite(player._reactorAlt), alt = player._reactorAlt;
        Drive.seat(player);
        if (Number.isFinite(speed)) d.v = speed;
        // (Over ground higher than the end it came out of, it is lifted clear of it.)
        if (flying) { d.alt = Math.max(alt, Number.isFinite(player._reactorGround) ? player._reactorGround + 1 : alt); d.air = 1; }
        // For a transfer to another map, which seats the ride again after this (Game_Player.performTransfer below).
        player._rrOpeningOut = { v: d.v, air: d.air, alt: d.alt, thr: d.thr };
        return true;
    };

    /** The state the tick works on, adopted when it is one the tick has not met (a new ride, a loaded save). */
    function stateOf(player, event) {
        const d = player._rrDrive;
        if (d && d === seen) return d;
        if (!d || typeof d !== "object" || !finite(d.alt) || !finite(d.gf) || !finite(d.gr)) { Drive.board(event); return player._rrDrive; }
        complete(d);
        d.yaw = turnOf(d.yaw);
        if (!finite(d.dry[0])) remember(d, player._realX, player._realY, 12);
        shapeFor(event, typeFor(event));
        forget();
        seen = d;
        return d;
    }

    /** `$gamePlayer._rrDrive` while driving, every field a number; else null. */
    Drive.state = function() {
        const player = typeof root.$gamePlayer !== "undefined" ? root.$gamePlayer : null;
        if (!Drive.isDriving()) return null;
        const event = riddenBy(player);
        return event ? stateOf(player, event) : null;
    };

    /** Aboard a new vehicle and seated, on a 3D map (a forced route's tile steps included). */
    Drive.isDriving = function() {
        const player = typeof root.$gamePlayer !== "undefined" ? root.$gamePlayer : null;
        if (!player || !player._rrFree || player._vehicleType !== "reactor") return false;
        const mount = player._rrMount;
        if (mount && !mount.drawn) return false;
        const R = world(), map = typeof root.$dataMap !== "undefined" ? root.$dataMap : null;
        return !!(R && map && R.Vehicles && riddenBy(player));
    };

    //-------------------------------------------------------------------------
    // Input

    function cameraMode() {
        const R = world(), camera = R && R.Camera;
        if (!R || !R.isMap3D || !R.isMap3D(root.$dataMap)) return "";
        if (!camera || typeof camera.currentState !== "function") return "";
        const state = camera.currentState();
        return state ? state.mode : "";
    }

    /** "third": throttle, brake and steering. "point": a held direction is driven toward (the fixed, top-down and isometric views). */
    Drive.scheme = function() {
        const mode = cameraMode();
        return mode === "thirdPerson" || mode === "firstPerson" ? "third" : "point";
    };

    /** The heading "up on the screen" is, in radians, where a held direction is driven toward. */
    Drive.viewYaw = function() {
        const R = world(), camera = R && R.Camera;
        if (!camera || typeof camera.currentState !== "function") return 0;
        const state = camera.currentState();
        if (!state || state.mode !== "isometric") return 0;
        const scene = typeof root.SceneManager !== "undefined" && root.SceneManager ? root.SceneManager._scene : null;
        const live = scene && scene._spriteset ? scene._spriteset._reactor3d : null;
        const current = live ? live.cameraCurrent : null;
        const degrees = current && finite(current.yaw) ? current.yaw : finite(state.yaw) ? state.yaw
            : camera.MODES && camera.MODES.isometric ? camera.MODES.isometric.yaw : 45;
        return degrees * DEG;
    };

    function padButton(index) {
        const input = root.Input, states = input && input._gamepadStates;
        if (!states) return false;
        for (let i = 0; i < states.length; i++) { const state = states[i]; if (state && state[index]) return true; }
        return false;
    }

    /**
     * The keys and the pad as the mover's input. Third person: up and the right trigger are the throttle, down and
     * the left trigger the brake (the brake wins), left and right steer. The fixed views: the held direction is a
     * heading through the camera's yaw; the vehicle steers toward it, and turns where it stands first when it
     * points the other way. A kind that cannot turn where it stands drives round on full lock instead.
     */
    Drive.input = function(out) {
        out = out || IN;
        out.gas = 0; out.brake = 0; out.steer = 0; out.jump = false; out.analog = false;
        const input = typeof root.Input !== "undefined" ? root.Input : null;
        if (!input || typeof input.isPressed !== "function") return out;
        const R = world(), held = R && R.Camera ? R.Camera.held : null;
        const up = (held && held.has("forward")) || input.isPressed("up") || padButton(7);
        const down = (held && held.has("back")) || input.isPressed("down") || padButton(6);
        const left = (held && held.has("left")) || input.isPressed("left");
        const right = (held && held.has("right")) || input.isPressed("right");
        out.jump = typeof input.isTriggered === "function" && input.isTriggered("jump");
        if (Drive.scheme() === "third") {
            out.brake = down ? 1 : 0;
            out.gas = up && !down ? 1 : 0;
            out.steer = (right ? 1 : 0) - (left ? 1 : 0);
            return out;
        }
        const forward = (up ? 1 : 0) - (down ? 1 : 0), strafe = (right ? 1 : 0) - (left ? 1 : 0);
        if (!forward && !strafe) return out;
        const player = typeof root.$gamePlayer !== "undefined" ? root.$gamePlayer : null, d = player ? player._rrDrive : null;
        const yaw = d && finite(d.yaw) ? d.yaw : 0, v = d && finite(d.v) ? d.v : 0;
        const err = arc(yaw, Drive.viewYaw() + Math.atan2(strafe, forward)) / DEG, away = Math.abs(err) >= 100;
        if (away && v < 3) {
            // Pointing the other way at a crawl: walked or spun round where it stands; a kind that does neither
            // is driven round on full lock.
            const type = player ? typeFor(riddenBy(player)) : DEFAULT_TYPE;
            if (type.walks || type.turnsInPlace) { if (v < 1) { out.steer = err < 0 ? -1 : 1; return out; } }
            else { out.steer = err < 0 ? -1 : 1; out.gas = 1; return out; }
        }
        out.steer = err > 30 ? 1 : err < -30 ? -1 : err / 30;
        if (away) out.brake = 1; else out.gas = 1;
        return out;
    };

    //-------------------------------------------------------------------------
    // Free flight: a flying type on a 3D map with the camera behind it (third or first person) hovers and flies.
    //
    // Slow, it hovers: Up sinks and Down rises, Left and Right turn it where it hangs, and it keeps level. Jump opens
    // the throttle and Dash closes it; past a third of its top speed it flies as an aircraft does: Up puts the nose down
    // and Down pulls it up (a loop held), Left and Right roll it (a barrel roll held), and a bank turns it. Diving gains
    // speed and climbing loses it. Its attitude is kept as its nose and its top (`fx..fz`, `ux..uz`, world axes, x east,
    // y up, z south) and written as the heading, pitch and lean the model is drawn with (Euler YXZ, as `attitude`).

    /** Free flight's numbers: tiles, seconds and degrees. A type's `flight` gives its own rates. */
    Drive.FLY = { gravity: 8, throttleTime: 1.6, climb: 6, hoverBelow: 0.12, flyFrom: 0.38, level: 2.2, bank: 0.3,
        pitchRate: 90, rollRate: 200, ceiling: 60, land: 25, crash: 6,
        // The steering: degrees of the mouse's look that take the aim cursor from the middle to its edge; the
        // cursor's dead middle; seconds a turn's rate takes to follow what is asked; the bank into a full-rate turn
        // (degrees), how fast it comes back level, and the seconds after a roll before it does.
        aimSpan: 22, aimDead: 0.06, rateTime: 0.16, bankMax: 40, levelRate: 2.5, rollHold: 0.5,
        // Tiles past the middle of a gap a flying vehicle arrives in the map over or under.
        levelPast: 6,
        // With the controls off (a message, an event, a cutscene): the throttle it eases to (shut: it comes to a
        // hover, which holds its height at any speed), and what is left of the aim cursor's offset each tick.
        idle: 0, aimEase: 0.9,
        // The lowest a craft hangs over ground it may not land on, in tiles.
        landOver: 0.3,
        // Fixed wings (a type's `flight.fixedWing`): how fast a craft its wings do not carry falls faster, and a climb or
        // a dive changes its speed (tiles a second each second); the share of its speed a turn at a radian a second
        // costs it a second; the bank into a full-rate turn (degrees); how fast it comes level on its wheels.
        wingGravity: 15, wingPull: 11, wingBleed: 0.16, wingBank: 62, wingLevel: 7,
        // Stalled: degrees a second its nose drops, the share of its fall a dive turns into speed, the fastest it falls.
        wingDrop: 70, wingDive: 1.6, wingFall: 26,
        // It lands with its nose no lower than this (degrees) and coming down no faster than this (tiles a second).
        wingNose: 14, wingTouch: 9,
        // Controls off in the air: the throttle holds this many times its stall speed. The warning sounds this near it.
        wingHold: 1.7, wingWarn: 1.15, wingBeep: 26,
        // Flown by the keys: the share of its turn and pitch rates a held key asks for, the seconds a turn takes to follow
        // it, and how fast a pad's right stick moves the aim cursor (its span a second).
        keyTurn: 0.8, keyPitch: 0.95, keyTime: 0.28, keyAim: 1.6,
        // Rolls: seconds an aircraft flown by its keys stays rolled after Q or E before it comes level; and a barrel roll
        // (left or right pressed twice within `rollTap` ticks): its seconds, and how hard it pulls round the way (degrees a
        // second), which is what carries it aside and brings its nose back to where it was.
        keyHold: 1.1, rollTap: 17, rollTime: 1.5, rollPull: 66 };
    /** The aim cursor, -1 to 1 across and down from the middle of the view: where the mouse steers a flying vehicle. */
    const AIM = Drive.aim = { x: 0, y: 0 };
    /** The cursor's offset as a turn, -1 to 1: nothing in its dead middle, then straight up to full at its edge. */
    function aimShape(v) {
        const a = v < 0 ? -v : v, dead = Drive.FLY.aimDead;
        return a <= dead ? 0 : (v < 0 ? -1 : 1) * (a - dead) / (1 - dead);
    }

    const FLIGHT = { climb: 6, ceiling: 60, pitchRate: 90, rollRate: 200, invertPitch: false, free: true, wing: false, takeoff: 0, stall: 0, keys: false };
    /** The type's flight numbers over the defaults; the same object every call. */
    function flightOf(type) {
        const own = type && type.flight, F = Drive.FLY;
        FLIGHT.climb = own && own.climb > 0 ? own.climb : F.climb;
        FLIGHT.ceiling = own && own.ceiling > 0 ? own.ceiling : F.ceiling;
        FLIGHT.pitchRate = own && own.pitchRate > 0 ? own.pitchRate : F.pitchRate;
        FLIGHT.rollRate = own && own.rollRate > 0 ? own.rollRate : F.rollRate;
        FLIGHT.invertPitch = !!(own && own.invertPitch);
        FLIGHT.free = !!own && own.free !== false;
        FLIGHT.wing = !!own && own.fixedWing === true;
        FLIGHT.takeoff = FLIGHT.wing && own.takeoffSpeed > 0 ? own.takeoffSpeed : 0;
        FLIGHT.stall = FLIGHT.wing && own.stallSpeed > 0 ? own.stallSpeed : 0;
        FLIGHT.keys = !!own && own.steer === "keys";
        return FLIGHT;
    }
    Drive.flightOf = flightOf;
    // The flight's keys as `flightInput` reads them.
    const FIN = { pitch: 0, roll: 0, yaw: 0, thr: 0, rise: 0, aimX: 0, aimY: 0 };
    // A barrel roll under way: which side, the seconds left; and the last press of left and right (for one pressed twice).
    const SPIN = Drive.spin = { dir: 0, left: 0, tapL: -99, tapR: -99, wasL: false, wasR: false };
    /** A barrel roll begun, -1 to the left, 1 to the right (an event or a plugin can ask for one too). */
    Drive.barrelRoll = function(dir) { if (!SPIN.dir) { SPIN.dir = dir < 0 ? -1 : 1; SPIN.left = Drive.FLY.rollTime; } };
    /** A side pressed (its press, not its holding): twice in a moment is a barrel roll. */
    function tapped(isLeft, down) {
        const was = isLeft ? SPIN.wasL : SPIN.wasR, last = isLeft ? SPIN.tapL : SPIN.tapR;
        if (isLeft) SPIN.wasL = down; else SPIN.wasR = down;
        if (!down || was) return;
        if (tickNo - last <= Drive.FLY.rollTap) { Drive.barrelRoll(isLeft ? -1 : 1); if (isLeft) SPIN.tapL = -99; else SPIN.tapR = -99; }
        else if (isLeft) SPIN.tapL = tickNo; else SPIN.tapR = tickNo;
    }
    // Whether forward has been held since the wheels were on the ground: it is the throttle until it is let go.
    let heldOver = false;
    // The look's yaw and pitch as the last flight tick left them: the mouse's turn since is the steering (`flightTick`).
    let mouseYaw = NaN, mousePitch = NaN;
    /** The look's pitch a flight tick puts back, mid-way in its range, so the mouse's travel up or down never meets a stop. */
    Drive.MOUSE_PITCH_MID = 30;
    /** The most a tick of the mouse turns a flying vehicle, in degrees (the rest of a fling is let go). */
    Drive.MOUSE_TURN_MOST = 6;

    /** Whether a ride flies freely now: a flying type that allows it, on a 3D map, with the camera behind it. */
    Drive.flies = function(type, deep) {
        return !!deep && !!type && type.medium === "air" && flightOf(type).free && Drive.scheme() === "third";
    };

    // A flying body's half length (along its nose) and half width, in tiles: its model's collision outline, the one
    // a Tactical battle measures its cells by, its length along its model's front. The axles (a wheeled vehicle's) where
    // it has none; a craft with no wheels had the stock 3.4 tiles by 0.9 (the Shuttle is fifteen by nine).
    // (Made once, here above the tick's path, which creates nothing; `bodyOf` fills it.)
    const BODY = { length: 0, width: 0 };
    // The last question asked of a flying body and its answer (`bodyInside`), and the tick it was asked on: a
    // craft that hangs where it was, on the same heading and at the same height, is not measured again.
    const ASKED = { data: null, x: NaN, z: NaN, hx: NaN, hz: NaN, keel: NaN, whole: false, length: 0, width: 0, n: 0, at: NaN };
    // The lowest thing over a flying body (`bodyRoof`), from the height it was asked at, kept the same way.
    const ROOF = { data: null, x: NaN, z: NaN, hx: NaN, hz: NaN, from: NaN, roof: Infinity, length: 0, width: 0, at: NaN };
    /** Ticks an answer about a flying body is kept while nothing of the question changes (a door, a piece an event moves). */
    const BODY_KEEP = 20;
    // The event whose body is being asked about (`bodyOf`): the craft itself, never in its own way.
    let bodyEvent = null;
    // The solid models near a flying craft (`modelsNear`): placed props (trees, rocks, statues) and events that
    // stand as a model or have a typed size, each one the tiles of its body (`Reactor3D.eventBody`, what a walker
    // is stopped by) from its base to its top. Listed about where the craft was (`x`, `z`) out to its `reach` and
    // MODELS_MARGIN tiles more, and listed again when it has gone further than that, every MODELS_KEEP ticks,
    // and when one of them has moved, changed page or gone. Each takes M_STRIDE numbers of `M_box`: its
    // rectangle's first tile and size, its base and top, and its event's tile and page as they were read.
    const MODELS = { events: null, data: null, own: null, x: NaN, z: NaN, reach: 0, at: NaN, n: 0 };
    const M_STRIDE = 9, M_event = [], M_cells = [];
    let M_box = new Float64Array(32 * M_STRIDE);
    const MODELS_KEEP = 30, MODELS_MARGIN = 6;
    // A flying body's four corners, and the two rings it is cut to a tile's square in (`tileShare`).
    const M_rect = new Float64Array(8), M_ringA = new Float64Array(20), M_ringB = new Float64Array(20);
    function modelsNear(R, data, map, cx, cz, reach) {
        const M = MODELS, events = map._events;
        for (let i = 0; i < M.n; i++) { M_event[i] = null; M_cells[i] = null; }
        M.events = events; M.data = data; M.own = bodyEvent; M.x = cx; M.z = cz; M.reach = reach; M.at = tickNo; M.n = 0;
        if (typeof R.eventBody !== "function") return;
        // Where there is no ground (space, a sky map) what a craft meets are the rocks' own spheres, which push it
        // out and hurt it (reactor_vehicles_combat.js): the tile bodies of those props would stop it short of them.
        const r3d = data && data.reactor3d;
        if (r3d && (r3d.space === true || r3d.noGround === true)) return;
        const span = reach + MODELS_MARGIN + 1;
        const denseEvents = typeof map.events === "function" ? map.events() : events;
        for (let i = 0; i < denseEvents.length; i++) {
            const e = denseEvents[i];
            // What a walker passes is passed: walk-through props, erased events, what is under or over the characters.
            if (!e || e === bodyEvent || e._erased || e._through || e.isThrough() || !e.isNormalPriority()) continue;
            // Nor someone who walks about (a townsperson with a model): only what stands where it was put blocks a
            // craft, or landing in a town would be refused by whoever happened to pass under the hull.
            if (e._moveType > 0 && !(e._rrVehicle > 0)) continue;
            // Nor a prop whose model names its own colliders (a rock in space): the craft meets those spheres,
            // which push it out and hurt it (reactor_vehicles_combat.js); its tile body would stop it short of them.
            const made = e._eventId >= 10000 && typeof e.event === "function" ? e.event() : null, prop = made ? made.reactorProp : null;
            const json = prop && R._sidecarJson ? R._sidecarJson[prop.name] : null;
            if (json && json.colliders && json.colliders.length) continue;
            // (An event's reach is kept beside it once its body has been asked for: far ones cost two comparisons.)
            if (!e._reactorBody) R.eventBody(e);
            const far = span + (e._reactorBody ? e._reactorBody.far : 0);
            const dx = e._x + 0.5 - cx, dz = e._y + 0.5 - cz;
            if (dx > far || dx < -far || dz > far || dz < -far) continue;
            // A model, or a typed size: an event drawn from a sheet on its one tile is nothing a craft flies into.
            // A prop whose model failed to load has no body (`BODY_NONE`: no tiles).
            const shape = R.eventBody(e);
            if (!shape || shape.count < 1 || !(shape.model || shape.count > 1)) continue;
            if (R.eventIsFallen && R.eventIsFallen(e)) continue;
            // Its base as the height rule for walkers has it (`charactersOverlapVertically`): its own altitude,
            // and at least the ground of its tile and its lift.
            const lift = e._reactorLift || 0;
            let base = R.characterFeet ? R.characterFeet(e) : lift;
            const under = R.groundHeightAt ? R.groundHeightAt(data, e._x + 0.5, e._y + 0.5, base) : 0;
            if (finite(under) && under + lift > base) base = under + lift;
            const tall = R.characterHeightTiles ? R.characterHeightTiles(e) : 1.5;
            if ((M.n + 1) * M_STRIDE > M_box.length) { const more = new Float64Array(M_box.length * 2); more.set(M_box); M_box = more; }
            const o = M.n * M_STRIDE;
            M_box[o] = e._x + shape.ox; M_box[o + 1] = e._y + shape.oy; M_box[o + 2] = shape.w; M_box[o + 3] = shape.h;
            M_box[o + 4] = base; M_box[o + 5] = base + tall; M_box[o + 6] = e._x; M_box[o + 7] = e._y; M_box[o + 8] = e._pageIndex;
            M_event[M.n] = e; M_cells[M.n] = shape.cells;
            M.n++;
        }
    }
    /** How many solid models the last question about a flying body was measured against (for a tool or a test). */
    Drive.modelsNear = function() { return MODELS.n; };
    // A press to get off in the air has been answered (it may land here, or not); a refused descent has been said.
    let landAsked = false, downTold = false;
    /** A landing was refused for want of a place to rest: the world's file says so (the buzzer, the word) and puts it back to 0. */
    Drive.noLanding = 0;

    /** The parts "Gear up" folds, and the vehicle's wheels, shown or not on the model that stands there now. */
    function stowGear(event, type, away) {
        const R = world(), holder = R && R.modelHolderFor ? R.modelHolderFor(event) : null, object = holder && holder.object;
        if (!object || (away ? event._rrGearOff === object : !event._rrGearOff)) return;
        event._rrGearOff = away ? object : null;
        const json = R._sidecarJson && type.model ? R._sidecarJson[type.model.name] : null, names = new Set();
        for (const animation of json && Array.isArray(json.animations) ? json.animations : []) if (animation && animation.name === "Gear up") if (animation.part) names.add(animation.part);
        if (!names.size) return;
        for (const wheel of json.vehicle && Array.isArray(json.vehicle.wheels) ? json.vehicle.wheels : []) if (wheel && wheel.part) names.add(wheel.part);
        object.traverse(node => { if (node.isMesh && (names.has(node.name) || (node.parent && names.has(node.parent.name)))) node.visible = !away; });
    }

    /**
     * The landing gear of fixed wings: a model with the animations "Gear up" and "Gear down" folds it once it has climbed
     * away and puts it down again when it comes in low and slow. `high` tiles over the ground, `v` its speed, `vy` its rise.
     */
    Drive.gear = function(event, type, high, v, vy) {
        const up = !!event._rrGearUp, slow = v < (type.flight && type.flight.takeoffSpeed || 0) * 1.6;
        // Folded and shut away: its legs and wheels are inside the hull, and not drawn.
        if (up && event._rrGearAt > 0 && root.Graphics && root.Graphics.frameCount > event._rrGearAt) stowGear(event, type, true);
        if (up ? !(high < 14 && slow && vy < 0) && high > 0.5 : !((high > 5 && vy > 0) || high > 16)) return;
        const R = world(), json = R && R._sidecarJson && type.model ? R._sidecarJson[type.model.name] : null, name = up ? "Gear down" : "Gear up";
        if (json === undefined || !R || typeof R.playModelAnimation !== "function") return;
        event._rrGearUp = !up;
        const list = json && Array.isArray(json.animations) ? json.animations : null;
        if (up) stowGear(event, type, false);
        event._rrGearAt = up ? 0 : (root.Graphics ? root.Graphics.frameCount : 0) + 150;
        for (let i = 0; list && i < list.length; i++) if (list[i] && list[i].name === name) { R.playModelAnimation(event, name); return; }
    };

    //-------------------------------------------------------------------------
    // An airplane's hull as points: along its nose, across to its right, up; shares of its half length, half width and half
    // height. Turned with it, so a wing held upright meets what is over and under it and not what is beside.
    const HULL = [1, 0, 0, 0.6, 0, 0.1, 0.2, 0, -0.5, -0.3, 0, -0.5, -0.7, 0, 0, -1, 0, 0.1, -0.1, 0.5, 0, -0.1, -0.5, 0, -0.25, 1, 0, -0.25, -1, 0, -0.85, 0.4, 0, -0.85, -0.4, 0, -0.8, 0, 1];

    // Half the length, width and height of the craft as it is drawn (its model's own box): `BODY` is the outline of what
    // walkers are stopped by, a jet's fuselage without its wings or its nose.
    const HALF = { length: 0, width: 0, height: 0 };
    function halfOf(R, event, type) {
        if (event._rrHalfL === undefined) {
            const holder = R.modelHolderFor ? R.modelHolderFor(event) : null, object = holder && holder.object, box = object && object.userData ? object.userData.glbSize : null, block = object && object.__reactorVehicle;
            const span = box ? Math.max(box.x, box.y, box.z) : 0, model = type && type.model;
            if (span > 0 && model && model.size > 0) {
                const k = model.size * (model.scale > 0 ? model.scale : 1) / span / 2, sideways = block && block.f ? Math.abs(block.f[0]) > Math.abs(block.f[2]) : false;
                event._rrHalfL = (sideways ? box.x : box.z) * k; event._rrHalfW = (sideways ? box.z : box.x) * k; event._rrHalfH = box.y * k;
            }
        }
        HALF.length = event._rrHalfL > 0 ? event._rrHalfL : BODY.length; HALF.width = event._rrHalfW > 0 ? event._rrHalfW : BODY.width; HALF.height = event._rrHalfH > 0 ? event._rrHalfH : SHAPE.height / 2;
    }

    // The tick's path. Nothing from here to the end of `Drive.tick` creates an object.

    /** Whether tile (tx, tz) lies under the circle of radius r about (cx, cz). */
    function reaches(cx, cz, r, tx, tz) {
        const dx = cx < tx ? tx - cx : cx > tx + 1 ? cx - tx - 1 : 0, dz = cz < tz ? tz - cz : cz > tz + 1 ? cz - tz - 1 : 0;
        return dx * dx + dz * dz < r * r;
    }

    /** RPG Maker's tile flags between two neighboring tiles, both ways; a corner as a diagonal step. */
    function tilesPass(ax, ay, bx, by) {
        const map = root.$gameMap;
        if (!map || typeof map.isPassable !== "function") return true;
        // A cell past the map's edge has no tiles to ask (an open border: the ride goes on into the next
        // map): the passage read there was of other cells of this map, and refused the crossing at some rows.
        if (typeof map.isValid === "function" && (!map.isValid(ax, ay) || !map.isValid(bx, by))) return true;
        const horz = bx > ax ? 6 : bx < ax ? 4 : 0, vert = by > ay ? 2 : by < ay ? 8 : 0;
        if (horz && vert) {
            return (map.isPassable(ax, ay, vert) && map.isPassable(ax, by, 10 - vert) && map.isPassable(ax, by, horz) && map.isPassable(bx, by, 10 - horz))
                || (map.isPassable(ax, ay, horz) && map.isPassable(bx, ay, 10 - horz) && map.isPassable(bx, ay, vert) && map.isPassable(bx, by, 10 - vert));
        }
        const d = horz || vert;
        return !d || (map.isPassable(ax, ay, d) && map.isPassable(bx, by, 10 - d));
    }

    /** The same question asked with three level lines, at bumper, rail and head height: for a world with no solids to list. */
    function raysAhead(R, map, ox, oz, gx, gz, far, lo, hi) {
        if (!R.worldRay) return false;
        for (let i = 0; i < 3; i++) {
            const y = i === 0 ? lo : i === 1 ? lo + 0.61 : hi;
            if (R.worldRay(map, ox, y, oz, gx, 0, gz, far) < far - 1e-6 && R.lineMet === "piece") return true;
        }
        return false;
    }

    /**
     * Whether anything built stands in a body's way: along the level line from (ox, oz) in the unit direction
     * (gx, gz) for `far` tiles, between the heights `lo` and `hi`. Each solid on the cells the line crosses is met
     * at its own height within that range, so a rail a hand's width thick stops a body as a wall does, and a
     * plank underfoot or a beam overhead does not. A shut door is solid; an open one is not. With `leaving`, a
     * solid the line begins inside is not met: a circle that already stands in something may always leave it.
     */
    function solidAhead(R, map, ox, oz, gx, gz, far, lo, hi, leaving) {
        if (!R.lineIndex || !R.lineCell || !R.lineEnters) return raysAhead(R, map, ox, oz, gx, gz, far, lo, hi);
        const from = leaving ? 1e-6 : 0;
        const index = R.lineIndex(map), cells = index.cells, width = map.width, height = map.height;
        let x = Math.floor(ox), z = Math.floor(oz), t0 = 0;
        const stepX = gx > 0 ? 1 : -1, stepZ = gz > 0 ? 1 : -1;
        const deltaX = gx !== 0 ? (gx > 0 ? 1 / gx : -1 / gx) : Infinity, deltaZ = gz !== 0 ? (gz > 0 ? 1 / gz : -1 / gz) : Infinity;
        let nextX = gx > 0 ? (x + 1 - ox) / gx : gx < 0 ? (x - ox) / gx : Infinity;
        let nextZ = gz > 0 ? (z + 1 - oz) / gz : gz < 0 ? (z - oz) / gz : Infinity;
        for (let guard = 0; guard < 8; guard++) {
            if (x < 0 || z < 0 || x >= width || z >= height) return false;
            const near = nextX < nextZ ? nextX : nextZ, t1 = near < far ? near : far;
            const kept = cells.get(z * 65536 + x), list = kept !== undefined ? kept : R.lineCell(index, map, x, z);
            if (list) {
                for (let i = 0; i < list.length; i++) {
                    const solid = list[i];
                    if (solid.door && !(R.doorShut && R.doorShut(solid.door))) continue;
                    // The solid's own height in the world: its frame's origin and the rise of each of its three edges.
                    const un = solid.ux * solid.ux + solid.uy * solid.uy + solid.uz * solid.uz;
                    const yn = solid.yx * solid.yx + solid.yy * solid.yy + solid.yz * solid.yz;
                    const vn = solid.vx * solid.vx + solid.vy * solid.vy + solid.vz * solid.vz;
                    const uy = solid.uy / un, yy = solid.yy / yn, vy = solid.vy / vn;
                    const bottom = solid.oy + (uy < 0 ? uy : 0) + (yy < 0 ? yy : 0) + (vy < 0 ? vy : 0);
                    const top = solid.oy + (uy > 0 ? uy : 0) + (yy > 0 ? yy : 0) + (vy > 0 ? vy : 0);
                    // A solid this file cannot read is asked the old way, with level lines.
                    if (!(bottom <= top)) return raysAhead(R, map, ox, oz, gx, gz, far, lo, hi);
                    const a = bottom > lo ? bottom : lo, b = top < hi ? top : hi;
                    if (a > b) continue;
                    if (R.lineEnters(solid, ox, (a + b) / 2, oz, gx, 0, gz, t0, t1) >= from) return true;
                    // Anything but an upright box changes with height: met at both ends of its part in the body's range too.
                    if ((solid.code || uy !== 0 || vy !== 0) && b - a > 0.004
                        && (R.lineEnters(solid, ox, a + 0.002, oz, gx, 0, gz, t0, t1) >= from || R.lineEnters(solid, ox, b - 0.002, oz, gx, 0, gz, t0, t1) >= from)) return true;
                }
            }
            if (t1 >= far) return false;
            t0 = t1;
            if (nextX < nextZ) { x += stepX; nextX += deltaX; } else { z += stepZ; nextZ += deltaZ; }
        }
        return false;
    }

    /**
     * Whether a circle now at (nx, nz), come from (px, pz), newly overlaps a tile an event's body holds: that tile
     * into `hitX`, `hitY`. A tile found free is remembered for half a second: the circles that follow the leading
     * one over the same tile do not ask again.
     */
    function bodyMet(R, player, nx, nz, px, pz) {
        const r = SHAPE.radius, x0 = Math.floor(nx - r), x1 = Math.floor(nx + r), z0 = Math.floor(nz - r), z1 = Math.floor(nz + r);
        for (let z = z0; z <= z1; z++) {
            for (let x = x0; x <= x1; x++) {
                if (!reaches(nx, nz, r, x, z) || reaches(px, pz, r, x, z)) continue;
                const tile = z * 65536 + x;
                let known = false;
                for (let i = 0; i < 8 && !known; i++) known = FREE_TILE[i] === tile && tickNo - FREE_AT[i] <= 30;
                if (known) continue;
                if (R.bodyBlocksTile(player, x, z)) { hitX = x; hitY = z; return true; }
                FREE_TILE[freeNext] = tile; FREE_AT[freeNext] = tickNo; freeNext = (freeNext + 1) & 7;
            }
        }
        return false;
    }

    /**
     * What a circle moved from (ax, az) to (bx, bz), standing at the height `base`, meets on the way: a code of
     * `REFUSALS`, or 0. Something built between its bumper and its rider's head, from where its middle is to its
     * rim where it would be (and it may always leave what it already stands in); a big bush on the tile its middle
     * comes onto; an event's body on a tile it newly overlaps.
     */
    function meets(R, map, player, ax, az, bx, bz, base) {
        const dx = bx - ax, dz = bz - az, reach = Math.sqrt(dx * dx + dz * dz);
        if (reach > 1e-9 && solidAhead(R, map, ax, az, dx / reach, dz / reach, reach + SHAPE.radius, base + 0.6, base + SHAPE.height - 0.2, true)) return 7;
        if (S_bush) {
            const x = Math.floor(bx), z = Math.floor(bz);
            if ((x !== Math.floor(ax) || z !== Math.floor(az)) && R.bushBlocksCell(map, x, z)) return 6;
        }
        if (R.bodyBlocksTile && bodyMet(R, player, bx, bz, ax, az)) return 9;
        return 0;
    }

    /**
     * Whether the vehicle, its middle at world (cx, cz), may turn from the heading `y1` to `y2`: each axle's
     * circle, swung to where it would be, stays on the map, comes over no ground more than a step above what it
     * stands on, and meets nothing built, no big bush and no event's body on the way. The two axle reads of a turn
     * that passes are left in `swingF` and `swingR`. A drop is no reason: a wheel swung over one hangs.
     */
    /**
     * Whether a circle of the vehicle is past the map's border. A side whose neighboring map stands built past
     * it (Reactor3D.Neighbors) is open: the vehicle rides over that border, a vehicle's length and no more, and
     * goes on in the map past it as its middle crosses.
     */
    function pastBorder(R, x, z, r, w, h) {
        // (Its own length, so that its middle reaches the border however long it is: a tank's nose is ten tiles ahead of it.)
        const N = R.Neighbors, out = Math.max(BORDER_OVER, SHAPE.front + SHAPE.rear + SHAPE.radius);
        // `pastSide` keeps the direction of the border that refused, for the ride to leave by that one only.
        if (x < r && !(N && x > -out && N.stands("west"))) { pastSide = 4; return true; }
        if (z < r && !(N && z > -out && N.stands("north"))) { pastSide = 8; return true; }
        if (x > w - r && !(N && x < w + out && N.stands("east"))) { pastSide = 6; return true; }
        if (z > h - r && !(N && z < h + out && N.stands("south"))) { pastSide = 2; return true; }
        return false;
    }
    let pastSide = 0;
    /** How far past an open border a circle of the vehicle may be, in tiles, at the least (a vehicle longer than this, its own length). */
    const BORDER_OVER = 4;

    function swing(R, map, player, d, cx, cz, y1, y2) {
        const h2x = Math.sin(y2), h2z = -Math.cos(y2), r = SHAPE.radius, w = map.width, h = map.height;
        const fx = cx + h2x * SHAPE.front, fz = cz + h2z * SHAPE.front, bx = cx - h2x * SHAPE.rear, bz = cz - h2z * SHAPE.rear;
        if (pastBorder(R, fx, fz, r, w, h) || pastBorder(R, bx, bz, r, w, h)) return false;
        const air = d.air > 0, from = air && d.vz < S_grav ? d.alt + d.vz - S_grav : d.alt;
        const baseF = air && from > d.gf ? from : d.gf, baseR = air && from > d.gr ? from : d.gr;
        swingF = R.groundHeightAt(map, fx, fz, air ? d.alt : d.gf);
        swingR = R.groundHeightAt(map, bx, bz, air ? d.alt : d.gr);
        if (S_debug) return true;
        if (swingF - baseF > S_step || swingR - baseR > S_step) return false;
        const h1x = Math.sin(y1), h1z = -Math.cos(y1);
        return !meets(R, map, player, cx + h1x * SHAPE.front, cz + h1z * SHAPE.front, fx, fz, baseF)
            && !meets(R, map, player, cx - h1x * SHAPE.rear, cz - h1z * SHAPE.rear, bx, bz, baseR);
    }

    /**
     * Why the vehicle may not have its middle at world (sx, sz), having come along the unit direction (gx, gz)
     * from (mx, mz), heading (hx, hz) and going `dir` (1 forward, -1 backing up): a code of `REFUSALS`, or 0.
     * The reads of a place that passes are left in `passLead`, `passTrail` and `passMid`.
     */
    function refuse(R, map, player, d, sx, sz, gx, gz, hx, hz, dir, mx, mz) {
        const air = d.air > 0, r = SHAPE.radius, step = S_step;
        const lead = dir > 0 ? SHAPE.front : SHAPE.rear, trail = dir > 0 ? SHAPE.rear : SHAPE.front;
        const lx = hx * dir, lz = hz * dir;
        const cx = sx + lx * lead, cz = sz + lz * lead, tx = sx - lx * trail, tz = sz - lz * trail;
        const w = map.width, h = map.height;
        if (pastBorder(R, cx, cz, r, w, h) || pastBorder(R, tx, tz, r, w, h)) return 1;
        const alt = d.alt, under = dir > 0 ? d.gf : d.gr, behind = dir > 0 ? d.gr : d.gf;
        // On the ground a circle is judged from the ground it stands on; in the air from the vehicle's height, or
        // from the ground it is over where that is higher (a nose-down flight off a bank keeps its tail over the
        // bank). Coming down, its height is the one it has when this tick's fall is done: what it comes over is
        // then within a step of it, ground it lands on, and never something it sinks into.
        const from = air && d.vz < S_grav ? alt + d.vz - S_grav : alt;
        const base = air && from > under ? from : under, was = air && from > behind ? from : behind;
        // Each circle's middle, and the vehicle's own: not over ground it did not roll onto. The vehicle's middle
        // is judged from its own height; and on the ground it does not come over a hump more than a step above
        // both its wheels' ground, which no wheel rolled up.
        const gc = R.groundHeightAt(map, cx, cz, air ? alt : base), gt = R.groundHeightAt(map, tx, tz, air ? alt : was);
        const gm = R.groundHeightAt(map, sx, sz, alt);
        passLead = gc; passTrail = gt; passMid = gm;
        if (S_debug) return 0;
        if (gc - base > step) return 2;
        if (gt - was > step) return 5;
        if (gm - from > step || (!air && gm - (gc > gt ? gc : gt) > step)) return 5;
        // The leading circle's rim: ahead, and 35 degrees to each side. The ground under each point, and what is
        // built, as drawn, between where the circle's middle is now and that point, from the bumper to the rider's
        // head: so a circle sliding along a rail a hand's width thick keeps its own radius off it.
        const ox = mx + lx * lead, oz = mz + lz * lead, low = base + 0.6, high = base + SHAPE.height - 0.2;
        let most = base, built = false;
        for (let i = 0; i < 3; i++) {
            const c = i === 0 ? 1 : RIM_COS, s = i === 0 ? 0 : i === 1 ? RIM_SIN : -RIM_SIN;
            const px = cx + (gx * c - gz * s) * r, pz = cz + (gz * c + gx * s) * r;
            if ((px < 0 || pz < 0 || px >= w || pz >= h) && pastBorder(R, px, pz, 0, w, h)) return 1;
            const g = R.groundHeightAt(map, px, pz, base);
            if (g - base > step) return 2;
            if (g > most) most = g;
            if (!built) {
                const dx = px - ox, dz = pz - oz, reach = Math.sqrt(dx * dx + dz * dz);
                built = reach > 1e-9 && solidAhead(R, map, ox, oz, dx / reach, dz / reach, reach + 0.02, low, high);
            }
        }
        // Ground too steep to walk is a wall at its foot: along each of the map's two axes it is going, the ground a
        // tile on is over a step up and the circle's edge that way already climbs. Asked along the axes, as a
        // walker's step is, so a bank no walker steps up is not climbed at a slant either; and only where the
        // ground rises at the rim at all.
        if (!air && most - base > 0.2 * step) {
            if (gx > 0.05 || gx < -0.05) {
                const sx = gx > 0 ? 1 : -1, ax = cx + sx;
                if (ax >= 0 && ax < w && R.groundHeightAt(map, cx + sx * r, cz, base) - base > 0.45 * step && R.groundHeightAt(map, ax, cz, base) - base > step) return 4;
            }
            if (gz > 0.05 || gz < -0.05) {
                const sz = gz > 0 ? 1 : -1, az = cz + sz;
                if (az >= 0 && az < h && R.groundHeightAt(map, cx, cz + sz * r, base) - base > 0.45 * step && R.groundHeightAt(map, cx, az, base) - base > step) return 4;
            }
        }
        // The leading circle's middle changing tile: a big bush, and the tiles' own flags.
        const fx0 = Math.floor(ox), fz0 = Math.floor(oz), fx1 = Math.floor(cx), fz1 = Math.floor(cz);
        if (fx1 !== fx0 || fz1 !== fz0) {
            if (S_bush && R.bushBlocksCell(map, fx1, fz1)) return 6;
            if (!air && !tilesPass(fx0, fz0, fx1, fz1)) return 8;
        }
        if (built) return 7;
        // An event's body on a tile the leading circle newly overlaps.
        if (R.bodyBlocksTile && bodyMet(R, player, cx, cz, ox, oz)) return 9;
        // The circle behind it and the one at the vehicle's middle, each along its own travel: what is built, a
        // big bush, an event's body. A vehicle steered round a post or a person does not take them through its side.
        const met = meets(R, map, player, mx - lx * trail, mz - lz * trail, tx, tz, was);
        return met || meets(R, map, player, mx, mz, sx, sz, alt);
    }

    /**
     * The reads of a place (front axle, middle, rear axle) taken as the vehicle's ground after it moved `dist`
     * tiles: where it rests there is followed, or it is in the air.
     */
    function follow(d, gF, gM, gR, dist) {
        // A read more than a step over what stood there is no ground it rolled onto: that axle, or the middle, keeps its own.
        if (gF - d.gf > S_step) gF = d.gf;
        if (gR - d.gr > S_step) gR = d.gr;
        if (gM - (d.gm > d.alt ? d.gm : d.alt) > S_step) gM = d.gm;
        d.gm = gM;
        rest(gF, gM, gR);
        // Downward it is followed while it falls no faster than a tile and a half a tile; half a step is rolled
        // down at any speed, so a curb crossed at a crawl or swung over is no flight.
        const give = 1.5 * dist + 0.02, least = S_step / 2;
        if (restAlt >= d.alt || d.alt - restAlt <= (give > least ? give : least)) { d.alt = restAlt; d.gf = restF; d.gr = restR; return; }
        // The ground falls away faster than a wheel follows it. A crest carries no more than the jump's upward speed.
        d.air = 1;
        d.vz = lastRise > S_jump ? S_jump : lastRise > 0 ? lastRise : 0;
        d.peak = d.alt;
    }

    /** Whether any event but `except` has its own tile at (x, y). */
    function tileTaken(x, y, except) {
        const map = root.$gameMap, events = map ? (typeof map.events === "function" ? map.events() : map._events) : null;
        if (!events) return false;
        for (let i = 0; i < events.length; i++) { const event = events[i]; if (event && event !== except && event._x === x && event._y === y && !event._erased) return true; }
        return false;
    }

    /** The middle came onto another tile, on the ground: the party's walk, the tile's touch triggers, the encounter count. True when an event started. */
    function enter(player, d, type, event) {
        const map = root.$gameMap;
        if (!tileTaken(player._x, player._y, event)) { clearX = player._realX; clearY = player._realY; clearYaw = d.yaw; clearAlt = d.alt; }
        if (!map || map.isEventRunning()) return false;
        if (typeof root.$gameParty !== "undefined" && root.$gameParty) root.$gameParty.onPlayerWalk();
        player.checkEventTriggerHere(HERE);
        if (map.setupStartingEvent()) return true;
        const encounters = type.encounters;
        if (encounters && encounters !== "none") {
            const before = player._encounterCount;
            player.updateEncounterCount();
            if (encounters === "half") player._encounterCount = before - (before - player._encounterCount) / 2;
        }
        return false;
    }

    // The tile of the body a dead stop was against (-1: none).
    let struckX = -1, struckY = -1;
    /** A dead stop from speed: the thud, the kick, the event, and what it does to the vehicles that met (`Drive.struck`, reactor_vehicles_combat.js). */
    function bump(event, speed) {
        const F = feel();
        if (F && typeof F.sound === "function") F.sound("bump");
        if (speed >= Drive.KICK_FROM && F && typeof F.kick === "function") F.kick(0.06, true);
        const hints = ReactorVehicles.Hints;
        if (hints && typeof hints.note === "function") hints.note("squareHit");
        emit("vehicleBump", event, "speed", speed);
        if (typeof Drive.struck === "function") Drive.struck(event, speed, struckX, struckY);
        struckX = struckY = -1;
    }

    /** The wheels met the ground after a flight of `fall` tiles down from its highest point. */
    function land(event, fall) {
        if (fall >= 0.3) {
            const F = feel();
            if (F && typeof F.sound === "function") F.sound("land");
            if (fall > 1 && F && typeof F.kick === "function") F.kick(0.08);
        }
        emit("vehicleLand", event, "fall", fall);
    }

    /**
     * The screen dips to black over `ticks` and the vehicle is put back on a remembered place when it has. `stuck`:
     * it could not move. Stuck again within a minute of the last time, the place it was put back on was no better:
     * the second time it goes to the place before, from the third to where it was boarded.
     */
    function sendBack(d, ticks, stuck) {
        const screen = typeof root.$gameScreen !== "undefined" ? root.$gameScreen : null;
        d.v = 0; d.vz = 0; d.steer = 0; d.rest = 0;
        d.back = ticks;
        backFrom = 0;
        if (stuck) {
            d.resc = d.calm < Drive.CALM_AFTER ? d.resc + 1 : 1;
            d.calm = 0;
            backFrom = d.resc > 2 ? 8 : d.resc > 1 ? 4 : 0;
        }
        // An event that has already darkened the screen keeps it: the vehicle is only put back.
        d.fade = screen && typeof screen.brightness === "function" && screen.brightness() >= 255 ? ticks : 0;
        if (d.fade > 0) screen.startFadeOut(ticks);
    }

    /**
     * The vehicle on a remembered place, at a standstill, facing as it faced there. A place within a tile and a
     * half of where it is now is one it could not leave: the place before it is taken, then the place it was
     * boarded, and the places skipped are forgotten.
     */
    function putBack(player, d) {
        const screen = typeof root.$gameScreen !== "undefined" ? root.$gameScreen : null, dry = d.dry;
        let from = backFrom;
        backFrom = 0;
        while (from < 8) {
            const dx = dry[from] - player._realX, dy = dry[from + 1] - player._realY;
            if (dx * dx + dy * dy >= 2.25) break;
            from += 4;
        }
        for (let i = 0; i < from; i++) dry[i] = dry[from + (i & 3)];
        d.yaw = turnOf(dry[2]);
        d.v = 0; d.steer = 0; d.turn = 0; d.go = 0; d.rate = 0; d.squat = 0; d.roll = 0;
        player._realX = dry[0]; player._realY = dry[1];
        player._x = Math.round(dry[0]); player._y = Math.round(dry[1]);
        seatAt(d, dry[0], dry[1], dry[3]);
        d.pitch = d.tilt = Math.atan2(d.gf - d.gr, SHAPE.front + SHAPE.rear);
        if (d.fade > 0 && screen) screen.startFadeIn(d.fade);
        d.fade = 0;
        stuckF = stuckR = dryWait = 0;
    }

    /**
     * The place the vehicle is on, remembered as the last it could stand on and leave: three tiles or more from
     * the one before, both wheels on the ground and no more than a step apart, on a tile a walker can stand on
     * (so out of water deeper than a wade, out of a bush, off a rail). The one before it is kept.
     */
    function noteDry(map, P, d, wx, wz) {
        const dry = d.dry, x = wx - 0.5, y = wz - 0.5, dx = x - dry[0], dy = y - dry[1], gap = d.gf - d.gr;
        if (dx * dx + dy * dy < 9 || restLift > 0 || gap > S_step || gap < -S_step) return;
        // Asked a third as often as a place is tried while the answer is no.
        if (P && P.standingAt && P.standingAt(map, Math.floor(wx), Math.floor(wz), d.alt, WITHIN) === null) { dryWait = Drive.DRY_EVERY - 10; return; }
        dryWait = 0;
        dry[4] = dry[0]; dry[5] = dry[1]; dry[6] = dry[2]; dry[7] = dry[3];
        dry[0] = x; dry[1] = y; dry[2] = d.yaw; dry[3] = d.alt;
    }

    /** What is drawn, on the player and on the carried event. */
    function write(player, event, d) {
        const yaw = d.yaw, d4 = DIR4[Math.round(yaw / (Math.PI / 2)) & 3], d8 = DIR8[Math.round(yaw / (Math.PI / 4)) & 7];
        if (player._direction !== d4) player._direction = d4;
        if (player._reactorDir8 !== d8) player._reactorDir8 = d8;
        const air = d.air > 0, ground = air ? (d.gf + d.gr) / 2 : d.alt;
        player._reactorGround = ground < d.alt ? ground : d.alt;
        player._reactorAlt = d.alt;
        player._reactorAir = d.alt - player._reactorGround;
        player._reactorVz = air ? d.vz : 0;
        player._reactorRiding = true;
        const x = player._realX, y = player._realY;
        const changed = x !== wX || y !== wY || d.alt !== wAlt || yaw !== wYaw || d.pitch !== wPitch || d.roll !== wRoll || d.steer !== wSteer
            || d.travel !== wTravel || d.foot !== wFoot;
        if (changed) { wX = x; wY = y; wAlt = d.alt; wYaw = yaw; wPitch = d.pitch; wRoll = d.roll; wSteer = d.steer; wTravel = d.travel; wFoot = d.foot; }
        seenX = x; seenY = y;
        // Only the carried event copies the player: one parked for a transfer stays where it was put.
        if (event._rrFree !== 2 && event._rrFree !== undefined) return;
        event._realX = x; event._realY = y; event._x = player._x; event._y = player._y;
        if (event._direction !== d4) event._direction = d4;
        if (event._reactorDir8 !== d8) event._reactorDir8 = d8;
        event._reactorGround = player._reactorGround; event._reactorAlt = d.alt; event._reactorAir = player._reactorAir;
        event._reactorVz = player._reactorVz; event._reactorRiding = true;
        // A page change gives an event its page's Through back: the carried one never stands in its rider's way.
        event._through = true;
        event._rrYaw = yaw; event._rrPitch = d.pitch; event._rrLean = d.roll; event._rrSteer = d.steer; event._rrTravel = d.travel; event._rrSpeed = d.v;
        if (changed || !finite(event._rrPose)) event._rrPose = ((event._rrPose | 0) + 1) % 1000000000;
        player._rrPose = event._rrPose;
        // The followers that ride vehicles of their own come along its trail.
        const convoy = ReactorVehicles.Convoy;
        if (convoy && typeof convoy.follow === "function") convoy.follow(player, event, d.v);
    }

    /** The stand-side foot: down under a walk's crawl on the ground, up again above it and in the air. */
    function foot(d, type) {
        const speed = d.v < 0 ? -d.v : d.v;
        const down = type.leans !== false && !d.air && speed < (d.foot > 0 ? 1.5 : 1) ? 1 : 0;
        if (d.foot !== down) d.foot = down > d.foot ? (d.foot + 0.1 > 1 ? 1 : d.foot + 0.1) : (d.foot - 0.1 < 0 ? 0 : d.foot - 0.1);
        // Standing with nothing held, what `step` eases has arrived: nothing drawn changes from here on.
        if (d.v === 0 && d.turn === 0 && !d.air) {
            if (d.roll > -0.0002 && d.roll < 0.0002) d.roll = 0;
            if (d.squat === 0) { const gap = ENV.pitch - d.tilt; if (gap > -0.0002 && gap < 0.0002) { d.tilt = ENV.pitch; d.pitch = d.tilt; } }
        }
    }

    /** The ride ends in the water (ReactorVehicles.sink): true when it did. Only a vehicle of the ground sinks. */
    function drown(type, bed) {
        if ((type && type.medium && type.medium !== "ground") || typeof ReactorVehicles.sink !== "function" || !ReactorVehicles.sink(bed)) return false;
        stuckF = stuckR = 0;
        return true;
    }

    /** A flight: gravity, then the wheels meeting the ground, or the water. */
    function fly(R, map, P, player, d, type, event, wx, wz) {
        d.vz -= P && P.gravityPerFrame ? P.gravityPerFrame() : 0.0045;
        // Rising under something built: the rider's head stops at its underside.
        if (d.vz > 0 && P && P.ceilingAbove) {
            const roof = P.ceilingAbove(map, Math.floor(wx), Math.floor(wz), d.alt);
            if (d.alt + d.vz + SHAPE.height > roof) d.vz = 0;
        }
        d.alt += d.vz;
        if (d.alt > d.peak) d.peak = d.alt;
        const hx = Math.sin(d.yaw), hz = -Math.cos(d.yaw);
        let gF = R.groundHeightAt(map, wx + hx * SHAPE.front, wz + hz * SHAPE.front, d.alt);
        let gR = R.groundHeightAt(map, wx - hx * SHAPE.rear, wz - hz * SHAPE.rear, d.alt);
        let gM = midNew ? midRead : R.groundHeightAt(map, wx, wz, d.alt);
        // A read more than a step over both the vehicle and the ground that axle was over is no ground to land on
        // (a ledge it flies under, a wall beside it): the axle keeps what it had. The middle's likewise.
        if (gF - (d.alt > d.gf ? d.alt : d.gf) > S_step) gF = d.gf;
        if (gR - (d.alt > d.gr ? d.alt : d.gr) > S_step) gR = d.gr;
        if (gM - (d.alt > d.gm ? d.alt : d.gm) > S_step) gM = d.gm;
        // Where it would rest here: on both wheels, or on the ground under its middle with a wheel over a drop.
        rest(gF, gM, gR);
        d.gf = restF; d.gr = restR; d.gm = gM;
        // Where it comes down in water deeper than its wade it splashes and sinks, its rider left in the water.
        if (S_wet && d.vz <= 0) {
            const level = R.waterSurfaceAt(map, wx, wz), bed = restAlt > d.gm ? restAlt : d.gm;
            if (level !== null && d.alt <= level && level - bed > S_wade && !d.flooded) {
                if (P && P.onSplash) P.onSplash(player, -d.vz);
                emit("vehicleSplash", event, "depth", level - bed);
                // (`sunk`: the tick that asked writes nothing more of a ride that is over.)
                if (drown(type, bed)) { sunk = true; return false; }
                sendBack(d, 20, false);
                return false;
            }
        }
        // It meets the ground: coming down onto it, or the ground coming up under a flight off a crest.
        if (d.alt > restAlt) return false;
        const fall = d.peak - restAlt;
        d.alt = restAlt; d.air = 0; d.vz = 0; d.peak = restAlt;
        land(event, fall > 0 ? fall : 0);
        return true;
    }

    /** What the tests of a tick read of the map, the player and the type, noted once a tick. */
    function prime(R, map, P, player, type) {
        const handling = type.handling || DEFAULT_TYPE.handling;
        S_wet = !!(R.hasWater && R.waterSurfaceAt && R.hasWater(map));
        S_bush = !!(R.bushBlocksCell && map.reactor3d && map.reactor3d.foliage);
        S_debug = false;
        const g = P && P.gravityPerFrame ? P.gravityPerFrame() : 0.0045, hop = handling.jump > 0 ? handling.jump : 0;
        S_grav = g;
        S_jump = hop > 0 ? (P && P.jumpSpeed ? P.jumpSpeed(hop, g) : Math.sqrt(2 * g * hop)) : 0;
    }

    /** One logic tick of the ride. Reads no key unless `sceneActive` and the player can move. */
    // A sprite uses a one-tile footprint. Water and flight use their travel
    // medium in either renderer; the ground mover below retains the 3D axles.
    function solidEventAt(map, event, x, y) {
        const events = typeof map.events === "function" ? map.events() : map._events;
        for (let i=0;i<events.length;i++) {
            const other=events[i];
            if (other && other!==event && !other._erased && !other.isThrough() && other.isNormalPriority() && other.pos(x,y)) return true;
        }
        // A parked boat or ship is in the way as it is for a walker.
        return (typeof map.boat === "function" && map.boat().posNt(x,y)) || (typeof map.ship === "function" && map.ship().posNt(x,y));
    }

    function mediumAllows(type, x, y) {
        return ReactorVehicles.surfacePassable(type,x,y);
    }

    function surfaceHeight(R, data, type, x, y, near, deep) {
        if (!deep) return 0;
        const ground = R.groundHeightAt ? R.groundHeightAt(data,x+0.5,y+0.5,near) : 0;
        const surface = type.medium === "water" && R.waterSurfaceAt ? R.waterSurfaceAt(data,x+0.5,y+0.5) : null;
        return type.medium === "air" ? ground + type.flight.height : surface !== null && surface !== false ? surface : ground;
    }

    function surfaceTick(player, event, d, type, R, data, V, sceneActive, deep) {
        const map = root.$gameMap, last=Drive.last, F=feel();
        if (d.leave === "transfer") { d.v=0; return; }
        if (d.grid) {
            if (player._moveRouteForcing || player._jumpCount > 0 || player._realX !== player._x || player._realY !== player._y) {
                d.yaw=Drive.yawOf(player._reactorDir8 || player._direction); d.v=0;
                d.alt=d.gf=d.gr=d.gm=surfaceHeight(R,data,type,player._realX,player._realY,d.alt,deep);
                write(player,event,d); return;
            }
            d.grid=0; Drive.seat(player);
        }
        USED.gas=USED.brake=USED.steer=0; USED.jump=false; USED.analog=false;
        const controls=!!sceneActive && player.canMove();
        if (controls) {
            Drive.input(IN);
            if (d.leave && IN.gas > 0 && !wasGas) d.leave="";
            wasGas=IN.gas>0;
            if (!d.leave) { USED.gas=IN.gas; USED.brake=IN.brake; USED.steer=IN.steer; USED.analog=IN.analog; }
            last.controls=1;
        }
        // (Braking only while it moves, as on the ground: held on at a standstill, the slowdown clip looped through a whole dialogue.
        // Forward only: backing up, the brake is the reverse throttle, and it backed away faster for the whole dialogue. It coasts to rest.)
        if (!controls || d.leave) { USED.brake=d.v>0?1:0; d.rest=0; }
        ENV.air=false; ENV.water=false; ENV.flooded=false; ENV.slope=1; ENV.pitch=0; ENV.alone=false;
        V.step(d,USED,type,ENV,DT);
        const yaw0=d.yaw;
        d.yaw=turnOf(d.yaw+d.turn); last.turned=d.turn;
        let x=player._realX, y=player._realY;
        // (Not a flyer: Ctrl, the playtest's walk-through key, is the key that brings a craft down.)
        const debug=controls && type.medium !== "air" && player.isDebugThrough && player.isDebugThrough();
        // A flying body is its whole rectangle, as in free flight (`bodyInside`), at the height it is at: a turn
        // or a move that takes more of it into what is built is refused, in the air and lowered to the ground.
        // (Its middle alone was asked, and nothing once it was down: a long airship flew its sides through
        // houses, and driven at one on the ground it was put on the roof.) Measured only when it turns or moves.
        const flying=!!deep && type.medium === "air" && !!R.groundHeightAt;
        let inside0=-1;
        if (flying) {
            shapeFor(event,type); bodyOf(R,event);
            if (!debug && d.turn !== 0) {
                inside0=bodyInside(R,data,x+0.5,y+0.5,Math.sin(yaw0),-Math.cos(yaw0),d.alt,false);
                if (bodyInside(R,data,x+0.5,y+0.5,Math.sin(d.yaw),-Math.cos(d.yaw),d.alt,false) > inside0) { d.yaw=yaw0; last.turned=0; }
            }
        }
        const parts=Math.max(1,Math.ceil(Math.abs(d.go)/0.2));
        const sx=Math.sin(d.yaw)*d.go/parts, sy=-Math.cos(d.yaw)*d.go/parts;
        // Where the map does not loop, its middle stays on the map's own tiles.
        const maxX=map.isLoopHorizontal() ? Infinity : map.width()-1, maxY=map.isLoopVertical() ? Infinity : map.height()-1;
        let shaped=false;
        for (let i=0;i<parts && d.go!==0;i++) {
            let nx=map.roundX(x+sx), ny=map.roundY(y+sy), met=false, held=false;
            if (maxX!==Infinity && (nx<0 || nx>maxX)) { nx=nx<0?0:maxX; held=true; }
            if (maxY!==Infinity && (ny<0 || ny>maxY)) { ny=ny<0?0:maxY; held=true; }
            const ox=map.roundX(Math.round(x)), oy=map.roundY(Math.round(y)), tx=map.roundX(Math.round(nx)),ty=map.roundY(Math.round(ny));
            let ok=mediumAllows(type,tx,ty);
            // Held at the map's edge it slides along it while that is at least half its way; met squarer, it stops.
            if (ok && held) { const mx=nx-x, my=ny-y; ok=mx*mx+my*my >= (sx*sx+sy*sy)*0.25; }
            if (ok && type.medium === "ground") {
                if (tx!==ox) { const direction=sx>0?6:4; ok=map.isPassable(ox,oy,direction) && map.isPassable(tx,oy,10-direction); }
                if (ok && ty!==oy) { const direction=sy>0?2:8; ok=map.isPassable(tx,oy,direction) && map.isPassable(tx,ty,10-direction); }
            }
            if (ok && type.medium !== "air") { met=solidEventAt(map,event,tx,ty); ok=!met; }
            if (ok && deep && type.medium === "water") {
                const hx=Math.sin(d.yaw), hy=-Math.cos(d.yaw);
                // (Once a tick, not once a part: nothing in the loop changes it.)
                if (!shaped) { shapeFor(event,type); shaped=true; }
                for (let axle=0;axle<3;axle++) {
                    const reach=axle===0?-SHAPE.rear:axle===2?SHAPE.front:0;
                    for (let side=0;side<2;side++) {
                        const offset=side===0?-SHAPE.radius:SHAPE.radius;
                        const bx=map.roundX(Math.floor(nx+0.5+hx*reach+hy*offset)), by=map.roundY(Math.floor(ny+0.5+hy*reach-hx*offset));
                        if (!mediumAllows(type,bx,by) || solidEventAt(map,event,bx,by)) ok=false;
                    }
                }
            }
            const alt=surfaceHeight(R,data,type,nx,ny,d.alt,deep);
            if (ok && deep && type.medium === "air" && R.groundHeightAt && d.air && alt-type.flight.height >= d.alt-0.02 && d.v !== 0) ok=false;
            if (ok && flying && !debug) {
                if (inside0 < 0) inside0=bodyInside(R,data,player._realX+0.5,player._realY+0.5,Math.sin(yaw0),-Math.cos(yaw0),d.alt,false);
                if (bodyInside(R,data,nx+0.5,ny+0.5,Math.sin(d.yaw),-Math.cos(d.yaw),d.alt,false) > inside0) ok=false;
            }
            if (!ok && !debug) {
                // Driven into somebody: their touch trigger, once per contact.
                if (met && (tx!==touchX || ty!==touchY)) { touchX=tx; touchY=ty; player.checkEventTriggerTouch(tx,ty); }
                last.stopped=1; last.refused=8; if (Math.abs(d.v)>=Drive.BUMP_FROM) { if (met) { struckX=tx; struckY=ty; } bump(event,Math.abs(d.v)); } d.v=0; d.go=0; break;
            }
            x=nx; y=ny; d.travel+=d.go/parts; last.moved+=Math.abs(d.go/parts);
            player._realX=x; player._realY=y; player._x=tx; player._y=ty;
            if ((tx!==ox || ty!==oy) && type.medium !== "air") {
                last.entered++; write(player,event,d);
                if (enter(player,d,type,event)) { d.v=0; break; }
            }
        }
        // A contact lasts until its middle is more than a tile from the tile it met.
        if (touchX>=0 && (Math.abs(x-touchX)>1 || Math.abs(y-touchY)>1)) touchX=touchY=-1;
        const surface=surfaceHeight(R,data,type,x,y,d.alt,deep);
        const ground=deep && R.groundHeightAt ? R.groundHeightAt(data,x+0.5,y+0.5,d.alt) : 0;
        if (type.medium === "air" && deep) {
            const cx=x+0.5, cz=y+0.5, hx=Math.sin(d.yaw), hz=-Math.cos(d.yaw);
            // The height over the ground is the type's until Jump (or RB) raises it or Ctrl, C (or LB) lowers it, up to the ceiling.
            if (controls && !d.leave) {
                const fl=flightOf(type), climb=fl.climb*DT, input=root.Input, held=R.Camera ? R.Camera.held : null, P=physics();
                if (input && (input.isPressed("jump") || padButton(5))) {
                    const up=Math.min(fl.ceiling,d.fh+climb);
                    // Not up through what is built over it (a bridge, a roof): its top stays under that.
                    if (debug || !flying || !P || !P.ceilingAbove || ground+up+SHAPE.height <= bodyRoof(P,data,cx,cz,hx,hz,d.alt)) d.fh=up;
                }
                if (input && ((held && held.has("descend")) || input.isPressed("control") || padButton(4))) {
                    let down=Math.max(0,d.fh-climb), refused=false;
                    // Flown down by hand it lands where a press to get off would land it (`mayLand`): the airship
                    // kind hangs just over a tile it may not land on, and no craft comes down into what its body
                    // would then be in (a hut under its belly). Said once for each press of the key.
                    if (flying && !debug && d.fh > 0.02) {
                        const least=Drive.FLY.landOver;
                        if (type.kind === "airship" && down < least && !mayLand(R,data,map,type,player._x,player._y,cx,cz,hx,hz,ground,d.alt)) {
                            down=d.fh < least ? d.fh : least; refused=down >= d.fh;
                        } else {
                            const now=bodyInside(R,data,cx,cz,hx,hz,ground+d.fh,true);
                            if (bodyInside(R,data,cx,cz,hx,hz,ground+down,true) > now) { down=d.fh; refused=true; }
                        }
                    }
                    d.fh=down;
                    if (refused && !downTold) { downTold=true; Drive.noLanding=1; }
                } else downTold=false;
            }
            if (d.leave) {
                // Getting off: once it is slow it comes down, where it may land; where it may not, the press is
                // let go and the player is told (it hung there in silence until the press ran out).
                if (Math.abs(d.v) < ReactorVehicles.SLOW) {
                    if (d.alt > ground+0.02 && !landAsked) {
                        landAsked=true;
                        if (!mayLand(R,data,map,type,player._x,player._y,cx,cz,hx,hz,ground,d.alt)) noLanding(d);
                    }
                    if (d.leave) d.alt=Math.max(ground,d.alt-0.12);
                }
            } else { d.alt=ground+d.fh; landAsked=false; }
            d.gf=d.gr=d.gm=ground; d.air=d.alt>ground+0.02?1:0;
        } else { d.alt=d.gf=d.gr=d.gm=surface; d.air=0; }
        d.vz=0; d.pitch=0; d.tilt=0; d.roll=0; d.fly=0; event._rrFlyLift=0; foot(d,type); write(player,event,d);
        if (F && typeof F.advance === "function") F.advance(d,type,USED);
    }


    /** The nose and the top from the heading, pitch and lean (the first tick of a flight, or a state from elsewhere). */
    function attitudeAxes(d) {
        const a = Math.PI - d.yaw, b = -d.pitch, c = d.roll;
        const sa = Math.sin(a), ca = Math.cos(a), sb = Math.sin(b), cb = Math.cos(b), sc = Math.sin(c), cc = Math.cos(c);
        d.fx = cb * sa; d.fy = -sb; d.fz = cb * ca;
        d.ux = -sc * ca + cc * sb * sa; d.uy = cc * cb; d.uz = sc * sa + cc * sb * ca;
    }

    /** The nose and the top made unit and square to each other again (the nose kept). */
    function squareAxes(d) {
        let n = Math.hypot(d.fx, d.fy, d.fz);
        if (!(n > 1e-9)) { d.fx = Math.sin(d.yaw); d.fy = 0; d.fz = -Math.cos(d.yaw); n = 1; }
        d.fx /= n; d.fy /= n; d.fz /= n;
        const along = d.ux * d.fx + d.uy * d.fy + d.uz * d.fz;
        d.ux -= d.fx * along; d.uy -= d.fy * along; d.uz -= d.fz * along;
        n = Math.hypot(d.ux, d.uy, d.uz);
        if (!(n > 1e-9)) { d.ux = 0; d.uy = 1; d.uz = 0; d.ux -= d.fx * d.fy; d.uy -= d.fy * d.fy; d.uz -= d.fz * d.fy; n = Math.hypot(d.ux, d.uy, d.uz) || 1; }
        d.ux /= n; d.uy /= n; d.uz /= n;
    }

    /** The heading, pitch and lean the nose and the top are drawn with (`attitude`'s Euler YXZ of (-pitch, PI - yaw, lean)). */
    function axesAttitude(d) {
        // The model's own x: top x nose.
        const cx = d.uy * d.fz - d.uz * d.fy, cy = d.uz * d.fx - d.ux * d.fz, cz = d.ux * d.fy - d.uy * d.fx;
        const fy = d.fy > 1 ? 1 : d.fy < -1 ? -1 : d.fy;
        let a, c;
        if (fy < 0.9999999 && fy > -0.9999999) { a = Math.atan2(d.fx, d.fz); c = Math.atan2(cy, d.uy); }
        else { a = Math.atan2(-cz, cx); c = 0; }
        d.yaw = turnOf(Math.PI - a); d.pitch = Math.asin(fy); d.roll = c;
    }

    /**
     * Turns the nose and the top about a unit axis (ax, ay, az) by `angle` radians. A positive angle about its right
     * (nose x top) lifts the nose, about the nose dips the right side, and about +y turns it to the left.
     */
    function turnAxes(d, ax, ay, az, angle) {
        if (angle === 0) return;
        const s = Math.sin(angle), c = Math.cos(angle), k = 1 - c;
        let dot = ax * d.fx + ay * d.fy + az * d.fz;
        let x = d.fx * c + (ay * d.fz - az * d.fy) * s + ax * dot * k;
        let y = d.fy * c + (az * d.fx - ax * d.fz) * s + ay * dot * k;
        let z = d.fz * c + (ax * d.fy - ay * d.fx) * s + az * dot * k;
        d.fx = x; d.fy = y; d.fz = z;
        dot = ax * d.ux + ay * d.uy + az * d.uz;
        x = d.ux * c + (ay * d.uz - az * d.uy) * s + ax * dot * k;
        y = d.uy * c + (az * d.ux - ax * d.uz) * s + ay * dot * k;
        z = d.uz * c + (ax * d.uy - ay * d.ux) * s + az * dot * k;
        d.ux = x; d.uy = y; d.uz = z;
    }

    /** The flight's keys: pitch (nose up +1), roll (right +1) and throttle (open +1). */
    /**
     * The flight's keys and a pad's sticks: `thr` (W or Up, the left stick forward: open; S or Down, the left stick
     * back or the left trigger: close, then back away), `roll` (A and D, Left and Right, the left stick across:
     * rolling in flight, a turn while it hovers), `yaw` and `pitch` (the right stick, as the mouse's cursor: up lifts
     * the nose unless the type's `invertPitch`), `rise` (Jump or RB: up; Ctrl, C or LB: down). The right trigger is
     * the guns' (reactor_vehicles_combat.js). The mouse is read in the tick.
     * A type flown by its keys (`steer` "keys"): W and S drop and lift the nose (`invertPitch`: the other way round), A
     * and D bank it round (pressed twice, a barrel roll), Q and E roll it, Shift and Ctrl (RB; LB or the left trigger) open and close the throttle, and the mouse or
     * the right stick only aims. On its wheels, slower than it takes off at, W and S are the throttle and the brake.
     */
    function flightInput(fl, air, v) {
        FIN.pitch = 0; FIN.roll = 0; FIN.yaw = 0; FIN.thr = 0; FIN.rise = 0; FIN.aimX = 0; FIN.aimY = 0;
        const input = root.Input;
        if (!input || typeof input.isPressed !== "function") return FIN;
        const R = world(), held = R && R.Camera ? R.Camera.held : null, pad = input.padAnalog || null;
        // A stick pushed is the stick's: the directions the game also reads from it are not the keys'.
        const stickY = !!pad && pad.ly !== 0, stickX = !!pad && pad.lx !== 0;
        const forward = (held && held.has("forward")) || (!stickY && input.isPressed("up"));
        const back = (held && held.has("back")) || (!stickY && input.isPressed("down"));
        const left = (held && held.has("left")) || (!stickX && input.isPressed("left"));
        const right = (held && held.has("right")) || (!stickX && input.isPressed("right"));
        FIN.thr = (forward ? 1 : 0) - (back ? 1 : 0);
        FIN.roll = (right ? 1 : 0) - (left ? 1 : 0);
        // (Jump from the keyboard alone: a pad's own jump button is not the rise; RB is.)
        const keys = input._keyboardState, jump = keys ? !!keys.jump : input.isPressed("jump");
        if (fl.keys) {
            const gone = stickY ? -pad.ly : (forward ? 1 : 0) - (back ? 1 : 0), rolling = !air && v < fl.takeoff;
            if (!air) heldOver = gone > 0; else if (!(gone > 0)) heldOver = false;
            const down = (held && held.has("descend")) || input.isPressed("control");
            FIN.thr = (input.isPressed("shift") || padButton(5) ? 1 : 0) - (down || padButton(4) ? 1 : 0) - (pad && pad.lt > 0 ? pad.lt : 0);
            if (gone > 0 && (!air || heldOver)) FIN.thr += gone;
            else if (rolling) FIN.thr += gone;
            else FIN.pitch = -gone * (air && fl.invertPitch ? -1 : 1) * Drive.FLY.keyPitch;
            // Q and E roll it for as long as they are held; left or right pressed twice is a barrel roll.
            FIN.roll = air && held ? (held.has("rollRight") ? 1 : 0) - (held.has("rollLeft") ? 1 : 0) : 0;
            if (air) { tapped(true, stickX ? pad.lx < -0.7 : left); tapped(false, stickX ? pad.lx > 0.7 : right); }
            FIN.yaw = (stickX ? pad.lx : (right ? 1 : 0) - (left ? 1 : 0)) * Drive.FLY.keyTurn;
            FIN.rise = jump ? 1 : 0;
            if (pad) { FIN.aimX = pad.rx; FIN.aimY = pad.ry; }
            FIN.thr = FIN.thr > 1 ? 1 : FIN.thr < -1 ? -1 : FIN.thr;
            return FIN;
        }
        FIN.rise = (jump || padButton(5) ? 1 : 0) - ((held && held.has("descend")) || input.isPressed("control") || padButton(4) ? 1 : 0);
        if (pad) {
            if (pad.lx !== 0) FIN.roll = pad.lx;
            if (pad.ly !== 0) FIN.thr = -pad.ly;
            if (pad.lt !== 0) FIN.thr -= pad.lt;
            FIN.yaw = pad.rx;
            FIN.pitch = pad.ry * (fl.invertPitch ? 1 : -1);
        }
        FIN.thr = FIN.thr > 1 ? 1 : FIN.thr < -1 ? -1 : FIN.thr;
        return FIN;
    }

    /**
     * How many points of a flying body's outline are inside what is built: its rectangle (the axles' length and
     * twice their radius across) about (cx, cz) heading (hx, hz), points no more than BODY_GAP apart along each
     * side and end, each one inside where the ground there stands over a step above its keel at `keel`. The
     * middle alone was asked before: a shuttle fifteen tiles long flew its nose and its sides through houses and
     * a fountain (the owner, 2026-12-03). With `whole`, the points inside the outline too, on the same spacing:
     * asked where it comes down, so it does not set down over a hut or a fountain smaller than itself. (What it
     * flies level into comes in through its outline.) The same question as the last one is not measured again
     * (`ASKED`): a craft that hovers where it was costs nothing, and one that moves is measured once a step.
     */
    function bodyInside(R, data, cx, cz, hx, hz, keel, whole) {
        const A = ASKED;
        if (A.data === data && A.whole === whole && tickNo - A.at < BODY_KEEP && A.length === BODY.length && A.width === BODY.width
            && same(A.x, cx) && same(A.z, cz) && same(A.hx, hx) && same(A.hz, hz) && same(A.keel, keel)) return A.n;
        const front = BODY.length > 0 ? BODY.length : SHAPE.front + SHAPE.radius, rear = BODY.length > 0 ? BODY.length : SHAPE.rear + SHAPE.radius;
        const r = BODY.width > 0 ? BODY.width : SHAPE.radius, top = keel + S_skim;
        const along = Math.max(1, Math.ceil((front + rear) / BODY_GAP)), across = Math.max(1, Math.ceil(2 * r / BODY_GAP));
        const nbrs = R.neighborsOf ? R.neighborsOf(data) : null, mw = data.width, mh = data.height;
        // (No closure: nothing on the tick's path creates an object.)
        let n = 0;
        const count = along + 1 + across - 1;
        for (let k = 0; k < count; k++) {
            for (let side = 0; side < 2; side++) {
                let t, u;
                if (k <= along) { t = -rear + (front + rear) * k / along; u = side ? r : -r; }
                else { const j = k - along; u = -r + 2 * r * j / across; t = side ? front : -rear; }
                const px = cx + hx * t - hz * u, pz = cz + hz * t + hx * u;
                if (nbrs && ((px < 0 && nbrs.west) || (px >= mw && nbrs.east) || (pz < 0 && nbrs.north) || (pz >= mh && nbrs.south))) continue;
                if (R.groundHeightAt(data, px, pz, keel) > top) n++;
            }
        }
        if (whole) {
            for (let k = 1; k < along; k++) {
                const t = -rear + (front + rear) * k / along;
                for (let j = 1; j < across; j++) {
                    const u = -r + 2 * r * j / across;
                    const px = cx + hx * t - hz * u, pz = cz + hz * t + hx * u;
                    if (nbrs && ((px < 0 && nbrs.west) || (px >= mw && nbrs.east) || (pz < 0 && nbrs.north) || (pz >= mh && nbrs.south))) continue;
                    if (R.groundHeightAt(data, px, pz, keel) > top) n++;
                }
            }
        }
        n += modelsInside(R, data, cx, cz, hx, hz, front, rear, r, keel);
        A.data = data; A.whole = whole; A.x = cx; A.z = cz; A.hx = hx; A.hz = hz; A.keel = keel; A.length = BODY.length; A.width = BODY.width;
        A.n = n; A.at = tickNo;
        return n;
    }
    /**
     * How much of the same rectangle lies on solid models' bodies, with its keel at `keel`, in tiles of area: a
     * placed tree, rock or statue and an event that stands as a model are in a craft's way as a building is (the
     * Shuttle came down into the trunk of a tree in North Haven: the owner, 2026-12-04). A model counts from a
     * step over the keel (as the ground does) up to its top, so a craft flies over one it clears and hovers over
     * small things; its base counts against the craft's own top. The whole rectangle against each tile's square,
     * exactly (no points to slip between), for the few models near (`modelsNear`). Added to the points in the
     * ground, so the one rule holds: a move that puts no more of it inside than is now is never refused, and a
     * craft that is in a tree (an old save, an event's doing) flies out. The area, not a count of tiles: a
     * rectangle wholly inside a wide body lies on three columns of tiles or four as it moves, and on the same
     * area throughout.
     */
    function modelsInside(R, data, cx, cz, hx, hz, front, rear, r, keel) {
        const map = root.$gameMap, M = MODELS;
        if (!map || !map._events) return 0;
        const half = (front + rear) / 2, off = (front - rear) / 2, mx = cx + hx * off, mz = cz + hz * off;
        const reach = half + r + (off < 0 ? -off : off);
        const gx = cx - M.x, gz = cz - M.z;
        let stale = !(tickNo - M.at < MODELS_KEEP) || M.data !== data || M.events !== map._events || M.own !== bodyEvent || reach > M.reach
            || gx > MODELS_MARGIN || gx < -MODELS_MARGIN || gz > MODELS_MARGIN || gz < -MODELS_MARGIN;
        const ax = hx < 0 ? -hx : hx, az = hz < 0 ? -hz : hz;
        // Half the rectangle's own box along the map's axes, and half a tile's square along the rectangle's.
        const ex = ax * half + az * r, ez = az * half + ax * r, tile = (ax + az) / 2, top = keel + S_skim, head = keel + SHAPE.height;
        const Q = M_rect;
        Q[0] = mx + hx * half - hz * r; Q[1] = mz + hz * half + hx * r; Q[2] = mx + hx * half + hz * r; Q[3] = mz + hz * half - hx * r;
        Q[4] = mx - hx * half + hz * r; Q[5] = mz - hz * half - hx * r; Q[6] = mx - hx * half - hz * r; Q[7] = mz - hz * half + hx * r;
        let n = 0;
        for (let pass = 0; pass < 2; pass++) {
            if (stale) modelsNear(R, data, map, cx, cz, reach);
            stale = false; n = 0;
            const B = M_box;
            for (let k = 0; k < M.n; k++) {
                const o = k * M_STRIDE, e = M_event[k];
                // One of them has moved, changed page or gone since they were listed: listed again, once.
                if (e._x !== B[o + 6] || e._y !== B[o + 7] || e._erased || e._through || e._pageIndex !== B[o + 8]) { stale = true; break; }
                if (!(B[o + 5] > top && B[o + 4] < head)) continue;
                const x0 = B[o], z0 = B[o + 1], w = B[o + 2], h = B[o + 3];
                // Its tiles under the rectangle's own box, and of those the ones the rectangle itself is on.
                let i0 = Math.floor(mx - ex - x0), i1 = Math.floor(mx + ex - x0), j0 = Math.floor(mz - ez - z0), j1 = Math.floor(mz + ez - z0);
                if (i0 < 0) i0 = 0;
                if (j0 < 0) j0 = 0;
                if (i1 > w - 1) i1 = w - 1;
                if (j1 > h - 1) j1 = h - 1;
                const cells = M_cells[k];
                for (let j = j0; j <= j1; j++) {
                    for (let i = i0; i <= i1; i++) {
                        if (cells !== null && cells[j * w + i] !== 1) continue;
                        const dx = x0 + i + 0.5 - mx, dz = z0 + j + 0.5 - mz;
                        const t = dx * hx + dz * hz, u = dz * hx - dx * hz;
                        // Apart (touching is not inside: a craft set down beside a trunk is not in it); the
                        // tile wholly under the rectangle; else the part of it that is.
                        if (!(dx < ex + 0.5 && -dx < ex + 0.5 && dz < ez + 0.5 && -dz < ez + 0.5
                            && t < half + tile && -t < half + tile && u < r + tile && -u < r + tile)) continue;
                        if (t <= half - tile && -t <= half - tile && u <= r - tile && -u <= r - tile) n += 1;
                        else n += tileShare(x0 + i, z0 + j);
                    }
                }
            }
            // (To a thousandth of a tile: the same place asked twice is the same answer to the last digit.)
            if (!stale) return Math.round(n * 1024) / 1024;
        }
        return 0;
    }
    /** The area of tile (x, z)'s square under the rectangle of `M_rect`: the rectangle cut to the square's four sides. */
    function tileShare(x, z) {
        let n = cutRing(M_rect, 4, M_ringA, 0, x, 1);
        n = cutRing(M_ringA, n, M_ringB, 0, x + 1, -1);
        n = cutRing(M_ringB, n, M_ringA, 1, z, 1);
        n = cutRing(M_ringA, n, M_ringB, 1, z + 1, -1);
        let twice = 0;
        for (let i = 0; i < n; i++) {
            const j = i + 1 === n ? 0 : i + 1;
            twice += M_ringB[i * 2] * M_ringB[j * 2 + 1] - M_ringB[j * 2] * M_ringB[i * 2 + 1];
        }
        return (twice < 0 ? -twice : twice) / 2;
    }
    /** The ring of `count` corners in `from` cut to one side of a line (x, or z with `axis` 1, at `bound`; `sign` 1 keeps what is past it), into `to`: how many corners are left. */
    function cutRing(from, count, to, axis, bound, sign) {
        let m = 0;
        for (let i = 0; i < count; i++) {
            const j = i + 1 === count ? 0 : i + 1;
            const px = from[i * 2], pz = from[i * 2 + 1], qx = from[j * 2], qz = from[j * 2 + 1];
            const a = sign * ((axis ? pz : px) - bound), b = sign * ((axis ? qz : qx) - bound);
            if (a >= 0) { to[m * 2] = px; to[m * 2 + 1] = pz; m++; }
            if ((a > 0 && b < 0) || (a < 0 && b > 0)) {
                const k = a / (a - b);
                to[m * 2] = px + (qx - px) * k; to[m * 2 + 1] = pz + (qz - pz) * k; m++;
            }
        }
        return m;
    }
    /** Two numbers of a question about the body that are the same one (a heading made unit again differs in its last digits). */
    function same(a, b) {
        const gap = a - b;
        return gap < 1e-9 && gap > -1e-9;
    }
    /**
     * The underside of the lowest thing built over a flying body whose keel is at `alt`: over each cell under its
     * rectangle (its points as `bodyInside` lays them, the inside too), what the physics answers a jump that asks
     * for headroom (`ceilingAbove`). Infinity under the sky. Kept while it hangs under the same thing.
     */
    function bodyRoof(P, data, cx, cz, hx, hz, alt) {
        const K = ROOF;
        if (K.data === data && tickNo - K.at < BODY_KEEP && K.length === BODY.length && K.width === BODY.width && alt >= K.from && alt < K.roof - 1e-4
            && same(K.x, cx) && same(K.z, cz) && same(K.hx, hx) && same(K.hz, hz)) return K.roof;
        const front = BODY.length > 0 ? BODY.length : SHAPE.front + SHAPE.radius, rear = BODY.length > 0 ? BODY.length : SHAPE.rear + SHAPE.radius;
        const r = BODY.width > 0 ? BODY.width : SHAPE.radius, w = data.width, h = data.height;
        const along = Math.max(1, Math.ceil((front + rear) / BODY_GAP)), across = Math.max(1, Math.ceil(2 * r / BODY_GAP));
        let roof = Infinity, lastX = -1, lastZ = -1;
        for (let k = 0; k <= along; k++) {
            const t = -rear + (front + rear) * k / along;
            for (let j = 0; j <= across; j++) {
                const u = -r + 2 * r * j / across;
                const x = Math.floor(cx + hx * t - hz * u), z = Math.floor(cz + hz * t + hx * u);
                if ((x === lastX && z === lastZ) || x < 0 || z < 0 || x >= w || z >= h) continue;
                lastX = x; lastZ = z;
                const under = P.ceilingAbove(data, x, z, alt);
                if (under < roof) roof = under;
            }
        }
        K.data = data; K.x = cx; K.z = cz; K.hx = hx; K.hz = hz; K.from = alt; K.roof = roof; K.length = BODY.length; K.width = BODY.width; K.at = tickNo;
        return roof;
    }
    /**
     * Whether a flying craft, its middle over tile (x, y) at world (cx, cz) heading (hx, hz) with its keel at
     * `alt`, may come down onto the ground under its middle (`ground`): one rule for a press to get off and for
     * a craft flown down by hand. A craft lands where its whole body can rest: no more of it inside what stands
     * there than is now. The airship kind is RPG Maker's airship in a body of its own and keeps RPG Maker's
     * rule: the tiles whose own flag lets an airship land.
     */
    function mayLand(R, data, map, type, x, y, cx, cz, hx, hz, ground, alt) {
        if (type.kind === "airship") return typeof map.isAirshipLandOk !== "function" || map.isAirshipLandOk(x, y);
        if (!R.groundHeightAt) return true;
        const now = bodyInside(R, data, cx, cz, hx, hz, alt, true);
        return bodyInside(R, data, cx, cz, hx, hz, ground, true) <= now;
    }
    /** A landing refused: a kept press to get off is let go, and the player is told once (`Drive.noLanding`, read by the world's file). */
    function noLanding(d) {
        if (d.leave && d.leave !== "transfer") d.leave = "";
        Drive.noLanding = 1;
    }
    /** The most a flying body's outline points are apart, in tiles: less than the narrowest thing it should not pass through. */
    const BODY_GAP = 0.9;
    function bodyOf(R, event) {
        bodyEvent = event;
        if (event._rrBodyL === undefined) {
            event._rrBodyL = event._rrBodyW = 0;
            let spec = null, shape = null, arrived = false;
            try {
                spec = R.characterModelSpec ? R.characterModelSpec(event) : null;
                const entry = spec && R._glbCache && R.collisionKeysFor ? R._glbCache[R.collisionKeysFor(spec).model] : null;
                arrived = !!(entry && entry.template);
                // The mesh's own outline where it has one, else its box (`collision: "box"`): the rectangle unturned.
                shape = arrived && R.eventModelFootprint ? R.eventModelFootprint(event, spec, 0) : null;
            } catch (error) { shape = null; }
            if (shape && shape.rawX > 0 && shape.rawZ > 0) {
                const pad = R.COLLISION_BODY_RADIUS > 0 ? R.COLLISION_BODY_RADIUS : 0;
                const a = Math.max(0.3, shape.rawX - pad), b = Math.max(0.3, shape.rawZ - pad);
                // Its length is along its model's front, as boarding and its drawn length take it (the mark on
                // the model, or the model file's own): a craft wider than long met things a quarter turn round.
                // With no front marked, its longer side.
                const mark = spec && spec.faces ? spec.faces.front : null;
                const fx = mark && finite(mark[0]) ? Math.abs(mark[0]) : 0, fz = mark && finite(mark[2]) ? Math.abs(mark[2]) : 0;
                const lengthways = fx > 1e-6 || fz > 1e-6 ? fx > fz : a > b;
                event._rrBodyL = lengthways ? a : b; event._rrBodyW = lengthways ? b : a;
            } else if (spec && !arrived) event._rrBodyL = undefined; // its model has not arrived: asked again next tick
        }
        BODY.length = event._rrBodyL > 0 ? event._rrBodyL : 0;
        BODY.width = event._rrBodyW > 0 ? event._rrBodyW : 0;
    }

    /** How many of those points are in something that stands on the map, or under its ground, with its middle at (cx, cy, cz). */
    function hullMet(R, data, d, cx, cy, cz) {
        const F = R.SolidField, L = HALF.length > 0 ? HALF.length * 0.94 : 3, W = HALF.width > 0 ? HALF.width * 0.94 : 2, H = HALF.height > 0 ? HALF.height * 0.8 : 1;
        const rx = d.fy * d.uz - d.fz * d.uy, ry = d.fz * d.ux - d.fx * d.uz, rz = d.fx * d.uy - d.fy * d.ux;
        const nbrs = R.neighborsOf ? R.neighborsOf(data) : null, mw = data.width, mh = data.height;
        let n = 0;
        for (let i = 0; i < HULL.length; i += 3) {
            const a = HULL[i] * L, b = HULL[i + 1] * W, c = HULL[i + 2] * H;
            const x = cx + d.fx * a + rx * b + d.ux * c, y = cy + d.fy * a + ry * b + d.uy * c, z = cz + d.fz * a + rz * b + d.uz * c;
            if (nbrs && ((x < 0 && nbrs.west) || (x >= mw && nbrs.east) || (z < 0 && nbrs.north) || (z >= mh && nbrs.south))) continue;
            if (F.inside(x, y, z) || (R.elevationAt(data, Math.floor(x), Math.floor(z)) + R.terrainHeightAt(data, x, z)) > y + 0.25) n++;
        }
        return n;
    }
    function flightTick(player, event, d, type, R, data, V, sceneActive) {
        const map = root.$gameMap, last = Drive.last, F = feel(), FLY = Drive.FLY, fl = flightOf(type);
        if (d.leave === "transfer") { d.v = 0; return; }
        const handling = type.handling || DEFAULT_TYPE.handling, top = handling.speed > 0 ? handling.speed : 20;
        const ground0 = R.groundHeightAt ? R.groundHeightAt(data, player._realX + 0.5, player._realY + 0.5, d.alt) : 0;
        // A move route's tile steps, and the first tick of a flight, start from the attitude and height as they are.
        if (d.grid) { d.fh = Math.max(0, d.alt - ground0); surfaceTick(player, event, d, type, R, data, V, sceneActive, true); return; }
        shapeFor(event, type);
        bodyOf(R, event);
        if (!d.fly) {
            attitudeAxes(d); squareAxes(d); d.fly = 1;
            if (!finite(d.alt)) d.alt = ground0;
            d.thr = Math.min(1, Math.max(0, Math.abs(d.v) / top)); d.v = Math.abs(d.v);
            mouseYaw = NaN; mousePitch = NaN; AIM.x = 0; AIM.y = 0; d.wp = 0; d.wy = 0; d.wr = 0; d.rollHold = 0; SPIN.dir = 0;
        }
        USED.gas = USED.brake = USED.steer = 0; USED.jump = false; USED.analog = false;
        // Its attitude as the tick finds it, and how much of its body is inside what is built: a turn or a move that
        // takes more of it in is refused (below); one that takes as much or less, to get out, never is.
        const f0x = d.fx, f0y = d.fy, f0z = d.fz, u0x = d.ux, u0y = d.uy, u0z = d.uz;
        const h0n = Math.hypot(d.fx, d.fz), h0x = h0n > 1e-6 ? d.fx / h0n : Math.sin(d.yaw), h0z = h0n > 1e-6 ? d.fz / h0n : -Math.cos(d.yaw);
        const controls = !!sceneActive && player.canMove();
        let pitchIn = 0, rollIn = 0, thrIn = 0, yawIn = 0, riseIn = 0, aimYaw = 0, aimPitch = 0;
        // A map set in space (`reactor3d.space`): no gravity, no ground to meet, no ceiling.
        const space = !!(data && data.reactor3d && data.reactor3d.space);
        // No ground to meet (`reactor3d.noGround`: a sky map between a landscape and space; space has none either):
        // nothing to land on, no ceiling, nobody gets off. Gravity is space's alone to take away.
        const groundless = space || !!(data && data.reactor3d && data.reactor3d.noGround);
        // Fixed wings: carried by their speed where there is air (in space it flies as any craft).
        const wing = fl.wing && !space;
        // The mouse moves the aim cursor (Drive.aim): the look's turn since the last tick, with the player's own
        // sensitivity and invert in it. Its pitch is put back mid-way each tick, so its range never stops the mouse.
        const look = R.Camera && R.Camera.look;
        if (look) {
            if (finite(mouseYaw) && finite(look.yaw)) aimYaw = ((look.yaw - mouseYaw) % 360 + 540) % 360 - 180;
            if (finite(mousePitch) && finite(look.pitch)) aimPitch = look.pitch - mousePitch;
            look.pitch = Drive.MOUSE_PITCH_MID; mousePitch = Drive.MOUSE_PITCH_MID; mouseYaw = finite(look.yaw) ? look.yaw : NaN;
        }
        if (controls) {
            const k = flightInput(fl, !!d.air, d.v);
            AIM.x += k.aimX * FLY.keyAim * DT; AIM.y += k.aimY * FLY.keyAim * DT;
            if (d.leave && k.thr > 0 && !wasGas) d.leave = "";
            wasGas = k.thr > 0;
            if (!d.leave) { pitchIn = k.pitch; rollIn = k.roll; thrIn = k.thr; yawIn = k.yaw; riseIn = k.rise; }
            last.controls = 1;
        }
        if (wing) {
            // Jump and Ctrl lift and drop its nose: it does not rise or sink level. Nobody gets off in the air.
            pitchIn += riseIn; riseIn = 0;
            if (d.air && d.leave) noLanding(d);
        }
        if (!controls || d.leave) { aimYaw = 0; aimPitch = 0; }
        // The player is away from the controls, with no press to get off kept (a message, an event running, a
        // cutscene): it is held straight and level, below.
        const away = !controls && !d.leave;
        // In space there is no ground to set it down on: nobody gets off there.
        if (groundless && d.leave === "ok") d.leave = "";
        if (!d.leave) landAsked = false;
        // The cursor: within a circle, where the mouse left it (the further out, the faster the turn, as in Freelancer).
        const span = FLY.aimSpan > 0 ? FLY.aimSpan : 22;
        AIM.x += aimYaw / span; AIM.y += aimPitch / span;
        const out = Math.hypot(AIM.x, AIM.y);
        if (out > 1) { AIM.x /= out; AIM.y /= out; }
        if (d.leave) { AIM.x = 0; AIM.y = 0; }
        // Held: the cursor eases back to its middle, so the craft is not swung round when the controls come back.
        else if (away) {
            AIM.x *= FLY.aimEase; AIM.y *= FLY.aimEase;
            if (AIM.x < 1e-4 && AIM.x > -1e-4) AIM.x = 0;
            if (AIM.y < 1e-4 && AIM.y > -1e-4) AIM.y = 0;
        }
        // Getting off: the throttle closes, it slows to a hover and comes down where the ground lets it land.
        if (!controls || d.leave) thrIn = d.leave ? -1 : 0;
        d.thr += thrIn * DT / FLY.throttleTime;
        // Held: the throttle eases to its idle. (It stayed where it was: the craft flew on at speed through a
        // whole dialogue, into a wall or over the map's border. Slow, it hovers, and a hover keeps its height.)
        // (Fixed wings in the air: to the throttle that keeps them flying.)
        const idle = wing && d.air ? Math.min(1, fl.stall * FLY.wingHold / top) : FLY.idle;
        if (away && d.thr > idle) { d.thr -= DT / FLY.throttleTime; if (d.thr < idle) d.thr = idle; }
        else if (away && wing && d.thr < idle) { d.thr += DT / FLY.throttleTime; if (d.thr > idle) d.thr = idle; }
        d.thr = d.thr < 0 ? 0 : d.thr > 1 ? 1 : d.thr;
        USED.gas = thrIn > 0 ? 1 : 0; USED.brake = thrIn < 0 ? 1 : 0; USED.steer = rollIn;

        // How much of it flies (1) and how much hovers (0), by its speed.
        // (Fixed wings do not hover: they fly in the air, and off the ground once fast enough with the nose pulled up.)
        // (Flown by the keys, the cursor only aims.)
        const aimX = fl.keys ? 0 : aimShape(AIM.x), aimY = fl.keys ? 0 : aimShape(AIM.y);
        const flying = wing && (!!d.air || (d.v >= fl.takeoff && pitchIn - aimY > 0.05));
        const from = wing ? 1 : FLY.hoverBelow * top, to = FLY.flyFrom * top;
        const t0 = wing ? (flying ? 1 : 0) : (d.v - from) / (to - from), t = t0 <= 0 ? 0 : t0 >= 1 ? 1 : t0, s = t * t * (3 - 2 * t), h = 1 - s;
        // How much of it its wings carry (the square of its speed over its stall speed), and how well it answers.
        const lift = wing && fl.stall > 0 ? Math.min(1, d.v * d.v / (fl.stall * fl.stall)) : 1, stalled = wing && !!d.air && lift < 1;
        const grip = wing ? Math.max(0.15, Math.min(1, d.v / fl.stall - 0.35)) : 1;

        // The speed: toward the throttle's, faster in a dive and slower in a climb while it flies (not in space).
        // Held closed with the throttle shut, hovering, it backs away where its type has a reverse.
        const accel = top / (handling.toTopSpeed > 0 ? handling.toTopSpeed : 3), brake = top / (handling.brake > 0 ? handling.brake : 1.5);
        const reverse = handling.reverse > 0 ? handling.reverse : 0;
        const backing = thrIn < 0 && d.thr === 0 && d.v <= from && reverse > 0 && !d.leave && !(wing && d.air);
        const want = backing ? -reverse : d.thr * top, gap = want - d.v;
        // (Fixed wings glide with the throttle closed; held closed, the wheels or the air brakes slow them.)
        const slowing = !wing ? brake : thrIn < 0 && d.thr === 0 ? brake * (d.air ? 0.5 * lift : 1) : top / (handling.coast > 0 ? handling.coast : 14);
        d.v += gap > 0 ? Math.min(gap, accel * DT) : Math.max(gap, -slowing * DT);
        if (!space) d.v -= (wing ? FLY.wingPull : FLY.gravity) * d.fy * s * DT;
        // A hard turn costs them speed.
        if (wing && d.air) d.v -= d.v * FLY.wingBleed * (Math.abs(d.wp) + Math.abs(d.wy)) * DT;
        // Falling nose down it picks its speed up again.
        if (stalled && d.fy < 0) d.v += -d.fy * d.sink * FLY.wingDive * DT;
        if (wing && d.v < 0 && !backing) d.v = 0;
        d.v = d.v < -reverse ? -reverse : d.v > top * 1.6 ? top * 1.6 : d.v;

        // The attitude. Each turn's rate eases toward what is asked of it (`wp`, `wy`, `wr`, radians a second), so it
        // starts and stops smoothly. Steering (the cursor, the right stick) turns it about its own top and pitches it
        // about its own right; A and D (the left stick across) roll it. Let go of the roll and it comes back level,
        // banked into the turn it is making. Hovering, it turns where it hangs and keeps level.
        let yawCmd = aimX + yawIn, pitchCmd = -aimY + pitchIn;
        // Held: nothing turns it (it kept turning toward where the cursor was left), and its nose comes to the
        // horizon, at the full rate from as far off it as a landing allows (upside down, the other way round).
        if (away) {
            const tip = Math.asin(d.fy > 1 ? 1 : d.fy < -1 ? -1 : d.fy) / (FLY.land * DEG);
            yawCmd = 0; pitchCmd = d.uy < 0 ? tip : -tip;
        }
        yawCmd = yawCmd > 1 ? 1 : yawCmd < -1 ? -1 : yawCmd; pitchCmd = pitchCmd > 1 ? 1 : pitchCmd < -1 ? -1 : pitchCmd;
        // Stalled, the nose drops whatever is asked of it, down to a dive that gives it its speed back.
        if (stalled) pitchCmd *= lift;
        // (On its wheels it steers by rolling: standing still it does not turn.)
        const spin = (wing ? handling.turnRate * Math.max(-1, Math.min(1, d.v / 6))
            : handling.turnInPlace > 0 ? handling.turnInPlace : handling.turnRate > 0 ? handling.turnRate : 60) * DEG;
        const turn = fl.pitchRate * DEG * grip, ease = 1 - Math.exp(-DT / (fl.keys ? FLY.keyTime : FLY.rateTime));
        d.wy += (yawCmd * (turn * s + spin * h) + (h > 0 ? rollIn * spin * h : 0) - d.wy) * ease;
        d.wp += (pitchCmd * turn * s - (stalled && d.fy > -0.75 ? (d.uy < 0 ? -1 : 1) * FLY.wingDrop * DEG * Math.min(1, (1 - lift) * 1.6) : 0) - d.wp) * ease;
        d.wr += (rollIn * fl.rollRate * DEG * s * grip - d.wr) * ease;
        if (!controls || d.leave) { d.wy *= 1 - ease; d.wp *= 1 - ease; }
        // A barrel roll: rolled right round while it pulls steadily, so its way winds once about the line it flew.
        let rolling = false;
        if (SPIN.dir) {
            if (!d.air || !controls || d.leave || stalled || s < 0.9) SPIN.dir = 0;
            else {
                rolling = true;
                const step = Math.min(DT, SPIN.left);
                d.wr = SPIN.dir * 2 * Math.PI / FLY.rollTime * step / DT; d.wp = FLY.rollPull * DEG * step / DT; d.wy = 0;
                SPIN.left -= DT;
                if (SPIN.left <= 1e-6) SPIN.dir = 0;
            }
        }
        let rx = d.fy * d.uz - d.fz * d.uy, ry = d.fz * d.ux - d.fx * d.uz, rz = d.fx * d.uy - d.fy * d.ux;
        turnAxes(d, rx, ry, rz, d.wp * DT);
        // Steered about the vertical, the nose keeps to the horizon however it banks (as Freelancer's ships turn);
        // pointing near straight up or down, about its own top.
        if (d.fy < 0.85 && d.fy > -0.85) turnAxes(d, 0, d.uy < 0 ? -1 : 1, 0, -d.wy * DT);
        else turnAxes(d, d.ux, d.uy, d.uz, -d.wy * DT);
        turnAxes(d, d.fx, d.fy, d.fz, d.wr * DT);
        // Come back level, banked into the turn, while nothing rolls it (a moment after A or D are let go).
        if (rolling) { d.rollHold = 0.05; if (!SPIN.dir) { d.wr = 0; d.wp = 0; } }
        else if (rollIn !== 0) d.rollHold = fl.keys ? FLY.keyHold : FLY.rollHold; else if (d.rollHold > 0) d.rollHold -= DT;
        if (s > 0 && rollIn === 0 && !(d.rollHold > 0) && (d.fy < 0.95 && d.fy > -0.95)) {
            // Level: the world's up square to the nose. The bank: from it to the top, about the nose (right wing down +).
            let lx = -d.fx * d.fy, ly = 1 - d.fy * d.fy, lz = -d.fz * d.fy;
            const ln = Math.hypot(lx, ly, lz) || 1; lx /= ln; ly /= ln; lz /= ln;
            const cx = ly * d.uz - lz * d.uy, cy = lz * d.ux - lx * d.uz, cz = lx * d.uy - ly * d.ux;
            const bank = Math.atan2(cx * d.fx + cy * d.fy + cz * d.fz, lx * d.ux + ly * d.uy + lz * d.uz);
            const want = (wing ? FLY.wingBank : FLY.bankMax) * DEG * (turn > 0 ? d.wy / turn : 0);
            // (Less the harder it is pitched: a loop held goes over the top upside down, and rolls upright when let go.)
            // (A key held is all the pull there is: the loop goes straight over.)
            const pull = (pitchCmd < 0 ? -pitchCmd : pitchCmd) / (fl.keys && FLY.keyPitch > 0 ? FLY.keyPitch : 1);
            let fix = (want - bank) * (1 - Math.exp(-FLY.levelRate * DT)) * s * (pull >= 1 ? 0 : 1 - pull);
            const most = fl.rollRate * DEG * DT;
            fix = fix > most ? most : fix < -most ? -most : fix;
            turnAxes(d, d.fx, d.fy, d.fz, fix);
        }
        // Hovering: it comes level, banked a little into the turn it makes.
        if (h > 0) {
            const k = (1 - Math.exp(-(wing ? FLY.wingLevel : FLY.level) * DT)) * h;
            let hx = d.fx, hz = d.fz;
            const hn = Math.hypot(hx, hz);
            if (hn > 1e-6) { hx /= hn; hz /= hn; } else { hx = Math.sin(d.yaw); hz = -Math.cos(d.yaw); }
            const tip = wing ? 0 : FLY.bank * (spin > 0 ? d.wy / spin : 0), lx = -hz * tip, lz = hx * tip;
            d.fx += (hx - d.fx) * k; d.fy += (0 - d.fy) * k; d.fz += (hz - d.fz) * k;
            d.ux += (lx - d.ux) * k; d.uy += (1 - d.uy) * k; d.uz += (lz - d.uz) * k;
        }
        squareAxes(d);

        // Where it goes: along the nose while it flies; level along its heading and up or down while it hovers.
        let hx = d.fx, hz = d.fz;
        const hn = Math.hypot(hx, hz);
        if (hn > 1e-6) { hx /= hn; hz /= hn; } else { hx = Math.sin(d.yaw); hz = -Math.cos(d.yaw); }
        // Jump rises and Ctrl comes down, hovering or flying.
        let climb = riseIn * fl.climb;
        const ceilingAt = ground0 + fl.ceiling;
        let leaving = !!d.leave && d.v < ReactorVehicles.SLOW;
        const cx0 = player._realX + 0.5, cz0 = player._realY + 0.5;
        // Getting off, once it is slow: it comes down where it may land (`mayLand`), asked once for the press; where
        // it may not, the press is let go and the player is told (it hung there in silence until the press ran out).
        if (leaving && d.air > 0 && !landAsked) {
            landAsked = true;
            if (!mayLand(R, data, map, type, player._x, player._y, cx0, cz0, hx, hz, ground0, d.alt)) { noLanding(d); leaving = false; }
        }
        if (leaving && !wing) climb = -fl.climb;
        // Flown down by hand, the airship kind hangs just over a tile it may not land on, as its press to get off
        // is refused there. (Any craft's body is asked of where it comes down, with every move, below.)
        let refusedDown = false;
        if (!leaving && climb < 0 && type.kind === "airship" && d.air > 0 && d.alt <= ground0 + FLY.landOver
            && !mayLand(R, data, map, type, player._x, player._y, cx0, cz0, hx, hz, ground0, d.alt)) { climb = 0; refusedDown = true; }
        const vx = (d.fx * s + hx * h) * d.v, vz = (d.fz * s + hz * h) * d.v;
        let vy = d.fy * s * d.v + climb;
        // What its wings do not carry falls, faster and faster; fast enough again, they catch it.
        if (wing) {
            if (!d.air) d.sink = 0;
            else if (stalled) d.sink = Math.min(FLY.wingFall, d.sink + FLY.wingGravity * (1 - lift) * DT);
            else d.sink *= Math.exp(-3 * DT);
            vy -= d.sink;
            const near = d.air && d.v < fl.stall * FLY.wingWarn;
            d.warn = stalled ? 2 : near ? 1 : 0;
            if (d.warn && sceneActive && tickNo % FLY.wingBeep === 0 && F && typeof F.sound === "function") F.sound("stall", type);
        }
        if (!groundless && d.alt >= ceilingAt && vy > 0) vy = 0;
        // On the ground it rests there until it climbs or flies (in space there is none).
        const resting = !groundless && !d.air && vy <= 0 && (wing ? !flying : d.v < from);

        let x = player._realX, y = player._realY, alt = d.alt;
        const go = Math.hypot(vx, vz) * DT, parts = Math.max(1, Math.ceil(go / 0.2));
        const sx = vx * DT / parts, sy = vz * DT / parts, sa = resting ? 0 : vy * DT / parts;
        // (No walk-through in the air: Ctrl, the playtest's key for it, is the key that brings a craft down.)
        const debug = false;
        // How much of its body is inside what is built, where the tick finds it: its outline, and coming down the
        // inside of it too. Asked only where the ground is, and kept from the last tick while nothing changed.
        const whole = sa < 0, bodied = !debug && !groundless && !!R.groundHeightAt;
        // (An airplane in the air is asked by its whole hull against what is seen to stand there, where that is known.)
        // (One that hovers keeps its own rule beside it, which knows where it may come down.)
        const seen = bodied && !!d.air && !!R.SolidField && R.SolidField.data === data && R.SolidField.w > 0, hulled = seen && wing;
        if (seen) halfOf(R, event, type);
        const mid = seen && HALF.height > 0 ? HALF.height : 1;
        const inside0 = hulled ? hullMet(R, data, d, cx0, d.alt + mid, cz0) : bodied ? bodyInside(R, data, cx0, cz0, h0x, h0z, d.alt, whole) : 0, met0 = seen && !wing ? hullMet(R, data, d, cx0, d.alt + mid, cz0) : 0;
        const P = physics(), roofed = bodied && sa > 0 && !!P && !!P.ceilingAbove;
        const maxX = map.isLoopHorizontal() ? Infinity : map.width() - 1, maxY = map.isLoopVertical() ? Infinity : map.height() - 1;
        let ground = ground0, hit = 0, held = 0, walled = false, struck = false;
        const flew = wing && !!d.air;
        // A side whose neighboring map stands built past it (Reactor3D.Neighbors) is open: it flies on over the border
        // and crosses into that map as its middle does. Any other side holds it at the map's edge.
        const N = R.Neighbors, open = N && typeof N.stands === "function";
        const west = open && N.stands("west"), east = open && N.stands("east"), north = open && N.stands("north"), south = open && N.stands("south");
        for (let i = 0; i < parts; i++) {
            let nx = map.roundX(x + sx), ny = map.roundY(y + sy), na = alt + sa;
            if (maxX !== Infinity && ((nx < 0 && !west) || (nx > maxX && !east))) { held = nx < 0 ? 4 : 6; nx = nx < 0 ? 0 : maxX; }
            if (maxY !== Infinity && ((ny < 0 && !north) || (ny > maxY && !south))) { held = ny < 0 ? 8 : 2; ny = ny < 0 ? 0 : maxY; }
            const g = groundless ? -Infinity : R.groundHeightAt ? R.groundHeightAt(data, nx + 0.5, ny + 0.5, Math.max(na, alt)) : 0;
            if (!debug && g > alt + S_skim && g > na) {
                // Something stands higher than it flies (a wall, a cliff, a tower): it stops against it.
                hit = Math.abs(d.v); struck = true; break;
            }
            // Its body, not only its middle: nose, tail and sides against a house, a fountain, a tower.
            if (hulled ? hullMet(R, data, d, nx + 0.5, Math.max(na, g) + mid, ny + 0.5) > inside0 && !(na - g < 1.2 && d.uy > 0.85 && d.fy > -0.25 && d.fy < 0.35 && !R.SolidField.inside(nx + 0.5 + d.fx * HALF.length, na + mid, ny + 0.5 + d.fz * HALF.length))
                : bodied && (bodyInside(R, data, nx + 0.5, ny + 0.5, hx, hz, Math.max(na, g), whole) > inside0 || (seen && hullMet(R, data, d, nx + 0.5, Math.max(na, g) + mid, ny + 0.5) > met0))) {
                walled = true; struck = true; hit = Math.max(hit, Math.abs(d.v)); break;
            }
            // Rising under something built (a bridge, a roof): its top stops at the underside, and it flies on level.
            if (roofed && na + SHAPE.height > bodyRoof(P, data, nx + 0.5, ny + 0.5, hx, hz, alt)) na = alt;
            // On its wheels it follows the ground down a slope; over a drop it is in the air.
            if (wing && resting && na > g && na - g < 0.4) na = g;
            if (na < g) {
                // It meets the ground: set down where it comes in level and slow enough, a crash where not.
                // (Over a quarter turn of pitch, banked past about 30 degrees or upside down, or diving in fast.)
                const pitchDeg = Math.asin(d.fy > 1 ? 1 : d.fy < -1 ? -1 : d.fy) / DEG;
                if (Math.abs(pitchDeg) > FLY.land || d.uy < 0.85 || (wing ? !!d.air && (pitchDeg < -FLY.wingNose || -vy > FLY.wingTouch)
                    : d.v > FLY.crash && d.fy < -0.15)) hit = Math.max(hit, d.v, wing ? -vy * 1.5 : 0, FLY.crash);
                // Its wheels are down: it rolls on at its speed.
                else if (wing && d.air && d.v > FLY.crash && F && typeof F.sound === "function") F.sound("land", type);
                na = g;
            }
            x = nx; y = ny; alt = na; ground = g;
            if (hit) break;
        }
        // Turned where it stands with no move to make (hovering), its turn is still asked of its body.
        if (!walled && bodied && !hulled && x === player._realX && y === player._realY
            && (Math.abs(hx - h0x) > 1e-6 || Math.abs(hz - h0z) > 1e-6) && bodyInside(R, data, x + 0.5, y + 0.5, hx, hz, alt, whole) > inside0) walled = true;
        // Flown into a custom opening in a wall: through it (its nose the way it flies).
        if (!debug) {
            const met = Drive.throughOpening(player, d, player._realX + 0.5, player._realY + 0.5, vx, vz, SHAPE.front, d.alt, !walled && !hit);
            // Too big for it: it stops there, unhurt, as it stood before this step.
            if (met === "big") { walled = true; x = player._realX; y = player._realY; alt = d.alt; ground = Number.isFinite(player._reactorGround) ? player._reactorGround : ground; d.v = 0; }
            else if (met) { last.entered = 1; return; }
        }
        // Refused by its body: it keeps the attitude it had (a turn into a wall is not made) and stays where it was.
        if (walled) {
            d.fx = f0x; d.fy = f0y; d.fz = f0z; d.ux = u0x; d.uy = u0y; d.uz = u0z;
            d.wy = 0; d.wp = 0; d.wr = 0;
            if (x !== player._realX || y !== player._realY) { last.stopped = 1; last.refused = 7; }
            // Coming down, there is no room under it for its body: a press to get off is let go, and a descent
            // by hand is said once for each press of the key.
            if (sa < 0 && leaving) noLanding(d);
            else if (sa < 0 && riseIn < 0 && h > 0) refusedDown = true;
        }
        if (refusedDown && !downTold) { downTold = true; Drive.noLanding = 1; }
        if (!(riseIn < 0)) downTold = false;
        const tx = map.roundX(Math.round(x)), ty = map.roundY(Math.round(y));
        last.moved += Math.hypot(x - player._realX, y - player._realY);
        const outside = tx < 0 || ty < 0 || tx >= map.width() || ty >= map.height();
        // Its middle is over an open border, or it is held at the edge flying into a side with a map past it
        // (including diagonal approaches, not just dead-square): the flight goes on in that map at its altitude, speed and heading.
        const intoEdge = held === 4 ? vx < -0.01 : held === 6 ? vx > 0.01 : held === 8 ? vz < -0.01 : held === 2 ? vz > 0.01 : false;
        if ((outside || intoEdge) && !hit && typeof player.leaveByBorder === "function") {
            const side = outside ? (tx < 0 ? 4 : tx >= map.width() ? 6 : ty < 0 ? 8 : 2) : held;
            const prevX = player._x, prevY = player._y;
            player._realX = x; player._realY = y;
            if (outside) {
                player._x = tx < 0 ? 0 : tx >= map.width() ? map.width() - 1 : tx;
                player._y = ty < 0 ? 0 : ty >= map.height() ? map.height() - 1 : ty;
            }
            d.crossV = d.v; d.crossYaw = d.yaw; d.crossSteer = 0; d.crossFly = d.alt - ground; d.crossAt = updateCount();
            if (player.leaveByBorder(side, outside ? 0 : Math.ceil(SHAPE.front + SHAPE.rear + SHAPE.radius))) {
                d.travel += go; d.fh = d.alt - ground; d.fs = s; axesAttitude(d); write(player, event, d);
                if (F && typeof F.advance === "function") F.advance(d, type, USED);
                return;
            }
            player._x = prevX; player._y = prevY;
            delete d.crossV; delete d.crossYaw; delete d.crossSteer; delete d.crossFly;
            // No map there after all: held at the edge.
            if (outside) { x = x < 0 ? 0 : x > map.width() - 1 ? map.width() - 1 : x; y = y < 0 ? 0 : y > map.height() - 1 ? map.height() - 1 : y; }
        }
        player._realX = x; player._realY = y; player._x = map.roundX(Math.round(x)); player._y = map.roundY(Math.round(y));
        d.travel += go;
        // (In space the ground it stands over is its own height: what is drawn and followed reads a height over nothing.)
        if (groundless) ground = alt;
        // Over its ceiling (flown off a plateau, the ground gone from under it): it comes down to it at its climb
        // rate. (It was put there in one tick, a drop of the plateau's height.)
        else if (alt > ground + fl.ceiling) alt = Math.max(ground + fl.ceiling, alt - fl.climb * DT);
        d.alt = alt;
        // Fixed wings that meet something built, a cliff or a tower in the air are lost, however slow: held against it
        // they could neither fall nor be left (owner, 2026-12-22).
        if (flew && struck && hit < FLY.crash) hit = FLY.crash;
        if (hit && !debug) {
            last.stopped = 1; last.refused = 8;
            if (hit >= Drive.BUMP_FROM) bump(event, hit);
            // Fixed wings flown into something are hurt by it (reactor_vehicles_combat.js).
            if (wing && hit >= FLY.crash && typeof Drive.crashed === "function") Drive.crashed(event, flew && struck ? 1 : hit / top);
            d.sink = 0;
            // Struck hard, it is put level where it is and its throttle closed.
            d.v = 0; d.thr = 0;
            if (hit >= FLY.crash) { d.fy = 0; d.ux = 0; d.uy = 1; d.uz = 0; squareAxes(d); }
        }
        d.gf = d.gr = d.gm = ground; d.air = groundless || d.alt > ground + 0.02 ? 1 : 0; d.vz = 0; d.tilt = 0; d.foot = 0; d.turn = 0;
        d.fh = d.alt - ground; d.fs = s;
        if (wing) Drive.gear(event, type, d.fh, d.v, vy);
        axesAttitude(d);
        write(player, event, d);
        // Drawn turned about its middle, not its keel: a roll keeps it where it is.
        event._rrFlyLift = SHAPE.height > 0 ? SHAPE.height / 2 : 1;
        if (F && typeof F.advance === "function") F.advance(d, type, USED);
    }

    Drive.tick = function tick(sceneActive) {
        const player = typeof root.$gamePlayer !== "undefined" ? root.$gamePlayer : null;
        if (!player || !player._rrFree || player._vehicleType !== "reactor") return;
        const mount = player._rrMount, F = feel();
        const R = world(), map = typeof root.$dataMap !== "undefined" ? root.$dataMap : null, V = R ? R.Vehicles : null;
        if ((mount && !mount.drawn) || !R || !map || !V || typeof V.step !== "function") {
            if (F && typeof F.advance === "function") F.advance(player._rrDrive || null,null,null);
            return;
        }
        const event = riddenBy(player);
        if (!event) return;
        const d = stateOf(player, event), type = typeFor(event), P = physics(), last = Drive.last;
        tickNo++;
        last.entered = 0; last.slid = 0; last.stopped = 0; last.refused = 0; last.moved = 0; last.turned = 0; last.controls = 0; last.air = d.air;
        const deep = R.isMap3D && R.isMap3D(map);
        if (!deep && ReactorVehicles.scenery && ReactorVehicles.scenery(event)) { standDown(player); return; }
        if (Drive.flies(type, deep)) { flightTick(player,event,d,type,R,map,V,sceneActive); return; }
        if (!deep || type.medium !== "ground") { surfaceTick(player,event,d,type,R,map,V,sceneActive,deep); return; }
        if (!R.groundHeightAt) return;
        // Parked for a transfer: it stands until the on-foot list has run.
        if (d.leave === "transfer") { d.v = 0; if (F && typeof F.advance === "function") F.advance(d, type, null); return; }
        // Somebody else put the player somewhere (a script's `locate`): the ride goes on from there, at a standstill.
        if (seenX === seenX && !d.grid && (player._realX !== seenX || player._realY !== seenY)) Drive.seat(player);
        prime(R, map, P, player, type);
        midNew = false;
        const altWas = d.alt;
        let wx = player._realX + 0.5, wz = player._realY + 0.5;

        // A jump of RPG Maker's own (a script's): the grid has the player until it is down.
        if (player._jumpCount > 0 && !d.grid) { d.grid = 1; d.v = 0; d.steer = 0; }
        if (d.grid) {
            if (!player._moveRouteForcing && !(player._jumpCount > 0) && player._realX === player._x && player._realY === player._y) {
                // The route is over: the mover takes over from where it stands.
                d.grid = 0;
                d.yaw = Drive.yawOf(player._reactorDir8 || player._direction);
                Drive.seat(player);
            } else {
                // Tile steps: the place is the stock glide's, the heading the facing's, the ground what the axles are over.
                const went = Math.abs(player._realX - seenX) + Math.abs(player._realY - seenY);
                d.yaw = Drive.yawOf(player._reactorDir8 || player._direction);
                d.v = 0; d.steer = 0; d.roll = 0; d.squat = 0; d.slide = 0;
                if (went === went && went > 0) {
                    const hx = Math.sin(d.yaw), hz = -Math.cos(d.yaw);
                    let gF = R.groundHeightAt(map, wx + hx * SHAPE.front, wz + hz * SHAPE.front, d.alt);
                    let gR = R.groundHeightAt(map, wx - hx * SHAPE.rear, wz - hz * SHAPE.rear, d.alt);
                    const mid = R.groundHeightAt(map, wx, wz, d.alt);
                    if (gF - mid > S_step) gF = mid;
                    if (gR - mid > S_step) gR = mid;
                    rest(gF, mid, gR);
                    d.gf = restF; d.gr = restR; d.gm = mid; d.alt = restAlt; d.air = 0; d.vz = 0;
                    d.travel += went;
                }
                d.pitch = d.tilt = Math.atan2(d.gf - d.gr, SHAPE.front + SHAPE.rear);
                foot(d, type);
                write(player, event, d);
                if (F && typeof F.advance === "function") F.advance(d, type, null);
                return;
            }
        }

        // Being put back on the last dry place: the fade, then the place.
        if (d.back > 0) {
            if (d.air && S_wet) {
                // Come down in the water: it sinks to its axles while the screen fades.
                const level = R.waterSurfaceAt(map, wx, wz);
                if (level !== null) d.alt += (level - 0.5 - d.alt) * 0.2;
            }
            d.back--;
            if (d.back <= 0) { d.back = 0; putBack(player, d); }
            foot(d, type);
            write(player, event, d);
            if (F && typeof F.advance === "function") F.advance(d, type, null);
            return;
        }

        // The view turned first person: no ride there yet. It brakes and the party gets off.
        if (!d.leave && cameraMode() === "firstPerson") {
            if (typeof ReactorVehicles.getOff === "function") ReactorVehicles.getOff(); else d.leave = "ok";
        }

        // Input. With the controls off (an event, a message, a scene that is not active) the vehicle brakes.
        const controls = !!sceneActive && player.canMove();
        // The walk-through key of a playtest, read with the other keys.
        S_debug = controls && typeof player.isDebugThrough === "function" && player.isDebugThrough();
        USED.gas = 0; USED.brake = 0; USED.steer = 0; USED.jump = false; USED.analog = false;
        if (controls) {
            Drive.input(IN);
            // A press kept for getting off is let go by a new press of the throttle, or Jump.
            if (d.leave && d.leave !== "transfer" && ((IN.gas > 0 && !wasGas) || IN.jump)) d.leave = "";
            wasGas = IN.gas > 0;
            if (!d.leave) { USED.gas = IN.gas; USED.brake = IN.brake; USED.steer = IN.steer; USED.jump = IN.jump; USED.analog = IN.analog; }
            last.controls = 1;
        }
        if (!controls || d.leave) { USED.brake = d.v > 0 ? 1 : 0; d.rest = 0; }
        const key = USED.gas > 0 || USED.brake > 0;

        // The ground it is on: a slope slows or speeds it, water up to its wade slows it.
        ENV.air = d.air > 0;
        ENV.water = false;
        ENV.flooded = false;
        ENV.slope = 1;
        if (!d.air) {
            ENV.pitch = Math.atan2(d.gf - d.gr, SHAPE.front + SHAPE.rear);
            const grade = (d.gf - d.gr) / (SHAPE.front + SHAPE.rear) * (d.v < 0 ? -1 : 1);
            // (On the level it is 1 whatever the step: a type that climbs no step read level ground as a slope down.)
            ENV.slope = grade > 0 ? (grade >= S_step ? 0.75 : 1 - 0.25 * grade / S_step) : grade < 0 ? (grade <= -S_step ? 1.15 : 1 - 0.15 * grade / S_step) : 1;
            if (S_wet) {
                const level = R.waterSurfaceAt(map, wx, wz), depth = level !== null ? level - d.alt : 0;
                ENV.water = depth > 0.05;
                // Boarded where it sank, it is walked out: it runs again once the water is no deeper than it wades.
                if (d.flooded) { if (depth > S_wade) ENV.flooded = true; else d.flooded = false; }
                // Ridden in past its wade: the ride is over, where it stands.
                else if (depth > S_wade && !d.back) {
                    const speed = d.v < 0 ? -d.v / 60 : d.v / 60;
                    if (drown(type, d.alt)) {
                        if (P && P.onSplash) P.onSplash(player, speed);
                        emit("vehicleSplash", event, "depth", depth);
                        return;
                    }
                }
            }
        }

        V.step(d, USED, type, ENV, DT);

        // Jump: the map's own Jump key, on the ground.
        if (USED.jump && !d.air && S_jump > 0 && !ENV.flooded && (!P || !P.jumpAllowed || P.jumpAllowed())) {
            // Up a slope it leaves with the climb it already has, so the ground does not catch it at once.
            d.air = 1; d.vz = S_jump + (lastRise > S_jump ? S_jump : lastRise > 0 ? lastRise : 0); d.peak = d.alt; ENV.air = true;
        }

        // The turn, taken only where both axles' circles may swing to where it puts them.
        if (d.turn !== 0 && swing(R, map, player, d, wx, wz, d.yaw, d.yaw + d.turn)) {
            d.yaw = turnOf(d.yaw + d.turn);
            last.turned = 1;
            // The axles swung onto other ground. Walked round where it stands, each wheel rolls by the arc it travels.
            const swung = (d.turn < 0 ? -d.turn : d.turn) * SHAPE.front;
            if (d.go === 0) d.travel += swung;
            if (!d.air) follow(d, swingF, d.gm, swingR, swung);
        }

        // The travel: whole, then on the feelers; cut into steps no longer than STEP_MAX.
        const total = d.go < 0 ? -d.go : d.go, dir = d.go < 0 ? -1 : 1;
        const steps = total > Drive.STEP_MAX ? Math.ceil(total / Drive.STEP_MAX) : 1, ds = total / steps;
        let went = 0;
        for (let i = 0; i < steps && ds > 1e-9; i++) {
            const hx = Math.sin(d.yaw), hz = -Math.cos(d.yaw), fx = hx * dir, fz = hz * dir;
            let nx = wx + fx * ds, nz = wz + fz * ds, len = ds, took = -1;
            let code = refuse(R, map, player, d, nx, nz, fx, fz, hx, hz, dir, wx, wz);
            if (!code) {
                const met = Drive.throughOpening(player, d, wx, wz, fx, fz, (dir > 0 ? SHAPE.front : SHAPE.rear) + ds, d.alt, true);
                if (met === "big") { last.refused = 2; d.v = 0; break; }
                if (met) { last.entered = 1; return; }
            }
            if (code) {
                last.refused = code;
                // Driven into a custom opening in a wall: through it.
                if (Drive.throughOpening(player, d, wx, wz, fx, fz, dir > 0 ? SHAPE.front : SHAPE.rear, d.alt)) { last.entered = 1; return; }
                // Driven square at the border of a side with a neighboring map: the ride goes on into that map.
                if (code === 1 && typeof player.leaveByBorder === "function") {
                    const out = (fx < 0 ? -fx : fx) > (fz < 0 ? -fz : fz) ? (fx > 0 ? 6 : 4) : (fz > 0 ? 2 : 8);
                    const square = (out === 6 || out === 4 ? (fx < 0 ? -fx : fx) : (fz < 0 ? -fz : fz)) > 0.5;
                    if (square && pastSide === out && player.leaveByBorder(out, Math.ceil(SHAPE.front + SHAPE.rear + SHAPE.radius))) break;
                }
                // Walked into an event's body: its touch trigger, once per contact.
                if (code === 9 && (hitX !== touchX || hitY !== touchY)) {
                    touchX = hitX; touchY = hitY;
                    player.checkEventTriggerTouch(hitX, hitY);
                    if (root.$gameMap && root.$gameMap.isAnyEventStarting()) { d.v = 0; break; }
                }
                // The feelers: the one that passed on the last tick first, then the smaller turn first. The steepest
                // pair turns a vehicle along a wall it stands nose against; at speed they are not begun, so a wall
                // met square is a hit and not a swerve.
                const fast = (d.v < 0 ? -d.v : d.v) >= Drive.BUMP_FROM;
                for (let k = -1; k < 10; k++) {
                    const j = k < 0 ? d.slide - 1 : k;
                    if (j < 0 || j > 9 || (k >= 0 && (j === d.slide - 1 || (fast && j >= 8)))) continue;
                    const c = FEEL_COS[j], s = FEEL_SIN[j], gx = fx * c - fz * s, gz = fz * c + fx * s, l = ds * c;
                    const sx = wx + gx * l, sz = wz + gz * l;
                    if (refuse(R, map, player, d, sx, sz, gx, gz, hx, hz, dir, wx, wz)) continue;
                    took = j; nx = sx; nz = sz; len = l;
                    break;
                }
                if (took < 0) {
                    // Nothing passes: it stops.
                    const speed = d.v < 0 ? -d.v : d.v;
                    d.v = 0; d.slide = 0;
                    last.stopped = 1;
                    if (speed >= Drive.BUMP_FROM) {
                        // It sits back a fifth of a tile, where a step back is not refused.
                        const bx = wx - fx * 0.2, bz = wz - fz * 0.2;
                        if (!refuse(R, map, player, d, bx, bz, -fx, -fz, hx, hz, -dir, wx, wz)) {
                            wx = bx; wz = bz;
                            midRead = passMid; midNew = true;
                            if (!d.air) follow(d, dir > 0 ? passTrail : passLead, passMid, dir > 0 ? passLead : passTrail, 0.2);
                        }
                        if (code === 9) { struckX = touchX; struckY = touchY; }
                        bump(event, speed);
                    }
                    if (key) { if (dir > 0) stuckF++; else stuckR++; }
                    break;
                }
                // It slides: the heading eases toward the way it slid, and it loses speed by the angle.
                last.slid = 1;
                d.v *= 1 - (0.3 + 1.5 * (FEEL_SIN[took] < 0 ? -FEEL_SIN[took] : FEEL_SIN[took])) * DT / steps;
                if (scrapeWait <= 0) { scrapeWait = 20; if (F && typeof F.sound === "function") F.sound("scrape"); }
            }
            d.slide = took + 1;
            let gF = dir > 0 ? passLead : passTrail, gR = dir > 0 ? passTrail : passLead;
            if (took >= 0) {
                // The heading eases toward the way it slid, where both circles may swing there.
                const turn = Drive.FEELERS[took] * DEG, y2 = d.yaw + (turn > SWING ? SWING : turn < -SWING ? -SWING : turn) / steps;
                if (swing(R, map, player, d, nx, nz, d.yaw, y2)) { d.yaw = turnOf(y2); gF = swingF; gR = swingR; }
            }
            wx = nx; wz = nz; went += len; d.travel += dir * len;
            midRead = passMid; midNew = true;
            stuckF = stuckR = 0;
            if (!d.air) follow(d, gF, passMid, gR, len);
            // The tile under the middle, every step: the grid, event triggers and plugins read a real tile.
            const tx = Math.round(wx - 0.5), ty = Math.round(wz - 0.5);
            // Its middle is over an open border: the ride goes on in the map past it, from this very place.
            if ((tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) && typeof player.leaveByBorder === "function") {
                player._realX = wx - 0.5; player._realY = wz - 0.5;
                // (Reserving the transfer parks the vehicle: what the ride was doing is kept for the other side.)
                d.crossV = d.v; d.crossYaw = d.yaw; d.crossSteer = d.steer; d.crossAt = updateCount();
                if (player.leaveByBorder(tx < 0 ? 4 : tx >= map.width ? 6 : ty < 0 ? 8 : 2, 0)) break;
            }
            if (tx !== player._x || ty !== player._y) {
                player._realX = wx - 0.5; player._realY = wz - 0.5;
                player._x = tx; player._y = ty;
                if (!d.air) {
                    last.entered++;
                    if (enter(player, d, type, event)) { d.v = 0; break; }
                }
            }
        }
        if (scrapeWait > 0) scrapeWait--;
        last.moved = went;
        // A contact with an event's body lasts until the whole vehicle is well clear of that tile: its length, in fifths.
        if (touchX >= 0) {
            const hx = Math.sin(d.yaw), hz = -Math.cos(d.yaw), far = SHAPE.radius + 0.35, length = SHAPE.front + SHAPE.rear;
            let clear = true;
            for (let i = 0; i < 5 && clear; i++) {
                const along = SHAPE.front - length * i / 4;
                if (reaches(wx + hx * along, wz + hz * along, far, touchX, touchY)) clear = false;
            }
            if (clear) touchX = touchY = -1;
        }

        // In the air: gravity, the landing, the water.
        if (d.air) {
            const landed = fly(R, map, P, player, d, type, event, wx, wz);
            if (sunk) { sunk = false; return; }
            if (landed) {
                player._realX = wx - 0.5; player._realY = wz - 0.5;
                player._x = Math.round(player._realX); player._y = Math.round(player._realY);
                last.entered++;
                if (enter(player, d, type, event)) d.v = 0;
            }
            lastRise = 0;
        } else lastRise = d.alt - altWas;

        // The last dry place it rode, noted now and then.
        if (++dryWait >= Drive.DRY_EVERY && !d.air && !d.back && (d.v > 1 || d.v < -1)) noteDry(map, P, d, wx, wz);
        if (d.calm < Drive.CALM_AFTER) d.calm++;
        // Refused both ways with a key held: the last resort.
        if (stuckF > 0 && stuckR > 0 && stuckF + stuckR >= Drive.RESCUE_AFTER && !d.back) { stuckF = stuckR = 0; sendBack(d, 6, true); }

        player._realX = wx - 0.5; player._realY = wz - 0.5;
        player._x = Math.round(player._realX); player._y = Math.round(player._realY);
        foot(d, type);
        write(player, event, d);
        if (F && typeof F.advance === "function") F.advance(d, type, USED);
    };

    //-------------------------------------------------------------------------
    // The same tests, asked from outside the ride (the end of the tick's path)

    /**
     * What would refuse a vehicle a step, for a tool, a validator or a test: its middle at world (x, z), `state`
     * shaped as the mover's ({ yaw, alt, gf, gr, air }, and `gm` where known), going `length` tiles along its heading (backward when
     * negative). Answers a name of `REFUSALS`, "" when it may go. `type` is a filled type record (the motorcycle's
     * numbers without one). The world is asked exactly as the tick asks it.
     */
    Drive.probe = function(state, x, z, length, type) {
        const R = world(), map = typeof root.$dataMap !== "undefined" ? root.$dataMap : null;
        const player = typeof root.$gamePlayer !== "undefined" ? root.$gamePlayer : null;
        if (!R || !map || !R.groundHeightAt || !state) return "";
        const kind = type || DEFAULT_TYPE, front = SHAPE.front, rear = SHAPE.rear, radius = SHAPE.radius, height = SHAPE.height, step = S_step, wade = S_wade, skim = S_skim;
        shapeFor(null, kind);
        prime(R, map, physics(), null, kind);
        const dir = length < 0 ? -1 : 1, len = length < 0 ? -length : length, hx = Math.sin(state.yaw), hz = -Math.cos(state.yaw);
        const code = refuse(R, map, player, state, x + hx * dir * len, z + hz * dir * len, hx * dir, hz * dir, hx, hz, dir, x, z);
        Drive.probe.lead = passLead; Drive.probe.trail = passTrail; Drive.probe.mid = passMid;
        SHAPE.front = front; SHAPE.rear = rear; SHAPE.radius = radius; SHAPE.height = height; S_step = step; S_wade = wade; S_skim = skim;
        return Drive.REFUSALS[code];
    };

    /**
     * Where a vehicle rests over three reads of the ground (under its front axle, its middle and its rear axle),
     * by the step of the type last ridden or probed: its height into `out.alt`, each axle's into `out.front` and
     * `out.rear`. A wheel more than a step under the line of the other two hangs.
     */
    Drive.resting = function(front, middle, rear, out) {
        const alt = restAlt, f = restF, r = restR, lift = restLift;
        rest(front, middle, rear);
        out = out || {};
        out.alt = restAlt; out.front = restF; out.rear = restR;
        restAlt = alt; restF = f; restR = r; restLift = lift;
        return out;
    };

    /** Whether anything built stands between the heights `lo` and `hi` on the level line from (ox, oz) along the unit direction (gx, gz) for `far` tiles. */
    Drive.solidAhead = function(mapData, ox, oz, gx, gz, far, lo, hi) {
        const R = world();
        return !!(R && mapData && solidAhead(R, mapData, ox, oz, gx, gz, far, lo, hi));
    };

    /** The shape the tests use for the ridden vehicle: { front, rear, radius, height } in tiles. Read it, do not keep it. */
    Drive.shape = function() { return SHAPE; };

    //-------------------------------------------------------------------------
    // Free movement: one flag

    /** Whether a character with `_rrFree` set is on a forced route's tile steps (only the riding player is). */
    function onGrid(character) {
        const d = character._rrDrive;
        return !!d && d.grid > 0;
    }

    /** A facing as the heading a vehicle on the grid is drawn at. */
    function faceYaw(character) {
        character._rrYaw = Drive.yawOf(character._reactorDir8 || character._direction);
    }

    /** A parked character is given back to the grid: the stock glide carries it to its tile and it faces as it faces. */
    function release(character) {
        if (character === root.$gamePlayer || character._rrBoarded) return;
        character._rrFree = 0;
        character._reactorRiding = false;
        if (character._rrVehicle) { faceYaw(character); Drive.leave(character); character._rrPitch = 0; }
    }

    /**
     * A craft in free flight given a heading from outside the flight (a transfer's facing, Set Vehicle Location's,
     * a route's turn): its nose and its top are made from it again, level. (The flight steers by its nose, made
     * from the heading on its first tick only, and wrote the heading back from it each tick: it arrived, and
     * turned, on the heading it had.)
     */
    function faceFlight(d) {
        if (!(d.fly > 0)) return;
        d.pitch = 0; d.roll = 0; d.wy = 0; d.wp = 0; d.wr = 0; d.rollHold = 0;
        attitudeAxes(d); squareAxes(d);
        AIM.x = 0; AIM.y = 0;
    }

    /** A craft in free flight put somewhere by an event (a transfer, Set Vehicle Location): on the heading given, level, its throttle closed. */
    function placeFlight(d) {
        if (!(d.fly > 0)) return;
        d.thr = 0;
        faceFlight(d);
    }

    /** The riding player takes the grid for a forced route's steps. */
    function takeGrid(player) {
        let d = player._rrDrive;
        if (!d || typeof d !== "object") d = player._rrDrive = {};
        complete(d);
        d.grid = 1; d.v = 0; d.steer = 0; d.rest = 0; d.leave = d.leave === "transfer" ? d.leave : "";
    }

    if (typeof root.Game_CharacterBase !== "undefined") {
        const proto = root.Game_CharacterBase.prototype;
        const _updateMove = proto.updateMove;
        proto.updateMove = function() {
            if (this._rrFree && !onGrid(this)) return;
            return _updateMove.apply(this, arguments);
        };
        const _isMoving = proto.isMoving;
        proto.isMoving = function() {
            if (this._rrFree && !onGrid(this)) return false;
            return _isMoving.apply(this, arguments);
        };
        const _moveStraight = proto.moveStraight;
        proto.moveStraight = function() {
            if (this._rrFree) release(this);
            const result = _moveStraight.apply(this, arguments);
            if (this._rrVehicle && !this._rrBoarded && !this._rrFree) faceYaw(this);
            return result;
        };
        const _moveDiagonally = proto.moveDiagonally;
        proto.moveDiagonally = function() {
            if (this._rrFree) release(this);
            const result = _moveDiagonally.apply(this, arguments);
            if (this._rrVehicle && !this._rrBoarded && !this._rrFree) faceYaw(this);
            return result;
        };
        const _jump = proto.jump;
        proto.jump = function() {
            if (this._rrFree) release(this);
            const result = _jump.apply(this, arguments);
            if (this._rrVehicle && !this._rrBoarded && !this._rrFree) faceYaw(this);
            return result;
        };
        const _setPosition = proto.setPosition;
        proto.setPosition = function() {
            if (this._rrFree) release(this);
            return _setPosition.apply(this, arguments);
        };
    }

    if (typeof root.Game_Character !== "undefined") {
        const proto = root.Game_Character.prototype;
        const _forceMoveRoute = proto.forceMoveRoute;
        proto.forceMoveRoute = function(moveRoute) {
            // A route forced on the ridden vehicle's event is the rider's.
            const player = typeof root.$gamePlayer !== "undefined" ? root.$gamePlayer : null;
            // (The one the player rides: a convoy vehicle a follower rides is boarded too, and keeps its own route.)
            if (this._rrBoarded && player && this !== player && player._rrFree && riddenBy(player) === this) return player.forceMoveRoute(moveRoute);
            if (this._rrFree) release(this);
            return _forceMoveRoute.apply(this, arguments);
        };
        const _processMoveCommand = proto.processMoveCommand;
        proto.processMoveCommand = function(command) {
            if (this._rrFree && this === root.$gamePlayer && command) {
                const code = command.code, moves = code >= 1 && code <= 14;
                // A movement command: a hop in progress is finished first (it may end on foot), then the grid from
                // here on, once the stock glide has carried the player to its tile.
                if (moves && this._rrMount && typeof ReactorVehicles.settle === "function") ReactorVehicles.settle();
                if (this._rrFree) {
                    if (moves && !onGrid(this)) {
                        takeGrid(this);
                        if (this._realX !== this._x || this._realY !== this._y) { this._moveRouteIndex--; this.setMovementSuccess(true); return; }
                    }
                    _processMoveCommand.apply(this, arguments);
                    // A turn command turns the heading.
                    if (code >= 16 && code <= 26 && this._rrDrive && !onGrid(this)) { this._rrDrive.yaw = Drive.yawOf(this._reactorDir8 || this._direction); faceFlight(this._rrDrive); }
                    return;
                }
            }
            const result = _processMoveCommand.apply(this, arguments);
            if (this._rrVehicle && !this._rrBoarded && !this._rrFree) faceYaw(this);
            return result;
        };
    }

    //-------------------------------------------------------------------------
    // The player

    /** The on-foot list: the player's own plain fields, and nothing of an event or of the map's data. */
    function onFoot(player) {
        if (typeof ReactorVehicles.putOnFoot === "function") { ReactorVehicles.putOnFoot(); return; }
        const was = player._rrWas;
        player._vehicleType = "walk";
        player._rrFree = 0; player._rrSeated = false; player._rrDrive = null; player._rrMount = null; player._rrRide = null;
        player._reactorRiding = false; player._reactorAir = 0; player._reactorVz = 0;
        if (was && typeof was === "object") {
            if (finite(was.speed)) player._moveSpeed = was.speed;
            if (typeof was.transparent === "boolean") player._transparent = was.transparent;
        }
        player._rrWas = null;
        const followers = player._followers;
        if (followers && typeof followers.rrAboard === "function") followers.rrAboard(false, true);
    }

    /** Whether the vehicle's body has room with its middle on tile (x, y) at a heading: the tile of its middle and of each axle. */
    function fitsAt(event, player, x, y, yaw) {
        if (typeof ReactorVehicles.fits === "function") return ReactorVehicles.fits(event, x, y, yaw);
        const R = world(), P = physics(), map = typeof root.$dataMap !== "undefined" ? root.$dataMap : null;
        if (!R || !P || !map || !P.standingAt) return true;
        const hx = Math.sin(yaw), hz = -Math.cos(yaw);
        // Where a body stands on the middle's tile; each axle's tile has a place to stand within a tile of that height.
        const ground = P.standingAt(map, Math.floor(x + 0.5), Math.floor(y + 0.5));
        if (ground === null) return false;
        for (let i = -1; i <= 1; i++) {
            const reach = i < 0 ? -SHAPE.rear : i > 0 ? SHAPE.front : 0;
            const tx = Math.floor(x + 0.5 + hx * reach), ty = Math.floor(y + 0.5 + hz * reach);
            if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) return false;
            if (P.standingAt(map, tx, ty, ground, WITHIN) === null) return false;
            if (R.bodyBlocksTile && R.bodyBlocksTile(player, tx, ty, true)) return false;
        }
        return true;
    }

    /** A vehicle parked where it stands, by the world's own rule where that is loaded. */
    function parkHere(event) {
        if (typeof ReactorVehicles.park === "function") ReactorVehicles.park(event);
        else { event._rrFree = 1; event._through = false; }
        Drive.leave(event);
    }

    /** A place written to a vehicle's event: plain fields only. */
    function putEvent(event, x, y, yaw, alt) {
        event._realX = x; event._realY = y;
        event._x = Math.round(x); event._y = Math.round(y);
        event._rrYaw = yaw;
        event._reactorGround = event._reactorAlt = alt; event._reactorAir = 0; event._reactorVz = 0;
    }

    /**
     * The vehicle stands, parked; the controls are off until the party is on foot. Where its tile is one an event
     * holds (the strip that transfers), the place it is parked at is the last one its middle was on a tile no event
     * holds: that place is what is written for the map to remember, and what is drawn stays where it is, with its
     * rider seated, until this map is left.
     */
    function parkForTransfer(player) {
        if (typeof ReactorVehicles.settle === "function") ReactorVehicles.settle();
        const event = riddenBy(player);
        if (!event) return;
        const d = stateOf(player, event);
        d.v = 0; d.steer = 0; d.rest = 0;
        parked = null;
        if (clearX === clearX && tileTaken(event._x, event._y, event)) {
            const x = event._realX, y = event._realY, yaw = event._rrYaw, alt = event._reactorAlt, facing = event._direction, dir8 = event._reactorDir8;
            putEvent(event, clearX, clearY, clearYaw, clearAlt);
            parkHere(event);
            putEvent(event, x, y, yaw, alt);
            event._direction = facing; event._reactorDir8 = dir8;
            parked = event; parkX = clearX; parkY = clearY; parkYaw = clearYaw; parkAlt = clearAlt;
        } else parkHere(event);
        d.leave = "transfer";
    }

    /** This map is being left: a vehicle parked off the strip takes its place. Plain fields of an event object of the map that goes. */
    function leaveStrip() {
        if (parked) putEvent(parked, parkX, parkY, parkYaw, parkAlt);
        parked = null;
    }

    /**
     * No ride on this map: the party gets off at once, by the world's own way where that is loaded (beside the
     * vehicle, where there is room to stand); else, or with no room, the vehicle is parked where it stands and the
     * party is on foot on its tile.
     */
    function standDown(player) {
        if (typeof ReactorVehicles.getOff === "function") { ReactorVehicles.getOff(AT_ONCE); if (!player._rrFree) return; }
        const event = riddenBy(player);
        if (event) parkHere(event);
        if (player._rrFree) onFoot(player);
    }

    if (typeof root.Game_Player !== "undefined") {
        const proto = root.Game_Player.prototype;

        const _update = proto.update;
        proto.update = function(sceneActive) {
            if (!this._rrFree || this !== root.$gamePlayer) return _update.apply(this, arguments);
            // The scroll is read before the tick moves the player, and followed after the base has run.
            const sx = this.scrolledX(), sy = this.scrolledY();
            Drive.tick(sceneActive);
            _update.apply(this, arguments);
            this.updateScroll(sx, sy);
        };

        const _moveByInput = proto.moveByInput;
        proto.moveByInput = function() {
            if (this._rrFree && !onGrid(this)) {
                if (typeof root.$gameTemp !== "undefined" && root.$gameTemp) root.$gameTemp.clearDestination();
                return;
            }
            return _moveByInput.apply(this, arguments);
        };

        const _reserveTransfer = proto.reserveTransfer;
        proto.reserveTransfer = function(mapId) {
            // To another map: the work is done here, while this map's data is loaded.
            if (this._rrFree && this._vehicleType === "reactor" && typeof root.$gameMap !== "undefined" && root.$gameMap
                && mapId !== root.$gameMap.mapId()) parkForTransfer(this);
            if (typeof ReactorVehicles.prepareTransfer === "function") ReactorVehicles.prepareTransfer(mapId, arguments[1], arguments[2], arguments[3]);
            return _reserveTransfer.apply(this, arguments);
        };

        const _performTransfer = proto.performTransfer;
        proto.performTransfer = function() {
            if (!this._rrFree || this._vehicleType !== "reactor" || !this.isTransferring()) return _performTransfer.apply(this, arguments);
            if (this._newMapId !== root.$gameMap.mapId()) {
                // The world carries the same identity into a runtime event on the destination map.
                leaveStrip();
                // The map arrived at cannot show it (a 2D map, and it has a model and no sheet): it stays parked on the map
                // it was ridden from, and the party arrives on foot.
                if (this._rrVehicleTransfer && typeof ReactorVehicles.showsHere === "function" && !ReactorVehicles.showsHere(riddenBy(this))) ReactorVehicles.cancelTransfer();
                if (this._rrVehicleTransfer && typeof ReactorVehicles.bind === "function") {
                    // Ridden over a border into the map shown past it (Reactor3D.Neighbors): the ride goes on as it
                    // was, at its speed and on its heading, from the very place it crossed at.
                    const N = root.Reactor3D && root.Reactor3D.Neighbors, whole = !!(N && N.crossing && N.crossing.to === this._newMapId);
                    const d = this._rrDrive, ride = whole && d && Number.isFinite(d.crossV) ? { v: d.crossV, yaw: d.crossYaw, steer: d.crossSteer, fall: d.crossFall || null, at: d.crossAt } : null;
                    // Flown over the border: its height, speed, and heading go with it, with a fade too.
                    const flown = d && Number.isFinite(d.crossFly) && d.fly > 0 ? d.crossFly : NaN;
                    const flownV = flown === flown && Number.isFinite(d.crossV) ? d.crossV : NaN;
                    const flownYaw = flown === flown && Number.isFinite(d.crossYaw) ? d.crossYaw : NaN;
                    // Flown up or down into the map over or under (`leaveByLevel`), with a fade: at the height it had, still flying.
                    const level = d && d.fly > 0 && this._levelArrival && Number.isFinite(this._levelArrival.alt) ? this._levelArrival.alt : NaN;
                    const crossedLevel = this._levelArrival && typeof this._levelArrival.side === "string" ? this._levelArrival.side : "";
                    if (d) { delete d.crossV; delete d.crossYaw; delete d.crossSteer; delete d.crossFall; delete d.crossFly; delete d.crossAt; }
                    this._rrOpeningOut = null;
                    const result = _performTransfer.apply(this, arguments);
                    this._rrVehicleTransfer = null;
                    // Come out of an opening's far end (Drive.outOfOpening): it goes on at the speed it went in, flying
                    // if it flew. Taken for one an event put here, a Shuttle arrived level, its throttle shut, and sank.
                    const opening = this._rrOpeningOut;
                    this._rrOpeningOut = null;
                    const event = ReactorVehicles.bind();
                    if (!event) return result;
                    this._rrMount = null; this._rrDrive = d;
                    // Over a border it went nowhere from the update it crossed in to this one (the transfer waited):
                    // the way it would have gone is made up here, so the flight runs on without a pause (owner,
                    // 2026-12-06: the shuttle hitched at each border).
                    if (ride) catchUp(this, event, ride);
                    d.leave = ""; d.grid = 0; d.air = 0; d.vz = 0;
                    d.yaw = ride ? ride.yaw : (flownYaw === flownYaw ? flownYaw : Drive.yawOf(this.direction()));
                    shapeFor(event, typeFor(event));
                    Drive.seat(this);
                    // Put here by an event (Transfer Player): a craft in free flight arrives facing as the transfer
                    // says, level, its throttle closed. One ridden or flown over a border, or up or down into the
                    // map over or under, flies on as it was: its nose, its speed and its throttle are kept.
                    if (!ride && !opening && flown !== flown && level !== level) placeFlight(d);
                    if (ride) { d.v = ride.v; d.steer = ride.steer; }
                    else if (flownV === flownV) { d.v = flownV; }
                    if (opening) { d.v = opening.v; if (Number.isFinite(opening.thr)) d.thr = opening.thr; if (opening.air) { d.alt = opening.alt; d.air = 1; d.fh = d.alt - d.gm; } }
                    // Through an opening to the map under or over (`leaveByLevel`): still in the air, at the height it had
                    // in this map's measure and falling as it was. It lands on this map's floor by the drive's own rules.
                    if (ride && ride.fall) { d.alt = ride.fall.alt; d.air = 1; d.vz = ride.fall.vz; d.peak = ride.fall.peak; }
                    // (Its nose and top are kept: `fly` stays on, and the next tick flies on from them.)
                    if (flown === flown) { d.alt = d.gm + flown; d.air = flown > 0.02 ? 1 : 0; d.fh = flown; }
                    else if (!ride && level === level) { d.alt = level; d.air = 1; d.fh = level - d.gm; }
                    // Flown into the map over or under: a little past the middle of the gap it crossed, the way it went,
                    // so flying on level there does not take it straight back.
                    if (d.fly > 0 && crossedLevel) { d.alt += crossedLevel === "above" ? Drive.FLY.levelPast : -Drive.FLY.levelPast; d.fh = d.alt - d.gm; }
                    arrived(this, d);
                    ReactorVehicles.refresh();
                    if (!ride && !opening && !(flown > 0.02) && level !== level && (ReactorVehicles.scenery(event) || !fitsAt(event, this, this._x, this._y, d.yaw))) standDown(this);
                    else ReactorVehicles.bind();
                    return result;
                }
                onFoot(this);
                return _performTransfer.apply(this, arguments);
            }
            parked = null;
            const d = this._rrDrive, x = this._newX, y = this._newY, facing = this._newDirection;
            if (this._needsMapReload && d && x === this._x && y === this._y) {
                // The tile it stands on, loaded again: the place, the heights and the ride are kept.
                const realX = this._realX, realY = this._realY, ground = this._reactorGround, alt = this._reactorAlt, air = this._reactorAir,
                    vz = this._reactorVz, direction = this._direction, dir8 = this._reactorDir8;
                const result = _performTransfer.apply(this, arguments);
                this._rrDrive = d;
                this._realX = realX; this._realY = realY; this._x = Math.round(realX); this._y = Math.round(realY);
                this._reactorGround = ground; this._reactorAlt = alt; this._reactorAir = air; this._reactorVz = vz; this._reactorRiding = true;
                this._direction = direction; this._reactorDir8 = dir8;
                if (typeof ReactorVehicles.bind === "function") ReactorVehicles.bind();
                seenX = realX; seenY = realY;
                return result;
            }
            const event = riddenBy(this);
            const yaw = facing ? Drive.yawOf(facing) : d && finite(d.yaw) ? d.yaw : 0;
            if (!event || !d || !fitsAt(event, this, x, y, yaw)) {
                // No room for it there: it stays, parked, and the party arrives on foot.
                if (event) parkHere(event);
                onFoot(this);
                return _performTransfer.apply(this, arguments);
            }
            const result = _performTransfer.apply(this, arguments);
            this._rrDrive = d;
            d.yaw = turnOf(yaw); d.leave = ""; d.grid = 0;
            if (typeof ReactorVehicles.bind === "function") ReactorVehicles.bind();
            Drive.seat(this);
            // (A place on this map, by Transfer Player or Set Vehicle Location: the facing given is its heading.)
            placeFlight(d);
            arrived(this, d);
            return result;
        };
    }

    //-------------------------------------------------------------------------
    // The physics: a character the mover has is the mover's

    if (typeof root.ReactorPhysics !== "undefined" && root.ReactorPhysics) {
        const P = root.ReactorPhysics;
        if (typeof P.update === "function") {
            const _physicsUpdate = P.update;
            P.update = function(character) {
                if (character && character._rrFree) return;
                return _physicsUpdate.apply(this, arguments);
            };
        }
        if (typeof P.noteJumpRefused === "function") {
            const _noteJumpRefused = P.noteJumpRefused;
            P.noteJumpRefused = function(character) {
                if (character && character._rrFree && character._vehicleType === "reactor") return;
                return _noteJumpRefused.apply(this, arguments);
            };
        }
    }

    if (typeof module !== "undefined" && module.exports) module.exports = Drive;
})(typeof window !== "undefined" ? window : globalThis);
