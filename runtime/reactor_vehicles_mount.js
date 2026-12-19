//=============================================================================
// reactor_vehicles_mount.js - fighting from the saddle
//=============================================================================
//
// A battle fought on the map's grid (Tactical) keeps the party on its vehicles
// when they ride on land: the leader's and each follower's who rode one of its
// own. (A boat or an aircraft is left as before a battle on foot.) A unit on a
// vehicle
//
//   - moves as the vehicle does: its own range (the vehicle record's or its
//     class's `<move: N>`, else worked out from its top speed), no climbing;
//   - fights with the vehicle too, where the vehicle has a battler (a class,
//     traits, skills or equipment in Database > Vehicles): Attack asks whose
//     attack it is to be, and its skill list carries the vehicle's after its
//     own. What the vehicle does is the vehicle's action, made with its
//     strength and paid for from its MP and TP;
//   - can Dismount to a free cell beside it, leaving the vehicle parked there
//     (an aircraft set down on the ground under it), and a unit on foot beside
//     a free ground vehicle or a parked aircraft can Mount it, and on an
//     aircraft flies from then on. (When the battle ends a follower who flies
//     sets the craft down and gets off: after a battle followers ride only on
//     land.)
//
// The vehicle is drawn where its rider is: nothing drives it. `unit.mount` is
// the vehicle's event id (plain data, saved with the battle).
//
// On the battle screen (Classic) the party stays aboard as before. An actor who
// rides (the leader, and each follower on a vehicle of its own) has the same
// two lists, and in a Battle Room sits on the vehicle's model, leaving it to
// go up to what it strikes.

(function(root) {
    "use strict";

    const V = root.ReactorVehicles;
    if (!V) return;
    const M = V.Mount = {};
    const F = () => root.ReactorFight || null;
    const fightNow = () => (typeof $gameFight !== "undefined" ? $gameFight : null);
    const player = () => (typeof $gamePlayer !== "undefined" ? $gamePlayer : null);
    const followersOf = p => (p && p._followers && Array.isArray(p._followers._data) ? p._followers._data : []);

    /** Tiles a unit on a vehicle moves a turn for each tile a second of the vehicle's top speed, and the least and the most. */
    M.MOVE_PER_SPEED = 0.4;
    M.MOVE_MIN = 4;
    M.MOVE_MAX = 12;
    /** How far a unit reaches to get on a vehicle, in tiles between its cell and the vehicle's. */
    M.REACH = 1.5;
    /** How much of the way to its rider's heading a vehicle turns each frame. */
    M.TURN = 0.3;

    const YAW = { 8: 0, 6: Math.PI / 2, 2: Math.PI, 4: Math.PI * 1.5 };
    const turnTo = (from, to, share) => {
        let gap = (to - from) % (Math.PI * 2);
        if (gap > Math.PI) gap -= Math.PI * 2;
        if (gap < -Math.PI) gap += Math.PI * 2;
        return Math.abs(gap) < 0.01 ? to : from + gap * share;
    };

    const onGround = function(event) {
        const type = event ? V.type(event._rrVehicle) : null;
        return !type || !type.medium || type.medium === "ground";
    };
    /** Whether a vehicle flies (an aircraft: its type's medium is the air). */
    const inAir = function(event) {
        const type = event ? V.type(event._rrVehicle) : null;
        return !!type && type.medium === "air";
    };
    M.inAir = inAir;

    /** Whether a battle with these options keeps the party aboard: one fought on the grid, from a vehicle that rides on land or flies. */
    M.keeps = function(options) {
        const f = F();
        if (!f || typeof Game_Fight === "undefined") return false;
        const mode = options && f.isOnMap && f.isOnMap(options.mode) ? options.mode : "tactical";
        if (mode !== "tactical") return false;
        const lead = V.ridden();
        // (An aircraft fights in the air: its rider's unit flies, reactor_fight_tactical.js.)
        return !lead || onGround(lead) || inAir(lead);
    };

    /** Whether a vehicle stands free: nobody's, whole, not scenery, not sunk. */
    const free = function(event) {
        if (!event || !V.isVehicle(event) || event._rrBoarded || event._erased || V.scenery(event) || (V.sunk && V.sunk(event))) return false;
        const battler = V.battler(event);
        return !(battler && battler.isDead());
    };
    /** The vehicle a ground unit could ride: one that stands free and rides on land. */
    const rideable = function(event) {
        return free(event) && onGround(event);
    };
    /** What a unit on foot can get on in a battle on the grid: a free ground vehicle or a free aircraft. */
    const boardable = function(event) {
        return free(event) && (onGround(event) || inAir(event));
    };

    /** The vehicle event a unit rides, or null. */
    M.of = function(unit) {
        if (!unit || !(unit.mount > 0) || typeof $gameMap === "undefined" || !$gameMap) return null;
        const event = $gameMap.event(unit.mount);
        return event && event._rrVehicle > 0 && event._rrBoarded && !event._erased ? event : null;
    };

    /** Tiles a turn for a unit on this vehicle. */
    M.moveOf = function(event) {
        const f = F(), battler = V.battler(event);
        // Its own setting first: the vehicle's record, then its class.
        for (const record of battler ? [battler.actor(), battler.currentClass()] : []) {
            const tags = record && f && f.recordTactics ? f.recordTactics(record) : null;
            if (tags && tags.move !== null && tags.move !== undefined) return Math.max(0, Math.min(30, tags.move));
        }
        const type = V.type(event._rrVehicle), speed = type && type.handling ? Number(type.handling.speed) || 0 : 0;
        return Math.max(M.MOVE_MIN, Math.min(M.MOVE_MAX, Math.round(speed * M.MOVE_PER_SPEED)));
    };

    /** A vehicle battler's skills, less its plain attack and its guard. */
    M.skillsOf = function(battler) {
        const attack = battler.attackSkillId(), guard = battler.guardSkillId();
        return battler.skills().filter(skill => skill && skill.id !== attack && skill.id !== guard);
    };

    /** The unit of a party character (the leader or a follower), or null. */
    const unitOfCharacter = function(fight, character) {
        const p = player();
        const actor = character === p ? $gameParty.leader() : character && typeof character.actor === "function" ? character.actor() : null;
        if (!actor) return null;
        return fight._units.find(unit => unit.party && unit.actorId === actor.actorId() && !unit.gone) || null;
    };

    if (typeof Game_Interpreter !== "undefined" && typeof Game_Interpreter.prototype.command314 === "function" && !Game_Interpreter.prototype.command314.__rrMount) {
        // Recover All for the entire party mends its vehicles on this map too.
        const recoverAll = Game_Interpreter.prototype.command314;
        Game_Interpreter.prototype.command314 = function(params) { params = params || this._params || [];
            const result = recoverAll.apply(this, arguments);
            if (params && params[0] === 0 && params[1] === 0) M.recover();
            return result;
        };
        Game_Interpreter.prototype.command314.__rrMount = true;
    }

    /** The battle has begun with the party aboard: who rides what, and nobody is driven from here on. */
    M.begin = function(fight) {
        const p = player(), f = F();
        if (!p || !f) return;
        const lead = V.ridden();
        const riders = V.Convoy && V.Convoy.riders ? V.Convoy.riders() : [];
        const mounted = [];
        if (lead) mounted.push([p, lead]);
        for (const rider of riders) mounted.push([rider.follower, rider.event]);
        for (const [character, event] of mounted) {
            const unit = unitOfCharacter(fight, character);
            if (unit) unit.mount = event._eventId;
            // Its place is its rider's from here: nothing glides it and nothing drives it.
            character._rrFree = 0;
            // On an aircraft the unit flies, at the height the craft has now (`M.fly`).
            if (unit && inAir(event)) {
                const drive = character === p ? p._rrDrive : null;
                const height = drive && Number.isFinite(drive.alt) ? drive.alt : Number.isFinite(event._reactorAlt) ? event._reactorAlt : Number(event._reactorGround) || 0;
                M.fly(unit, character, height);
            }
        }
        // Who rides what is known now: the riders' bodies are their vehicles' from here (a shuttle's fifteen tiles),
        // so the cells beside the leader below are counted round the whole craft.
        if (f.forgetFootprints) f.forgetFootprints();
        // Those who rode unseen with the leader stand beside it, on foot: on the ground under the vehicle, outside its
        // body (they were put on the cells round the leader's own, at the craft's height: inside its hull, on its deck).
        const followers = p._followers;
        if (followers) followers._rrAboard = false;
        const ridden = lead || null;
        // (The ground: a ground vehicle's own; under an aircraft the lowest ground there, as a flyer's ceiling counts from.)
        const ground = ridden && !inAir(ridden) && Number.isFinite(Number(ridden._reactorGround)) ? Number(ridden._reactorGround)
            : f.Grid && f.Grid.groundAt ? f.Grid.groundAt(p.x, p.y, -1000) : NaN;
        // Those who rode with the leader keep the passenger seats it has (V.seatsOf), in the party's order: each a
        // unit aboard (`unit.aboard`, the vehicle's event id; `unit.seat`), which holds no cell and goes where it goes.
        let seat = 1;
        const seats = ridden ? V.seatsOf(ridden) : 0;
        for (const follower of followersOf(p)) {
            if (!follower._rrAboard || follower._rrSeated || !(follower.actor && follower.actor()) || seat >= seats) continue;
            const unit = unitOfCharacter(fight, follower);
            if (!unit) continue;
            unit.aboard = ridden._eventId;
            unit.seat = seat++;
            follower._rrLeave = 0; follower._rrAppear = 0;
            follower._rrPassenger = unit.seat;
            follower._rrFree = 0;
        }
        for (const follower of followersOf(p)) {
            const aboard = unitOfCharacter(fight, follower);
            if (aboard && aboard.aboard > 0) continue;
            if (!follower._rrAboard) continue;
            follower._rrAboard = false;
            follower._rrLeave = 0; follower._rrAppear = 0;
            if (follower._rrSeated || !(follower.actor && follower.actor())) continue;
            const spot = fight.freeSpotNear(p.x, p.y, 1, Number.isFinite(ground) ? ground : undefined) || (fight.anySpotNear && fight.anySpotNear(p.x, p.y));
            if (spot) Game_CharacterBase.prototype.locate.call(follower, spot.x, spot.y);
            // Off its passenger seat, and at the height of the ground it stands on (a seat kept the craft's: on an
            // aircraft its health bar hung in the air and its body was nowhere to be seen).
            follower._rrPassenger = 0;
            const at = spot && Number.isFinite(spot.height) ? spot.height : ground;
            if (Number.isFinite(at)) { follower._reactorGround = at; follower._reactorAlt = at; }
            else { follower._reactorGround = undefined; follower._reactorAlt = undefined; }
            follower._reactorAir = 0; follower._reactorVz = 0;
            follower.setOpacity(255);
            follower.setThrough(false);
        }
        if (p._rrDrive) p._rrDrive.v = 0;
        if (f.forgetFootprints) f.forgetFootprints();
        if (fight.touch) fight.touch();
    };

    /** A vehicle is where its rider is, heading as its rider moves or faces; its wheels turn by the way it came. */
    const follow = function(character, event, drive) {
        const x = character._realX, y = character._realY;
        // (Measured from where its rider last was: the leader's is carried to it before this runs.)
        const dx = x - (Number.isFinite(event._rrMountX) ? event._rrMountX : x), dy = y - (Number.isFinite(event._rrMountY) ? event._rrMountY : y), went = Math.hypot(dx, dy);
        event._rrMountX = x; event._rrMountY = y;
        const was = Number.isFinite(event._rrYaw) ? event._rrYaw : YAW[character.direction()] || 0;
        const wanted = went > 1e-4 && went < 3 ? Math.atan2(dx, -dy) : YAW[character.direction()];
        const yaw = Number.isFinite(wanted) ? turnTo(was, wanted, M.TURN) : was;
        const ground = Number.isFinite(character._reactorGround) ? character._reactorGround : event._reactorGround;
        const alt = Number.isFinite(character._reactorAlt) ? character._reactorAlt : ground;
        const changed = went > 1e-5 || yaw !== event._rrYaw || event._reactorAlt !== alt || event._rrFree !== 2;
        event._realX = x; event._realY = y; event._x = character._x; event._y = character._y;
        event._direction = character._direction;
        event._reactorGround = ground; event._reactorAlt = alt; event._reactorAir = 0; event._reactorVz = 0;
        event._reactorRiding = true;
        event._through = true;
        event._rrFree = 2;
        event._rrYaw = yaw;
        event._rrLean = 0; event._rrSteer = 0; event._rrPitch = 0;
        // (A place it was put at is no road rolled: only a step's length turns the wheels.)
        if (went < 3) event._rrTravel = (event._rrTravel || 0) + went;
        event._rrSpeed = went < 3 ? went * 60 : 0;
        character._reactorRiding = true;
        if (drive) { drive.yaw = yaw; drive.v = 0; if (Number.isFinite(alt)) drive.alt = alt; }
        if (changed) event._rrPose = (event._rrPose || 0) + 1;
        character._rrPose = event._rrPose;
    };

    /**
     * A passenger goes where its vehicle is, at its height, seen in its seat where the leader rides that vehicle and its
     * model places that seat (the rider's file seats it: `_rrPassenger`), else unseen.
     */
    const carryPassenger = function(fight, unit) {
        const character = fight.character(unit), event = $gameMap ? $gameMap.event(unit.aboard) : null;
        if (!character || !event || event._erased) return;
        character._realX = event._realX; character._realY = event._realY; character._x = event._x; character._y = event._y;
        const height = Number.isFinite(event._reactorAlt) ? event._reactorAlt : event._reactorGround;
        if (Number.isFinite(height)) { character._reactorGround = height; character._reactorAlt = height; }
        character._reactorAir = 0; character._reactorVz = 0;
        const p = player(), shown = !!p && p._vehicleType === "reactor" && V.ridden() === event && unit.seat <= V.passengerSeats(event) && !V.riderInside(event);
        character._rrAboard = true;
        character._rrPassenger = shown ? unit.seat : 0;
        const opacity = shown ? 255 : 0;
        if (character.opacity() !== opacity) character.setOpacity(opacity);
    };

    /** Once a frame of a battle on the grid: each ridden vehicle goes with its rider, and its passengers with it. */
    M.sync = function(fight) {
        if (!fight || !fight._active || !Array.isArray(fight._units)) return;
        for (const unit of fight._units) if (unit.aboard > 0 && !unit.gone) carryPassenger(fight, unit);
        const p = player();
        for (const unit of fight._units) {
            if (!(unit.mount > 0)) continue;
            const event = M.of(unit), character = fight.character(unit);
            if (!event || !character) { unit.mount = 0; continue; }
            if (unit.mount !== event._rrMountOf) { event._rrMountOf = unit.mount; event._rrMountX = event._rrMountY = undefined; }
            if (character._rrFree) character._rrFree = 0;
            follow(character, event, character === p ? p._rrDrive : null);
        }
    };

    /** The battle is over: who still rides is driven again, and the others' vehicles stay where they were left. */
    M.end = function() {
        const p = player();
        if (!p) return;
        const riding = p._vehicleType === "reactor" && !!V.ridden();
        if (!riding) {
            // The leader is on foot: nobody follows it on a vehicle.
            if (V.Convoy && V.Convoy.disband) V.Convoy.disband();
            return;
        }
        p._rrFree = 1;
        const lead = V.ridden(), drive = p._rrDrive, flew = p._rrTacFly;
        p._rrTacFly = undefined;
        if (drive) { drive.v = 0; drive.leave = ""; drive.grid = 0; if (Number.isFinite(lead._rrYaw)) drive.yaw = lead._rrYaw; }
        if (V.Drive && typeof V.Drive.seat === "function") V.Drive.seat(p);
        // An aircraft flies on from the height the battle left it at, over the ground it seated on.
        if (drive && Number.isFinite(flew) && Number.isFinite(drive.alt) && flew > drive.alt + 0.02) {
            drive.alt = flew; drive.air = 1; drive.vz = 0; drive.peak = flew;
            p._reactorAlt = flew; p._reactorAir = flew - (Number.isFinite(p._reactorGround) ? p._reactorGround : 0);
        }
        // One who got off in the battle takes the nearest vehicle left standing, as when the leader gets on.
        const reach = Number(V.CONVOY_REACH) || 0;
        for (const follower of followersOf(p)) {
            if (follower._rrSeated || follower._rrOrder || follower._rrHidden || !(follower.actor && follower.actor())) continue;
            let best = null, gap = Infinity;
            for (const event of V.list()) {
                if (event === lead || !rideable(event) || Math.hypot(event._realX - lead._realX, event._realY - lead._realY) > reach) continue;
                const d = Math.hypot(event._realX - follower._realX, event._realY - follower._realY);
                if (d < gap) { best = event; gap = d; }
            }
            if (best) V.seatFollower(follower, best);
        }
        for (const follower of followersOf(p)) {
            if (!follower._rrSeated) continue;
            const ride = follower._rrRide, event = ride && ride.map === $gameMap._mapId ? $gameMap.event(ride.id) : null;
            if (!event) continue;
            follower._rrFree = 1;
            event._rrFree = 2;
            // It finds the leader's trail again from where the battle left it.
            event._rrOnTrail = false;
        }
        // Those on foot ride unseen with the leader again.
        if (p._followers && typeof p._followers.rrAboard === "function") p._followers.rrAboard(true, true);
    };

    //-------------------------------------------------------------------------
    // Flying units of a battle on the grid (reactor_fight_tactical.js: `unit.flyer`, its height its character's).

    /** A unit flies from here, its character held at `height` (`_rrTacFly`) for the battle. */
    M.fly = function(unit, character, height) {
        unit.flyer = true;
        character._rrTacFly = height;
        character._reactorGround = height; character._reactorAlt = height; character._reactorAir = 0; character._reactorVz = 0;
    };
    /** How fast a flyer's drawn height follows the height its moves give it, in tiles a frame. */
    M.FLY_EASE = 0.2;
    const tacticalHere = function() {
        const fight = fightNow();
        return !!fight && fight._active && fight._mode === "tactical" && typeof fight.isHere === "function" && fight.isHere();
    };
    // While a battle on the grid lasts a flyer's height is its own: the physics neither lands it nor seats it on the
    // ground under it. Its drawn height eases to the height its step gives it.
    if (root.ReactorPhysics && typeof root.ReactorPhysics.update === "function" && !root.ReactorPhysics.update.__rrMount) {
        const physics = root.ReactorPhysics, update = physics.update;
        physics.update = function(character) {
            if (!character || !Number.isFinite(character._rrTacFly) || !tacticalHere()) return update.apply(this, arguments);
            const to = character._rrTacFly, was = Number.isFinite(character._reactorGround) ? character._reactorGround : to;
            const step = M.FLY_EASE, next = Math.abs(to - was) <= step ? to : was + (to > was ? step : -step);
            character._reactorGround = next; character._reactorAlt = next; character._reactorAir = 0; character._reactorVz = 0;
            character._reactorRiding = true;
        };
        physics.update.__rrMount = true;
    }
    //-------------------------------------------------------------------------
    // Decks: the top of a big vehicle as a place to stand, in a battle on the grid.
    //
    // While a Tactical battle is fought here, each vehicle on the map whose body covers at least DECK_LEAST cells
    // both ways (a Shuttle, a tank; not a motorcycle) has a deck: the cells its model covers, at its top. The world
    // reads it as a surface there (`Reactor3D.groundDeck` for one at or over it, and a level of its own in
    // `ReactorPhysics.levelsAt`, the ground under it roofed by its keel), so the grid walks on it, drops off its edge
    // (a fall), mantles onto it where it is low, and a grapple takes hold of its edge as of a roof's. Whoever stands
    // on it goes where it goes: carried as it glides, turned about its middle as it turns, raised and lowered with it.
    // A deck that is gone (its vehicle wrecked) lets them fall to the ground; when the battle ends they are put down.

    /** Cells a vehicle's body covers both ways for it to have a deck. */
    M.DECK_LEAST = 2;
    /** How far under a deck's top one may be and still be on it (a step), and over it the deck is still the ground. */
    M.DECK_STEP = 0.75;
    const Decks = M.Decks = { list: [], rev: 0, off: 0, stats: { carried: 0, dropped: 0, put: 0, lost: [] } };
    const deckKey = (x, y) => y * 65536 + x;
    const deckBase = event => (Number.isFinite(event._reactorAlt) ? event._reactorAlt : Number(event._reactorGround) || 0);
    // The quarter a vehicle's body lies by: its facing, which its footprint follows (not the drawn heading, which
    // eases round after it: a rider stepping north turned the deck's cells a few frames before the heading did).
    const QUARTER = { 8: 0, 6: 1, 2: 2, 4: 3 };
    const quarter = event => QUARTER[event._direction] || 0;
    /** The battle on the grid fought here, or null. */
    const gridFight = function() {
        const fight = fightNow();
        return fight && fight._active && fight._mode === "tactical" && typeof fight.isHere === "function" && fight.isHere() ? fight : null;
    };

    /** The drawn model of a vehicle on the map (its holder's object), or null before it is drawn or with no 3D scene. */
    const drawnOf = function(event) {
        const scene = typeof SceneManager !== "undefined" ? SceneManager._scene : null;
        const live = scene && scene._spriteset && scene._spriteset._reactor3d, map = live && live.scene;
        const holder = map && map._modelInstances ? map._modelInstances.get("e" + event._eventId) : null;
        return holder && holder.object ? holder : null;
    };

    /** Half-tile squares the top of a model is read on, in the vehicle's own frame. */
    M.DECK_GRID = 0.5;
    // The top of each model, measured once (by its file and drawn size): `{ step, r0, f0, nr, nf, top }`, `top` the
    // highest surface over each square in tiles over the vehicle's base (NaN: nothing there), `r` to its right and
    // `f` ahead of its middle.
    const tops = new Map();
    /**
     * The top of a vehicle's drawn model, from its triangles: each laid onto the squares it covers in the vehicle's
     * own frame (by its heading as drawn now), the highest kept. Read once per model and size; a ray down per cell
     * was a quarter of a second for the Shuttle's 105,000 triangles, and a deck is read again at each cell it flies.
     */
    M.modelTop = function(event) {
        const holder = drawnOf(event), THREE = root.THREE;
        if (!holder || !THREE) return null;
        const R = root.Reactor3D, key = holder.spec + ":" + (R && R.characterHeightTiles ? R.characterHeightTiles(event).toFixed(3) : "");
        if (tops.has(key)) return tops.get(key);
        const object = holder.object;
        object.updateMatrixWorld(true);
        const yaw = Number.isFinite(event._rrYaw) ? event._rrYaw : 0, sin = Math.sin(yaw), cos = Math.cos(yaw);
        const cx = event._realX + 0.5, cz = event._realY + 0.5, base = deckBase(event), step = M.DECK_GRID;
        const v = new THREE.Vector3(), tris = [];
        let r0 = Infinity, r1 = -Infinity, f0 = Infinity, f1 = -Infinity;
        object.traverse(mesh => {
            if (!mesh.isMesh || !mesh.visible || !mesh.geometry || !mesh.geometry.attributes.position) return;
            const g = mesh.geometry, index = g.index, count = index ? index.count : g.attributes.position.count;
            const point = i => {
                if (typeof mesh.getVertexPosition === "function") mesh.getVertexPosition(i, v); else v.fromBufferAttribute(g.attributes.position, i);
                v.applyMatrix4(mesh.matrixWorld);
                const dx = v.x - cx, dz = v.z - cz, r = dx * cos + dz * sin, f = dx * sin - dz * cos;
                if (r < r0) r0 = r; if (r > r1) r1 = r; if (f < f0) f0 = f; if (f > f1) f1 = f;
                return [r, f, v.y - base];
            };
            for (let i = 0; i + 2 < count; i += 3) {
                const a = index ? index.getX(i) : i, b = index ? index.getX(i + 1) : i + 1, c = index ? index.getX(i + 2) : i + 2;
                tris.push(point(a), point(b), point(c));
            }
        });
        if (!tris.length) { tops.set(key, null); return null; }
        const nr = Math.max(1, Math.ceil((r1 - r0) / step)), nf = Math.max(1, Math.ceil((f1 - f0) / step)), top = new Float32Array(nr * nf).fill(NaN);
        const lay = (i, j, h) => { if (i >= 0 && j >= 0 && i < nr && j < nf) { const k = j * nr + i; if (!(top[k] >= h)) top[k] = h; } };
        for (let t = 0; t < tris.length; t += 3) {
            const A = tris[t], B = tris[t + 1], C = tris[t + 2];
            for (const P of [A, B, C]) lay(Math.floor((P[0] - r0) / step), Math.floor((P[1] - f0) / step), P[2]);
            const i0 = Math.floor((Math.min(A[0], B[0], C[0]) - r0) / step), i1 = Math.floor((Math.max(A[0], B[0], C[0]) - r0) / step);
            const j0 = Math.floor((Math.min(A[1], B[1], C[1]) - f0) / step), j1 = Math.floor((Math.max(A[1], B[1], C[1]) - f0) / step);
            if (i1 - i0 < 1 && j1 - j0 < 1) continue;
            // A large triangle: its height at the middle of each square inside it.
            const d = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]);
            if (Math.abs(d) < 1e-9) continue;
            for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
                const pr = r0 + (i + 0.5) * step, pf = f0 + (j + 0.5) * step;
                const w1 = ((B[1] - C[1]) * (pr - C[0]) + (C[0] - B[0]) * (pf - C[1])) / d, w2 = ((C[1] - A[1]) * (pr - C[0]) + (A[0] - C[0]) * (pf - C[1])) / d, w3 = 1 - w1 - w2;
                if (w1 < -1e-6 || w2 < -1e-6 || w3 < -1e-6) continue;
                lay(i, j, w1 * A[2] + w2 * B[2] + w3 * C[2]);
            }
        }
        const map = { step, r0, f0, nr, nf, top };
        tops.set(key, map);
        return map;
    };
    /** The model's top over a world cell, for a vehicle at its cell and facing quarter `q`: the highest of the squares at the cell's middle; NaN where none. */
    const topOver = function(map, event, q, x, y) {
        const yaw = q * Math.PI / 2, sin = Math.sin(yaw), cos = Math.cos(yaw);
        const dx = x + 0.5 - (event._x + 0.5), dz = y + 0.5 - (event._y + 0.5), r = dx * cos + dz * sin, f = dx * sin - dz * cos;
        let best = NaN;
        // The middle of the cell, a fifth of a tile each way: where a body's feet are on it.
        for (const or of [-0.2, 0, 0.2]) for (const of of [-0.2, 0, 0.2]) {
            const i = Math.floor((r + or - map.r0) / map.step), j = Math.floor((f + of - map.f0) / map.step);
            if (i < 0 || j < 0 || i >= map.nr || j >= map.nf) continue;
            const h = map.top[j * map.nr + i];
            if (h === h && !(best >= h)) best = h;
        }
        return best;
    };

    /**
     * A vehicle's deck as it stands now: `{ event, cells, top, base, x, y, q, measured }`, `cells` each covered cell's
     * key to the height of the model's top over it (the drawn hull's surface: from one side of the Shuttle the units
     * on it seemed to stand on it and from the other to float, at its bounding top), or null when it has none. Before
     * the model is drawn (and with no 3D scene, as in Node) the deck is flat at the model's height, and read again once it is.
     */
    const deckOf = function(event) {
        const R = root.Reactor3D;
        if (!R || !R.eventBodyCovers || !R.eventBody || !V.isVehicle(event) || event._erased || event._rrWreck || V.scenery(event) || (V.sunk && V.sunk(event))) return null;
        const body = R.eventBody(event), reach = body && body.reach > 0 ? Math.ceil(body.reach) : 0;
        if (reach < 1) return null;
        const base = deckBase(event), q = quarter(event), map = M.modelTop(event);
        const flat = base + (R.characterHeightTiles ? R.characterHeightTiles(event) : 2);
        const cells = new Map();
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, top = -Infinity;
        for (let y = event._y - reach; y <= event._y + reach; y++) for (let x = event._x - reach; x <= event._x + reach; x++) {
            if (!R.eventBodyCovers(event, x, y)) continue;
            const h = map ? base + topOver(map, event, q, x, y) : flat;
            if (!(h === h)) continue;
            cells.set(deckKey(x, y), h);
            if (h > top) top = h;
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
        if (!(x1 - x0 + 1 >= M.DECK_LEAST && y1 - y0 + 1 >= M.DECK_LEAST)) return null;
        return { event, cells, base, top, x: event._x, y: event._y, q, rx: event._realX, ry: event._realY, measured: !!map, asked: Graphics.frameCount };
    };
    /** The deck's top over a cell at about `near`, or NaN: the highest deck there whose top is no more than a step over `near`. */
    Decks.at = function(x, y, near) {
        const key = deckKey(x, y);
        let best = NaN;
        if (!Number.isFinite(near)) return best;
        for (const deck of Decks.list) {
            const h = deck.cells.get(key);
            if (h !== undefined && near >= h - M.DECK_STEP && !(best >= h)) best = h;
        }
        return best;
    };

    // The world's own answers, with the decks.
    const R3 = root.Reactor3D;
    if (R3 && !R3.groundDeck) {
        R3.groundDeck = function(mapData, wx, wz, near) {
            if (!Decks.list.length || Decks.off || typeof $dataMap === "undefined" || mapData !== $dataMap || !Number.isFinite(near)) return null;
            const top = Decks.at(Math.floor(wx), Math.floor(wz), near);
            return top === top ? top : null;
        };
    }
    const P = root.ReactorPhysics;
    if (P && typeof P.levelsAt === "function" && !P.levelsAt.__rrDeck) {
        const levelsAt = P.levelsAt;
        P.levelsAt = function(mapData, x, y) {
            // (The map's own levels are read without the decks: they are kept, and a deck moves.)
            Decks.off++;
            let levels;
            try { levels = levelsAt.apply(this, arguments); } finally { Decks.off--; }
            if (!Decks.list.length || Decks.off || typeof $dataMap === "undefined" || mapData !== $dataMap) return levels;
            const key = deckKey(x, y);
            let out = null;
            for (const deck of Decks.list) {
                const top = deck.cells.get(key);
                if (top === undefined) continue;
                if (!out) { out = levels.map(level => Object.assign({}, level)); out.feet = (levels.feet || []).slice(); }
                // What is under its keel is roofed by it; its top is a level of its own, flat and wide.
                for (const level of out) if (level.top < deck.base && level.ceiling > deck.base) level.ceiling = deck.base;
                out.push({ top, ceiling: Infinity, slope: 0, kind: "deck", level: true, roof: false, narrow: false, stand: true, deck: deck.event._eventId });
                out.feet.push(deck.base);
            }
            if (!out) return levels;
            out.sort((a, b) => a.top - b.top);
            return out;
        };
        P.levelsAt.__rrDeck = true;
    }

    /** Who stands on a deck: the units of the battle there at its top (not its rider). */
    const standersOf = function(fight, deck) {
        const out = [];
        for (const unit of fight._units) {
            if (unit.gone || unit.mount === deck.event._eventId) continue;
            const c = fight.character(unit), top = c ? deck.cells.get(deckKey(c.x, c.y)) : undefined;
            if (top === undefined) continue;
            const feet = Number.isFinite(c._reactorGround) ? c._reactorGround : 0;
            if (Math.abs(feet - top) <= M.DECK_STEP) out.push(c);
        }
        return out;
    };
    const standOn = function(character, top) {
        character._reactorGround = top; character._reactorAlt = top; character._reactorAir = 0; character._reactorVz = 0;
    };

    /**
     * Once a frame of a battle on the grid: each big vehicle's deck as it stands, and whoever stands on one that moved
     * carried with it (glided, turned about the vehicle's cell by quarter turns, raised or lowered). A deck that is
     * gone lets its standers down. `F.worldRev` changes whenever a deck does, so the grid asks the world again.
     */
    Decks.update = function(fight) {
        const live = fight && fight._active && fight._mode === "tactical" && fight.isHere && fight.isHere();
        if (!live) { if (Decks.list.length) { Decks.list = []; Decks.bump(); } return; }
        const was = new Map();
        for (const deck of Decks.list) was.set(deck.event, deck);
        const next = [];
        let changed = false;
        for (const event of V.list()) {
            const old = was.get(event);
            // Unchanged: the same cell, quarter and height (it may glide within its cell).
            const unmeasured = old && !old.measured && Graphics.frameCount - old.asked >= 30 && !!drawnOf(event);
            if (old && !unmeasured && !event._rrWreck && !event._erased && old.x === event._x && old.y === event._y && old.q === quarter(event) && Math.abs(old.base - deckBase(event)) < 1e-3) {
                carry(fight, old, old, event);
                next.push(old); was.delete(event); continue;
            }
            const deck = deckOf(event);
            if (old) was.delete(event);
            if (!deck) { if (old) { Decks.stats.lost.push(event._eventId); drop(fight, old); changed = true; } continue; }
            if (old) carry(fight, old, deck, event);
            next.push(deck); changed = true;
        }
        for (const old of was.values()) { drop(fight, old); changed = true; }
        Decks.list = next;
        if (changed) Decks.bump();
    };
    Decks.bump = function() {
        Decks.rev++;
        const f = F();
        if (f) f.worldRev = Decks.rev;
    };
    /** Standers of `old` go with the vehicle to `deck`: the glide since last frame, a quarter turn, the new height. */
    function carry(fight, old, deck, event) {
        const dx = event._realX - old.rx, dy = event._realY - old.ry, turn = ((deck.q - old.q) % 4 + 4) % 4;
        const lifted = Math.abs(deck.base - old.base) > 1e-4 || deck !== old;
        if (!(Math.abs(dx) > 1e-6 || Math.abs(dy) > 1e-6 || turn || lifted)) return;
        for (const c of standersOf(fight, old)) {
            let ox = c._realX - old.rx, oy = c._realY - old.ry;
            // A quarter turn clockwise (north to east) turns (x, y) to (-y, x).
            for (let i = 0; i < turn; i++) { const t = ox; ox = -oy; oy = t; }
            let x = event._realX + ox, y = event._realY + oy;
            // Kept on the deck where the turned body lies a cell otherwise.
            if (!deck.cells.has(deckKey(Math.round(x), Math.round(y)))) {
                let best = null, gap = Infinity;
                for (const key of deck.cells.keys()) { const kx = key % 65536, ky = Math.floor(key / 65536), d = Math.hypot(kx - x, ky - y); if (d < gap) { gap = d; best = [kx, ky]; } }
                if (best) { x = best[0]; y = best[1]; }
            }
            c._realX = x; c._realY = y; c._x = Math.round(x); c._y = Math.round(y);
            // (Its own glide toward its cell would pull it back each frame: carried, it does not glide itself.)
            c._rrDeckRide = Graphics.frameCount;
            if (turn && typeof c.setDirection === "function") {
                const order = [8, 6, 2, 4], at = order.indexOf(c.direction());
                if (at >= 0) Game_CharacterBase.prototype.setDirection.call(c, order[(at + turn) % 4]);
            }
            standOn(c, deck.cells.get(deckKey(c._x, c._y)));
            Decks.stats.carried++;
            if (fight._inside) fight._inside[String((fight._units.find(u => fight.character(u) === c) || {}).id)] = [c._x, c._y];
        }
        old.rx = event._realX; old.ry = event._realY;
        deck.rx = event._realX; deck.ry = event._realY;
    }
    /** A deck is gone (its vehicle wrecked or taken off the map): its standers are put on the ground under them, the fall's share of their HP taken. */
    function drop(fight, old) {
        const Pm = root.ReactorPhysics, R = root.Reactor3D, settings = Pm && Pm.settings ? Pm.settings() : null;
        for (const c of standersOf(fight, old)) {
            const ground = R && R.groundHeightAt && typeof $dataMap !== "undefined" ? (Decks.off++, (() => { try { return R.groundHeightAt($dataMap, c._realX + 0.5, c._realY + 0.5, old.top); } finally { Decks.off--; } })()) : 0;
            const fell = (old.cells.get(deckKey(c.x, c.y)) || old.top) - ground;
            standOn(c, ground);
            Decks.stats.dropped++;
            const unit = fight._units.find(u => fight.character(u) === c), battler = unit ? fight.battler(unit) : null;
            if (battler && Pm && Pm.fallShare && settings && settings.battleFall === "hurt" && battler.isAlive()) {
                const hp = Pm.fallHp(battler.mhp, Pm.fallShare(fell, settings));
                if (hp > 0) { battler.gainHp(-Math.min(hp, Math.max(0, battler.hp - (settings.lethalFall === "never" ? 1 : 0)))); if (battler.isDead() && fight.defeat) fight.defeat(unit); }
            }
        }
    }
    // One carried on a deck this frame or the last is moved by the deck, not by its own glide toward its cell.
    if (typeof Game_CharacterBase !== "undefined" && !Game_CharacterBase.prototype.updateMove.__rrDeck) {
        const updateMove = Game_CharacterBase.prototype.updateMove;
        Game_CharacterBase.prototype.updateMove = function() {
            if (this._rrDeckRide >= Graphics.frameCount - 1 && Decks.list.length) return;
            return updateMove.apply(this, arguments);
        };
        Game_CharacterBase.prototype.updateMove.__rrDeck = true;
    }

    /** The battle is over: whoever still stands on a deck is put on the ground beside the vehicle. */
    Decks.end = function(fight) {
        for (const deck of Decks.list) {
            for (const c of standersOf(fight, deck)) {
                const spot = fight.freeSpotNear ? fight.freeSpotNear(c.x, c.y, 1) || (fight.anySpotNear && fight.anySpotNear(c.x, c.y)) : null;
                Decks.off++;
                try {
                    if (spot) Game_CharacterBase.prototype.locate.call(c, spot.x, spot.y);
                    const R = root.Reactor3D, ground = R && R.groundHeightAt ? R.groundHeightAt($dataMap, c._realX + 0.5, c._realY + 0.5) : 0;
                    standOn(c, ground);
                } finally { Decks.off--; }
            }
        }
        Decks.list = [];
        Decks.bump();
    };

    if (typeof Game_Fight !== "undefined" && !Game_Fight.prototype.addUnit.__rrMount) {
        // An aircraft's own event that is a unit (an enemy craft and its pilot) flies too.
        const addUnit = Game_Fight.prototype.addUnit;
        Game_Fight.prototype.addUnit = function(spec) {
            const unit = addUnit.apply(this, arguments);
            if (unit && unit.eventId && this._mode === "tactical" && typeof $gameMap !== "undefined" && $gameMap) {
                const event = $gameMap.event(unit.eventId);
                if (event && event._rrVehicle > 0 && inAir(event)) M.fly(unit, event, Number.isFinite(event._reactorAlt) ? event._reactorAlt : Number(event._reactorGround) || 0);
            }
            return unit;
        };
        Game_Fight.prototype.addUnit.__rrMount = true;
        // After the battle a flyer's character is its own again (the leader's ride, `M.end`, flies on from where it was).
        const finish = Game_Fight.prototype.finish;
        Game_Fight.prototype.finish = function() {
            const flyers = [];
            if (this._active && Array.isArray(this._units)) for (const unit of this._units) {
                const character = unit.flyer ? this.character(unit) : null;
                if (character && character !== player()) flyers.push(character);
            }
            const result = finish.apply(this, arguments);
            for (const character of flyers) character._rrTacFly = undefined;
            return result;
        };
    }

    //-------------------------------------------------------------------------
    // Getting on and off, as a unit's command.

    /**
     * How far a unit standing at (x, y) is from a vehicle, in tiles: from the nearest tile its body covers (a
     * motorcycle lies five tiles long, and read from its middle only the three tiles beside that were in reach,
     * often taken by another vehicle: no Mount was ever offered beside one).
     */
    M.gap = function(event, x, y) {
        let gap = Math.hypot(event._realX - x, event._realY - y);
        const R3 = root.Reactor3D;
        if (!R3 || typeof R3.eventModelOccupies !== "function") return gap;
        const cx = Math.round(event._realX), cy = Math.round(event._realY), span = 4;
        for (let ty = cy - span; ty <= cy + span; ty++) for (let tx = cx - span; tx <= cx + span; tx++) {
            const d = Math.hypot(tx - x, ty - y);
            if (d < gap && R3.eventModelOccupies(event, tx, ty)) gap = d;
        }
        return gap;
    };

    /** The free vehicle a unit on foot could get on from where it stands: the nearest in reach. */
    M.near = function(fight, unit) {
        const character = fight.character(unit);
        if (!character || !unit.party || unit.mount > 0) return null;
        let best = null, gap = M.REACH + 1e-6;
        for (const event of V.list()) {
            if (!boardable(event) || Math.hypot(event._realX - character._realX, event._realY - character._realY) > M.REACH + 6) continue;
            const d = M.gap(event, character._realX, character._realY);
            if (d < gap) { best = event; gap = d; }
        }
        return best;
    };

    /** A unit gets on a vehicle, at once. False when it cannot. */
    M.mount = function(fight, unit, event) {
        const p = player(), character = fight.character(unit);
        if (!character || !boardable(event) || unit.mount > 0) return false;
        const height = Number.isFinite(event._reactorAlt) ? event._reactorAlt : Number(event._reactorGround) || 0;
        if (character === p) {
            if (!V.boardInFight(event)) return false;
        } else if (!V.seatFollower(character, event)) return false;
        character._rrFree = 0;
        unit.mount = event._eventId;
        // On an aircraft the unit flies from here, at the height the craft stood at (`M.fly`), as one aboard when the battle began.
        if (inAir(event)) M.fly(unit, character, height);
        return true;
    };

    /**
     * A unit gets off its vehicle onto a cell; the vehicle stays where it stood, parked. False when it rides none.
     * A flyer comes down first: the craft is set on the ground under it and the unit stands on the ground of its cell.
     */
    M.dismount = function(fight, unit, x, y) {
        const p = player(), character = fight.character(unit), event = M.of(unit);
        if (!character || !event) return false;
        const flew = unit.flyer === true, f = F(), grid = f && f.Grid;
        if (character === p) {
            V.park(event);
            V.putOnFoot();
        } else V.unseatFollower(character);
        unit.mount = 0;
        character._rrFree = 0;
        character._reactorRiding = false;
        if (flew) {
            unit.flyer = false;
            character._rrTacFly = undefined;
            const height = Number.isFinite(event._reactorAlt) ? event._reactorAlt : Number(event._reactorGround) || 0;
            const under = grid && grid.groundAt ? grid.groundAt(Math.round(event._realX), Math.round(event._realY), height) : 0;
            event._reactorGround = under; event._reactorAlt = under; event._reactorAir = 0; event._reactorVz = 0;
            event._rrPitch = 0; event._rrLean = 0; event._rrFlyLift = 0;
            event._rrPose = (event._rrPose || 0) + 1;
            const ground = grid && grid.groundAt ? grid.groundAt(x, y, under) : 0;
            character._reactorGround = ground; character._reactorAlt = ground; character._reactorAir = 0; character._reactorVz = 0;
        }
        Game_CharacterBase.prototype.locate.call(character, x, y);
        character.setThrough(false);
        return true;
    };

    /** A passenger gets out onto a cell: on foot there, seen. */
    M.leave = function(fight, unit, x, y) {
        const character = fight.character(unit);
        if (!character || !(unit.aboard > 0)) return false;
        unit.aboard = 0; unit.seat = 0;
        character._rrAboard = false; character._rrPassenger = 0; character._rrFree = 0; character._reactorRiding = false;
        const f = F(), grid = f && f.Grid, ground = grid && grid.groundAt ? grid.groundAt(x, y, Number(character._reactorGround) || 0) : NaN;
        if (Number.isFinite(ground)) { character._reactorGround = ground; character._reactorAlt = ground; }
        Game_CharacterBase.prototype.locate.call(character, x, y);
        character.setOpacity(255);
        character.setThrough(false);
        return true;
    };
    /** Seats a vehicle has free in a battle on the grid: its seats less its rider and its passengers. */
    M.seatsFree = function(fight, event) {
        if (!event) return 0;
        let taken = M.riddenBy(fight, event) ? 1 : 0;
        for (const unit of fight._units) if (!unit.gone && unit.aboard === event._eventId) taken++;
        return Math.max(0, V.seatsOf(event) - taken);
    };
    /** The unit that drives a vehicle in a battle on the grid, or null. */
    M.riddenBy = function(fight, event) {
        return fight._units.find(unit => !unit.gone && unit.mount === event._eventId && !(unit.aboard > 0)) || null;
    };
    /** The vehicle near a unit on foot that has a seat for it as a passenger (one driven or parked with passengers), or null. */
    M.nearSeat = function(fight, unit) {
        const character = fight.character(unit);
        if (!character || !unit.party || unit.mount > 0 || unit.aboard > 0 || character === player()) return null;
        let best = null, gap = M.REACH + 1e-6;
        for (const event of V.list()) {
            const battler = V.battler(event);
            if (event._erased || (battler && battler.isDead()) || !(M.seatsFree(fight, event) > 0) || !M.riddenBy(fight, event)) continue;
            const d = M.gap(event, character._realX, character._realY);
            if (d < gap) { best = event; gap = d; }
        }
        return best;
    };
    /** A unit on foot takes a passenger seat (the first free). */
    M.join = function(fight, unit, event) {
        const character = fight.character(unit);
        if (!character || !event || !(M.seatsFree(fight, event) > 0)) return false;
        const used = new Set(fight._units.filter(other => !other.gone && other.aboard === event._eventId).map(other => other.seat));
        let seat = 1;
        while (used.has(seat)) seat++;
        unit.aboard = event._eventId; unit.seat = seat;
        character._rrAboard = true; character._rrFree = 0;
        carryPassenger(fight, unit);
        return true;
    };

    const install = function() {
        const f = F();
        if (!f || typeof Game_Fight === "undefined" || Game_Fight.prototype.commandMount) return;

        f.mountOf = M.of;
        f.mountMove = (unit, event) => M.moveOf(event);
        // A vehicle climbs nothing: it takes the steps a walker takes without a hop.
        f.mountJump = () => 0;
        f.mountBattler = unit => { const event = M.of(unit); return event ? V.battler(event) : null; };
        f.MOUNT_SPEED = 5.5;

        const update = Game_Fight.prototype.update;
        Game_Fight.prototype.update = function() {
            const result = update.apply(this, arguments);
            if (this._active && this.isTactical && this.isTactical()) { M.sync(this); Decks.update(this); }
            return result;
        };

        const finish = Game_Fight.prototype.finish;
        Game_Fight.prototype.finish = function() {
            // A follower who flies an aircraft sets it down and gets off beside it: after a battle a follower rides on
            // only on land (the convoy), and one left aboard would be held in the air or dropped from it.
            if (this._active && Array.isArray(this._units)) for (const unit of this._units) {
                const event = unit.party && unit.mount > 0 ? M.of(unit) : null, character = event ? this.character(unit) : null;
                if (!event || !character || character === player() || !inAir(event)) continue;
                const spot = this.freeSpotNear(character.x, character.y, 1) || { x: character.x, y: character.y };
                M.dismount(this, unit, spot.x, spot.y);
            }
            if (this._active) Decks.end(this);
            const rode = this._active && Array.isArray(this._units) && (this._units.some(unit => unit.mount > 0) || (player() && player()._vehicleType === "reactor"));
            const result = finish.apply(this, arguments);
            if (rode) M.end();
            return result;
        };

        /** What a vehicle adds to a unit's menu: Dismount for one who rides, Mount beside a free one. `[{ name, symbol, enabled }]`. */
        Game_Fight.prototype.mountCommands = function(unit) {
            const list = [];
            if (!unit || !unit.party || !this.isPlayerUnit(unit)) return list;
            if (unit.aboard > 0) {
                // A passenger: Drive when nobody does (the vehicle left where it stood), and Dismount.
                const event = $gameMap.event(unit.aboard), battler = event ? V.battler(event) : null;
                if (event && !M.riddenBy(this, event) && !(battler && battler.isDead()) && this.character(unit) !== player()) list.push({ name: f.term("drive"), symbol: "drive", enabled: true });
                list.push({ name: f.term("dismount"), symbol: "dismount", enabled: !this.commandReason("dismount") });
            } else if (M.of(unit)) list.push({ name: f.term("dismount"), symbol: "dismount", enabled: !this.commandReason("dismount") });
            else if (M.near(this, unit) || M.nearSeat(this, unit)) list.push({ name: f.term("mount"), symbol: "mount", enabled: true });
            return list;
        };

        /** Why Dismount cannot be chosen, as a term key; "" when it can. */
        Game_Fight.prototype.mountReason = function(symbol) {
            const unit = this.unit(this._act.unitId), character = this.character(unit);
            if (!unit || !character) return "";
            if (symbol === "dismount") return this.freeSpotNear(character.x, character.y, 1) ? "" : "whyNoRoom";
            return "";
        };

        /** The vehicle a unit rides when it can attack for itself (Attack then asks whose attack it is to be), else null. */
        Game_Fight.prototype.vehicleAttacker = function(unit) {
            const battler = f.mountBattler(unit);
            return battler && !battler.isDead() && battler.canAttack() && M.armed(battler) ? battler : null;
        };

        /** A skill list for the unit: its own skills and then its vehicle's, or (Attack chosen by one who rides) whose attack. */
        Game_Fight.prototype.rideList = function(win, unit) {
            const act = this._act;
            // The two on an aimed cell, a rider and its vehicle: whose the action is to be.
            if (act && act.pick === "whom" && act.whom) {
                const pair = this.targetPair(act.whom.x, act.whom.y);
                if (pair) { M.list(win, this.battler(unit), this.battler(pair[1]), "whom", this.battler(pair[0])); return; }
            }
            const battler = f.mountBattler(unit), vehicle = battler && !battler.isDead() ? battler : null;
            M.list(win, this.battler(unit), vehicle, act && act.pick === "attack" ? "attack" : "skills");
        };

        //---------------------------------------------------------------------
        // The party's vehicles as things an action lands on: each that has a
        // battler is a unit of the battle's for that and nothing else (it has
        // no turn and holds no cell), under the id -(its event's).

        const units = { serial: -1, map: 0, count: -1, list: [], byEvent: new Map() };
        // A loaded game has the battle's number it was saved with: what was kept for that number in this
        // session (a vehicle wrecked before the load) is not its state, and is let go.
        if (typeof DataManager !== "undefined" && DataManager.extractSaveContents && !DataManager.extractSaveContents.__rrVehicleUnits) {
            const extract = DataManager.extractSaveContents;
            DataManager.extractSaveContents = function() {
                const out = extract.apply(this, arguments);
                units.serial = -1; units.byEvent.clear(); units.list = [];
                return out;
            };
            DataManager.extractSaveContents.__rrVehicleUnits = true;
        }
        /** The party's vehicles on this map that have battlers, as `{ id, vehicle: true, eventId, team: "ally" }`. The same objects for the battle's length. */
        Game_Fight.prototype.vehicleUnits = function() {
            const events = V.list(), map = $gameMap ? $gameMap._mapId : 0;
            if (units.serial === this._serial && units.map === map && units.count === events.length) return units.list;
            if (units.serial !== this._serial || units.map !== map) units.byEvent.clear();
            units.serial = this._serial; units.map = map; units.count = events.length;
            units.list = [];
            if (!this._active) return units.list;
            for (const event of events) {
                if (event._erased || V.scenery(event) || !V.battler(event) || this.unitOfEvent(event._eventId)) continue;
                let unit = units.byEvent.get(event._eventId);
                if (!unit) { unit = { id: -event._eventId, vehicle: true, eventId: event._eventId, team: "ally", party: false, defeated: false, gone: false }; units.byEvent.set(event._eventId, unit); }
                units.list.push(unit);
            }
            return units.list;
        };
        Game_Fight.prototype.vehicleUnit = function(eventId) {
            return this.vehicleUnits().find(unit => unit.eventId === eventId) || null;
        };
        Game_Fight.prototype.vehicleBattler = function(unit) {
            const event = unit && $gameMap ? $gameMap.event(unit.eventId) : null;
            return event ? V.battler(event) : null;
        };
        /** The unit that rides a vehicle, or null. */
        Game_Fight.prototype.vehicleRider = function(unit) {
            return unit ? this._units.find(other => !other.gone && other.mount === unit.eventId) || null : null;
        };
        /** Whether a unit is kept inside what it rides, and that still stands: the other side's actions land on the vehicle. */
        Game_Fight.prototype.isShielded = function(unit) {
            // A passenger is inside, while its vehicle stands.
            if (unit && unit.aboard > 0) { const event = $gameMap.event(unit.aboard), battler = event ? V.battler(event) : null; return !battler || battler.isAlive(); }
            if (!unit || !(unit.mount > 0)) return false;
            const event = M.of(unit), battler = event ? V.battler(event) : null;
            return !!battler && battler.isAlive() && V.riderInside(event);
        };
        /** Which of a rider and its vehicle an action for one of them lands on when nobody chose: the one with the lesser share of its life left (the rider at a tie). */
        Game_Fight.prototype.pairTarget = function(rider, vehicle) {
            const a = this.battler(rider), b = this.battler(vehicle);
            if (!a || !b) return a ? rider : vehicle;
            return b.hpRate() < a.hpRate() ? vehicle : rider;
        };

        // One who falls in the saddle falls out of it: the vehicle stays where it stood, in nobody's way.
        const defeat = Game_Fight.prototype.defeat;
        Game_Fight.prototype.defeat = function(unit) {
            const was = unit && unit.defeated;
            const result = defeat.apply(this, arguments);
            if (unit && !unit.vehicle && !was && unit.defeated && unit.aboard > 0) {
                const character = this.character(unit), spot = character ? this.freeSpotNear(character.x, character.y, 1) || { x: character.x, y: character.y } : null;
                if (spot) M.leave(this, unit, spot.x, spot.y);
                this.touch();
            }
            if (unit && !unit.vehicle && !was && unit.defeated && unit.mount > 0) {
                const character = this.character(unit), event = M.of(unit);
                if (character && event && M.dismount(this, unit, character.x, character.y)) { event._through = true; this.touch(); }
            }
            return result;
        };

        /** A vehicle's battler fell: it is a wreck where it stands, and whoever rode it is on its feet beside it. */
        Game_Fight.prototype.wreckVehicle = function(unit) {
            const event = $gameMap.event(unit.eventId), rider = this.vehicleRider(unit);
            if (!event) return;
            // Its passengers are out on foot round it.
            for (const other of this._units) {
                if (other.gone || other.aboard !== unit.eventId) continue;
                const spot = this.freeSpotNear(event.x, event.y, 1) || { x: event.x, y: event.y };
                M.leave(this, other, spot.x, spot.y);
            }
            if (rider) {
                const character = this.character(rider);
                const spot = character ? this.freeSpotNear(character.x, character.y, 1) || { x: character.x, y: character.y } : null;
                if (spot && M.dismount(this, rider, spot.x, spot.y) && spot.x === event._x && spot.y === event._y) event._through = true;
                // Its turn, if this is it: it has been put down, and that was its move.
                const act = this._act;
                if (act && act.unitId === rider.id && act.player) { act.moved = true; act.locked = true; act.steps = 0; }
            }
            M.wreck(event, true);
            // Kept on the battle, which a save keeps: the units above are this session's and are let go by a load
            // or a map change, and a vehicle wrecked before either was never mended when the battle was won
            // (audit, 2026-12-06).
            if (!this._rrWrecked || this._rrWrecked.serial !== this._serial) this._rrWrecked = { serial: this._serial, events: {} };
            this._rrWrecked.events[$gameMap.mapId() + ":" + unit.eventId] = true;
            if (typeof SoundManager !== "undefined" && SoundManager.playActorCollapse) SoundManager.playActorCollapse();
            if (f.forgetFootprints) f.forgetFootprints();
            this.touch();
        };
        /** A wreck brought back stands again. */
        Game_Fight.prototype.mendVehicle = function(unit) {
            M.wreck($gameMap.event(unit.eventId), false);
            if (this._rrWrecked && this._rrWrecked.events) delete this._rrWrecked.events[$gameMap.mapId() + ":" + unit.eventId];
            this.touch();
        };
        /** The battle is over and the fallen get up: so do the vehicles wrecked in it, as far. */
        Game_Fight.prototype.reviveVehicles = function() {
            const wrecked = this._rrWrecked && this._rrWrecked.serial === this._serial ? this._rrWrecked.events : {};
            const mapId = $gameMap.mapId();
            for (const unit of units.serial === this._serial ? units.list : []) {
                const battler = this.battler(unit);
                if (!(unit.defeated || wrecked[mapId + ":" + unit.eventId]) || !battler || !battler.isDead()) continue;
                battler.setHp(1);
                unit.defeated = false;
                M.wreck($gameMap.event(unit.eventId), false);
            }
            // Wrecked in this battle on this map, with no unit made for them in this session (a load, a return):
            for (const key of Object.keys(wrecked)) {
                const [map, eventId] = key.split(":").map(Number), event = map === mapId ? $gameMap.event(eventId) : null;
                const battler = event ? V.battler(event) : null;
                if (!battler || !battler.isDead()) continue;
                battler.setHp(1);
                M.wreck(event, false);
            }
            this._rrWrecked = null;
        };

        /** The vehicle's own attack, aimed at once (a HUD with its own lists; a script). */
        Game_Fight.prototype.commandVehicleAttack = function() {
            if (!this.playerStage("command") || !this.awaitsPlayer()) return false;
            const battler = this.vehicleAttacker(this.unit(this._act.unitId));
            if (!battler) return false;
            return this.aim("skill", battler.attackSkillId(), "vehicle");
        };

        // Getting on or off is the unit's move for the turn: it may still act from where it then is.
        const settle = function(fight, unit) {
            const act = fight._act, character = fight.character(unit);
            act.steps = 0;
            act.moved = true;
            act.locked = true;
            act.origin = { x: character.x, y: character.y, d: character.direction(), height: f.Grid && f.Grid.heightOf ? f.Grid.heightOf(character) : 0 };
            if (f.forgetFootprints) f.forgetFootprints();
            if (f.Input && f.Input.used) f.Input.used();
            fight.setCursor(character.x, character.y, act.origin.height);
            fight._progress = true;
            fight.touch();
        };

        Game_Fight.prototype.commandMount = function() {
            if (!this.playerStage("command") || !this.awaitsPlayer()) return false;
            const unit = this.unit(this._act.unitId), event = M.near(this, unit);
            if (event) { if (!M.mount(this, unit, event)) return false; }
            else {
                // Beside one that is driven with a seat free: in as a passenger.
                const seat = M.nearSeat(this, unit);
                if (!seat || !M.join(this, unit, seat)) return false;
            }
            settle(this, unit);
            return true;
        };

        /** A passenger takes the wheel of a vehicle nobody drives: its rider from here, the vehicle its to move. */
        Game_Fight.prototype.commandDrive = function() {
            if (!this.playerStage("command") || !this.awaitsPlayer()) return false;
            const unit = this.unit(this._act.unitId), event = unit && unit.aboard > 0 ? $gameMap.event(unit.aboard) : null;
            const character = this.character(unit);
            if (!event || !character || character === player() || M.riddenBy(this, event)) return false;
            unit.aboard = 0; unit.seat = 0;
            character._rrAboard = false; character._rrPassenger = 0;
            character.setOpacity(255);
            if (!M.mount(this, unit, event)) return false;
            settle(this, unit);
            return true;
        };

        Game_Fight.prototype.commandDismount = function() {
            if (!this.playerStage("command") || !this.awaitsPlayer()) return false;
            const unit = this.unit(this._act.unitId), character = this.character(unit);
            if (unit && unit.aboard > 0) {
                const spot = character ? this.freeSpotNear(character.x, character.y, 1) : null;
                if (!spot || !M.leave(this, unit, spot.x, spot.y)) return false;
                settle(this, unit);
                return true;
            }
            const spot = character && M.of(unit) ? this.freeSpotNear(character.x, character.y, 1) : null;
            if (!spot || !M.dismount(this, unit, spot.x, spot.y)) return false;
            settle(this, unit);
            return true;
        };
    };

    /** How far over a wrecked vehicle that leans (a motorcycle) lies, in radians. */
    M.WRECK_LEAN = 1.35;
    /** A vehicle lies wrecked (`on`), or stands again: one that leans goes over onto its stand's side. */
    M.wreck = function(event, on) {
        if (!event || !(event._rrVehicle > 0)) return;
        const type = V.type(event._rrVehicle);
        event._rrWreck = !!on;
        if (!type || type.leans !== false) event._rrLean = on ? -M.WRECK_LEAN : 0;
        event._rrSpeed = 0;
        event._rrPose = (event._rrPose || 0) + 1;
    };
    /** Every vehicle of the party's on this map is whole again (Recover All). */
    M.recover = function() {
        for (const event of V.list()) {
            const battler = V.battler(event);
            if (!battler) continue;
            battler.recoverAll();
            if (event._rrWreck) M.wreck(event, false);
        }
    };

    //-------------------------------------------------------------------------
    // A skill list for one who rides: its own skills and then the vehicle's
    // under the vehicle's name, or (Attack) whose attack it is to be. Each row
    // is used by the one it belongs to: the vehicle's cost in the vehicle's MP.

    // Rows that are no skill, shaped as one that does nothing and costs nothing: a plugin that draws every row of a
    // skill list as a skill (PSYCHRONIC_MegaSkillsMZ reads `damage.type`) draws them instead of stopping the game.
    const rowLike = extra => Object.assign({ id: 0, name: "", iconIndex: 0, description: "", stypeId: 0, scope: 0, occasion: 1, mpCost: 0, tpCost: 0,
        damage: { type: 0, elementId: 0, formula: "0", variance: 0, critical: false }, effects: [], note: "", meta: {} }, extra);
    const HEADER_NAME = rowLike({ rrRideHeader: "name" }), HEADER_STATS = rowLike({ rrRideHeader: "stats" });
    const WHOM_RIDER = rowLike({ rrWhom: "rider" }), WHOM_VEHICLE = rowLike({ rrWhom: "vehicle" });

    /**
     * Whether a vehicle has an attack of its own to offer: a weapon, or an attack skill other than the stock one
     * (an Attack Skill trait). One with neither would strike bare, the same Attack its rider has, and the menu asked
     * "whose attack" between two rows that did the same thing (the Demo's motorcycle, the owner, 2026-11-15).
     */
    M.armed = function(battler) {
        if (!battler) return false;
        const weapons = typeof battler.weapons === "function" ? battler.weapons() : [];
        if (weapons && weapons.some(Boolean)) return true;
        return typeof battler.attackSkillId === "function" && battler.attackSkillId() !== 1;
    };

    /**
     * What a skill list shows from its next refresh: `actor` alone (`vehicle` null), or with the vehicle it rides.
     * `mode`: "skills", "attack", "whom" (an action aimed where a rider and its vehicle both are: `rider` and
     * `vehicle` are those two, and the list asks which of them it is for), or "vehicle" (the vehicle's own command on
     * the battle screen: its attack and its skills alone, every one made by the vehicle).
     */
    M.list = function(win, actor, vehicle, mode, rider) {
        if (!win) return;
        if (vehicle) M.wrapDrawItem();
        win._rrRide = vehicle ? { actor, vehicle, mode: mode === "attack" || mode === "whom" || mode === "vehicle" ? mode : "skills", rider: rider || null } : null;
        win._rrVias = null;
    };
    const ridden = win => { const ride = win._rrVias ? win._rrRide : null; return ride && ride.vehicle ? ride : null; };
    /** Who uses row `index` of a list: "vehicle", or "" for the one who rides. */
    M.viaAt = (win, index) => (win && win._rrVias && win._rrVias[index] === "vehicle" ? "vehicle" : "");
    const userAt = (win, ride, index) => (M.viaAt(win, index) ? ride.vehicle : ride.actor);

    /** Whether a row can be chosen: its user can use it, and in a battle on the grid an attack has somebody in its reach. */
    M.rowEnabled = function(win, index) {
        const ride = ridden(win), item = win._data ? win._data[index] : null;
        if (!ride || !item || item.rrRideHeader) return false;
        if (item.rrWhom) return true;
        if (!userAt(win, ride, index).canUse(item)) return false;
        const fight = fightNow();
        if (ride.mode !== "attack" || !fight || !fight._active || !fight.isTactical || !fight.isTactical() || !fight.isHere()) return true;
        return fight.hasTargets("skill", item.id, M.viaAt(win, index) || undefined);
    };

    const installList = function() {
        if (typeof Window_SkillList === "undefined" || typeof Window_SkillList.prototype.makeItemList !== "function" || Window_SkillList.prototype.makeItemList.__rrMount) return;
        const proto = Window_SkillList.prototype;
        const make = proto.makeItemList;
        proto.makeItemList = function() {
            const ride = this._rrRide && this._rrRide.vehicle && this._actor === this._rrRide.actor ? this._rrRide : null;
            this._rrVias = null;
            if (!ride) { make.call(this); return; }
            if (ride.mode === "attack") {
                this._data = [$dataSkills[ride.actor.attackSkillId()], $dataSkills[ride.vehicle.attackSkillId()]];
                this._rrVias = ["", "vehicle"];
                return;
            }
            if (ride.mode === "vehicle") {
                const data = M.armed(ride.vehicle) ? [$dataSkills[ride.vehicle.attackSkillId()]] : [];
                for (const skill of M.skillsOf(ride.vehicle)) data.push(skill);
                this._data = data;
                this._rrVias = data.map(() => "vehicle");
                return;
            }
            if (ride.mode === "whom") {
                this._data = [WHOM_RIDER, WHOM_VEHICLE];
                this._rrVias = ["", "vehicle"];
                return;
            }
            make.call(this);
            const own = M.skillsOf(ride.vehicle);
            if (!own.length) return;
            // The vehicle's begin on a row of their own, under its name and what it has to spend.
            const cols = Math.max(1, this.maxCols()), data = this._data, vias = data.map(() => "");
            const pad = () => { while (data.length % cols) { data.push(null); vias.push(""); } };
            pad();
            data.push(HEADER_NAME); vias.push("vehicle");
            if (cols > 1) { data.push(HEADER_STATS); vias.push("vehicle"); pad(); }
            for (const skill of own) { data.push(skill); vias.push("vehicle"); }
            this._rrVias = vias;
        };
        proto.makeItemList.__rrMount = true;

        const enabled = proto.isCurrentItemEnabled;
        proto.isCurrentItemEnabled = function() {
            return ridden(this) ? M.rowEnabled(this, this.index()) : enabled.call(this);
        };

        M.wrapDrawItem();
    };
    /**
     * The skill list's drawItem goes through M.drawRow, over whatever drawItem is there now: a plugin loaded after the
     * runtime that replaces it (PSYCHRONIC_MegaSkillsMZ) drew the rider's rows as skills, and stopped the game on
     * "which of the two" (owner, 2026-12-16). Asked again each time a list is made for one who rides (M.list).
     */
    M.wrapDrawItem = function() {
        if (typeof Window_SkillList === "undefined") return;
        const proto = Window_SkillList.prototype, drawItem = proto.drawItem;
        if (typeof drawItem !== "function" || drawItem.__rrMount) return;
        proto.drawItem = function(index) {
            if (!M.drawRow(this, index, drawItem)) drawItem.call(this, index);
        };
        proto.drawItem.__rrMount = true;
    };

    /**
     * Draws row `index` of a list made for one who rides (whose attack, whom an action is for, the vehicle's own
     * skills under its name); false for a list that is not one, which the caller draws as it would. `base` draws a
     * plain skill row (read for the one whose skill it is). Called by the stock list's drawItem and by the battle's
     * own skill window (reactor_fight_tactical.js), which a plugin that replaces the stock drawItem does not reach.
     */
    M.drawRow = function(win, index, base) {
        const ride = ridden(win), item = ride ? win._data[index] : null;
        if (!ride) return false;
        if (!item) return true;
        const rect = win.itemLineRect(index), user = userAt(win, ride, index);
        if (item.rrWhom) {
            // One of the two on the cell: its name and its life.
            const who = item === WHOM_VEHICLE ? ride.vehicle : ride.rider, life = who ? TextManager.hpA + " " + who.hp + "/" + who.mhp : "";
            const lifeWidth = Math.min(win.textWidth(life) + 8, Math.floor(rect.width * 0.55));
            win.changePaintOpacity(true);
            win.resetTextColor();
            win.drawText(who ? who.name() : "", rect.x, rect.y, rect.width - lifeWidth);
            win.changeTextColor(ColorManager.systemColor());
            win.drawText(life, rect.x + rect.width - lifeWidth, rect.y, lifeWidth, "right");
            win.resetTextColor();
            return true;
        }
        if (item.rrRideHeader) {
            // Its name, and its MP and TP: what its skills are paid from.
            win.changePaintOpacity(true);
            const stats = TextManager.mpA + " " + ride.vehicle.mp + "   " + TextManager.tpA + " " + ride.vehicle.tp;
            if (item === HEADER_NAME) {
                win.changeTextColor(ColorManager.systemColor());
                const both = win.maxCols() <= 1, statsWidth = both ? win.textWidth(stats) + 8 : 0;
                win.drawText(ride.vehicle.name(), rect.x, rect.y, rect.width - statsWidth);
                win.resetTextColor();
                if (both) win.drawText(stats, rect.x, rect.y, rect.width, "right");
            } else win.drawText(stats, rect.x, rect.y, rect.width, "right");
            return true;
        }
        if (ride.mode === "vehicle" && item.id === ride.vehicle.attackSkillId()) {
            // The vehicle's attack under its weapon's name (the list is the vehicle's: whose it is goes without saying).
            const weapon = ride.vehicle.weapons()[0];
            win.changePaintOpacity(M.rowEnabled(win, index));
            win.drawItemName(weapon || item, rect.x, rect.y, rect.width);
            win.changePaintOpacity(true);
            return true;
        }
        if (ride.mode === "attack") {
            // The weapon it is made with (the attack's own name without one), and whose it is.
            // Whose first, on the left where the eye starts: at the right edge the name was easy to miss, and two rows
            // both reading "Attack" did not say which was which (the owner, 2026-11-15 and 2026-11-29).
            const weapon = user.weapons()[0], who = user.name() + ":", whoWidth = Math.min(win.textWidth(who) + 8, Math.floor(rect.width * 0.5));
            win.changePaintOpacity(M.rowEnabled(win, index));
            win.changeTextColor(ColorManager.systemColor());
            win.drawText(who, rect.x, rect.y, whoWidth);
            win.resetTextColor();
            win.drawItemName(weapon || item, rect.x + whoWidth, rect.y, rect.width - whoWidth);
            win.changePaintOpacity(true);
            return true;
        }
        // As the stock row, read for the one whose skill it is.
        const actor = win._actor;
        win._actor = user;
        try { base.call(win, index); } finally { win._actor = actor; }
        return true;
    };

    //-------------------------------------------------------------------------
    // Crews on the battle screen (Classic). Owner, 2026-12-11: a vehicle that carries more than one, in a Classic
    // battle as in a Tactical one.
    //
    // A battle begun aboard has a crew for each vehicle the party rides: the leader's, the leader driving (seat 0) and
    // the followers who rode with it in the passenger seats in the party's order, as many as it seats (V.seatsOf); and
    // each follower's own. Who sits where is the battle's (`BattleManager._rrCrews`, plain data), changed by Get out,
    // Get in and Drive; the ride on the map is as it was when the battle ends. The vehicle acts on its driver's turn,
    // by a command of its own under its name. Aboard:
    //   - a small vehicle (one that fits a party member's place: a motorcycle) stands where its driver does, and its
    //     driver rides it up to what it strikes; anyone else aboard keeps a seat;
    //   - a larger one stands side on behind the party's line with its crew seated in it (unseen where its riders sit
    //     inside), and nobody aboard leaves it: no close-up attack is offered there, and the other side strikes the
    //     vehicle, not whom it carries.
    // A wreck puts its crew out on foot. Its guns fire from its hardpoints (model.json › vehicle.hardpoints), else
    // from two at its nose.

    /** How long and how wide a vehicle may be, in tiles, and still stand in one party member's place. */
    M.SMALL_LENGTH = 3.2;
    M.SMALL_WIDTH = 2.2;
    /** How far behind the party's line a larger vehicle's side stands, in tiles. */
    M.BEHIND = 1.2;

    const inBattleNow = () => typeof $gameParty !== "undefined" && !!$gameParty && $gameParty.inBattle();
    const sizes = new Map();
    /** A vehicle's reach from its middle forward and back, and its half width, in tiles (Drive.axles, by its type and model). */
    M.sizeOf = function(event) {
        const known = sizes.get(event._rrVehicle);
        if (known) return known;
        const out = { front: 1.2, rear: 1.2, radius: 0.45 }, D = V.Drive;
        if (D && typeof D.axles === "function") { try { D.axles(event, V.type(event._rrVehicle), out); } catch (error) { /* the guess */ } }
        const size = { front: out.front, rear: out.rear, half: out.radius };
        sizes.set(event._rrVehicle, size);
        return size;
    };
    /** Whether a vehicle stands in one party member's place (a motorcycle), not behind the line. */
    M.small = function(event) {
        const size = M.sizeOf(event);
        return size.front + size.rear <= M.SMALL_LENGTH && size.half * 2 <= M.SMALL_WIDTH;
    };
    /** Whether whom a vehicle carries is out of the other side's reach: kept inside it, or aboard a large one. */
    M.shields = function(event) {
        return !!event && (V.riderInside(event) || !M.small(event));
    };

    /** The crews of the battle on the battle screen (an array, empty on foot), or null outside one. */
    M.crews = function() {
        const list = typeof BattleManager !== "undefined" ? BattleManager._rrCrews : undefined;
        return Array.isArray(list) && inBattleNow() ? list : null;
    };
    /** A crew's vehicle on this map, or null. */
    M.crewEvent = function(crew) {
        if (!crew || typeof $gameMap === "undefined" || !$gameMap || $gameMap.mapId() !== crew.map) return null;
        const event = $gameMap.event(crew.id);
        return event && event._rrVehicle > 0 && !event._erased ? event : null;
    };
    /** Where an actor sits in a battle on the battle screen: `{ crew, seat }` (seat 0 drives), or null on foot. */
    M.seatOf = function(actor) {
        const crews = M.crews();
        const id = crews && actor && typeof actor.actorId === "function" && !actor._rrVehicleIdentity ? actor.actorId() : 0;
        if (!id) return null;
        for (const crew of crews) { const seat = crew.seats.indexOf(id); if (seat >= 0) return { crew, seat }; }
        return null;
    };
    /** Whether an actor rides its vehicle up to what it strikes: the driver of a small one. */
    M.ridesUp = function(actor) {
        const at = M.seatOf(actor), event = at ? M.crewEvent(at.crew) : null;
        return !!event && at.seat === 0 && M.small(event);
    };

    /** The battle begins: a crew for each vehicle the party rides, from who rides where on the map. */
    M.formCrews = function() {
        if (typeof BattleManager === "undefined") return;
        BattleManager._rrCrews = [];
        closeUps.clear();
        sizes.clear();
        const p = player(), fight = fightNow();
        if (!p || p._vehicleType !== "reactor" || (fight && fight._active) || typeof $gameParty === "undefined" || typeof $gameMap === "undefined" || !$gameMap) return;
        const members = $gameParty.battleMembers(), index = new Map(members.map((actor, i) => [actor.actorId(), i]));
        const crews = BattleManager._rrCrews, mapId = $gameMap.mapId(), lead = V.ridden(), leader = $gameParty.leader();
        if (lead) {
            const seats = new Array(V.seatsOf(lead)).fill(0);
            if (leader && index.has(leader.actorId())) seats[0] = leader.actorId();
            let next = 1;
            for (const follower of followersOf(p)) {
                const actor = follower.actor && follower.actor();
                if (next >= seats.length || !actor || !index.has(actor.actorId()) || !follower._rrAboard || follower._rrSeated || follower._rrHidden) continue;
                seats[next++] = actor.actorId();
            }
            crews.push({ map: mapId, id: lead._eventId, seats, slot: seats[0] ? index.get(seats[0]) : 0, slots: seats.filter(Boolean).map(id => index.get(id)) });
        }
        for (const follower of followersOf(p)) {
            const ride = follower._rrSeated ? follower._rrRide : null, actor = follower.actor && follower.actor();
            const event = ride && ride.map === mapId ? $gameMap.event(ride.id) : null;
            if (!event || !(event._rrVehicle > 0) || !actor || !index.has(actor.actorId())) continue;
            const seats = new Array(V.seatsOf(event)).fill(0);
            seats[0] = actor.actorId();
            crews.push({ map: mapId, id: event._eventId, seats, slot: index.get(actor.actorId()), slots: [index.get(actor.actorId())] });
        }
    };

    /** The battlers of the vehicles the party rides: each crew's in a battle on the battle screen, else the leader's and the followers' own. */
    M.partyVehicles = function() {
        const out = [], crews = M.crews();
        const take = event => { const battler = event ? V.battler(event) : null; if (battler && out.indexOf(battler) < 0) out.push(battler); };
        if (crews) { for (const crew of crews) take(M.crewEvent(crew)); return out; }
        if (typeof $gameParty === "undefined" || !$gameParty) return out;
        for (const actor of $gameParty.members()) take(M.rideOf(actor));
        return out;
    };

    /** Whether a crew's vehicle takes one more: there, whole, with a seat free. */
    M.boardable = function(crew) {
        const event = M.crewEvent(crew), battler = event ? V.battler(event) : null;
        return !!event && !(battler && battler.isDead()) && crew.seats.indexOf(0) >= 0;
    };
    /** The crew one on foot could get into: the first with a seat free. */
    M.boardableCrew = function() {
        const crews = M.crews();
        return crews ? crews.find(M.boardable) || null : null;
    };
    /** One aboard is on foot from here, at its own place in the line. */
    M.getOut = function(actor) {
        const at = M.seatOf(actor);
        if (!at) return false;
        at.crew.seats[at.seat] = 0;
        M.crewChanged(actor);
        return true;
    };
    /** One on foot takes the first seat free (the driver's when it is empty). */
    M.getIn = function(actor, crew) {
        if (!crew || M.seatOf(actor) || !M.boardable(crew)) return false;
        crew.seats[crew.seats.indexOf(0)] = actor.actorId();
        M.crewChanged(actor);
        return true;
    };
    /** A passenger takes the empty driver's seat. */
    M.drive = function(actor) {
        const at = M.seatOf(actor);
        if (!at || at.seat === 0 || at.crew.seats[0]) return false;
        at.crew.seats[0] = actor.actorId();
        at.crew.seats[at.seat] = 0;
        M.crewChanged(actor);
        return true;
    };
    /** A wreck: everyone aboard is on foot. */
    M.eject = function(crew) {
        const members = typeof $gameParty !== "undefined" ? $gameParty.battleMembers() : [];
        for (let seat = 0; seat < crew.seats.length; seat++) {
            const id = crew.seats[seat];
            if (!id) continue;
            crew.seats[seat] = 0;
            const actor = members.find(member => member.actorId() === id);
            if (actor) M.crewChanged(actor);
        }
    };
    /** Who sits where changed for `actor`: its place in the battle room is worked out again (B.position, from its seat). */
    M.crewChanged = function(actor) {
        const ss = typeof BattleManager !== "undefined" ? BattleManager._spriteset : null;
        if (ss && typeof ss.findTargetSprite === "function") {
            const sprite = ss.findTargetSprite(actor);
            if (sprite) delete sprite._reactorRoomPosition;
        }
        if (typeof BattleManager !== "undefined" && BattleManager.refreshStatus) BattleManager.refreshStatus();
        // A command window open on someone: what it offers is drawn again (a wreck leaves no vehicle to command).
        const scene = typeof SceneManager !== "undefined" ? SceneManager._scene : null, win = scene && scene._actorCommandWindow;
        if (win && win._actor && win.isOpen && win.isOpen()) win.refresh();
    };

    // Whether an actor's action goes up to its target (its sequence moves the user to it), by actor and item.
    const closeUps = new Map();
    /** Whether `item` used by `actor` goes up to the target: a move of the user to its target in the sequence it plays. */
    M.closeUp = function(actor, item) {
        const P = root.ReactorBattlePresentation;
        if (!P || typeof P.sequence !== "function" || !item || typeof Game_Action === "undefined" || typeof DataManager === "undefined") return false;
        const key = actor.actorId() + (DataManager.isSkill(item) ? ":s" : ":i") + item.id;
        if (closeUps.has(key)) return closeUps.get(key);
        let near = false;
        try {
            const action = new Game_Action(actor);
            action.setItemObject(item);
            const sequence = P.sequence(actor, action);
            near = !!(sequence && Array.isArray(sequence.steps) && sequence.steps.some(step => step && step.type === "move"
                && (!step.role || step.role === "user") && (step.anchor === "target" || step.anchor === "approach")));
        } catch (error) { near = false; }
        closeUps.set(key, near);
        return near;
    };
    /**
     * Whether a battler keeps its place in the battle room through its action (ReactorBattlePresentation.heldInPlace):
     * one aboard, except the driver of a small vehicle at its own action (it rides up), and a driver whose vehicle acts.
     */
    M.pinned = function(battler) {
        const at = battler && typeof battler.isActor === "function" && battler.isActor() ? M.seatOf(battler) : null;
        if (!at) return false;
        if (acting && acting.actor === battler) return true;
        return !(at.seat === 0 && M.ridesUp(battler));
    };

    //-------------------------------------------------------------------------
    // The battle screen (Classic).

    /** Who rides a crew's vehicle (`battler` its battler) in a battle on the battle screen: its driver, else the first seated. */
    M.riderOfVehicle = function(battler) {
        const crews = M.crews();
        if (!crews || !battler || !battler._rrVehicleIdentity || typeof $gameActors === "undefined") return null;
        for (const crew of crews) {
            const event = M.crewEvent(crew), own = event ? V.battler(event) : null;
            if (!own || own._rrVehicleIdentity !== battler._rrVehicleIdentity) continue;
            const seated = crew.seats.find(Boolean);
            return seated ? $gameActors.actor(seated) : null;
        }
        return null;
    };

    /** The vehicle an actor rides while the party is aboard on the map: the leader's, or a follower's own. Null on foot. */
    M.rideOf = function(actor) {
        // In a battle on the battle screen: the vehicle of the crew it is in, driving or not.
        if (M.crews()) { const at = M.seatOf(actor); return at ? M.crewEvent(at.crew) : null; }
        const p = player(), fight = fightNow();
        if (!actor || !p || p._vehicleType !== "reactor" || typeof $gameParty === "undefined" || !$gameParty) return null;
        // (A battle on the map has units: `M.of`.)
        if (fight && fight._active) return null;
        const lead = V.ridden();
        if (!lead) return null;
        if (actor === $gameParty.leader()) return lead;
        for (const follower of followersOf(p)) {
            const ride = follower._rrSeated ? follower._rrRide : null;
            if (!ride || !follower.actor || follower.actor() !== actor) continue;
            const event = ride.map === $gameMap._mapId ? $gameMap.event(ride.id) : null;
            return event && event._rrVehicle > 0 ? event : null;
        }
        return null;
    };

    /** That vehicle's battler while it can act, for its driver: null on foot, for a passenger, a vehicle with none, and a wreck. */
    M.battlerOf = function(actor) {
        const at = M.crews() ? M.seatOf(actor) : null;
        if (at && at.seat !== 0) return null;
        const event = M.rideOf(actor), battler = event ? V.battler(event) : null;
        return battler && !battler.isDead() ? battler : null;
    };

    /** The battler of the vehicle an actor rides, standing or wrecked; null on foot and for a vehicle with none. */
    M.vehicleOf = function(actor) {
        const event = M.rideOf(actor);
        return event ? V.battler(event) || null : null;
    };

    /**
     * The targets of an action on the battle screen, with the vehicles the party rides among them. An action for one:
     * the vehicle in its rider's place when the player chose it (`_rrVehicleTarget`), when the rider is kept inside it
     * and the other side strikes, or when the other side strikes and it has the lesser share of its life left. An
     * action for all: each rider's vehicle with its rider, and in place of one kept inside when the other side strikes.
     */
    M.withVehicles = function(action, targets) {
        if (!Array.isArray(targets) || !targets.length) return targets;
        const subject = action.subject(), hostile = action.isForOpponent() && !!subject && typeof subject.isEnemy === "function" && subject.isEnemy();
        const chosen = action._rrVehicleTarget || "", dead = action.isForDeadFriend();
        let out = null;
        for (let i = 0; i < targets.length; i++) {
            const target = targets[i];
            const event = target && typeof target.isActor === "function" && target.isActor() && !target._rrVehicleIdentity ? M.rideOf(target) : null;
            const vehicle = event ? V.battler(event) : null;
            if (!vehicle) { if (out) out.push(target); continue; }
            if (!out) out = targets.slice(0, i);
            const fits = dead ? vehicle.isDead() : vehicle.isAlive();
            // (Kept inside it, or aboard one too large to strike past: the vehicle is struck. M.shields.)
            const inside = hostile && fits && (M.crews() ? M.shields(event) : V.riderInside(event));
            if (action.isForAll()) {
                if (!inside) out.push(target);
                if (fits && !out.includes(vehicle)) out.push(vehicle);
            } else if (chosen) out.push(chosen === vehicle._rrVehicleIdentity && fits ? vehicle : target);
            else out.push(inside || (hostile && fits && vehicle.hpRate() < target.hpRate()) ? vehicle : target);
        }
        return out || targets;
    };

    /** After a battle on the battle screen: wrecks mended (`won`, and the game lets the fallen get up), and nobody rides a wreck out of it. */
    M.afterClassic = function(won) {
        const p = player(), f = F();
        if (!p || p._vehicleType !== "reactor" || typeof $gameParty === "undefined") return;
        const mends = won && !(f && f.systemSettings && f.systemSettings().reviveAfterBattle === false);
        const riding = [];
        const lead = V.ridden();
        if (lead) riding.push([null, lead]);
        for (const follower of followersOf(p)) {
            const ride = follower._rrSeated ? follower._rrRide : null, event = ride && ride.map === $gameMap._mapId ? $gameMap.event(ride.id) : null;
            if (event) riding.push([follower, event]);
        }
        for (const [follower, event] of riding) {
            const battler = V.battler(event);
            if (!battler || battler.isAlive()) continue;
            if (mends) { battler.setHp(1); continue; }
            // Put off it: a follower where it sat, the leader beside it with the rest of the party.
            if (follower) V.unseatFollower(follower);
            else V.dismountForBattle();
            M.wreck(event, true);
        }
    };

    // The action playing now that an actor makes with its vehicle: `{ actor, via }`.
    let acting = null;
    // Set while that action is paid for: the vehicle pays, not its rider.
    let paying = null;

    const installClassic = function() {
        if (typeof Window_ActorCommand === "undefined" || typeof Scene_Battle === "undefined" || typeof BattleManager === "undefined") return;
        if (Window_ActorCommand.prototype.canChooseAttack) return;
        /** The vehicle an actor rides when it can attack for itself, else null. */
        M.attackerOf = function(actor) {
            const battler = M.battlerOf(actor);
            return battler && battler.canAttack() && M.armed(battler) ? battler : null;
        };

        /** Attack can be chosen by one who can attack, or (outside a battle with crews) whose vehicle can. */
        Window_ActorCommand.prototype.canChooseAttack = function() {
            const actor = this._actor;
            if (M.crews()) return !!actor && actor.canAttack();
            return !!actor && (actor.canAttack() || !!M.attackerOf(actor));
        };

        // The vehicle's own command under its name for its driver, after Attack; Dismount for anyone aboard, Drive for
        // a passenger when the driver's seat is empty, and Mount for one on foot when a vehicle has a seat free: before
        // Escape. Added after the list is made, so a Battle HUD's own command list (ReactorUI) has them too.
        M.crewCommands = function(win) {
            const actor = win._actor, crews = M.crews();
            if (!actor || !crews || !Array.isArray(win._list)) return;
            const list = win._list, at = M.seatOf(actor), find = symbol => list.findIndex(row => row.symbol === symbol);
            const beforeEscape = row => {
                const escape = [find("escape"), find("rrEscape")].filter(i => i >= 0);
                if (escape.length) list.splice(Math.min(...escape), 0, row); else list.push(row);
            };
            // Written as the rows round them are: with an icon where they have one (\I[n], a Battle HUD's labels), in
            // capitals where they are.
            const plain = row => String(row.name || "").replace(/\\i\[\d+\]/gi, "").trim();
            const iconed = list.some(row => /^\s*\\i\[\d+\]/i.test(String(row.name || "")));
            const worded = list.filter(row => /[a-z]/i.test(plain(row)));
            const capitals = worded.length > 0 && worded.every(row => plain(row) === plain(row).toUpperCase());
            const styled = (text, icon) => (iconed && icon > 0 ? "\\I[" + icon + "] " : "") + (capitals ? text.toUpperCase() : text);
            const ICONS = { vehicle: 502, mount: 502, dismount: 575, drive: 502 };
            const term = key => styled(F() && typeof F().term === "function" ? F().term(key) : key, ICONS[key]);
            const vehicle = at && at.seat === 0 ? M.battlerOf(actor) : null;
            if (vehicle && (M.armed(vehicle) || M.skillsOf(vehicle).length)) {
                const weapon = vehicle.weapons()[0];
                const row = { name: styled(vehicle.name(), weapon && weapon.iconIndex > 0 ? weapon.iconIndex : ICONS.vehicle), symbol: "rrVehicle", enabled: vehicle.canMove(), ext: null }, attack = find("attack");
                if (attack >= 0) list.splice(attack + 1, 0, row); else list.unshift(row);
            }
            if (at) {
                const event = M.crewEvent(at.crew), battler = event ? V.battler(event) : null;
                if (at.seat > 0 && !at.crew.seats[0] && event && !(battler && battler.isDead())) beforeEscape({ name: term("drive"), symbol: "rrDrive", enabled: true, ext: null });
                beforeEscape({ name: term("dismount"), symbol: "rrGetOut", enabled: true, ext: null });
            } else if (actor.isAlive() && M.boardableCrew()) beforeEscape({ name: term("mount"), symbol: "rrGetIn", enabled: true, ext: null });
        };
        // Added as the list is drawn, once each time it is made: a project's plugin may replace the window's refresh
        // (the Demo's PSYCHRONIC_ControlTextMZ does), and a Battle HUD its makeCommandList, but drawing reaches here.
        const paintCommands = Window_ActorCommand.prototype.paint;
        Window_ActorCommand.prototype.paint = function() {
            if (Array.isArray(this._list) && !this._list.rrCrew && M.crews()) {
                this._list.rrCrew = true;
                try { M.crewCommands(this); } catch (error) { console.warn("Vehicle crew commands:", error); }
            }
            return typeof paintCommands === "function" ? paintCommands.apply(this, arguments) : undefined;
        };

        const createActorCommandWindow = Scene_Battle.prototype.createActorCommandWindow;
        Scene_Battle.prototype.createActorCommandWindow = function() {
            if (typeof createActorCommandWindow === "function") createActorCommandWindow.apply(this, arguments);
            const win = this._actorCommandWindow;
            if (!win) return;
            win.setHandler("rrVehicle", this.rrCommandVehicle.bind(this));
            win.setHandler("rrGetOut", () => this.rrCrewCommand("out"));
            win.setHandler("rrGetIn", () => this.rrCrewCommand("in"));
            win.setHandler("rrDrive", () => this.rrCrewCommand("drive"));
        };
        /** The vehicle's command: its attack and its skills, each made by the vehicle and paid for from its MP and TP. */
        Scene_Battle.prototype.rrCommandVehicle = function() {
            const actor = BattleManager.actor(), vehicle = M.battlerOf(actor), list = this._skillWindow;
            if (!vehicle || !list) { this._actorCommandWindow.activate(); return; }
            choose(null);
            M.list(list, actor, vehicle, "vehicle");
            list.setActor(actor);
            list.refresh();
            list.show();
            list.activate();
            let first = 0;
            while (first < list.maxItems() - 1 && !M.rowEnabled(list, first)) first++;
            if (list.forceSelect) list.forceSelect(first); else list.select(first);
            this._statusWindow.hide();
            this._actorCommandWindow.hide();
        };
        /** Dismount, Mount and Drive: who sits where changes at once, and the same actor chooses again. */
        Scene_Battle.prototype.rrCrewCommand = function(kind) {
            const actor = BattleManager.actor(), win = this._actorCommandWindow;
            if (actor) {
                if (kind === "out") M.getOut(actor);
                else if (kind === "drive") M.drive(actor);
                else M.getIn(actor, M.boardableCrew());
            }
            win.refresh();
            win.select(Math.max(0, Math.min(win.index(), win.maxItems() - 1)));
            win.activate();
        };

        // A battle begun aboard: its crews. Over: none.
        const setupBattle = BattleManager.setup;
        BattleManager.setup = function() {
            const result = typeof setupBattle === "function" ? setupBattle.apply(this, arguments) : undefined;
            try { M.formCrews(); } catch (error) { this._rrCrews = []; console.warn("Vehicle crews:", error); }
            installPositions();
            return result;
        };
        const addAttack = Window_ActorCommand.prototype.addAttackCommand;
        Window_ActorCommand.prototype.addAttackCommand = function() {
            addAttack.apply(this, arguments);
            const row = this._list[this._list.length - 1];
            if (row && row.symbol === "attack") row.enabled = this.canChooseAttack();
        };

        // What is chosen from now on is the actor's own, or its vehicle's.
        const choose = function(battler) {
            const action = BattleManager.inputtingAction();
            if (action) { action._rrVehicleSubject = battler ? battler._rrVehicleIdentity : ""; action._rrVehicleTarget = ""; }
            return action;
        };

        // Attack by one whose vehicle can attack: the skill window lists the two attacks.
        const commandAttack = Scene_Battle.prototype.commandAttack;
        Scene_Battle.prototype.commandAttack = function() {
            // (With crews, Attack is the actor's own: the vehicle's is under the vehicle's own command.)
            const actor = BattleManager.actor(), vehicle = M.crews() ? null : M.attackerOf(actor), list = this._skillWindow;
            choose(null);
            if (!vehicle || !list) { M.list(list, actor, null); return commandAttack.apply(this, arguments); }
            M.list(list, actor, vehicle, "attack");
            list.setActor(actor);
            list.refresh();
            list.show();
            list.activate();
            if (list.forceSelect) list.forceSelect(M.rowEnabled(list, 0) ? 0 : 1); else list.select(0);
            this._statusWindow.hide();
            this._actorCommandWindow.hide();
        };

        // Skills: the actor's own, then its vehicle's.
        const commandSkill = Scene_Battle.prototype.commandSkill;
        Scene_Battle.prototype.commandSkill = function() {
            const actor = BattleManager.actor();
            choose(null);
            M.list(this._skillWindow, actor, M.crews() ? null : M.battlerOf(actor), "skills");
            const result = commandSkill.apply(this, arguments);
            // (The same actor and skill type as last time is not listed again by itself.)
            if (this._skillWindow) { this._skillWindow.refresh(); if (this._skillWindow.selectLast) this._skillWindow.selectLast(); }
            return result;
        };
        for (const name of ["commandGuard", "commandItem"]) {
            const stock = Scene_Battle.prototype[name];
            if (typeof stock !== "function") continue;
            Scene_Battle.prototype[name] = function() { choose(null); return stock.apply(this, arguments); };
        }

        // An ally chosen who rides a vehicle with a life of its own: the skill window asks which of the two it is for.
        const whomBack = function(scene) {
            const kept = scene._rrWhom, list = scene._skillWindow;
            scene._rrWhom = null;
            if (!kept || !list) return;
            list._rrRide = kept.ride;
            list._rrVias = null;
            list.refresh();
            if (!kept.shown) list.hide();
        };
        const onActorOk = Scene_Battle.prototype.onActorOk;
        Scene_Battle.prototype.onActorOk = function() {
            const action = BattleManager.inputtingAction(), win = this._actorWindow, list = this._skillWindow;
            const index = win ? win.index() : -1, target = win && typeof win.actor === "function" ? win.actor(index) : null;
            const vehicle = target ? M.vehicleOf(target) : null;
            if (action) action._rrVehicleTarget = "";
            // (For one who is down, a revival: only where one of the two is.)
            const asks = !!action && !!vehicle && !!list && action.isForOne() && (action.isForDeadFriend() ? vehicle.isDead() : vehicle.isAlive());
            if (!asks) return onActorOk.apply(this, arguments);
            this._rrWhom = { index, ride: list._rrRide || null, shown: !!list.visible };
            M.list(list, BattleManager.actor(), vehicle, "whom", target);
            list.setActor(BattleManager.actor());
            list.refresh();
            list.show();
            list.activate();
            if (list.forceSelect) list.forceSelect(0); else list.select(0);
            win.deactivate();
            win.hide();
        };
        const onSkillCancel = Scene_Battle.prototype.onSkillCancel;
        Scene_Battle.prototype.onSkillCancel = function() {
            if (!this._rrWhom) return onSkillCancel.apply(this, arguments);
            // Back from "which of the two" is the allies again.
            const index = this._rrWhom.index;
            whomBack(this);
            this._skillWindow.deactivate();
            this._actorWindow.show();
            this._actorWindow.activate();
            if (this._actorWindow.forceSelect) this._actorWindow.forceSelect(index); else this._actorWindow.select(index);
        };

        const onSkillOk = Scene_Battle.prototype.onSkillOk;
        Scene_Battle.prototype.onSkillOk = function() {
            const list = this._skillWindow, ride = list && list._rrVias ? list._rrRide : null;
            if (ride && ride.mode === "whom" && this._rrWhom) {
                const action = BattleManager.inputtingAction();
                action.setTarget(this._rrWhom.index);
                action._rrVehicleTarget = M.viaAt(list, list.index()) ? ride.vehicle._rrVehicleIdentity : "";
                whomBack(this);
                this.hideSubInputWindows();
                this.selectNextCommand();
                return;
            }
            if (!ride) { choose(null); return onSkillOk.apply(this, arguments); }
            const vehicle = M.viaAt(list, list.index()) ? ride.vehicle : null;
            if (!vehicle && ride.mode !== "attack") { choose(null); return onSkillOk.apply(this, arguments); }
            // The vehicle's skill, or an attack: not the actor's last skill.
            const action = choose(vehicle);
            action.setSkill(list.item().id);
            this.onSelectAction();
        };

        // Backing out of a target chosen from the two attacks goes back to them.
        const back = function(scene) {
            const list = scene._skillWindow, ride = list && list._rrVias ? list._rrRide : null;
            const symbol = scene._actorCommandWindow ? scene._actorCommandWindow.currentSymbol() : "";
            if (!ride || !((ride.mode === "attack" && symbol === "attack") || (ride.mode === "vehicle" && symbol === "rrVehicle"))) return;
            scene._actorCommandWindow.deactivate();
            scene._statusWindow.hide();
            list.show();
            list.activate();
        };
        const onEnemyCancel = Scene_Battle.prototype.onEnemyCancel;
        Scene_Battle.prototype.onEnemyCancel = function() { onEnemyCancel.apply(this, arguments); back(this); };
        const onActorCancel = Scene_Battle.prototype.onActorCancel;
        Scene_Battle.prototype.onActorCancel = function() { onActorCancel.apply(this, arguments); back(this); };

        // Who an action lands on: a rider and its vehicle are two in one place.
        if (typeof Game_Action !== "undefined" && !Game_Action.prototype.makeTargets.__rrMount) {
            const makeTargets = Game_Action.prototype.makeTargets;
            Game_Action.prototype.makeTargets = function() {
                const targets = makeTargets.apply(this, arguments);
                return typeof $gameParty !== "undefined" && $gameParty && $gameParty.inBattle() ? M.withVehicles(this, targets) : targets;
            };
            Game_Action.prototype.makeTargets.__rrMount = true;
        }

        // What lands on a vehicle shows over the one who rides it: the vehicle has no picture of its own in the battle.
        if (typeof Sprite_Battler !== "undefined" && typeof Sprite_Battler.prototype.setupDamagePopup === "function") {
            const setupDamagePopup = Sprite_Battler.prototype.setupDamagePopup;
            Sprite_Battler.prototype.setupDamagePopup = function() {
                setupDamagePopup.apply(this, arguments);
                const rider = this._battler;
                const vehicle = rider && typeof rider.isActor === "function" && rider.isActor() && !rider._rrVehicleIdentity ? M.vehicleOf(rider) : null;
                if (!vehicle || !vehicle.isDamagePopupRequested()) return;
                this._battler = vehicle;
                try { if (rider.isSpriteVisible()) this.createDamageSprite(); } finally { this._battler = rider; }
                vehicle.clearDamagePopup();
                vehicle.clearResult();
            };
        }

        // The battle is over: a wreck stands again after a win as the fallen do on the map (System > Battles), and
        // whoever would ride a wreck out of the battle is on foot beside it.
        const endBattle = BattleManager.endBattle;
        BattleManager.endBattle = function(result) {
            const out = endBattle.apply(this, arguments);
            // A battle that was lost but goes on mends the vehicle as it gets the party up, as the same loss on the map does.
            M.afterClassic(result === 0 || (result === 2 && !!this._canLose));
            // Its crews were its own: the ride on the map is as it was.
            this._rrCrews = undefined;
            return out;
        };

        // The action is the vehicle's: it pays for it, and the battle names it.
        const startAction = BattleManager.startAction;
        BattleManager.startAction = function() {
            const subject = this._subject, action = subject && typeof subject.currentAction === "function" ? subject.currentAction() : null;
            const via = action && action._rrVehicleSubject && !subject._rrVehicleIdentity ? V.battler(action._rrVehicleSubject) : null;
            acting = via ? { actor: subject, via } : null;
            paying = acting;
            try { return startAction.apply(this, arguments); } finally { paying = null; }
        };
        // Its attack, or a physical skill of its own, fires its guns as the action shows its animation: the rounds
        // cross to each target, the action waits for them (Spriteset_Battle.isBusy), and the animation plays on each
        // target as its round lands. (Fired from invokeAction they flew after the hit had played.)
        if (typeof Window_BattleLog !== "undefined") {
            const showAnimation = Window_BattleLog.prototype.showAnimation;
            Window_BattleLog.prototype.showAnimation = function(subject, targets, animationId) {
                const action = acting && subject === acting.actor ? BattleManager._action : null, item = action ? action.item() : null;
                const room = BattleManager._spriteset && BattleManager._spriteset._reactorRoom;
                if (item && room && !acting.fired && (action.isAttack() || item.hitType === 1)) {
                    const id = animationId < 0 ? acting.via.attackAnimationId1() : animationId;
                    let fired = 0;
                    try { fired = M.fireGuns(room, subject, targets, id); } catch (error) { console.warn("Vehicle guns:", error); }
                    if (fired) { acting.fired = true; return; }
                }
                return showAnimation.apply(this, arguments);
            };
        }
        if (typeof Spriteset_Battle !== "undefined") {
            const isBusy = Spriteset_Battle.prototype.isBusy;
            Spriteset_Battle.prototype.isBusy = function() {
                return isBusy.apply(this, arguments) || M.gunsBusy(this._reactorRoom);
            };
            // A crew's vehicle has no sprite of its own: it is found as the one who rides it (whose model sits on it), so
            // the camera and an animation go to it. A heal on the motorcycle framed the one who cast it (owner, 2026-12-16).
            const findTargetSprite = Spriteset_Battle.prototype.findTargetSprite;
            Spriteset_Battle.prototype.findTargetSprite = function(target) {
                const sprite = findTargetSprite.apply(this, arguments);
                if (sprite || !target || !target._rrVehicleIdentity) return sprite;
                const rider = M.riderOfVehicle(target);
                return rider ? findTargetSprite.call(this, rider) : sprite;
            };
        }
        const endAction = BattleManager.endAction;
        BattleManager.endAction = function() {
            const result = endAction.apply(this, arguments);
            acting = null;
            return result;
        };
        // Aboard, nothing goes up to its target but the driver of a small vehicle riding it there (M.pinned).
        if (typeof Game_Actor !== "undefined") {
            const canUse = Game_Actor.prototype.canUse;
            Game_Actor.prototype.canUse = function(item) {
                if (!canUse.call(this, item)) return false;
                if (this._rrVehicleIdentity || !M.crews() || !M.seatOf(this) || M.ridesUp(this)) return true;
                return !M.closeUp(this, item);
            };
        }
        if (typeof Game_Actor !== "undefined") {
            // The vehicle makes the action: its guns fire (invokeAction above). The one who rides it does not swing,
            // shoot or wave its own weapon, nor go through a skill's or an item's motion.
            const performAction = Game_Actor.prototype.performAction;
            Game_Actor.prototype.performAction = function(action) {
                if (acting && this === acting.actor) return;
                return performAction.apply(this, arguments);
            };
            const performAttack = Game_Actor.prototype.performAttack;
            Game_Actor.prototype.performAttack = function() {
                if (acting && this === acting.actor) return;
                return performAttack.apply(this, arguments);
            };
        }
        if (typeof Game_Battler !== "undefined") {
            const useItem = Game_Battler.prototype.useItem;
            Game_Battler.prototype.useItem = function(item) {
                if (paying && this === paying.actor) return useItem.call(paying.via, item);
                return useItem.apply(this, arguments);
            };
        }
        if (typeof Window_BattleLog !== "undefined") {
            const displayAction = Window_BattleLog.prototype.displayAction;
            Window_BattleLog.prototype.displayAction = function(subject, item) {
                return displayAction.call(this, acting && subject === acting.actor ? acting.via : subject, item);
            };
            // Its plain attack lands as its own weapon's does.
            const showAttackAnimation = Window_BattleLog.prototype.showAttackAnimation;
            Window_BattleLog.prototype.showAttackAnimation = function(subject, targets) {
                return showAttackAnimation.call(this, acting && subject === acting.actor ? acting.via : subject, targets);
            };
        }
    };

    //-------------------------------------------------------------------------
    // The Battle Room: each crew's vehicle where it stands, its crew in their seats, its guns firing.

    const rooms = new WeakMap();
    let roomWarned = false;

    // The battle data's own places, before a crew's are put over them (installPositions).
    let basePosition = null;
    /**
     * Where a crew's vehicle stands in a battle room, and the way it faces: a small one at its driver's place, a larger
     * one behind the party's line, its nose `BEHIND` tiles back from the place its driver had (`crew.slot`).
     */
    M.placeOf = function(settings, crew, event) {
        const B = root.ReactorBattleData, base = basePosition || (B && B.position);
        if (!base || !settings || !crew || !event) return null;
        const home = base(settings, "actors", crew.slot || 0), facing = Number.isFinite(home.facing) ? home.facing : -90;
        if (M.small(event)) return { x: home.x, y: home.y, z: home.z || 0, facing };
        // Side on, behind the places its crew had in the line, its middle at theirs: nose first, a shuttle's middle
        // stood eight tiles back, at the edge of a battle room's view.
        let x = 0, y = 0, n = 0;
        for (const index of crew.slots && crew.slots.length ? crew.slots : [crew.slot || 0]) { const at = base(settings, "actors", index); x += at.x; y += at.y; n++; }
        const size = M.sizeOf(event), f = facing * Math.PI / 180, back = size.half + M.BEHIND;
        return { x: x / n - Math.sin(f) * back, y: y / n - Math.cos(f) * back, z: home.z || 0, facing: facing + 90 };
    };
    /** Each actor aboard has its vehicle's place for its own in the battle room: what frames it, and where it acts from. */
    const installPositions = function() {
        const B = root.ReactorBattleData;
        if (!B || typeof B.position !== "function" || B.position.__rrCrew) return;
        basePosition = B.position;
        B.position = function(settings, side, index) {
            const at = basePosition.apply(this, arguments);
            if (side !== "actors" || !M.crews() || typeof $gameParty === "undefined" || !$gameParty) return at;
            const actor = $gameParty.battleMembers()[index], seat = actor ? M.seatOf(actor) : null, event = seat ? M.crewEvent(seat.crew) : null;
            const place = event ? M.placeOf(settings, seat.crew, event) : null;
            return place ? Object.assign({}, at, place) : at;
        };
        B.position.__rrCrew = true;
    };

    // Bolts from a vehicle's guns to what its attack strikes (the vehicle's attack, or a physical skill of its own).
    /** Bolts each muzzle fires at each target, frames between two of one muzzle, frames one flies, its length in tiles. */
    M.GUN_BOLTS = 3;
    M.GUN_EVERY = 5;
    /** Frames a round takes to its target: long enough to be seen crossing the room (it was 6, a blink). */
    M.GUN_FLIGHT = 16;
    /** A railgun round: a white-hot slug in a cyan glow, a trail behind it; a flash at the muzzle and at the hit. */
    M.GUN_LENGTH = 0.7;
    M.GUN_TRAIL = 2.4;
    M.GUN_COLOR = 0x9fe8ff;
    M.GUN_CORE = 0xffffff;
    M.GUN_FLASH = 5;
    M.GUN_IMPACT = 16;
    let boltLook = null;

    /** A vehicle's muzzles in world space now: its hardpoints (model.json › vehicle.hardpoints), else two at its nose. */
    M.muzzlesOf = function(object, facing) {
        const T = root.THREE, R = root.Reactor3D, out = [];
        if (!T || !object) return out;
        object.updateMatrixWorld(true);
        const block = object.__reactorVehicle, count = block && Array.isArray(block.hardpoints) ? block.hardpoints.length : 0;
        for (let h = 0; h < count; h++) {
            const at = new T.Vector3();
            if (R && R.Vehicles && typeof R.Vehicles.pointWorld === "function" && R.Vehicles.pointWorld(object, "hard." + h, at)) out.push(at);
        }
        if (out.length) return out;
        const box = new T.Box3().setFromObject(object);
        if (box.isEmpty()) return out;
        // (A room's x and y are the world's x and z; a facing of f points along sin f, cos f.)
        const c = box.getCenter(new T.Vector3()), size = box.getSize(new T.Vector3()), f = facing * Math.PI / 180, fx = Math.sin(f), fz = Math.cos(f);
        const half = Math.abs(fx) * size.x / 2 + Math.abs(fz) * size.z / 2, side = Math.abs(fz) * size.x / 2 + Math.abs(fx) * size.z / 2;
        const y = box.min.y + size.y * 0.5;
        for (const k of [-1, 1]) out.push(new T.Vector3(c.x + fx * half * 0.95 + fz * side * 0.35 * k, y, c.z + fz * half * 0.95 - fx * side * 0.35 * k));
        return out;
    };

    /**
     * The vehicle `actor` drives fires at `targets` (battlers), from each muzzle in turn: railgun rounds that cross the
     * room to each target, a flash at the muzzle as each leaves and at the target as each lands. `animationId` (the
     * vehicle's weapon's, or the skill's) plays on each target as its first round lands, not before (owner,
     * 2026-12-16: the hit played, then the rounds flew). Returns how many rounds were fired.
     */
    M.fireGuns = function(room, actor, targets, animationId) {
        const T = root.THREE, rides = room ? rooms.get(room) : null, ss = typeof BattleManager !== "undefined" ? BattleManager._spriteset : null;
        if (!T || !rides || !ss || !actor || !Array.isArray(targets)) return 0;
        let ride = null;
        for (const entry of rides.map.values()) if (entry.crew.seats[0] === actor.actorId()) ride = entry;
        if (!ride || !ride.vehicle.object) return 0;
        const muzzles = M.muzzlesOf(ride.vehicle.object, Number.isFinite(ride.facing) ? ride.facing : -90);
        if (!muzzles.length) return 0;
        const look = roundLook(T);
        let fired = 0, delay = 0;
        for (const target of [...new Set(targets)]) {
            const sprite = ss.findTargetSprite(target), p = sprite && sprite._reactorRoomPosition;
            if (!p) continue;
            const to = new T.Vector3(p.x + 0.5, (p.z || 0) + 0.6 * room.modelHeight(sprite._reactorRoomKey), p.y + 0.5);
            let first = true;
            for (let n = 0; n < M.GUN_BOLTS; n++) for (const from of muzzles) {
                const round = new T.Group();
                const core = new T.Mesh(look.core, look.coreMaterial), glow = new T.Mesh(look.glow, look.glowMaterial), trail = new T.Mesh(look.trail, look.trailMaterial);
                trail.position.z = -(M.GUN_TRAIL + M.GUN_LENGTH) / 2;
                for (const mesh of [core, glow, trail]) { mesh.frustumCulled = false; mesh.renderOrder = 4000; round.add(mesh); }
                round.visible = false;
                room.scene.add(round);
                rides.bolts.push({ mesh: round, from: from.clone(), to: to.clone(), wait: delay, t: 0, target: first && animationId > 0 ? target : null, animationId });
                first = false;
                delay += Math.max(1, Math.round(M.GUN_EVERY / muzzles.length));
                fired++;
            }
        }
        return fired;
    };
    /** Whether rounds are still on their way in this room: the action waits for them to land. */
    M.gunsBusy = room => { const rides = room ? rooms.get(room) : null; return !!(rides && rides.bolts.length); };

    /** The shared shapes of a round and its flashes, made once. */
    const roundLook = function(T) {
        if (boltLook) return boltLook;
        const add = (color, opacity) => new T.MeshBasicMaterial({ color, transparent: true, opacity, blending: T.AdditiveBlending, depthWrite: false });
        boltLook = {
            core: new T.BoxGeometry(0.07, 0.07, M.GUN_LENGTH), coreMaterial: add(M.GUN_CORE, 1),
            glow: new T.BoxGeometry(0.24, 0.24, M.GUN_LENGTH * 1.25), glowMaterial: add(M.GUN_COLOR, 0.55),
            trail: new T.BoxGeometry(0.05, 0.05, M.GUN_TRAIL), trailMaterial: add(M.GUN_COLOR, 0.3),
            flash: new T.SphereGeometry(0.5, 16, 12), ring: new T.RingGeometry(0.42, 0.5, 32)
        };
        return boltLook;
    };
    /** A flash where a round leaves or lands: it swells from `from` to `to` times its size and fades over `life` frames. */
    const flash = function(room, rides, at, size, life, color, ring) {
        const T = root.THREE, look = roundLook(T);
        const material = new T.MeshBasicMaterial({ color, transparent: true, opacity: 1, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide });
        const mesh = new T.Mesh(ring ? look.ring : look.flash, material);
        mesh.position.copy(at);
        mesh.frustumCulled = false;
        mesh.renderOrder = 4001;
        room.scene.add(mesh);
        mesh.updateMatrixWorld(true);
        (rides.flashes || (rides.flashes = [])).push({ mesh, age: 0, life, size, ring: !!ring });
    };

    /** A drawn frame of the rounds in flight, and of their flashes. */
    const stepBolts = function(room, rides) {
        const T = root.THREE;
        for (let i = rides.bolts.length - 1; i >= 0; i--) {
            const bolt = rides.bolts[i];
            if (bolt.wait > 0) { bolt.wait--; continue; }
            if (bolt.t === 0) flash(room, rides, bolt.from, [0.25, 0.7], M.GUN_FLASH, M.GUN_CORE);
            bolt.t += 1 / M.GUN_FLIGHT;
            if (bolt.t >= 1) {
                bolt.mesh.parent && bolt.mesh.parent.remove(bolt.mesh);
                rides.bolts.splice(i, 1);
                // The hit: a white flash, a cyan shock ring, and the weapon's own animation on its first round.
                flash(room, rides, bolt.to, [0.3, 1.4], M.GUN_IMPACT, M.GUN_CORE);
                flash(room, rides, bolt.to, [0.4, 2.6], M.GUN_IMPACT + 4, M.GUN_COLOR, true);
                if (bolt.target && typeof $gameTemp !== "undefined" && $gameTemp && $gameTemp.requestAnimation) $gameTemp.requestAnimation([bolt.target], bolt.animationId);
                continue;
            }
            bolt.mesh.visible = true;
            bolt.mesh.position.lerpVectors(bolt.from, bolt.to, bolt.t);
            bolt.mesh.lookAt(bolt.to);
            // The trail grows out of the muzzle and is never longer than the way come.
            const trail = bolt.mesh.children[2], came = bolt.from.distanceTo(bolt.to) * bolt.t;
            if (trail) { const k = Math.max(0.05, Math.min(1, came / M.GUN_TRAIL)); trail.scale.z = k; trail.position.z = -(M.GUN_TRAIL * k + M.GUN_LENGTH) / 2; }
            bolt.mesh.updateMatrixWorld(true);
        }
        const flashes = rides.flashes || [], camera = room.camera;
        for (let i = flashes.length - 1; i >= 0; i--) {
            const f = flashes[i], k = ++f.age / f.life;
            if (k >= 1) { f.mesh.parent && f.mesh.parent.remove(f.mesh); f.mesh.material.dispose(); flashes.splice(i, 1); continue; }
            const size = f.size[0] + (f.size[1] - f.size[0]) * (1 - (1 - k) * (1 - k));
            f.mesh.scale.setScalar(size);
            f.mesh.material.opacity = (1 - k) * (f.ring ? 0.8 : 1);
            if (typeof Reactor3D !== "undefined" && Reactor3D.touchMaterial) Reactor3D.touchMaterial(f.mesh.material);
            if (f.ring && camera && T) f.mesh.quaternion.copy(camera.quaternion);
            f.mesh.updateMatrixWorld(true);
        }
    };

    // Once a drawn frame, after the room's models were animated: each vehicle where its crew has it, heading its way,
    // and each of its crew on its seat with the hands on its grips; unseen where it sits inside, past the seats its
    // model places, or fallen aboard a large one.
    const seatRoom = function(room, rides) {
        const R = root.Reactor3D, members = typeof $gameParty !== "undefined" && $gameParty ? $gameParty.battleMembers() : [];
        for (const [key, ride] of rides.map) {
            const vehicle = room.models.get(key), crew = ride.crew, event = ride.event;
            if (!vehicle || !vehicle.object || !event) continue;
            const battler = V.battler(event), wrecked = !!battler && battler.isDead();
            // A wreck puts its crew out on foot.
            if (wrecked && crew.seats.some(Boolean)) M.eject(crew);
            const place = M.placeOf(room.settings, crew, event);
            if (!place) continue;
            const small = M.small(event);
            let at = place, facing = place.facing;
            // The driver of a small vehicle gone up to strike rides it there, and back.
            const driver = crew.seats[0] ? members.findIndex(actor => actor.actorId() === crew.seats[0]) : -1;
            const driverRecord = driver >= 0 ? room.models.get("actor:" + driver) : null;
            if (small && driverRecord && driverRecord.position && members[driver].isAlive()) {
                at = driverRecord.position;
                facing = (at.facing || 0) + (at.rotateY || 0);
            }
            room.place(key, { x: at.x, y: at.y, z: at.z || 0 });
            const type = V.type(event._rrVehicle);
            // (A wreck that leans lies on its side, coming over in a few frames.)
            ride.lean = wrecked && type && type.leans ? Math.min(M.WRECK_LEAN, (ride.lean || 0) + M.WRECK_LEAN / 14) : 0;
            R.Vehicles.stand(vehicle.object, vehicle.spec, Math.PI - facing * Math.PI / 180, type ? type.kind : undefined, -ride.lean);
            ride.vehicle.object = vehicle.object;
            ride.facing = facing;
            // Its weapons drawn at its hardpoints, as on the map (Combat.mount: each hardpoint's slot's weapon model).
            if (!ride.armed && vehicle.object.__reactorVehicle && V.Combat && typeof V.Combat.mount === "function") {
                ride.armed = true;
                const size = type && type.model && type.model.size > 0 ? type.model.size : 4;
                try { V.Combat.mount({ battler, size, mounted: false, mountedOn: null, mounts: [] }, vehicle.object, vehicle.object.__reactorVehicle.hardpoints || []); } catch (error) { /* drawn without them */ }
            }
            const inside = V.riderInside(event), placed = inside ? -1 : V.passengerSeats(event), aboard = new Set();
            for (let seat = 0; seat < crew.seats.length; seat++) {
                const index = crew.seats[seat] ? members.findIndex(actor => actor.actorId() === crew.seats[seat]) : -1;
                if (index < 0) continue;
                const actorKey = "actor:" + index, actor = members[index], model = room.models.get(actorKey), record = model || room.billboards.get(actorKey);
                aboard.add(actorKey);
                let holder = ride.holders.get(actorKey);
                const fallen = actor.isDead(), hide = inside || seat > placed || !model || (fallen && !small);
                if (hide || fallen) {
                    if (holder && holder.rider) R.Rider.release(holder);
                    if (hide && record && record.object) { record.object.visible = false; ride.hidden.add(actorKey); }
                    continue;
                }
                if (ride.hidden.delete(actorKey) && record.object) record.object.visible = true;
                if (!holder) { holder = { object: null, binding: null, character: {}, rider: null, riderRefused: null }; ride.holders.set(actorKey, holder); }
                holder.character._rrSeated = seat === 0;
                holder.character._rrPassenger = seat;
                if (holder.object !== model.object) {
                    if (holder.rider) R.Rider.release(holder);
                    holder.object = model.object; holder.binding = model.binding || null; holder.riderRefused = null;
                }
                // While the actor's own action plays its arms are its own: the weapon in hand, the swing, the throw.
                holder.character._rrArmsFree = typeof BattleManager !== "undefined" && BattleManager._phase === "action" && BattleManager._subject === actor && !(acting && acting.actor === actor);
                R.Rider.seat(holder, holder.character, model.object, ride.vehicle);
                if (holder.rider) R.Rider.update(holder, ride.vehicle);
                // A figure that cannot sit (no hips, arms and legs by name) stands in the seat.
                else if (holder.riderRefused === model.object) R.Rider.perch(holder, ride.vehicle);
            }
            // Those no longer aboard: off their seats, and seen.
            for (const [actorKey, holder] of [...ride.holders]) if (!aboard.has(actorKey)) { if (holder.rider) R.Rider.release(holder); ride.holders.delete(actorKey); }
            for (const actorKey of [...ride.hidden]) {
                if (aboard.has(actorKey)) continue;
                const record = room.models.get(actorKey) || room.billboards.get(actorKey);
                if (record && record.object) record.object.visible = true;
                ride.hidden.delete(actorKey);
            }
        }
        stepBolts(room, rides);
    };

    /** Each frame of a Battle Room: a model for each crew's vehicle; none for a crew with no vehicle here. */
    M.updateRoom = function(room) {
        const R = root.Reactor3D;
        if (!room || room.disposed || !R || !R.Rider || !R.Vehicles || typeof R.Vehicles.stand !== "function" || typeof R.characterModelSpec !== "function") return;
        let rides = rooms.get(room);
        const crews = M.crews();
        // On foot, with nothing kept of a ride in this room: there is nothing to draw, and nothing to take away.
        if (!rides && !(crews && crews.length)) return;
        const live = new Set();
        for (let c = 0; crews && c < crews.length; c++) {
            const crew = crews[c], event = M.crewEvent(crew), spec = event ? R.characterModelSpec(event) : null;
            if (!spec) continue;
            const key = "extra:ride:" + c;
            live.add(key);
            if (!rides) {
                rides = { map: new Map(), update: null, bolts: [] };
                rides.update = () => seatRoom(room, rides);
                rooms.set(room, rides);
                (room.sequenceVisualUpdates || (room.sequenceVisualUpdates = new Set())).add(rides.update);
            }
            const place = M.placeOf(room.settings, crew, event) || { x: 0, y: 0, z: 0 };
            room.addModel(key, spec, { x: place.x, y: place.y, z: place.z || 0 });
            let ride = rides.map.get(key);
            if (!ride) {
                ride = { crew, event, holders: new Map(), hidden: new Set(), lean: 0, facing: place.facing,
                    vehicle: { object: null, character: { _rrVehicle: event._rrVehicle, _rrBoarded: true, _rrSteer: 0, _rrSpeed: 0 } } };
                rides.map.set(key, ride);
            }
            ride.crew = crew;
            ride.event = event;
            ride.vehicle.character._rrVehicle = event._rrVehicle;
        }
        if (rides) for (const [key, ride] of [...rides.map]) {
            if (live.has(key)) continue;
            for (const holder of ride.holders.values()) if (holder.rider) R.Rider.release(holder);
            for (const actorKey of ride.hidden) { const record = room.models.get(actorKey) || room.billboards.get(actorKey); if (record && record.object) record.object.visible = true; }
            room.remove(key);
            rides.map.delete(key);
        }
    };

    /** The vehicle model a battler rides up on in a room (its reach is the vehicle's, ReactorBattlePresentation.adapter), or null. */
    M.rideRecordOf = function(room, battler) {
        const rides = room ? rooms.get(room) : null;
        if (!rides || !battler || !M.ridesUp(battler) || (acting && acting.actor === battler)) return null;
        for (const [key, ride] of rides.map) if (ride.crew.seats[0] === battler.actorId()) return room.models.get(key) || null;
        return null;
    };

    const installRoom = function() {
        installPositions();
        const P = root.ReactorBattlePresentation;
        if (!P || typeof P.updateRoom !== "function" || P.updateRoom.__rrMount) return;
        // One aboard keeps its place through its action, and a driver who rides up reaches as far as its vehicle.
        P.heldInPlace = battler => M.pinned(battler);
        P.rideRecord = (room, battler) => M.rideRecordOf(room, battler);
        const updateRoom = P.updateRoom;
        P.updateRoom = function(ss) {
            const result = updateRoom.apply(this, arguments);
            try { M.updateRoom(ss && ss._reactorRoom); } catch (error) {
                if (!roomWarned) { roomWarned = true; console.warn("Vehicles in the Battle Room:", error); }
            }
            return result;
        };
        P.updateRoom.__rrMount = true;
    };

    install();
    installList();
    installClassic();
    installRoom();
    M.install = install;
})(typeof globalThis !== "undefined" ? globalThis : this);
