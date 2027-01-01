//=============================================================================
// reactor_vehicles_combat.js - guns on a flying vehicle, and craft that fight back
//=============================================================================
//
// A ridden vehicle in free flight (`$gamePlayer._rrDrive.fly > 0`) fires its
// guns while the left mouse button is held with the mouse taken by the view
// (pointer lock), or while a pad's right trigger is pulled. The guns are
// railgun bolts: fast, bright, from two muzzles in turn, flying on with the
// craft's own speed added. A bolt stops at the first vehicle in its way (a
// sphere from the model's drawn size), at the ground, at the map's edge, or
// at the end of its range.
//
// A hit is the stock battle math: Game_Action from the shooter's vehicle
// battler (its class, equipment and states; the party's leader where the
// craft has none) on the target's, with the attack skill. Each bolt does a
// share of an attack (`ATTACKS_PER_SECOND` attacks a second of held fire,
// whatever the fire rate). At 0 HP an enemy craft blows up, falls and is
// erased. The player's own craft blows up, tumbles and is gone in a second
// blast, and the screen shakes.
//
// A dogfight is an Action battle on the map ($gameFight, reactor_fight.js):
// an enemy craft that wakes starts one (or joins the one running), and any
// battle that starts while the player flies freely is fought in the air
// (`fight._air`). Its units are the fight's own: the party (its leader rides
// the craft, `unit.mount`, and the craft is the party's vehicle unit, id
// -eventId, whose battler is the vehicle's, as reactor_vehicles_mount.js has
// it for Tactical) and each enemy craft, an event unit whose battler is the
// enemy its In battle row names: its pilot, whose HP, states and rewards are
// the craft's. Each aircraft unit carries its height (`unit.z`, tiles) and
// `unit.flyer`. Bolts land through the fight's damage path (`A.land`), meetings
// through its hurt path; the party's craft down is the battle lost (Game Over,
// or the lose branch where the battle can be lost), every enemy down is the
// victory and its rewards, flying out of every enemy's reach for a while an
// escape. The Action driver's walking, aiming and HUD stand aside for
// aircraft: this file flies and fires them. The mode the project asked for is
// kept (`fight._air.asked`): a Classic or Tactical one is fought as Action for
// now. Outside a battle the guns fire as ever.
//
// Craft in the air (the ridden one and every awake enemy) meet as spheres a
// little larger than the bolts' (`COLLIDE_SHARE`): pushed apart along the
// line between them, the speed toward each other taken off, and both hurt by
// that speed (`COLLIDE_DAMAGE` of their max HP when two flying flat out meet
// head-on; a graze little), once a `COLLIDE_REST` ticks a pair. An enemy
// breaks away early from a course that would ram the player.
//
// What a map maker sets, all in the Database and the Event Editor:
//   An enemy craft: a vehicle event whose In battle row (its unit card,
//     `rrUnit`) is on the Enemy side, naming the enemy that pilots it. It sits
//     where it stands until the player flies within `WAKE` tiles, then
//     dogfights. Its HP is its vehicle's battler's: give its type a class.
//   A wingman: the same on the Ally side. It takes off once a battle in the air
//     has begun and flies for the player. Each pilot hunts a craft of the other
//     side (`pickFoe`): near, before its nose, and not already hunted by many.
//   Fixed wings (Database > Vehicles, its flight): a pilot rolls until it is
//     fast enough to take off, one behind another waits for the way to be clear.
//   Its guns: the weapon the vehicle has equipped (Database > Vehicles, its
//     equipment). The weapon's Action and First Person Battles card gives the
//     fire rate, spread, magazine and reload, and its projectile each bolt's
//     speed (`BOLT_SPEEDS`); its battle range how far they reach (times
//     `RANGE_SCALE`); its attack animation the sound of each shot. Unset, the
//     defaults below.
//   model.json > vehicle.guns: [{ "at": [x, y, z] }, ...]
//                            the muzzles in model space (the model's own
//                            units, standing on y = 0, as its seats are);
//                            without it two at the nose, one each side.
//
// An enemy flies a small flight model of its own: a nose and a top, a speed,
// a turn rate from its type (handling.turnRate, flight.pitchRate), turns that
// ease in and out and bank into the turn. It points at where the player will
// be when its bolts arrive, fires when that point is inside a few degrees of
// its nose and in range, breaks away when it comes too close, keeps over the
// ground and inside the map.
//
// Its state is plain numbers on the event (`_rrPilot`, saved with the map);
// it writes the same drawn fields the ride does (`_rrYaw`, `_rrPitch`,
// `_rrLean`, `_rrFlyLift`, `_reactorAlt`, `_rrPose`). Bolts, sparks and the
// HUD are this file's own, made once and used in turn: nothing is created per
// tick. `Combat.aim` lets the aim cursor steer the player's guns off the
// nose as far as the cursor reaches (`PLAYER_GIMBAL`; an enemy's, `GIMBAL`).
//=============================================================================

(function(root) {
    "use strict";

    const V = root.ReactorVehicles;
    if (!V || V.Combat) return;
    const Combat = V.Combat = {};

    const DEG = Math.PI / 180, TAU = Math.PI * 2, DT = 1 / 60;

    /** Shots a second, both guns together, where the weapon and the type say nothing. */
    Combat.FIRE_RATE = 8;
    /** How fast a bolt flies, in tiles a second, over the speed of the craft that fired it. */
    Combat.BOLT_SPEED = 150;
    /** How far a bolt flies, in tiles. */
    Combat.RANGE = 120;
    /** How many attacks' worth of damage a second of hits does, whatever the fire rate. */
    Combat.ATTACKS_PER_SECOND = 1;
    /** How near the player flies before a sleeping enemy wakes, in tiles. */
    Combat.WAKE = 120;
    /** A bolt's speed by the weapon's projectile (its Action and First Person Battles card), tiles a second. */
    Combat.BOLT_SPEEDS = { bolt: 150, bullet: 180, arrow: 90, rocket: 60 };
    /** How many times its weapon's battle range a vehicle's gun reaches, in tiles. */
    Combat.RANGE_SCALE = 4;
    /** How far off its nose, in degrees, an enemy's aim point may be for it to fire. */
    Combat.CONE = 6;
    /** How far off the nose the guns may turn toward an aim point, in degrees. */
    Combat.GIMBAL = 12;
    /** With no aim point the two streams meet this far ahead of the nose, in tiles. */
    Combat.CONVERGE = 60;
    /**
     * A craft's body is a capsule along its length: this share of its model's drawn size about the line from its
     * tail to its nose, the line as long as the rest of the size, so the whole ship is struck and met, not its middle.
     */
    Combat.HIT_SHARE = 0.3;
    /** How fast a craft without power comes down, in tiles a second. */
    Combat.SINK = 3;
    /** How fast a wreck falls faster, in tiles a second each second, and the longest it falls, in ticks. */
    Combat.FALL = 14;
    Combat.WRECK_MOST = 300;
    /** Ticks between two damage numbers on one craft. */
    Combat.POPUP_EVERY = 12;
    /** Two craft meet within this many times the spheres a bolt strikes (`HIT_SHARE`). */
    Combat.COLLIDE_SHARE = 1.1;
    /** The share of its max HP a craft loses when two meet head-on at both their top speeds; less by the speed they meet at. */
    Combat.COLLIDE_DAMAGE = 0.35;
    /** Craft meeting slower than this toward each other, in tiles a second, are only pushed apart. */
    Combat.COLLIDE_MIN = 2;
    /** Ticks before the same two craft are hurt by meeting again. */
    Combat.COLLIDE_REST = 30;
    /** Rocks (`rocksReset`): the side of a square of the map the spheres are kept by, in tiles, and how many looks a prop's model gets to come in. */
    Combat.ROCK_CELL = 16;
    Combat.ROCK_LOOKS = 120;
    /** The player's craft shot down: the tick of the second blast, after which the wreck is gone. The screen shakes `SHAKE` (power, speed, ticks). */
    Combat.LOSS = { boom: 45, over: 150 };
    /** Out of every enemy's reach by this many tiles for this many ticks, the party has escaped a battle it can escape. */
    Combat.ESCAPE_RANGE = 150;
    Combat.ESCAPE_TICKS = 180;
    Combat.SHAKE = { power: 6, speed: 8, ticks: 30 };
    /** The sounds: each shot, a hit, a craft blown up (when no explosion animation plays its own). */
    Combat.SOUND = { name: "Railgun-01", volume: 35, pitch: 140, pan: 0 };
    Combat.HIT_SOUND = { name: "hit-01", volume: 55, pitch: 120, pan: 0 };
    Combat.BLAST_SOUND = { name: "explosion-01", volume: 90, pitch: 100, pan: 0 };
    Combat.BUMP_SOUND = { name: "hit-02", volume: 90, pitch: 90, pan: 0 };
    /**
     * The enemy's flying: `turn` its share of its type's turn rate, `cruise` and `slow` shares of its top speed,
     * `near` tiles from where it breaks away, `breakTicks` how long, `rest` ticks before it may break again,
     * `clear` tiles it keeps over the ground, `margin` tiles from the map's edge it turns back, `spread` degrees
     * its bolts stray, `burst` and `pause` ticks of fire and of none, `react` ticks after waking before it fires,
     * `bank` the most it banks, in degrees, `gain` how hard it turns toward where it wants (per second), `ease`
     * and `bankEase` how fast its turning and banking follow (per second), `orbit` tiles round home it patrols,
     * `avoid` seconds ahead it looks for a course that would ram the player (0: it does not look).
     */
    Combat.AI = { turn: 0.85, cruise: 0.9, slow: 0.45, near: 10, breakTicks: 150, rest: 120, clear: 8, margin: 24, spread: 1.2,
        burst: 100, pause: 50, react: 180, bank: 60, gain: 4, ease: 6, bankEase: 4, orbit: 30, avoid: 1.5,
        // Whom it hunts: looked at again after `hunt` ticks; each other pilot on the same craft counts as `crowd` tiles
        // further, one behind it as `behind`. Taking off, it waits for `gap` tiles clear ahead and climbs at `climb`
        // degrees. Fixed wings are flown no slower than `least` times their stall speed.
        hunt: 240, crowd: 45, behind: 40, gap: 26, climb: 14, least: 1.25,
        // Fixed wings turn with `wingTurn` of their pitch rate, fire at `wingCone` degrees off the nose with shots straying `wingSpread`, and come down
        // again from over `high` of their ceiling. Every craft keeps `apart` times the two bodies' girth from any other.
        // `round`: how hard a building in the way turns them aside.
        // `stray`: past this many tiles from the player in a battle, a pilot leans back toward them, so a fight over a
        // wide map stays round whoever is playing it.
        round: 2.6, stray: 130,
        wingTurn: 0.95, wingCone: 15, wingSpread: 3.4, high: 0.45, apart: 4.6 };
    /** Ticks between two of the other craft's shots heard. */
    Combat.SHOT_EVERY = 4;
    /**
     * An aim point for the player's guns, in world tiles (x east, y up, z south), written by the flight camera each
     * frame; `on` false: the nose. With `ray` the line it lies on is given too (from `ox, oy, oz` along the unit
     * `dx, dy, dz`: the camera's ray through the aim cursor), and a craft that line passes through is aimed at
     * where it is, not at the point.
     */
    Combat.aim = { on: false, x: 0, y: 0, z: 0, ray: false, ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: -1 };
    /** How far off the nose the player's guns turn toward the aim cursor, in degrees: past the cursor's own reach. */
    Combat.PLAYER_GIMBAL = 32;
    /** What the last ticks did, for a test or a harness: read it, do not keep it. */
    Combat.last = { fired: 0, hits: 0, strikes: 0, bolts: 0, awake: 0, destroyed: 0, bumps: 0, rocks: 0 };
    /**
     * The player's hits and kills, for a HUD's hit and kill marks (reactor_ui.js, the Flight HUD): counts that only
     * grow, compared with the last ones seen. A hit is a bolt of the player's craft striking another craft, or the
     * player's craft meeting one; a kill, the craft struck so losing its last HP. In a battle or out of one.
     */
    Combat.feedback = { hits: 0, kills: 0 };
    /** The left mouse button and fire key (`F`), as this file's own listeners see them. */
    Combat.mouse = { down: false };
    Combat.keyFire = false;

    const BOLTS = 256, BITS = 420, PUFFS = 90, MARKS = 14, GUNS_MOST = 8;
    // The lights and fragments, and the puffs of fire and smoke (`bit`, `puff`): kept in flat arrays, the oldest giving way.
    const B_at = new Float32Array(BITS * 3), B_v = new Float32Array(BITS * 3), B_rgb = new Float32Array(BITS * 3), B_wide = new Float32Array(BITS), B_life = new Int16Array(BITS), B_all = new Int16Array(BITS), B_power = new Float32Array(BITS), B_trail = new Float32Array(BITS), B_weight = new Float32Array(BITS);
    const F_at = new Float32Array(PUFFS * 3), F_v = new Float32Array(PUFFS * 3), F_size = new Float32Array(PUFFS), F_life = new Int16Array(PUFFS), F_all = new Int16Array(PUFFS), F_heat = new Float32Array(PUFFS), F_wait = new Int16Array(PUFFS), F_seed = new Float32Array(PUFFS);
    let nextBit = 0, nextPuff = 0;
    const SHOT = { cool: [1, 0.4, 0.01], warm: [1, 0.02, 0.01], fire: [1, 0.33, 0.04], flash: [1, 0.7, 0.35] };
    const BOLT_LENGTH = 5;
    const ASLEEP = 0, FIGHT = 1, BREAK = 2, PATROL = 3, WRECK = 4, GONE = 5;
    const PLAYER = 0, HOSTILE = 1, NEUTRAL = 2, FRIEND = 3;
    /** The side a craft or a bolt is on: the player's and its wingmen's are one. */
    const camp = side => (side === FRIEND ? PLAYER : side);
    const DIR8 = Object.freeze([8, 9, 6, 3, 2, 1, 4, 7]), DIR4 = Object.freeze([8, 6, 2, 4]);

    const finite = Number.isFinite;
    const world = () => typeof root.Reactor3D !== "undefined" && root.Reactor3D ? root.Reactor3D : null;
    const fightHere = () => typeof root.$gameFight !== "undefined" && !!root.$gameFight && typeof root.$gameFight.isHere === "function" && root.$gameFight.isHere();

    //-------------------------------------------------------------------------
    // Scratch, pools and the map's craft. Numbers only on the hot path.

    // The bolts in flight: a fixed pool, used in turn.
    const bolts = [];
    for (let i = 0; i < BOLTS; i++) bolts.push({ live: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, speed: 0, left: 0, run: 0, side: 0, from: null, share: 1 });
    let nextBolt = 0, liveBolts = 0;
    // The craft of the map: one record each, made when the map's events are gathered.
    const crafts = [];
    const known = { events: null, count: -1, mapId: -1 };
    let pilots = 0, winged = 0, frame = 0, heard = -1e9;
    // The craft a pilot hunts now, as TGT is the player's.
    const T = { on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, speed: 0, craft: null };
    // The ridden craft as the player's: where its middle is, how fast it goes, and whether it is a target now.
    const TGT = { on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, speed: 0, craft: null };
    const PV = { seen: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
    // Who fires: its middle, its nose, top and right, its velocity.
    const SH = { mx: 0, my: 0, mz: 0, fx: 0, fy: 0, fz: 1, ux: 0, uy: 1, uz: 0, rx: 1, ry: 0, rz: 0, vx: 0, vy: 0, vz: 0 };
    // Where the guns aim, and a lead point.
    const AIM = { x: 0, y: 0, z: 0 };
    const LEAD = { x: 0, y: 0, z: 0, dist: 0 };
    // The point on the aim cursor's ray at a craft it passes through (`underCursor`), and resolved ground aim point.
    const UNDER = { x: 0, y: 0, z: 0, craft: null };
    const GAIM = { x: 0, y: 0, z: 0 };
    const ATT = { yaw: 0, pitch: 0, roll: 0 };
    const SE = { name: "", volume: 90, pitch: 100, pan: 0 };
    const PROJ = { x: 0, y: 0, visible: false };
    // Two bodies that may meet: middle, radius, velocity.
    const BA = { x: 0, y: 0, z: 0, r: 0, h: 0, vx: 0, vy: 0, vz: 0, fx: 0, fy: 0, fz: 0 }, BB = { x: 0, y: 0, z: 0, r: 0, h: 0, vx: 0, vy: 0, vz: 0, fx: 0, fy: 0, fz: 0 };
    // The closest points of two lines (`closest`): the share along each, and how far apart.
    const CP = { s: 0, t: 0, d2: 0, ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0 };
    // The player's craft shot down: its tumbling wreck (a nose and a top), the ticks since, what follows.
    const LOSS = { on: false, t: 0, craft: null, event: null, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0, was: false, boomed: false, rider: false, over: false, crash: false };
    // The battle the map's craft were last matched to its units for (`linkUnits`), and the leader's unit.
    const LINK = { serial: -1, count: -1, map: -1, leader: null };
    // The 3D bodies (per scene) and the HUD (per map scene); null until a scene is there to hold them.
    let fx = null, hud = null;
    let fxLive = 0, hudShown = false;
    // The stock damage scaled for a bolt: set only while a bolt's own action applies.
    let hitAction = null, applying = false, gunRate = 1;

    //-------------------------------------------------------------------------
    // Data: who is hostile, what its guns do, where its muzzles are. Read when the map's craft are gathered.

    // A ground vehicle of the player's whose HP is gone, until the next tick (`groundLoss`).
    const GROUND = { event: null };

    function authoredOf(event) {
        if (event._rrAuthored) return event._rrAuthored;
        const data = typeof root.$dataMap !== "undefined" ? root.$dataMap : null;
        return data && data.events ? data.events[event._eventId] : null;
    }
    function recordOf(event) {
        const list = root.$dataReactorVehicles;
        return list && event && event._rrVehicle > 0 ? list[event._rrVehicle] || null : null;
    }

    /**
     * The wake range of an enemy craft, in tiles, or 0 for one that is not. A vehicle event flies for the enemy when
     * its In battle row (the Event Editor's unit card, `rrUnit`) puts it on the enemy side: the enemy it names is
     * its pilot.
     */
    Combat.hostileOf = function(event) {
        const spec = event ? unitOf(event) : null;
        return spec && spec.team === "enemy" && Combat.pilotOf(event) ? Combat.WAKE : 0;
    };

    /** The side a vehicle event's pilot fights on: "enemy", "ally" (a wingman), or "" for a craft nobody flies. */
    Combat.teamOf = function(event) {
        const spec = event ? unitOf(event) : null;
        return spec && (spec.team === "enemy" || spec.team === "ally") && Combat.pilotOf(event) ? spec.team : "";
    };

    /** The enemy (Database › Enemies) that pilots a craft, or null. */
    Combat.pilotOf = function(event) {
        const spec = event ? unitOf(event) : null, list = root.$dataEnemies;
        return spec && spec.record === "enemy" && list && list[spec.id] ? list[spec.id] : null;
    };

    function unitOf(event) {
        const data = authoredOf(event), F = root.ReactorFight;
        if (!data || !F || typeof F.unitSpecOf !== "function") return null;
        try {
            const spec = F.unitSpecOf(data, null);
            // Change Unit Side, used on it before its battle.
            const side = spec && spec.record && typeof F.eventSide === "function" ? F.eventSide(event) : "";
            return side && side !== spec.team ? Object.assign({}, spec, { team: side }) : spec;
        } catch (error) { return null; }
    }

    /** The sound of a weapon's attack: its animation's first sound, as its attack plays it in a battle. */
    function weaponSound(weapon) {
        const list = root.$dataAnimations, animation = weapon && list ? list[weapon.animationId] : null;
        const timings = animation && Array.isArray(animation.soundTimings) ? animation.soundTimings : null;
        for (let i = 0; timings && i < timings.length; i++) { const se = timings[i] && timings[i].se; if (se && se.name) return se.name; }
        return "";
    }

    function newGun() {
        return { every: 8, rate: 8, speed: 150, range: 120, share: 0.25, sound: "", spread: 0, magazine: 0, reload: 0, weapon: 0, on: true };
    }

    /** One gun's settings, from a weapon (null: the defaults), into `out`. */
    function readGun(weapon, out) {
        const A = root.ReactorFight && root.ReactorFight.Action;
        let own = null;
        try { own = weapon && A && typeof A.settings === "function" ? A.settings(weapon) : null; } catch (error) { own = null; }
        own = own || {};
        const rate = Math.max(0.5, Math.min(30, own.fireRate > 0 ? own.fireRate : Combat.FIRE_RATE));
        out.every = Math.max(1, Math.round(60 / rate));
        out.rate = 60 / out.every;
        out.speed = Combat.BOLT_SPEEDS[own.projectile] || Combat.BOLT_SPEEDS.bolt;
        // The weapon's range wherever it is written (its Targeting card, or a <range:> tag in its note,
        // which the card shows as its range too).
        let range = weapon && weapon.rrBattle && weapon.rrBattle.range && typeof weapon.rrBattle.range === "object" ? Number(weapon.rrBattle.range.max) : NaN;
        if (!(range > 0) && weapon && typeof ReactorFight !== "undefined" && ReactorFight.recordTactics) {
            let written = null;
            try { written = ReactorFight.recordTactics(weapon); } catch (error) { written = null; }
            if (written && written.range && written.range.max > 0) range = written.range.max;
        }
        out.range = range > 0 ? Math.max(10, range * Combat.RANGE_SCALE) : Combat.RANGE;
        out.spread = own.spread >= 0 ? own.spread : 0;
        out.magazine = own.magazine > 0 ? Math.floor(own.magazine) : 0;
        out.reload = own.reload > 0 ? Math.round(own.reload * 60) : 0;
        out.share = Combat.ATTACKS_PER_SECOND / out.rate;
        out.sound = weaponSound(weapon) || Combat.SOUND.name;
        out.weapon = weapon ? weapon.id : 0;
        return out;
    }

    /** The weapon a muzzle fires: its hardpoint's slot's, or with no slot the vehicle's weapons in turn. Null: none. */
    function weaponAt(craft, i, slot) {
        const battler = craft.battler;
        if (!battler) return null;
        try {
            if (slot >= 0) {
                const item = battler.equips ? battler.equips()[slot] : null;
                return item && root.DataManager && root.DataManager.isWeapon && root.DataManager.isWeapon(item) ? item : null;
            }
            const list = battler.weapons ? battler.weapons() : [];
            return list.length ? list[i % list.length] : null;
        } catch (error) { return null; }
    }

    /**
     * A craft's guns: each muzzle (each hardpoint of its model, else two at the nose) fires the weapon equipped in its
     * hardpoint's slot (Database › Vehicles, the vehicle's equipment; a hardpoint with no slot takes the vehicle's
     * weapons in turn), with that weapon's own settings: its Action and First Person Battles card's fire rate,
     * spread, magazine and reload, its projectile (each bolt's speed), its battle range, its attack animation's
     * sound. A hardpoint whose slot holds no weapon is silent; a craft with no weapon at all fires the defaults.
     * `craft.gun` is the first muzzle's that fires (its range and speed are what an enemy aims by).
     */
    function gunOf(craft) {
        const set = craft.guns, n = set && set.n > 0 ? set.n : 1;
        let armed = false;
        for (let i = 0; i < n; i++) if (weaponAt(craft, i, set ? set.slot[i] : -1)) { armed = true; break; }
        let first = -1, live = 0;
        for (let i = 0; i < n; i++) {
            const slot = set ? set.slot[i] : -1, weapon = weaponAt(craft, i, slot), out = craft.gunsBy[i];
            readGun(weapon, out);
            // (Armed elsewhere, a slot with no weapon in it is silent; a craft armed nowhere fires the defaults everywhere.)
            out.on = !!weapon || (!armed && slot < 0);
            if (out.on) { live++; if (first < 0) first = i; }
            craft.loading[i] = 0;
        }
        // The weapons equipped that no muzzle fires (a third slot with no hardpoint): a HUD lists them too.
        craft.spareN = 0;
        try {
            const equips = craft.battler && craft.battler.equips ? craft.battler.equips() : [];
            for (let s = 0; s < equips.length && craft.spareN < GUNS_MOST; s++) {
                const item = equips[s];
                if (!item || !(root.DataManager && root.DataManager.isWeapon && root.DataManager.isWeapon(item))) continue;
                let fired = false;
                for (let i = 0; i < n; i++) if (craft.gunsBy[i].on && craft.gunsBy[i].weapon === item.id) { fired = true; break; }
                if (!fired) craft.spare[craft.spareN++] = item.id;
            }
        } catch (error) { craft.spareN = 0; }
        // Armed nowhere, the default rate is the whole craft's, shared by its muzzles (a weapon's rate is its own).
        if (!armed && live > 1) for (let i = 0; i < n; i++) {
            const g = craft.gunsBy[i];
            if (!g.on) continue;
            g.every *= live; g.rate = 60 / g.every; g.share = Combat.ATTACKS_PER_SECOND / g.rate / live;
        }
        // The muzzles fire in turn, not all at once: each begins a share of its own wait later.
        let k = 0;
        for (let i = 0; i < n; i++) { const g = craft.gunsBy[i]; craft.cools[i] = g.on ? Math.floor(k++ * g.every / (live || 1)) : 0; craft.shots[i] = 0; }
        const lead = craft.gunsBy[first >= 0 ? first : 0];
        const out = craft.gun;
        out.every = lead.every; out.rate = lead.rate; out.speed = lead.speed; out.range = lead.range; out.spread = lead.spread;
        out.magazine = lead.magazine; out.reload = lead.reload; out.share = lead.share; out.sound = lead.sound; out.weapon = lead.weapon; out.on = first >= 0;
        return out;
    }

    /** A craft's guns read again (its weapon changed): `craft.gun`. */
    Combat.gunOf = gunOf;

    // The muzzles of each type: (right, up, forward) in tiles from the craft's middle, three numbers each.
    const muzzleSets = typeof WeakMap !== "undefined" ? new WeakMap() : null;
    function muzzlesOf(type, size, lift) {
        let set = muzzleSets && type ? muzzleSets.get(type) : null;
        if (set) return set;
        set = { n: 2, at: new Float64Array(GUNS_MOST * 3), slot: new Int32Array(GUNS_MOST).fill(-1), model: false };
        set.at[0] = -size * 0.09; set.at[1] = -lift * 0.2; set.at[2] = size * 0.42;
        set.at[3] = size * 0.09; set.at[4] = -lift * 0.2; set.at[5] = size * 0.42;
        if (muzzleSets && type) muzzleSets.set(type, set);
        return set;
    }

    /**
     * The muzzles a model's own file gives (model.json > vehicle.guns), read off the built model when it is drawn:
     * its front and left from the vehicle block, its scale from its measure. True when they were found (or the
     * model says none). Asked when the craft are gathered and once a second after, until the model is there.
     */
    Combat.lookGuns = function(craft) {
        const set = craft.guns;
        if (!set || set.model) return true;
        const R = world();
        const holder = R && typeof R.modelHolderFor === "function" ? R.modelHolderFor(craft.event) : null;
        const object = holder && holder.object;
        const block = object && object.__reactorVehicle;
        // A model that is never drawn as a vehicle (a picture, a model that does not load) is let be after a minute.
        if (!block) { if (++craft.looks > 60) set.model = true; return false; }
        set.model = true;
        // The hardpoints the block read (model.json > vehicle.hardpoints), each with the slot its weapon is in.
        const list = Array.isArray(block.hardpoints) ? block.hardpoints : null;
        if (!list || !list.length) return true;
        const extent = object.userData && object.userData.glbSize;
        const span = extent ? Math.max(extent.x, extent.y, extent.z, 0.0001) : 0;
        const model = craft.type && craft.type.model;
        if (!(span > 0)) return true;
        const k = craft.size * (model && model.scale > 0 ? model.scale : 1) / span;
        const f = block.f || [0, 0, 1], left = block.left || [1, 0, 0];
        let n = 0;
        for (let i = 0; i < list.length && n < GUNS_MOST; i++) {
            const raw = list[i], at = raw && Array.isArray(raw.at) ? raw.at : null;
            if (!at || at.length < 3 || !at.every(finite)) continue;
            set.slot[n] = Number.isInteger(raw.slot) ? raw.slot : -1;
            set.at[n * 3] = -(at[0] * left[0] + at[2] * left[2]) * k;
            set.at[n * 3 + 1] = at[1] * k - craft.lift;
            set.at[n * 3 + 2] = (at[0] * f[0] + at[2] * f[2]) * k;
            n++;
        }
        if (n) set.n = n;
        // Their weapons read again for the hardpoints' slots, and drawn where they are mounted.
        if (craft.battler || !craft.asked) gunOf(craft);
        Combat.mount(craft, object, list);
        return true;
    };

    /**
     * The weapons a craft carries, drawn at its hardpoints: each hardpoint's weapon's own 3D model (Database ›
     * Weapons, its model), a child of the vehicle's model at the hardpoint, its front along the vehicle's, as long as
     * `MOUNT_SHARE` of the vehicle. Made once, when the craft's model is first there; a model still loading is
     * added when it is in.
     */
    Combat.MOUNT_SHARE = 0.16;
    /**
     * The weapons put on the craft's model when it has none yet, and again when that model was made anew (a ride
     * carried over a border or into the map over, a model changed): they went with the one they were on. Asked once a second.
     */
    Combat.remount = function(craft) {
        const R = world(), holder = R && typeof R.modelHolderFor === "function" ? R.modelHolderFor(craft.event) : null, object = holder && holder.object;
        if (!object || object === craft.mountedOn || !object.__reactorVehicle) return false;
        craft.mounted = false; craft.mounts.length = 0;
        Combat.mount(craft, object, object.__reactorVehicle.hardpoints || []);
        return true;
    };
    Combat.mount = function(craft, object, list) {
        const R = world(), V2 = R && R.Vehicles;
        if (!R || !object || typeof object.updateMatrixWorld !== "function" || typeof THREE === "undefined" || !R.databaseModelSpec || !R.loadModel || !R.MapHeld || craft.mounted) return;
        craft.mounted = true; craft.mountedOn = object;
        const block = object.__reactorVehicle, f = block && block.f ? block.f : [0, 0, 1];
        const isTank = !!((craft.type && craft.type.kind === "tank") || (block && block.kind === "tank"));
        object.updateMatrixWorld(true);
        list.forEach((point, h) => {
            if (!point || point.mount === false || point.visible === false) return;
            // A tank's primary hardpoint (slot 0 / h === 0) sits at the tip of its built-in main cannon barrel:
            // never glue a redundant second rifle/railgun model onto the end of the tank barrel.
            if (isTank && h === 0) return;
            const weapon = weaponAt(craft, h, Number.isInteger(point.slot) ? point.slot : -1);
            const spec = weapon ? R.databaseModelSpec("weapons", weapon.id) : null;
            if (!spec) return;
            const at = new THREE.Vector3();
            if (!(V2 && typeof V2.pointWorld === "function" && V2.pointWorld(object, "hard." + h, at))) return;
            const local = object.worldToLocal(at);
            Promise.all([R.loadModel(spec.name, spec.ext, spec.file, spec.texture), R.loadModelSidecar ? R.loadModelSidecar(spec.name) : null]).then(([template, sidecar]) => {
                if (!template || !object.parent) return;
                const gun = R.MapHeld.build(template, sidecar, spec), e = template.userData.glbSize || { x: 1, y: 1, z: 1 };
                // Its front: a gun's rig (the 3D Models page's gun markers) from its rear to its muzzle; else from its
                // back mark to its front mark; else along its longest side. Mounted by its grip where it has one.
                const marks = gun.userData && gun.userData.__heldRig ? gun.userData.__heldRig.markers : null, faces = spec.faces || {};
                const tail = marks && (marks.rear || marks.stock || marks.gripBottom), head = marks && marks.muzzle;
                const way = head && tail ? new THREE.Vector3(head[0] - tail[0], head[1] - tail[1], head[2] - tail[2])
                    : faces.front && faces.back ? new THREE.Vector3(faces.front[0] - faces.back[0], faces.front[1] - faces.back[1], faces.front[2] - faces.back[2])
                    : e.x >= e.y && e.x >= e.z ? new THREE.Vector3(1, 0, 0) : e.z >= e.y ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
                if (way.lengthSq() < 1e-9) way.set(0, 0, 1);
                gun.quaternion.setFromUnitVectors(way.normalize(), new THREE.Vector3(f[0], f[1], f[2]).normalize());
                const scaleNow = object.getWorldScale(new THREE.Vector3()).x || 1, k = craft.size * Combat.MOUNT_SHARE / Math.max(e.x, e.y, e.z, 0.001) / scaleNow;
                gun.scale.setScalar(k);
                const grip = marks && (marks.gripTop || marks.foreGrip || marks.rear);
                const anchor = grip ? new THREE.Vector3(grip[0], grip[1], grip[2]).multiplyScalar(k).applyQuaternion(gun.quaternion) : new THREE.Vector3();
                gun.position.copy(local).sub(anchor);
                gun.name = "hardpoint-" + h;
                // (Its meshes are not the craft's: the craft's distance levels swapped into them, each gun was drawn as its hull.)
                gun.traverse(node => { if (node.userData) delete node.userData.lodIndex; });
                object.add(gun);
                if (isTank && V2 && typeof V2.registerTurretMount === "function") V2.registerTurretMount(object, gun);
                object.__rrBundleDirty = true;
                if (object.parent) object.parent._rrSigGen = (object.parent._rrSigGen | 0) + 1;
                craft.mounts.push(gun);
            }).catch(() => null);
        });
    };

    function newPilot() {
        return { v: 1, mode: ASLEEP, t: 0, age: 0, x: 0, z: 0, alt: 0, g: 0, vel: 0, vy: 0, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0,
            wx: 0, wy: 0, wz: 0, bx: 0, by: 0, bz: 0, hx: 0, hz: 0, halt: 0, orbit: 0, roll: 0 };
    }

    /** The map's vehicle events as craft, made again when its event list is another. */
    function rebuild(map) {
        known.events = map._events; known.count = map._events ? map._events.length : 0; known.mapId = map._mapId; known.placed = V.placed || 0;
        crafts.length = 0; pilots = 0; winged = 0;
        LOSS.on = false; LOSS.craft = null; LOSS.event = null; LOSS.over = false; LINK.serial = -1;
        rocksReset(map);
        for (const bolt of bolts) { bolt.live = false; bolt.from = null; }
        liveBolts = 0;
        const list = typeof V.list === "function" ? V.list() : [];
        const R = world(), data = typeof root.$dataMap !== "undefined" ? root.$dataMap : null;
        for (let i = 0; i < list.length; i++) {
            const event = list[i];
            if (!event || !(event._rrVehicle > 0)) continue;
            const type = typeof V.type === "function" ? V.type(event._rrVehicle) : null;
            if (!type) continue;
            const handling = type.handling || {}, flight = type.flight || {}, body = type.body || {};
            const size = type.model && type.model.size > 0 ? type.model.size : 4;
            const lift = body.height > 0 ? body.height / 2 : 1;
            const wake = Combat.hostileOf(event), friend = !(wake > 0) && Combat.teamOf(event) === "ally";
            const top = handling.speed > 0 ? handling.speed : 20;
            const turn = Math.max(handling.turnRate > 0 ? handling.turnRate : 60, (flight.pitchRate > 0 ? flight.pitchRate : 90) * (flight.fixedWing ? Combat.AI.wingTurn : 0.7)) * Combat.AI.turn * DEG;
            let restY = finite(event._reactorGround) ? event._reactorGround : 0;
            if (!finite(event._reactorGround) && R && R.characterGround && data && R.isMap3D && R.isMap3D(data)) {
                try { restY = R.characterGround(data, event) || 0; } catch (error) { restY = 0; }
            }
            const craft = { event, type, record: recordOf(event), hostile: wake > 0, friend, piloted: wake > 0 || friend, wake: friend ? Combat.WAKE : wake,
                side: wake > 0 ? HOSTILE : friend ? FRIEND : NEUTRAL, battler: null, asked: false,
                wing: !!flight.fixedWing, stall: flight.stallSpeed > 0 ? flight.stallSpeed : 0, takeoff: flight.takeoffSpeed > 0 ? flight.takeoffSpeed : 0,
                foe: null, foeAt: 0, hunted: 0,
                size, lift, radius: size * Combat.HIT_SHARE, half: Math.max(0, size * (0.5 - Combat.HIT_SHARE)), top, turn, toTop: handling.toTopSpeed > 0 ? handling.toTopSpeed : 2,
                ceiling: flight.ceiling > 0 ? flight.ceiling : 60, near: Math.max(Combat.AI.near, size * 0.8), restY,
                gun: newGun(), guns: muzzlesOf(type, size, lift), gunsBy: [], cools: new Float64Array(GUNS_MOST), shots: new Int32Array(GUNS_MOST),
                loading: new Float64Array(GUNS_MOST), spare: new Int32Array(GUNS_MOST), spareN: 0,
                mounts: [], mounted: false, popAt: -1e9, looks: 0, bumpWith: null, bumpAt: -1e9, rockWith: -1, rockAt: -1e9, unit: null };
            for (let g = 0; g < GUNS_MOST; g++) craft.gunsBy.push(newGun());
            // The battler of an enemy and of the ridden craft now; another's when it is first ridden (one is made for each that is asked).
            if (craft.piloted || event._rrBoarded) battlerOf(craft); else gunOf(craft);
            Combat.lookGuns(craft);
            crafts.push(craft);
            // (Any airplane standing on the map, the player's own or a pilot's: what it can run into is worth knowing.)
            if (flight.fixedWing) winged++;
            const battler = craft.battler;
            if (!craft.piloted) continue;
            pilots++;
            if (!event._rrPilot || typeof event._rrPilot !== "object" || event._rrPilot.v !== 1) event._rrPilot = newPilot();
            const pilot = event._rrPilot;
            // A map entered again: an enemy shot down before is back (as an erased event is), whole and asleep.
            if (battler && battler.isDead() && pilot.mode !== WRECK) { battler.recoverAll(); pilot.mode = ASLEEP; }
            if (pilot.mode === GONE) pilot.mode = ASLEEP;
        }
    }

    /** A craft's vehicle battler (V.battler), asked once, and its guns, which its weapon may set. */
    function battlerOf(craft) {
        const had = !!craft.battler;
        craft.asked = true;
        try { craft.battler = typeof V.battler === "function" ? V.battler(craft.event) || null : null; } catch (error) { craft.battler = null; }
        gunOf(craft);
        // Its model was looked at while it had no battler (parked, seen before anyone boarded it): no weapon was
        // put on it then, and it was marked as done. Its weapons are mounted now.
        if (!had && craft.battler && craft.mounted && !craft.mounts.length) { craft.mounted = false; craft.mountedOn = null; Combat.remount(craft); }
        return craft.battler;
    }

    //-------------------------------------------------------------------------
    // Rocks: the colliders of the map's props (an asteroid, a planet, a moon). A prop whose model.json carries
    // `"colliders": [{ "at": [x, y, z], "r": radius }]` (model space, as `vehicle.hardpoints`) is that many spheres
    // in the world, placed as its drawn model is (its live model's matrix; until that is there, its template's
    // measure with its place, size, stretch and heading). They do not move: gathered once a map, kept in squares of
    // `ROCK_CELL` tiles so a tick asks only the near ones. A prop with none (a cloud bank) is flown through.

    const ROCKS = { n: 0, x: null, y: null, z: null, r: null, pending: [], looks: 0, wait: 0, map: -1,
        cell: 16, cols: 0, rows: 0, start: null, items: null, stamp: null, query: 0, near: null, nearN: 0 };

    const HIT_FLASH_COLOR = [255, 240, 220, 170];
    // Precomputed per-tick craft positions & axes for stepBolts (fixed pool, zero per-tick allocation).
    const BC_STRIDE = 9, BC_MAX = 512;
    const BC_data = new Float64Array(BC_MAX * BC_STRIDE), BC_camp = new Int8Array(BC_MAX), BC_ref = new Array(BC_MAX);

    /** A map entered: its props are looked at for colliders (`rocksLook`), and nothing is known of any yet. */
    function rocksReset(map) {
        ROCKS.n = 0; ROCKS.pending.length = 0; ROCKS.looks = 0; ROCKS.wait = 0; ROCKS.map = map._mapId; ROCKS.start = null;
        const R = world(), base = R && R.PROP_EVENT_BASE || 10000;
        for (const event of map.events()) {
            if (!event || event._eventId < base) continue;
            const data = event.event ? event.event() : null;
            if (data && data.reactorProp) ROCKS.pending.push(event);
        }
    }

    function addRock(x, y, z, r) {
        if (!(r > 0) || !finite(x) || !finite(y) || !finite(z)) return;
        const size = ROCKS.x ? ROCKS.x.length : 0;
        if (ROCKS.n >= size) {
            const grow = Math.max(16, size * 2);
            for (const key of ["x", "y", "z", "r"]) { const next = new Float64Array(grow); if (ROCKS[key]) next.set(ROCKS[key]); ROCKS[key] = next; }
        }
        ROCKS.x[ROCKS.n] = x; ROCKS.y[ROCKS.n] = y; ROCKS.z[ROCKS.n] = z; ROCKS.r[ROCKS.n] = r;
        ROCKS.n++;
    }

    /** A prop's spheres in the world, added; false while what it needs is not there yet (its model.json, its model). */
    Combat.rockSpheresOf = function(event) {
        const data = event && event.event ? event.event() : null, prop = data && data.reactorProp, R = world();
        if (!prop || !R || event._erased) return true;
        const json = R._sidecarJson ? R._sidecarJson[prop.name] : undefined;
        if (json === undefined) { if (typeof R.loadModelSidecar === "function") R.loadModelSidecar(prop.name); return false; }
        const list = json && Array.isArray(json.colliders) ? json.colliders : null;
        if (!list || !list.length) return true;
        const holder = typeof R.modelHolderFor === "function" ? R.modelHolderFor(event) : null, object = holder && holder.object;
        // Drawn, but its model not in yet (or not yet put where it stands): waited for.
        if (holder && !object) return false;
        if (object && object.matrixWorld && typeof THREE !== "undefined") {
            const span = (prop.size > 0 ? prop.size : 2) * (prop.scale > 0 ? prop.scale : 1) + 2;
            if (Math.abs(object.position.x - (prop.x + 0.5)) > span || Math.abs(object.position.z - (prop.y + 0.5)) > span) return false;
            // As it is drawn: the mesh's own frame (recentred on y = 0, under the model's base transform, when it has
            // one) through its matrix in the world; a radius by the largest axis of its scale there.
            const frame = object.children.find(child => child.userData && child.userData.__reactorTransform) || object;
            object.updateMatrixWorld(true);
            const at = new THREE.Vector3(), scale = frame.getWorldScale(new THREE.Vector3()), k = Math.max(Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z));
            for (const c of list) {
                if (!c || !Array.isArray(c.at) || c.at.length < 3) continue;
                at.set(Number(c.at[0]), Number(c.at[1]), Number(c.at[2])).applyMatrix4(frame.matrixWorld);
                addRock(at.x, at.y, at.z, Number(c.r) * k);
            }
            return true;
        }
        // Drawn by no scene (a test's world): its template's measure, where it stands, its size and heading (degrees).
        // (Near enough for a prop turned only about its height; the drawn matrix is the true one.)
        const key = typeof R.modelCacheKey === "function" ? R.modelCacheKey(prop.name, prop.ext || ".glb", prop.file || "") : "";
        const cached = R._glbCache ? R._glbCache[key] : null, extent = cached && cached.template && cached.template.userData ? cached.template.userData.glbSize : null;
        if (!extent) return false;
        const span = Math.max(extent.x, extent.y, extent.z, 1e-4), k = (prop.size > 0 ? prop.size : 2) * (prop.scale > 0 ? prop.scale : 1) / span;
        const stretch = Array.isArray(prop.stretch) ? prop.stretch : [1, 1, 1], turn = (Number(prop.yaw) || 0) * DEG, cos = Math.cos(turn), sin = Math.sin(turn);
        const map = root.$dataMap, ground = groundless(map) || !R.groundHeightAt ? 0 : R.groundHeightAt(map, prop.x + 0.5, prop.y + 0.5) || 0;
        for (const c of list) {
            if (!c || !Array.isArray(c.at) || c.at.length < 3) continue;
            const lx = Number(c.at[0]) * k * stretch[0], ly = Number(c.at[1]) * k * stretch[1], lz = Number(c.at[2]) * k * stretch[2];
            addRock(prop.x + 0.5 + lx * cos + lz * sin, ground + (Number(prop.z) || 0) + ly, prop.y + 0.5 - lx * sin + lz * cos, Number(c.r) * k * Math.max(stretch[0], stretch[1], stretch[2]));
        }
        return true;
    };

    /** The props still waited for, looked at again (twice a second, for `ROCK_LOOKS` looks); the squares made anew when spheres came. */
    function rocksLook() {
        ROCKS.wait = 30;
        const before = ROCKS.n;
        for (let i = ROCKS.pending.length - 1; i >= 0; i--) if (Combat.rockSpheresOf(ROCKS.pending[i])) ROCKS.pending.splice(i, 1);
        if (++ROCKS.looks >= Combat.ROCK_LOOKS) ROCKS.pending.length = 0;
        if (ROCKS.n !== before || (ROCKS.n && !ROCKS.start)) rocksIndex();
    }

    /** The spheres by square of the map: each in every square its box touches. */
    function rocksIndex() {
        const map = root.$gameMap, C = ROCKS.cell = Combat.ROCK_CELL;
        const cols = ROCKS.cols = Math.max(1, Math.ceil(map.width() / C)), rows = ROCKS.rows = Math.max(1, Math.ceil(map.height() / C));
        const counts = new Int32Array(cols * rows + 1), span = (v, r, most) => [Math.max(0, Math.min(most - 1, Math.floor((v - r) / C))), Math.max(0, Math.min(most - 1, Math.floor((v + r) / C)))];
        const boxes = [];
        for (let k = 0; k < ROCKS.n; k++) {
            const [x0, x1] = span(ROCKS.x[k], ROCKS.r[k], cols), [y0, y1] = span(ROCKS.z[k], ROCKS.r[k], rows);
            boxes.push(x0, x1, y0, y1);
            for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) counts[y * cols + x + 1]++;
        }
        for (let i = 1; i < counts.length; i++) counts[i] += counts[i - 1];
        const fill = counts.slice(0, cols * rows), items = new Int32Array(counts[cols * rows]);
        for (let k = 0; k < ROCKS.n; k++) {
            const x0 = boxes[k * 4], x1 = boxes[k * 4 + 1], y0 = boxes[k * 4 + 2], y1 = boxes[k * 4 + 3];
            for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) items[fill[y * cols + x]++] = k;
        }
        ROCKS.start = counts; ROCKS.items = items; ROCKS.stamp = new Int32Array(ROCKS.n); ROCKS.query = 0; ROCKS.near = new Int32Array(ROCKS.n);
    }

    /** A craft met a rock at `closing` tiles a second: a share of its max HP by that speed, sparks, and for the player a bump. */
    function rockBump(craft, closing, x, y, z) {
        Combat.last.rocks++;
        const share = Combat.COLLIDE_DAMAGE * Math.min(1, closing / (craft.top || 1));
        spark(x, y, z, 1 + craft.size * 0.03, 12, HOSTILE);
        spark(x, y + 0.5, z, 0.6 + craft.size * 0.02, 18, PLAYER);
        const Feel = V.Feel;
        if (craft.side === PLAYER) {
            if (!(Feel && typeof Feel.sound === "function" && Feel.sound("bump", craft.type))) playSound(Combat.BUMP_SOUND);
            if (Feel && typeof Feel.kick === "function") Feel.kick(Math.min(1.5, closing / 20), true);
        }
        hurt(craft, share);
    }
    /** The rocks of the map (read them, do not keep them): `{ n, x, y, z, r }`. */
    Combat.rocks = () => ROCKS;

    /**
     * Where a vehicle's next gun fires from, for a battle on the grid that plays its attack (reactor_fight_stage.js):
     * its muzzles in turn, level along its heading at the height it stands at, into `out` as the stage counts places
     * (`x` east and `y` south as a character's `_realX`/`_realY`, `z` up). Null for a vehicle with no guns here.
     */
    Combat.muzzleWorld = function(event, out) {
        const map = root.$gameMap;
        if (!event || !map) return null;
        gather(map);
        // (A vehicle put on the map after its craft were gathered is read from its type, as `rebuild` would.)
        const craft = craftOf(event), type = craft ? craft.type : typeof V.type === "function" ? V.type(event._rrVehicle) : null;
        if (!type) return null;
        const size = type.model && type.model.size > 0 ? type.model.size : 4, body = type.body || {};
        const guns = craft ? craft.guns : muzzlesOf(type, size, body.height > 0 ? body.height / 2 : 1);
        if (!guns || !(guns.n > 0)) return null;
        const i = (event._rrStageShot = ((event._rrStageShot || 0) + 1) % guns.n), at = guns.at;
        const yaw = finite(event._rrYaw) ? event._rrYaw : 0, fx = Math.sin(yaw), fz = -Math.cos(yaw), rx = -fz, rz = fx;
        const alt = finite(event._reactorAlt) ? event._reactorAlt : finite(event._reactorGround) ? event._reactorGround : 0;
        const lift = event._rrFlyLift > 0 ? event._rrFlyLift : craft ? craft.lift : body.height > 0 ? body.height / 2 : 1;
        const ox = at[i * 3], oy = at[i * 3 + 1], oz = at[i * 3 + 2];
        out.x = event._realX + rx * ox + fx * oz;
        out.y = event._realY + rz * ox + fz * oz;
        out.z = alt + lift + oy;
        return out;
    };

    /** Whether a ridden vehicle has at least one equipped weapon ready to fire. */
    Combat.isArmed = function(event) {
        if (!event || !(event._rrVehicle > 0) || !root.$gameMap) return false;
        gather(root.$gameMap);
        const craft = craftOf(event);
        if (!craft) return false;
        if (!craft.asked) battlerOf(craft);
        if (craft.type && craft.type.medium === "air") return !!craft.gun.on;
        const b = craft.battler;
        if (!b || typeof b.weapons !== "function") return false;
        const weapons = b.weapons();
        return Array.isArray(weapons) && weapons.length > 0 && !!craft.gun.on;
    };

    //-------------------------------------------------------------------------
    // The tick's path. Nothing from here to the end of `Combat.tick` creates an object.

    /** The map's craft are this map's (the event list is the one they were gathered from). */
    function gather(map) {
        // (`V.placed`: a vehicle put on this map in play takes a free number, and the list's length stays as it was.)
        if (map._events !== known.events || map._events.length !== known.count || map._mapId !== known.mapId || (V.placed || 0) !== known.placed) rebuild(map);
    }

    function craftOf(event) {
        for (let i = 0; i < crafts.length; i++) if (crafts[i].event === event) return crafts[i];
        return null;
    }

    function liftOf(craft) {
        const lift = craft.event._rrFlyLift;
        return lift > 0 ? lift : craft.lift;
    }

    /** Turns the nose and the top about a unit axis by `angle` radians (as the ride's own `turnAxes`). */
    function rotate(s, ax, ay, az, angle) {
        if (angle === 0) return;
        const sn = Math.sin(angle), c = Math.cos(angle), k = 1 - c;
        let dot = ax * s.fx + ay * s.fy + az * s.fz;
        let x = s.fx * c + (ay * s.fz - az * s.fy) * sn + ax * dot * k;
        let y = s.fy * c + (az * s.fx - ax * s.fz) * sn + ay * dot * k;
        let z = s.fz * c + (ax * s.fy - ay * s.fx) * sn + az * dot * k;
        s.fx = x; s.fy = y; s.fz = z;
        dot = ax * s.ux + ay * s.uy + az * s.uz;
        x = s.ux * c + (ay * s.uz - az * s.uy) * sn + ax * dot * k;
        y = s.uy * c + (az * s.ux - ax * s.uz) * sn + ay * dot * k;
        z = s.uz * c + (ax * s.uy - ay * s.ux) * sn + az * dot * k;
        s.ux = x; s.uy = y; s.uz = z;
    }

    /** The nose and the top unit and square to each other again, the nose kept. */
    function square(s) {
        let n = Math.hypot(s.fx, s.fy, s.fz);
        if (!(n > 1e-9)) { s.fx = 0; s.fy = 0; s.fz = -1; n = 1; }
        s.fx /= n; s.fy /= n; s.fz /= n;
        const along = s.ux * s.fx + s.uy * s.fy + s.uz * s.fz;
        s.ux -= s.fx * along; s.uy -= s.fy * along; s.uz -= s.fz * along;
        n = Math.hypot(s.ux, s.uy, s.uz);
        if (!(n > 1e-9)) { s.ux = -s.fx * s.fy; s.uy = 1 - s.fy * s.fy; s.uz = -s.fz * s.fy; n = Math.hypot(s.ux, s.uy, s.uz) || 1; }
        s.ux /= n; s.uy /= n; s.uz /= n;
    }

    /** The heading, pitch and lean a nose and a top are drawn with (Euler YXZ of (-pitch, PI - yaw, lean)), into ATT. */
    function attitudeOf(s) {
        const cx = s.uy * s.fz - s.uz * s.fy, cy = s.uz * s.fx - s.ux * s.fz, cz = s.ux * s.fy - s.uy * s.fx;
        const fy = s.fy > 1 ? 1 : s.fy < -1 ? -1 : s.fy;
        let a, c;
        if (fy < 0.9999999 && fy > -0.9999999) { a = Math.atan2(s.fx, s.fz); c = Math.atan2(cy, s.uy); }
        else { a = Math.atan2(-cz, cx); c = 0; }
        let yaw = (Math.PI - a) % TAU;
        if (yaw < 0) yaw += TAU;
        ATT.yaw = yaw; ATT.pitch = Math.asin(fy); ATT.roll = c;
        return ATT;
    }

    /** The drawn fields of an enemy craft from its pilot's state: as the ride writes its own. */
    function writeCraft(craft) {
        const e = craft.event, P = e._rrPilot, map = root.$gameMap;
        e._realX = P.x - 0.5; e._realY = P.z - 0.5;
        e._x = map.roundX(Math.round(e._realX)); e._y = map.roundY(Math.round(e._realY));
        const ground = P.g < P.alt ? P.g : P.alt;
        e._reactorGround = ground; e._reactorAlt = P.alt; e._reactorAir = P.alt - ground; e._reactorVz = 0; e._reactorLift = 0;
        const att = attitudeOf(P);
        e._rrYaw = att.yaw; e._rrPitch = att.pitch; e._rrLean = att.roll;
        const d4 = DIR4[Math.round(att.yaw / (Math.PI / 2)) & 3], d8 = DIR8[Math.round(att.yaw / (Math.PI / 4)) & 7];
        if (e._direction !== d4) e._direction = d4;
        if (e._reactorDir8 !== d8) e._reactorDir8 = d8;
        e._rrSpeed = P.vel; e._rrSteer = 0; e._rrFlyLift = craft.lift;
        e._rrFree = 1; e._through = true;
        e._rrPose = ((e._rrPose | 0) + 1) % 1000000000;
        if (craft.wing && V.Drive && V.Drive.gear) V.Drive.gear(e, craft.type, P.alt - ground, P.vel, P.fy * P.vel);
    }

    /** Whether a map is set in space (`reactor3d.space`): no ground, no ceiling, nothing falls. */
    function inSpace(data) {
        return !!(data && data.reactor3d && data.reactor3d.space);
    }

    /** The battle in the air running on this map, or null. */
    function airFight() {
        const fight = typeof root.$gameFight !== "undefined" ? root.$gameFight : null, map = root.$gameMap;
        return fight && fight._active && fight._air && map && fight._mapId === map._mapId ? fight : null;
    }

    /** Whether a map has no ground to meet (`reactor3d.space`, or `reactor3d.noGround`: a sky with gravity and nothing under it). */
    function groundless(data) {
        return inSpace(data) || !!(data && data.reactor3d && data.reactor3d.noGround);
    }

    /** A sleeping enemy takes off: from where it stands and the way it faces, nose up. */
    function wakeUp(craft) {
        const e = craft.event, P = e._rrPilot;
        P.x = e._realX + 0.5; P.z = e._realY + 0.5;
        P.alt = finite(e._reactorAlt) ? e._reactorAlt : finite(e._reactorGround) ? e._reactorGround : craft.restY;
        P.g = P.alt; P.hx = P.x; P.hz = P.z; P.halt = P.alt;
        const yaw = finite(e._rrYaw) ? e._rrYaw : 0;
        P.fx = Math.sin(yaw); P.fy = 0; P.fz = -Math.cos(yaw); P.ux = 0; P.uy = 1; P.uz = 0;
        // Nose up a quarter of a right angle: about its right (nose x top).
        rotate(P, P.fy * P.uz - P.fz * P.uy, P.fz * P.ux - P.fx * P.uz, P.fx * P.uy - P.fy * P.ux, 22 * DEG);
        square(P);
        P.vel = craft.top * 0.35; P.vy = 0; P.wx = 0; P.wy = 0; P.wz = 0;
        P.mode = FIGHT; P.t = 0; P.age = 0; P.orbit = 0; P.roll = 0;
        craft.foe = null; craft.foeAt = 0;
        if (!craft.wing) return;
        // Fixed wings: on the ground it rolls first (`rollTick`); put up in the air, it is flying already.
        const R = world(), data = root.$dataMap, ground = !groundless(data) && R && R.groundHeightAt ? R.groundHeightAt(data, P.x, P.z, P.alt) : -Infinity;
        if (P.alt > ground + 1) { P.vel = craft.top * Combat.AI.cruise; return; }
        P.roll = 1; P.vel = 0;
        P.fx = Math.sin(yaw); P.fy = 0; P.fz = -Math.cos(yaw); P.ux = 0; P.uy = 1; P.uz = 0;
    }

    /** Whether another craft stands or rolls on a pilot's way within `gap` tiles ahead. */
    function wayTaken(craft, P, gap) {
        const wide = craft.size * 0.6;
        for (let i = 0; i < crafts.length; i++) {
            const c = crafts[i], e = c.event;
            if (c === craft || e._erased || e._pageIndex < 0) continue;
            const alt = finite(e._reactorAlt) ? e._reactorAlt : c.restY;
            if (alt > P.alt + 5) continue;
            const x = e._realX + 0.5 - P.x, z = e._realY + 0.5 - P.z, along = x * P.fx + z * P.fz;
            if (along > 1 && along < gap && Math.abs(x * P.fz - z * P.fx) < wide) return true;
        }
        return false;
    }

    /** A tick of a pilot's take-off: it waits for the way ahead, rolls until it is fast enough, and climbs out. */
    function rollTick(craft, P) {
        const AI = Combat.AI, R = world(), data = root.$dataMap, map = root.$gameMap;
        if (P.vel < 1 && wayTaken(craft, P, AI.gap)) { P.vel = 0; writeCraft(craft); return; }
        const fast = P.vel >= craft.takeoff;
        P.vel += craft.top / craft.toTop * DT;
        if (P.vel > craft.top) P.vel = craft.top;
        if (fast) {
            const up = Math.sin(AI.climb * DEG), turn = Math.min(up - P.fy, 25 * DEG * DT);
            if (turn > 0) { rotate(P, P.fy * P.uz - P.fz * P.uy, P.fz * P.ux - P.fx * P.uz, P.fx * P.uy - P.fy * P.ux, turn); square(P); }
        }
        P.x = Math.max(0.5, Math.min(map.width() - 0.5, P.x + P.fx * P.vel * DT));
        P.z = Math.max(0.5, Math.min(map.height() - 0.5, P.z + P.fz * P.vel * DT));
        const ground = groundless(data) || !R || !R.groundHeightAt ? P.alt : R.groundHeightAt(data, P.x, P.z, P.alt);
        P.alt = fast ? Math.max(ground, P.alt + P.fy * P.vel * DT) : ground;
        P.g = ground;
        // Clear of the ground: it is the pilot's to fly from here.
        if (P.alt > ground + AI.clear) { P.roll = 0; P.age = 0; P.halt = P.alt; }
        writeCraft(craft);
    }

    /** Whether `other` can be hunted by `craft`: flying, on the other side. (Fixed wings still on the ground are let take off.) */
    function fair(craft, other) {
        if (!other || other.side === NEUTRAL || camp(other.side) === camp(craft.side)) return false;
        const e = other.event;
        if (e._erased || e._pageIndex < 0) return false;
        if (other.side === PLAYER) { const p = root.$gamePlayer, d = p ? p._rrDrive : null; return TGT.on && !(other.wing && d && !d.air); }
        const P = e._rrPilot;
        return !!P && P.mode > ASLEEP && P.mode < WRECK && !P.roll && !P.held;
    }

    /** The craft a pilot hunts: the nearest of the other side, each already hunted by others and any behind it counted as further. */
    function pickFoe(craft, P) {
        const AI = Combat.AI;
        let best = Infinity, foe = null;
        for (let i = 0; i < crafts.length; i++) {
            const c = crafts[i];
            if (!fair(craft, c)) continue;
            const e = c.event, alt = finite(e._reactorAlt) ? e._reactorAlt : c.restY;
            const x = e._realX + 0.5 - P.x, y = alt - P.alt, z = e._realY + 0.5 - P.z, far = Math.hypot(x, y, z);
            const score = far + (c.hunted - (craft.foe === c ? 1 : 0)) * AI.crowd + (x * P.fx + y * P.fy + z * P.fz < 0 ? AI.behind : 0);
            if (score < best) { best = score; foe = c; }
        }
        craft.foe = foe; craft.foeAt = frame + AI.hunt;
    }

    /** What a pilot hunts now, into T (`on` false: nobody). */
    function hunt(craft, P) {
        if (frame >= craft.foeAt || !fair(craft, craft.foe)) pickFoe(craft, P);
        const c = craft.foe;
        T.on = !!c; T.craft = c;
        if (!c) return;
        if (c.side === PLAYER) { T.x = TGT.x; T.y = TGT.y; T.z = TGT.z; T.vx = TGT.vx; T.vy = TGT.vy; T.vz = TGT.vz; T.speed = TGT.speed; return; }
        const F = c.event._rrPilot;
        T.x = F.x; T.y = F.alt + c.lift; T.z = F.z; T.vx = F.fx * F.vel; T.vy = F.fy * F.vel; T.vz = F.fz * F.vel; T.speed = F.vel;
    }

    /** Where the craft hunted (T) will be when a bolt from (mx, my, mz) reaches it, into LEAD. */
    function lead(craft, mx, my, mz, svx, svy, svz) {
        const speed = craft.gun.speed;
        let lx = T.x, ly = T.y, lz = T.z;
        const dist = Math.hypot(lx - mx, ly - my, lz - mz);
        let t = dist / speed;
        for (let i = 0; i < 2; i++) {
            lx = T.x + (T.vx - svx) * t; ly = T.y + (T.vy - svy) * t; lz = T.z + (T.vz - svz) * t;
            t = Math.hypot(lx - mx, ly - my, lz - mz) / speed;
        }
        LEAD.x = lx; LEAD.y = ly; LEAD.z = lz; LEAD.dist = dist;
    }

    /**
     * The point the guns of `sh` aim at: `x, y, z` when it lies within `gimbal` radians of the nose; further off, as
     * far toward it as the guns turn (on the cone's edge, as far away); with none, ahead where the streams meet.
     */
    function aimAt(sh, on, x, y, z, gimbal) {
        if (on) {
            const dx = x - sh.mx, dy = y - sh.my, dz = z - sh.mz, n = Math.hypot(dx, dy, dz);
            const along = n > 1e-6 ? (dx * sh.fx + dy * sh.fy + dz * sh.fz) / n : 1;
            if (n > 1e-6 && along >= Math.cos(gimbal)) { AIM.x = x; AIM.y = y; AIM.z = z; return AIM; }
            // (Its part square to the nose, made one long: the guns turn that way by the gimbal.)
            let px = dx / (n || 1) - sh.fx * along, py = dy / (n || 1) - sh.fy * along, pz = dz / (n || 1) - sh.fz * along;
            const pn = Math.hypot(px, py, pz);
            if (n > 1e-6 && pn > 1e-6) {
                const c = Math.cos(gimbal), s = Math.sin(gimbal);
                px /= pn; py /= pn; pz /= pn;
                AIM.x = sh.mx + (sh.fx * c + px * s) * n; AIM.y = sh.my + (sh.fy * c + py * s) * n; AIM.z = sh.mz + (sh.fz * c + pz * s) * n;
                return AIM;
            }
        }
        AIM.x = sh.mx + sh.fx * Combat.CONVERGE; AIM.y = sh.my + sh.fy * Combat.CONVERGE; AIM.z = sh.mz + sh.fz * Combat.CONVERGE;
        return AIM;
    }

    function freeBolt() {
        for (let i = 0; i < BOLTS; i++) {
            const at = (nextBolt + i) % BOLTS;
            if (!bolts[at].live) { nextBolt = (at + 1) % BOLTS; return bolts[at]; }
        }
        // All in flight: the oldest gives way.
        const oldest = bolts[nextBolt];
        nextBolt = (nextBolt + 1) % BOLTS;
        oldest.live = false; liveBolts--;
        return oldest;
    }

    /** One bolt from the craft's next muzzle toward AIM, `spread` degrees astray at most. */
    /** Every muzzle whose wait is over fires once (`spread` the least its bolts stray). How many fired. */
    function fireReady(craft, sh, side, spread) {
        const n = craft.guns.n > 0 ? craft.guns.n : 1;
        let fired = 0;
        for (let i = 0; i < n; i++) {
            const gun = craft.gunsBy[i];
            if (!gun.on || craft.cools[i] > 0) continue;
            spawn(craft, i, sh, side, gun.spread > spread ? gun.spread : spread);
            fired++;
        }
        return fired;
    }

    /** Each muzzle's wait counts down a tick. */
    function coolDown(craft) {
        const n = craft.guns.n > 0 ? craft.guns.n : 1;
        for (let i = 0; i < n; i++) if (craft.cools[i] > 0 && --craft.cools[i] <= 0) craft.loading[i] = 0;
    }

    /** Muzzle `i` fires a bolt of its weapon toward AIM. */
    function spawn(craft, i, sh, side, spread) {
        const set = craft.guns, gun = craft.gunsBy[i];
        const ox = set.at[i * 3], oy = set.at[i * 3 + 1], oz = set.at[i * 3 + 2];
        const px = sh.mx + sh.rx * ox + sh.ux * oy + sh.fx * oz;
        const py = sh.my + sh.ry * ox + sh.uy * oy + sh.fy * oz;
        const pz = sh.mz + sh.rz * ox + sh.uz * oy + sh.fz * oz;
        let dx = AIM.x - px, dy = AIM.y - py, dz = AIM.z - pz, n2 = Math.hypot(dx, dy, dz);
        if (!(n2 > 1e-6)) { dx = sh.fx; dy = sh.fy; dz = sh.fz; n2 = 1; }
        dx /= n2; dy /= n2; dz /= n2;
        if (spread > 0) {
            const a = (Math.random() - 0.5) * 2 * spread * DEG, b = (Math.random() - 0.5) * 2 * spread * DEG;
            dx += sh.rx * a + sh.ux * b; dy += sh.ry * a + sh.uy * b; dz += sh.rz * a + sh.uz * b;
            n2 = Math.hypot(dx, dy, dz); dx /= n2; dy /= n2; dz /= n2;
        }
        const bolt = freeBolt(), speed = gun.speed;
        bolt.x = px; bolt.y = py; bolt.z = pz;
        bolt.vx = dx * speed + sh.vx; bolt.vy = dy * speed + sh.vy; bolt.vz = dz * speed + sh.vz;
        // The player's bolts fly along the line to the aim point, the craft's own speed given to them along it: added
        // as it is, a turn of the guns to the side came out bent back toward the nose. (An enemy's keep the craft's
        // speed as it is: its lead point is worked out so.)
        if (side === PLAYER) {
            const along = dx * sh.vx + dy * sh.vy + dz * sh.vz, room = along * along - (sh.vx * sh.vx + sh.vy * sh.vy + sh.vz * sh.vz) + speed * speed;
            if (room > 0) { const k = along + Math.sqrt(room); bolt.vx = dx * k; bolt.vy = dy * k; bolt.vz = dz * k; }
        }
        bolt.speed = Math.hypot(bolt.vx, bolt.vy, bolt.vz);
        bolt.left = gun.range; bolt.run = 0; bolt.side = side; bolt.from = craft; bolt.share = gun.share;
        bolt.live = true; liveBolts++;
        craft.cools[i] = gun.every;
        // A magazine: emptied, this gun waits out its reload.
        if (gun.magazine > 0 && ++craft.shots[i] >= gun.magazine) { craft.shots[i] = 0; craft.cools[i] = gun.reload > gun.every ? gun.reload : gun.every; craft.loading[i] = craft.cools[i]; }
        Combat.last.fired++;
        spark(px + dx * craft.size * 0.02, py + dy * craft.size * 0.02, pz + dz * craft.size * 0.02, 0.5 + craft.size * 0.04, 4, side);
        shotSound(craft, gun, px, py, pz, side);
    }

    function shotSound(craft, gun, x, y, z, side) {
        const audio = typeof root.AudioManager !== "undefined" ? root.AudioManager : null;
        if (!audio || typeof audio.playSe !== "function") return;
        let volume = Combat.SOUND.volume;
        // (Twenty craft firing are not twenty sounds a tick.)
        if (side !== PLAYER) { if (frame - heard < Combat.SHOT_EVERY) return; }
        if (side !== PLAYER && TGT.on) {
            const far = Math.hypot(x - TGT.x, y - TGT.y, z - TGT.z) / gun.range;
            volume *= far >= 1 ? 0 : 1 - far;
            if (volume < 4) return;
        }
        if (side !== PLAYER) heard = frame;
        SE.name = gun.sound; SE.volume = Math.round(volume); SE.pitch = Combat.SOUND.pitch - 10 + Math.floor(Math.random() * 21); SE.pan = 0;
        audio.playSe(SE);
    }

    /** Whether the player holds the guns' trigger: the left button (pointer-locked in air, or any click aboard an armed ground vehicle), `F` key on ground, or a pad's right trigger. */
    Combat.firing = function firing(ground) {
        const input = root.Input, pad = input && input.padAnalog;
        if (pad && pad.rt > 0.5) return true;
        if (ground && Combat.keyFire) return true;
        if (!Combat.mouse.down && !(root.TouchInput && typeof root.TouchInput.isPressed === "function" && root.TouchInput.isPressed())) return false;
        if (ground) return true;
        const doc = typeof document !== "undefined" ? document : null, canvas = root.Graphics ? root.Graphics._canvas : null;
        if (doc && canvas && doc.pointerLockElement === canvas) return true;
        // Where the view could not take the mouse, a held button fires all the same.
        const R = world(), look = R && R.Camera && R.Camera.look;
        return !!(look && look.refused);
    };

    /** A ground vehicle's middle, attitude (including turret yaw if any) and velocity, into SH. */
    function fromGround(craft, d) {
        const e = craft.event;
        const hullYaw = finite(e._rrYaw) ? e._rrYaw : finite(d.yaw) ? d.yaw : 0;
        const yaw = hullYaw + (finite(e._rrTurretYaw) ? e._rrTurretYaw : 0);
        const pitch = finite(e._rrPitch) ? e._rrPitch : 0;
        const cp = Math.cos(pitch), sp = Math.sin(pitch);
        SH.mx = e._realX + 0.5;
        SH.my = (finite(d.alt) ? d.alt : finite(e._reactorAlt) ? e._reactorAlt : craft.restY) + liftOf(craft);
        SH.mz = e._realY + 0.5;
        SH.fx = Math.sin(yaw) * cp; SH.fy = sp; SH.fz = -Math.cos(yaw) * cp;
        SH.ux = -Math.sin(yaw) * sp; SH.uy = cp; SH.uz = Math.cos(yaw) * sp;
        SH.rx = SH.fy * SH.uz - SH.fz * SH.uy; SH.ry = SH.fz * SH.ux - SH.fx * SH.uz; SH.rz = SH.fx * SH.uy - SH.fy * SH.ux;
        const v = finite(d.v) ? d.v : 0, hx = Math.sin(hullYaw), hz = -Math.cos(hullYaw);
        SH.vx = hx * v; SH.vy = 0; SH.vz = hz * v;
    }

    /** Signed shortest angular difference in radians (-PI..PI). */
    function angleDelta(from, to) {
        let d = (to - from) % TAU;
        if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU;
        return d;
    }

    /** The ridden craft's middle, attitude and velocity, into SH. */
    function fromDrive(craft, d) {
        const e = craft.event;
        SH.mx = e._realX + 0.5; SH.my = d.alt + liftOf(craft); SH.mz = e._realY + 0.5;
        SH.fx = d.fx; SH.fy = d.fy; SH.fz = d.fz; SH.ux = d.ux; SH.uy = d.uy; SH.uz = d.uz;
        SH.rx = d.fy * d.uz - d.fz * d.uy; SH.ry = d.fz * d.ux - d.fx * d.uz; SH.rz = d.fx * d.uy - d.fy * d.ux;
        // Its velocity as the flight moves it (along the nose while it flies, level along its heading while it hovers):
        // what its place moved by lags a few ticks behind, and the first bolt of a burst went without the craft's speed.
        const v = finite(d.v) ? d.v : 0, fs = finite(d.fs) ? (d.fs < 0 ? 0 : d.fs > 1 ? 1 : d.fs) : 1, hn = Math.hypot(d.fx, d.fz);
        const hx = hn > 1e-6 ? d.fx / hn : 0, hz = hn > 1e-6 ? d.fz / hn : 0;
        SH.vx = v * (d.fx * fs + hx * (1 - fs)); SH.vy = v * d.fy * fs; SH.vz = v * (d.fz * fs + hz * (1 - fs));
    }

    /** An enemy's middle, attitude and velocity, into SH. */
    function fromPilot(craft, P) {
        SH.mx = P.x; SH.my = P.alt + craft.lift; SH.mz = P.z;
        SH.fx = P.fx; SH.fy = P.fy; SH.fz = P.fz; SH.ux = P.ux; SH.uy = P.uy; SH.uz = P.uz;
        SH.rx = P.fy * P.uz - P.fz * P.uy; SH.ry = P.fz * P.ux - P.fx * P.uz; SH.rz = P.fx * P.uy - P.fy * P.ux;
        SH.vx = P.fx * P.vel; SH.vy = P.fy * P.vel; SH.vz = P.fz * P.vel;
    }

    /**
     * Resolves the 3D world point a ground vehicle's guns should fire at from the camera's look ray:
     * 1. Any craft directly under the crosshair ahead of our vehicle (`under`).
     * 2. The first terrain or SolidField wall hit along the ray past the front muzzle.
     * 3. Far along the ray if aiming level/up into open sky.
     * 4. If steep downward third-person camera pitch hits the ground before clearing the muzzle,
     *    projects level along the camera's horizontal aim direction at muzzle height instead of firing into the dirt.
     */
    function groundAimPoint(craft, sh, aim, under) {
        if (under) return under;
        if (!aim || !aim.on) return null;
        if (!aim.ray) { GAIM.x = aim.x; GAIM.y = aim.y; GAIM.z = aim.z; return GAIM; }
        const tVeh = (sh.mx - aim.ox) * aim.dx + (sh.my - aim.oy) * aim.dy + (sh.mz - aim.oz) * aim.dz;
        const clear = Math.max(2, craft.size * 0.65 + 1.5);
        const tStart = (tVeh > 0 ? tVeh : 0) + clear;
        const range = craft.gun && craft.gun.range > 0 ? craft.gun.range : Combat.RANGE;
        const maxT = Math.max(tStart + 30, Math.min(range * 1.25, tStart + range));
        const R = world(), data = root.$dataMap;
        const deep = !!(R && R.groundHeightAt && data && (!R.isMap3D || R.isMap3D(data))) && !groundless(data);
        if (!deep) {
            GAIM.x = aim.ox + aim.dx * maxT; GAIM.y = aim.oy + aim.dy * maxT; GAIM.z = aim.oz + aim.dz * maxT;
            return GAIM;
        }
        const solid = R.SolidField && R.SolidField.data === data && R.SolidField.w ? R.SolidField : null;
        const rx0 = aim.ox + aim.dx * tStart, ry0 = aim.oy + aim.dy * tStart, rz0 = aim.oz + aim.dz * tStart;
        const g0 = R.groundHeightAt(data, rx0, rz0, ry0);
        if (ry0 <= g0) {
            const hn = Math.hypot(aim.dx, aim.dz);
            if (hn > 1e-4) {
                const hx = aim.dx / hn, hz = aim.dz / hn;
                const ahead = Math.min(Combat.CONVERGE, range);
                GAIM.x = sh.mx + hx * ahead;
                GAIM.y = sh.my > g0 + 0.5 ? sh.my : g0 + 0.5;
                GAIM.z = sh.mz + hz * ahead;
                return GAIM;
            }
            GAIM.x = rx0; GAIM.y = g0; GAIM.z = rz0;
            return GAIM;
        }
        let prevT = tStart;
        for (let t = tStart + 2.5; t <= maxT; t += 2.5) {
            const rx = aim.ox + aim.dx * t, ry = aim.oy + aim.dy * t, rz = aim.oz + aim.dz * t;
            const g = R.groundHeightAt(data, rx, rz, ry);
            if (ry <= g || (solid && solid.inside(rx, ry, rz))) {
                let lo = prevT, hi = t;
                for (let k = 0; k < 4; k++) {
                    const mid = (lo + hi) * 0.5;
                    const mx = aim.ox + aim.dx * mid, my = aim.oy + aim.dy * mid, mz = aim.oz + aim.dz * mid;
                    const mg = R.groundHeightAt(data, mx, mz, my);
                    if (my <= mg || (solid && solid.inside(mx, my, mz))) hi = mid; else lo = mid;
                }
                GAIM.x = aim.ox + aim.dx * hi; GAIM.y = aim.oy + aim.dy * hi; GAIM.z = aim.oz + aim.dz * hi;
                return GAIM;
            }
            prevT = t;
        }
        GAIM.x = aim.ox + aim.dx * maxT; GAIM.y = aim.oy + aim.dy * maxT; GAIM.z = aim.oz + aim.dz * maxT;
        return GAIM;
    }

    /** Aims ground vehicle guns toward (x, y, z) with independent horizontal yaw and vertical elevation limits. */
    function aimAtGround(sh, on, x, y, z, maxYawOff, minPitch, maxPitch) {
        if (!on) {
            AIM.x = sh.mx + sh.fx * Combat.CONVERGE; AIM.y = sh.my + sh.fy * Combat.CONVERGE; AIM.z = sh.mz + sh.fz * Combat.CONVERGE;
            return AIM;
        }
        const dx = x - sh.mx, dy = y - sh.my, dz = z - sh.mz, dist = Math.hypot(dx, dy, dz);
        if (!(dist > 1e-6)) {
            AIM.x = sh.mx + sh.fx * Combat.CONVERGE; AIM.y = sh.my + sh.fy * Combat.CONVERGE; AIM.z = sh.mz + sh.fz * Combat.CONVERGE;
            return AIM;
        }
        const lx = dx * sh.rx + dy * sh.ry + dz * sh.rz;
        const ly = dx * sh.ux + dy * sh.uy + dz * sh.uz;
        const lz = dx * sh.fx + dy * sh.fy + dz * sh.fz;
        let yawOff = Math.atan2(lx, lz);
        if (yawOff > maxYawOff) yawOff = maxYawOff; else if (yawOff < -maxYawOff) yawOff = -maxYawOff;
        let elev = Math.atan2(ly, Math.hypot(lx, lz));
        if (elev > maxPitch) elev = maxPitch; else if (elev < minPitch) elev = minPitch;
        const ce = Math.cos(elev), se = Math.sin(elev), sy = Math.sin(yawOff) * ce, cy = Math.cos(yawOff) * ce;
        const wx = sh.rx * sy + sh.ux * se + sh.fx * cy;
        const wy = sh.ry * sy + sh.uy * se + sh.fy * cy;
        const wz = sh.rz * sy + sh.uz * se + sh.fz * cy;
        AIM.x = sh.mx + wx * dist; AIM.y = sh.my + wy * dist; AIM.z = sh.mz + wz * dist;
        return AIM;
    }

    /**
     * After the ride's own tick: the guns of the ridden craft, or, its HP gone, no power: the throttle shut, no
     * climbing, and down it comes where it is.
     */
    function afterDrive(sceneActive, altBefore) {
        const p = root.$gamePlayer, map = root.$gameMap, d = p ? p._rrDrive : null;
        if (!d || !map || p._vehicleType !== "reactor") return;
        const event = typeof V.ridden === "function" ? V.ridden() : null;
        if (!event) return;
        const flying = d.fly > 0;
        if (!flying) {
            const type = typeof V.type === "function" ? V.type(event._rrVehicle) : null;
            if (!type || type.medium === "air") return;
            gather(map);
            const craft = craftOf(event);
            if (!craft || !Combat.isArmed(event)) return;
            craft.side = PLAYER;
            if (craft.battler && craft.battler.isDead()) return;
            coolDown(craft);
            // Tanks track their turret smoothly toward the camera's horizontal aim direction.
            const aim = Combat.aim, on = !!(aim && aim.on);
            const isTank = craft.type && craft.type.kind === "tank";
            const vx = event._realX + 0.5, vz = event._realY + 0.5;
            const vy = (finite(d.alt) ? d.alt : finite(event._reactorAlt) ? event._reactorAlt : craft.restY) + liftOf(craft);
            const tSelf = on && aim.ray ? Math.max(0, (vx - aim.ox) * aim.dx + (vy - aim.oy) * aim.dy + (vz - aim.oz) * aim.dz) : 0;
            const under = on && aim.ray ? underCursor(craft, aim, tSelf) : null;
            if (isTank) {
                const hullYaw = finite(event._rrYaw) ? event._rrYaw : finite(d.yaw) ? d.yaw : 0;
                let wantRel = 0;
                if (under) {
                    const adx = under.x - vx, adz = under.z - vz;
                    if (adx * adx + adz * adz > 1e-4) wantRel = angleDelta(hullYaw, Math.atan2(adx, -adz));
                } else if (on && aim.ray && (aim.dx * aim.dx + aim.dz * aim.dz > 1e-4)) {
                    wantRel = angleDelta(hullYaw, Math.atan2(aim.dx, -aim.dz));
                } else if (on) {
                    const adx = aim.x - vx, adz = aim.z - vz;
                    if (adx * adx + adz * adz > 1) wantRel = angleDelta(hullYaw, Math.atan2(adx, -adz));
                }
                const cur = finite(event._rrTurretYaw) ? event._rrTurretYaw : 0;
                const diff = angleDelta(cur, wantRel), step = 150 * DEG * DT;
                const next = cur + (Math.abs(diff) <= step ? diff : (diff > 0 ? step : -step));
                if (Math.abs(next - cur) > 1e-5) {
                    event._rrTurretYaw = next;
                    event._rrPose = ((event._rrPose | 0) + 1) % 1000000000;
                }
            }
            const busy = (root.$gameMessage && root.$gameMessage.isBusy()) || (typeof map.isEventRunning === "function" && map.isEventRunning());
            if (!sceneActive || busy || (fightHere() && !airFight()) || (typeof p.canMove === "function" && !p.canMove()) || !Combat.firing(true)) return;
            fromGround(craft, d);
            const target = groundAimPoint(craft, SH, aim, under);
            if (isTank) aimAtGround(SH, !!target, target ? target.x : 0, target ? target.y : 0, target ? target.z : 0, 18 * DEG, -18 * DEG, 50 * DEG);
            else aimAtGround(SH, !!target, target ? target.x : 0, target ? target.y : 0, target ? target.z : 0, 45 * DEG, -20 * DEG, 45 * DEG);
            const fired = fireReady(craft, SH, PLAYER, 0);
            if (fired > 0 && isTank && V.Feel && typeof V.Feel.kick === "function") V.Feel.kick(0.28, true);
            return;
        }
        gather(map);
        const craft = craftOf(event);
        if (!craft) return;
        craft.side = PLAYER;
        if (!craft.asked) battlerOf(craft);
        if (craft.battler && craft.battler.isDead()) {
            // (Shot down on a tick that was not this file's, or a save loaded so: the wreck's sequence begins now.)
            if (!LOSS.on) beginLoss(craft);
            d.thr = 0;
            if (finite(altBefore) && d.alt > altBefore) d.alt = altBefore;
            const R = world(), data = root.$dataMap;
            const ground = R && R.groundHeightAt && data ? R.groundHeightAt(data, p._realX + 0.5, p._realY + 0.5, d.alt) : 0;
            if (d.alt > ground) { d.alt -= Combat.SINK * DT; if (d.alt < ground) d.alt = ground; }
            return;
        }
        coolDown(craft);
        if (!sceneActive || (fightHere() && !airFight()) || (typeof p.canMove === "function" && !p.canMove()) || !Combat.firing()) return;
        fromDrive(craft, d);
        const aim = Combat.aim, on = !!aim.on, under = on && aim.ray ? underCursor(craft, aim) : null;
        if (under) aimAt(SH, true, under.x, under.y, under.z, Combat.PLAYER_GIMBAL * DEG);
        else aimAt(SH, on, aim.x, aim.y, aim.z, Combat.PLAYER_GIMBAL * DEG);
        fireReady(craft, SH, PLAYER, 0);
    }

    /**
     * The nearest other craft the aim cursor's ray passes through (within its body's length and girth of its
     * middle, ahead and within the guns' reach): the ray's point beside its middle, so the guns' streams meet there
     * and not at the fixed distance past it or short of it. Null: none.
     */
    function underCursor(craft, aim, minT) {
        const range = craft.gun && craft.gun.range > 0 ? craft.gun.range : Combat.RANGE;
        const floorT = minT > 0 ? minT : 0;
        let best = Infinity, hit = null;
        for (let j = 0; j < crafts.length; j++) {
            const c = crafts[j], e = c.event;
            if (c === craft || e._erased || e._pageIndex < 0 || (e._rrPilot && e._rrPilot.mode === GONE)) continue;
            const alt = finite(e._reactorAlt) ? e._reactorAlt : c.restY;
            const cx = e._realX + 0.5 - aim.ox, cy = alt + liftOf(c) - aim.oy, cz = e._realY + 0.5 - aim.oz;
            const t = cx * aim.dx + cy * aim.dy + cz * aim.dz;
            if (!(t > floorT) || t >= best || t > range * 1.5) continue;
            const miss = Math.hypot(cx - aim.dx * t, cy - aim.dy * t, cz - aim.dz * t);
            if (miss > (c.half || 0) + (c.radius || 0.5)) continue;
            best = t; hit = c;
        }
        if (!hit) return null;
        UNDER.x = aim.ox + aim.dx * best; UNDER.y = aim.oy + aim.dy * best; UNDER.z = aim.oz + aim.dz * best; UNDER.craft = hit;
        return UNDER;
    }

    /** The player's ridden craft as the enemies' target: where its middle is and how it moves. */
    function noteTarget(ride) {
        TGT.on = false; TGT.craft = null;
        const p = root.$gamePlayer, d = p ? p._rrDrive : null;
        const craft = ride ? craftOf(ride) : null;
        if (!craft || !d) { PV.seen = false; PV.vx = PV.vy = PV.vz = 0; return; }
        if (!craft.asked) battlerOf(craft);
        const x = ride._realX + 0.5, y = (finite(d.alt) ? d.alt : 0) + liftOf(craft), z = ride._realY + 0.5;
        if (PV.seen) {
            let vx = (x - PV.x) / DT, vy = (y - PV.y) / DT, vz = (z - PV.z) / DT;
            const most = craft.top * 3, fast = Math.hypot(vx, vy, vz);
            // A jump of more than a craft can fly in a tick (a transfer, a script's move) is no speed.
            if (fast > most) { vx = 0; vy = 0; vz = 0; }
            PV.vx += (vx - PV.vx) * 0.3; PV.vy += (vy - PV.vy) * 0.3; PV.vz += (vz - PV.vz) * 0.3;
        }
        PV.seen = true; PV.x = x; PV.y = y; PV.z = z;
        if (!(d.fly > 0) || (craft.battler && craft.battler.isDead())) return;
        TGT.on = true; TGT.craft = craft;
        TGT.x = x; TGT.y = y; TGT.z = z; TGT.vx = PV.vx; TGT.vy = PV.vy; TGT.vz = PV.vz;
        TGT.speed = Math.hypot(PV.vx, PV.vy, PV.vz);
    }

    /** Eases the craft's turning toward (dx, dy, dz), a unit direction, and banks it into the turn. */
    function steer(P, dx, dy, dz, most) {
        const AI = Combat.AI;
        let ax = P.fy * dz - P.fz * dy, ay = P.fz * dx - P.fx * dz, az = P.fx * dy - P.fy * dx;
        let s = Math.hypot(ax, ay, az);
        const c = P.fx * dx + P.fy * dy + P.fz * dz;
        let angle = Math.atan2(s, c);
        if (s < 1e-6) {
            // Straight ahead, nothing to turn; straight behind, it pulls up (about its right: nose x top).
            if (c < 0) { ax = P.fy * P.uz - P.fz * P.uy; ay = P.fz * P.ux - P.fx * P.uz; az = P.fx * P.uy - P.fy * P.ux; s = 1; angle = Math.PI; }
            else { ax = 0; ay = 0; az = 0; s = 1; angle = 0; }
        }
        const rate = angle * AI.gain < most ? angle * AI.gain : most;
        const k = 1 - Math.exp(-DT * AI.ease);
        P.wx += (ax / s * rate - P.wx) * k; P.wy += (ay / s * rate - P.wy) * k; P.wz += (az / s * rate - P.wz) * k;
        const w = Math.hypot(P.wx, P.wy, P.wz);
        if (w > 1e-9) rotate(P, P.wx / w, P.wy / w, P.wz / w, w * DT);
        // The bank: the top tipped toward the side it turns to (a turn to the right is about -y, and tips it right).
        let lx = -P.fx * P.fy, ly = 1 - P.fy * P.fy, lz = -P.fz * P.fy;
        const ln = Math.hypot(lx, ly, lz);
        if (ln > 0.2) {
            lx /= ln; ly /= ln; lz /= ln;
            const rx = P.fy * lz - P.fz * ly, ry = P.fz * lx - P.fx * lz, rz = P.fx * ly - P.fy * lx;
            const bank = Math.atan2(P.ux * rx + P.uy * ry + P.uz * rz, P.ux * lx + P.uy * ly + P.uz * lz);
            let want = most > 0 ? -P.wy / most : 0;
            want = (want > 1 ? 1 : want < -1 ? -1 : want) * AI.bank * DEG;
            rotate(P, P.fx, P.fy, P.fz, (want - bank) * (1 - Math.exp(-DT * AI.bankEase)));
        }
        square(P);
    }

    /** One tick of an enemy craft: wake, choose where to go, turn, fly, fire. */
    function pilotTick(craft, calm) {
        const e = craft.event, P = e._rrPilot, AI = Combat.AI, map = root.$gameMap;
        if (!P || P.mode === GONE || e._erased || e._pageIndex < 0) return;
        if (e._rrBoarded && !e._rrConvoyAir) { P.mode = ASLEEP; return; }
        if (P.mode === WRECK) { wreckTick(craft); return; }
        const on = TGT.on && !calm;
        if (P.mode === ASLEEP) {
            if (!on) return;
            // A wingman takes off for a battle, and starts none.
            if (craft.friend && !airFight()) return;
            // One the battle in the air has as a unit takes off wherever it is; another, when the player comes near.
            if (!craft.unit) {
                // (A map whose battles only its events start: a craft flying past wakes nobody.)
                const F = root.ReactorFight;
                if (F && typeof F.mapStart === "function" && F.mapStart(root.$dataMap).kind === "event") return;
                const gx = e._realX + 0.5 - TGT.x, gy = craft.restY + craft.lift - TGT.y, gz = e._realY + 0.5 - TGT.z;
                if (gx * gx + gy * gy + gz * gz > craft.wake * craft.wake) { P.held = false; return; }
                if (P.held) return;
            }
            // Waking is the battle: it starts one, or joins the one in the air; where neither can be, it sleeps on.
            if (!engage(craft)) return;
            wakeUp(craft);
        }
        P.age++;
        // Awake with no battle (one escaped from, one that ended): near the player again, it starts one. One held
        // (it flew on as its battle ended: `finish`) starts none until the player has been out of its wake once,
        // as the units of a battle on the ground wait for the leader to be out of their reach.
        if (on && craft.hostile && !craft.unit && P.age % 60 === 0) {
            const gx = P.x - TGT.x, gy = P.alt + craft.lift - TGT.y, gz = P.z - TGT.z;
            if (gx * gx + gy * gy + gz * gz > craft.wake * craft.wake) P.held = false;
            else if (!P.held) engage(craft);
        }
        Combat.last.awake++;
        coolDown(craft);
        if (P.roll) { if (!calm) rollTick(craft, P); return; }
        hunt(craft, P);
        // (One held neither chases nor fires: it circles where it woke, as with nobody to fight.)
        if (!T.on || P.held) P.mode = PATROL;
        else if (P.mode === PATROL) { P.mode = FIGHT; P.t = 0; }
        const top = craft.top, mx = P.x, my = P.alt + craft.lift, mz = P.z;
        let dx = 0, dy = 0, dz = 0, want = top * AI.cruise, dist = Infinity;
        if (P.mode === PATROL) {
            P.orbit = (P.orbit + DT * 0.25) % TAU;
            dx = P.hx + Math.cos(P.orbit) * AI.orbit - mx; dz = P.hz + Math.sin(P.orbit) * AI.orbit - mz;
            dy = P.halt + 20 + craft.lift - my; want = top * 0.6;
        } else {
            lead(craft, mx, my, mz, P.fx * P.vel, P.fy * P.vel, P.fz * P.vel);
            dx = LEAD.x - mx; dy = LEAD.y - my; dz = LEAD.z - mz; dist = LEAD.dist;
            if (P.mode === FIGHT) {
                if (P.t > 0) P.t--;
                // About to run into it (inside the near distance and nearly ahead, or right on it): it breaks away.
                const ahead = (dx * P.fx + dy * P.fy + dz * P.fz) / (Math.hypot(dx, dy, dz) || 1);
                // On a course that would ram the player within `avoid` seconds (the two passing closer than their
                // bodies and a half), it breaks away now, whatever its rest.
                let ram = false;
                if (AI.avoid > 0 && T.craft) {
                    const qx = T.x - mx, qy = T.y - my, qz = T.z - mz;
                    const wx = T.vx - P.fx * P.vel, wy = T.vy - P.fy * P.vel, wz = T.vz - P.fz * P.vel, w2 = wx * wx + wy * wy + wz * wz;
                    const soonest = w2 > 1 ? -(qx * wx + qy * wy + qz * wz) / w2 : -1;
                    if (soonest > 0 && soonest < AI.avoid) {
                        const miss = Math.hypot(qx + wx * soonest, qy + wy * soonest, qz + wz * soonest);
                        ram = miss < (craft.radius + T.craft.radius) * Combat.COLLIDE_SHARE * 1.5;
                    }
                }
                if (ram || (P.t <= 0 && ((dist < craft.near && ahead > 0.8) || dist < craft.near * 0.5))) {
                    // Too close: away to one side and up, for a while, then round again.
                    const side = Math.random() < 0.5 ? -1 : 1, n = dist > 1e-6 ? dist : 1;
                    const rx = P.fy * P.uz - P.fz * P.uy, ry = P.fz * P.ux - P.fx * P.uz, rz = P.fx * P.uy - P.fy * P.ux;
                    // (Up while it is not well over the player, else level and a little down.)
                    P.bx = -dx / n * 0.3 + rx * side + P.fx * 0.6; P.by = (P.alt < T.y + 10 ? 0.35 : -0.15) + ry * side * 0.2; P.bz = -dz / n * 0.3 + rz * side + P.fz * 0.6;
                    const bn = Math.hypot(P.bx, P.by, P.bz) || 1;
                    P.bx /= bn; P.by /= bn; P.bz /= bn;
                    P.mode = BREAK; P.t = AI.breakTicks;
                } else {
                    const chase = T.speed + 4, off = (dx * P.fx + dy * P.fy + dz * P.fz) / (Math.hypot(dx, dy, dz) || 1);
                    want = dist > 50 ? top : chase < top * AI.slow ? top * AI.slow : chase > top ? top : chase;
                    // Far off its nose and near: it slows for a tighter turn, rather than circling round for ever.
                    if (off < 0.5 && dist < 80) want = top * AI.slow;
                }
            }
            if (P.mode === BREAK) {
                dx = P.bx; dy = P.by; dz = P.bz; want = top;
                if (--P.t <= 0) { P.mode = FIGHT; P.t = AI.rest; }
            }
        }
        let n = Math.hypot(dx, dy, dz);
        if (!(n > 1e-6)) { dx = P.fx; dy = P.fy; dz = P.fz; n = 1; }
        dx /= n; dy /= n; dz /= n;
        // Never steeper than about 37 degrees, but for the ground's sake.
        if (dy > 0.6 || dy < -0.6) {
            const h = Math.hypot(dx, dz), y = dy > 0 ? 0.6 : -0.6, k = h > 1e-6 ? 0.8 / h : 0;
            dx = h > 1e-6 ? dx * k : P.fx; dz = h > 1e-6 ? dz * k : P.fz; dy = y;
        }
        // Over the ground: here and where it will be in a second, a few tiles clear.
        // (Faster craft look further: fixed wings two seconds.)
        const R = world(), data = root.$dataMap, look = P.vel * (craft.wing ? 2 : 1.2), space = groundless(data);
        // (In space or a sky with no ground: no ground to keep clear of and no ceiling.)
        const here = space ? -Infinity : R && R.groundHeightAt ? R.groundHeightAt(data, mx, mz, P.alt) : 0;
        const ahead = space ? -Infinity : R && R.groundHeightAt ? R.groundHeightAt(data, mx + P.fx * look, mz + P.fz * look, P.alt) : 0;
        const floor = (here > ahead ? here : ahead) + AI.clear, soon = P.alt + P.fy * P.vel * 1.5;
        // Pulled up before the ground is near: on where a dive would take it in a second and a half, and hard when it is low already.
        if (P.alt < floor || soon < floor) { const up = P.alt < floor - 4 ? 0.85 : soon < floor - 6 ? 0.7 : 0.45; if (dy < up) dy = up; }
        // A tower on its way that stands higher than it flies (the ground asked for at its own height is the street's):
        // round it on the side that is lower, and over it where its roof is near. Asked every third tick, kept between.
        if (!space && craft.wing && R && R.groundHeightAt) {
            if (P.age % 3 === 0) {
                const over = P.alt + 500, near = R.groundHeightAt(data, mx + P.fx * look * 0.35, mz + P.fz * look * 0.35, over), far = R.groundHeightAt(data, mx + P.fx * look * 0.75, mz + P.fz * look * 0.75, over);
                let high = near > far ? near : far;
                const field = R.SolidField;
                if (field && field.data === data) for (let q = 1; q <= 4; q++) { const t = field.topAt(mx + P.fx * look * 0.22 * q, mz + P.fz * look * 0.22 * q); if (t > high) high = t; }
                if (high + 5 > P.alt) {
                    const c = 0.77, s = 0.64, reach = look * 0.65;
                    const right = R.groundHeightAt(data, mx + (P.fx * c - P.fz * s) * reach, mz + (P.fz * c + P.fx * s) * reach, over), left = R.groundHeightAt(data, mx + (P.fx * c + P.fz * s) * reach, mz + (P.fz * c - P.fx * s) * reach, over);
                    if (!P.dodge || Math.abs(right - left) > 6) P.dodge = right <= left ? 1 : -1;
                    P.rise = high - P.alt < 26 ? 1 : 0;
                } else { P.dodge = 0; P.rise = 0; }
            }
            if (P.dodge) { dx += -P.fz * P.dodge * AI.round; dz += P.fx * P.dodge * AI.round; if (P.rise && dy < 0.5) dy = 0.5; }
        }
        if (!space && P.alt > here + craft.ceiling - 4 && dy > -0.1) dy = -0.1;
        else if (!space && craft.wing && P.alt > here + craft.ceiling * AI.high) dy -= 0.25;
        // Clear of the others round it, whoever they are.
        for (let i = 0; i < crafts.length; i++) {
            const c = crafts[i], Q = c.event._rrPilot;
            if (c === craft) continue;
            let qx, qy, qz;
            if (c.side === PLAYER) { if (!TGT.on) continue; qx = TGT.x; qy = TGT.y; qz = TGT.z; }
            else if (c.piloted && Q && Q.mode > ASLEEP && Q.mode < WRECK) { qx = Q.x; qy = Q.alt + c.lift; qz = Q.z; }
            else continue;
            const ax = mx - qx, ay = my - qy, az = mz - qz, room = (craft.radius + c.radius) * AI.apart, gap = ax * ax + ay * ay + az * az;
            if (gap >= room * room || gap < 1e-6) continue;
            const far = Math.sqrt(gap), push = 2.4 * (1 - far / room) / far;
            dx += ax * push; dy += ay * push; dz += az * push;
        }
        if (AI.stray > 0 && TGT.on && craft.unit) {
            const ax = TGT.x - mx, az = TGT.z - mz, far = Math.hypot(ax, az);
            if (far > AI.stray) { const pull = Math.min(1.1, (far - AI.stray) / 70) / far; dx += ax * pull; dz += az * pull; }
        }
        // Inside the map: turned back toward its middle near an edge.
        const width = map.width(), height = map.height(), M = AI.margin;
        if (mx < M) dx += (M - mx) / M * 1.5; else if (mx > width - M) dx -= (mx - width + M) / M * 1.5;
        if (mz < M) dz += (M - mz) / M * 1.5; else if (mz > height - M) dz -= (mz - height + M) / M * 1.5;
        // Round the rocks on its way: one its course would pass within its body and a half of, in `avoid` seconds,
        // turns it aside from the rock's middle (over the rock where the two are in line), the harder the nearer.
        if (ROCKS.n && ROCKS.start && AI.avoid > 0) {
            const ahead = P.vel * AI.avoid, ex = P.fx * ahead, ey = P.fy * ahead, ez = P.fz * ahead;
            const count = rocksNear(mx + ex / 2, mz + ez / 2, ahead / 2 + craft.radius * 2);
            for (let j = 0; j < count; j++) {
                const k = ROCKS.near[j], clear = ROCKS.r[k] + craft.radius * 1.5;
                closest(mx, my, mz, ex, ey, ez, ROCKS.x[k], ROCKS.y[k], ROCKS.z[k], 0, 0, 0);
                const gap = Math.sqrt(CP.d2);
                if (gap >= clear) continue;
                let ax = P.ux, ay = P.uy, az = P.uz;
                if (gap > 1e-6) { ax = (CP.ax - CP.bx) / gap; ay = (CP.ay - CP.by) / gap; az = (CP.az - CP.bz) / gap; }
                const push = 2.5 * (1 - gap / clear) + 0.5;
                dx += ax * push; dy += ay * push; dz += az * push;
            }
        }
        n = Math.hypot(dx, dy, dz) || 1;
        dx /= n; dy /= n; dz /= n;
        // Hit, an airplane may throw itself into a barrel roll before it comes round again.
        if (P.spin > 0) {
            rotate(P, P.fy * P.uz - P.fz * P.uy, P.fz * P.ux - P.fx * P.uz, P.fx * P.uy - P.fy * P.ux, 60 * DEG * DT); square(P);
            rotate(P, P.fx, P.fy, P.fz, (P.spinTo || 1) * TAU / 1.35 * DT); square(P); P.spin -= DT;
        } else steer(P, dx, dy, dz, craft.turn);
        // Its speed: toward what it wants, never so slow it would hang.
        const accel = top / craft.toTop * DT, gap = want - P.vel;
        P.vel += gap > accel ? accel : gap < -accel ? -accel : gap;
        const least = craft.wing ? Math.min(top, craft.stall * AI.least) : top * 0.3;
        if (P.vel < least) P.vel = least;
        P.x += P.fx * P.vel * DT; P.z += P.fz * P.vel * DT; P.alt += P.fy * P.vel * DT;
        if (P.x < 0.5) P.x = 0.5; else if (P.x > width - 0.5) P.x = width - 0.5;
        if (P.z < 0.5) P.z = 0.5; else if (P.z > height - 0.5) P.z = height - 0.5;
        const ground = space ? P.alt : R && R.groundHeightAt ? R.groundHeightAt(data, P.x, P.z, P.alt) : 0;
        if (P.alt < ground) P.alt = ground;
        if (!space && P.alt > ground + craft.ceiling) P.alt = ground + craft.ceiling;
        P.g = ground;
        writeCraft(craft);
        // The guns: the player inside the cone and in range, in bursts; the guns themselves turn to the lead point.
        if (P.mode !== FIGHT || calm || !T.on || P.age <= AI.react || !craft.gun.on || dist > craft.gun.range * 0.9) return;
        if ((P.age % (AI.burst + AI.pause)) >= AI.burst) return;
        const lx = T.x - P.x, ly = T.y - (P.alt + craft.lift), lz = T.z - P.z, ln = Math.hypot(lx, ly, lz);
        if (!(ln > 1e-6) || (lx * P.fx + ly * P.fy + lz * P.fz) / ln < Math.cos((craft.wing ? AI.wingCone : Combat.CONE) * DEG)) return;
        fromPilot(craft, P);
        aimAt(SH, true, LEAD.x, LEAD.y, LEAD.z, (craft.wing ? AI.wingCone + 3 : Combat.GIMBAL) * DEG);
        fireReady(craft, SH, craft.side, craft.wing ? AI.wingSpread : AI.spread);
    }

    /** A shot-down craft: it falls, tumbling, until it meets the ground. */
    function wreckTick(craft) {
        const e = craft.event, P = e._rrPilot, R = world(), data = root.$dataMap, map = root.$gameMap;
        P.t++;
        // (In space it drifts away tumbling; in a sky with no ground it falls; with nothing to meet, both are gone in time.)
        const space = groundless(data);
        if (!inSpace(data)) P.vy -= Combat.FALL * DT;
        // (Left by its pilot it flies on, its nose sinking; shot down, it tumbles.)
        if (P.glide) { P.vy += Combat.FALL * DT * 0.9; if (P.fy > -0.7) rotate(P, P.fy * P.uz - P.fz * P.uy, P.fz * P.ux - P.fx * P.uz, P.fx * P.uy - P.fy * P.ux, -11 * DEG * DT); }
        else { P.vel *= 0.99; rotate(P, P.fx, P.fy, P.fz, 200 * DEG * DT); }
        square(P);
        P.x += P.fx * P.vel * DT; P.z += P.fz * P.vel * DT; P.alt += (P.fy * P.vel + P.vy) * DT;
        if (P.x < 0.5) P.x = 0.5; else if (P.x > map.width() - 0.5) P.x = map.width() - 0.5;
        if (P.z < 0.5) P.z = 0.5; else if (P.z > map.height() - 0.5) P.z = map.height() - 0.5;
        const ground = space ? -Infinity : R && R.groundHeightAt ? R.groundHeightAt(data, P.x, P.z, P.alt) : 0;
        P.g = space ? P.alt : ground;
        // Flown over the map's edge, it is gone; into something that stands higher, it blows up against it.
        if (P.glide && (P.x === 0.5 || P.z === 0.5 || P.x === map.width() - 0.5 || P.z === map.height() - 0.5)) { P.mode = GONE; lost(craft); return; }
        if (P.alt <= ground || P.t > (P.glide ? Combat.EJECT.most : Combat.WRECK_MOST)) { if (P.alt < ground && ground < P.alt + 2) P.alt = ground; writeCraft(craft); crash(craft); return; }
        writeCraft(craft);
        if (P.t % 6 === 0 && !P.glide) spark(P.x, P.alt + craft.lift, P.z, craft.size * 0.08, 10, HOSTILE);
    }
    /** A wreck out of the map: one the player flew stands whole again when the map is next entered. */
    function lost(craft) {
        if (BAIL.event === craft.event) { BAIL.on = false; BAIL.event = null; }
        if (craft.event._rrWrecked && typeof V.lose === "function") V.lose(craft.event);
        else if (typeof craft.event.erase === "function") craft.event.erase();
    }

    //-------------------------------------------------------------------------
    // Craft meeting in the air.

    /** Tiles over the ground a fall is from for a worn parachute to open by itself. */
    Combat.CHUTE_FALL = 9;
    /** The parachute an actor wears (an armor's `rrParachute`), or null. */
    function chuteWorn(actor) {
        if (!actor || typeof actor.armors !== "function") return null;
        const list = actor.armors();
        for (let i = 0; i < list.length; i++) if (list[i] && list[i].rrParachute) return list[i];
        return null;
    }
    /** A tick under the parachute: it opens at the top of the throw, and is let go of on the ground or in the water. */
    function chuteTick(p) {
        const c = p._rrChute, map = root.$gameMap;
        c.t++;
        if (c.map !== map.mapId() || p._vehicleType !== "walk") { p._rrChute = null; p._reactorChute = 0; return; }
        if (!c.open && !c.down && c.t > 6 && !(p._reactorVz > 0)) { c.open = true; p._reactorChute = Combat.EJECT.fall; if (V.Feel && V.Feel.kick) V.Feel.kick(0.5, true); }
        if (c.open && c.spread < 1) c.spread = Math.min(1, c.spread + 0.028);
        const landed = c.t > 20 && (p._reactorSwim || !(p._reactorAir > 0.02));
        // A battle in the air is lost with the craft ONLY if no living ally aircraft remain in flight.
        if (c.lost && (landed || c.t > 240)) {
            c.lost = false;
            const fight = airFight();
            if (fight && !fight._ending && root.ReactorFight && !hasAliveAllyAir(fight)) fight.end(root.ReactorFight.LOSE);
        }
        if (landed && c.open) { c.open = false; c.down = 1; p._reactorChute = 0; }
        if (c.down) { c.spread = Math.max(0, c.spread - 1 / 45); if (++c.down > 45) p._rrChute = null; }
    }
    function boomTick() {
        for (let i = BOOMS.length - 1; i >= 0; i--) { const b = BOOMS[i]; if (--b.t > 0) continue; BOOMS.splice(i, 1); explode(b.craft, b.x, b.y, b.z, b.scale); }
    }
    /** A craft's body as it flies now, into `B`: false for one that is not in the air to be met (asleep, a wreck, the player's on foot or shot down). */
    function bodyOf(craft, B) {
        const e = craft.event;
        if (e._erased || e._pageIndex < 0) return false;
        if (craft.side === PLAYER) {
            const p = root.$gamePlayer, d = p ? p._rrDrive : null;
            if (!d || !(d.fly > 0) || LOSS.on || (craft.battler && craft.battler.isDead())) return false;
            B.x = p._realX + 0.5; B.y = d.alt + liftOf(craft); B.z = p._realY + 0.5;
            const v = finite(d.v) ? d.v : 0, fs = finite(d.fs) ? (d.fs < 0 ? 0 : d.fs > 1 ? 1 : d.fs) : 1, hn = Math.hypot(d.fx, d.fz);
            const hx = hn > 1e-6 ? d.fx / hn : 0, hz = hn > 1e-6 ? d.fz / hn : 0;
            B.vx = v * (d.fx * fs + hx * (1 - fs)); B.vy = v * d.fy * fs; B.vz = v * (d.fz * fs + hz * (1 - fs));
            B.fx = d.fx; B.fy = d.fy; B.fz = d.fz;
        } else {
            const P = e._rrPilot;
            if (!craft.piloted || !P || P.mode === ASLEEP || P.mode >= WRECK || P.roll) return false;
            B.x = P.x; B.y = P.alt + craft.lift; B.z = P.z;
            B.vx = P.fx * P.vel; B.vy = P.fy * P.vel; B.vz = P.fz * P.vel;
            B.fx = P.fx; B.fy = P.fy; B.fz = P.fz;
        }
        B.r = craft.radius * Combat.COLLIDE_SHARE; B.h = craft.half;
        return true;
    }

    /** A craft moved by (ox, oy, oz) and its speed toward (nx, ny, nz) taken off: the ride's state for the player's, the pilot's for an enemy. */
    function shove(craft, B, ox, oy, oz, nx, ny, nz) {
        const toward = B.fx * nx + B.fy * ny + B.fz * nz, keep = toward > 0 ? 1 - toward : 1;
        if (craft.side === PLAYER) {
            const p = root.$gamePlayer, d = p._rrDrive, e = craft.event, map = root.$gameMap, R = world(), data = root.$dataMap;
            p._realX += ox; p._realY += oz; d.alt += oy;
            if (!groundless(data) && R && R.groundHeightAt) { const ground = R.groundHeightAt(data, p._realX + 0.5, p._realY + 0.5, d.alt); if (d.alt < ground) d.alt = ground; }
            p._x = map.roundX(Math.round(p._realX)); p._y = map.roundY(Math.round(p._realY));
            p._reactorAlt = d.alt;
            e._realX = p._realX; e._realY = p._realY; e._x = p._x; e._y = p._y; e._reactorAlt = d.alt;
            e._rrPose = ((e._rrPose | 0) + 1) % 1000000000;
            // (Fixed wings glance off and fly on: stopped in the air they would fall.)
            d.v = Math.max(d.v * keep, craft.wing ? Math.min(d.v, craft.stall * Combat.AI.least) : 0);
            return;
        }
        const P = craft.event._rrPilot, R = world(), data = root.$dataMap;
        P.x += ox; P.z += oz; P.alt += oy;
        // Never pushed into the ground.
        if (!groundless(data) && R && R.groundHeightAt) { const ground = R.groundHeightAt(data, P.x, P.z, P.alt); if (P.alt < ground) P.alt = ground; P.g = ground; }
        P.vel *= keep;
        // Struck, it turns away from what it met, for a while.
        if (P.mode === FIGHT || P.mode === PATROL) {
            P.bx = -nx + P.ux * 0.3; P.by = -ny + 0.3; P.bz = -nz + P.uz * 0.3;
            const bn = Math.hypot(P.bx, P.by, P.bz) || 1;
            P.bx /= bn; P.by /= bn; P.bz /= bn;
            P.mode = BREAK; P.t = Combat.AI.breakTicks >> 1;
        }
        writeCraft(craft);
    }

    /** Every two craft in the air that meet: apart along the line between them, slowed, and hurt by how fast they met. */
    function collide(calm) {
        for (let i = 0; i < crafts.length; i++) {
            const a = crafts[i];
            if (!bodyOf(a, BA)) continue;
            for (let j = i + 1; j < crafts.length; j++) {
                const b = crafts[j];
                if (!bodyOf(b, BB)) continue;
                // The nearest points of their two lengths, tail to nose.
                const reach = BA.r + BB.r, far = BA.h + BB.h + reach;
                if (Math.abs(BB.x - BA.x) > far || Math.abs(BB.y - BA.y) > far || Math.abs(BB.z - BA.z) > far) continue;
                closest(BA.x - BA.fx * BA.h, BA.y - BA.fy * BA.h, BA.z - BA.fz * BA.h, BA.fx * 2 * BA.h, BA.fy * 2 * BA.h, BA.fz * 2 * BA.h,
                    BB.x - BB.fx * BB.h, BB.y - BB.fy * BB.h, BB.z - BB.fz * BB.h, BB.fx * 2 * BB.h, BB.fy * 2 * BB.h, BB.fz * 2 * BB.h);
                let nx = CP.bx - CP.ax, ny = CP.by - CP.ay, nz = CP.bz - CP.az;
                const gap = Math.sqrt(CP.d2);
                if (gap >= reach) continue;
                if (gap > 1e-6) { nx /= gap; ny /= gap; nz /= gap; }
                else { nx = BB.x - BA.x; ny = BB.y - BA.y; nz = BB.z - BA.z; const n = Math.hypot(nx, ny, nz); if (n > 1e-6) { nx /= n; ny /= n; nz /= n; } else { nx = 0; ny = 1; nz = 0; } }
                // How fast they come together along that line (a graze: little of their speed is).
                const closing = (BA.vx - BB.vx) * nx + (BA.vy - BB.vy) * ny + (BA.vz - BB.vz) * nz;
                const half = (reach - gap) / 2;
                shove(a, BA, -nx * half, -ny * half, -nz * half, nx, ny, nz);
                shove(b, BB, nx * half, ny * half, nz * half, -nx, -ny, -nz);
                // (Two of one side are only kept apart.)
                if (closing < Combat.COLLIDE_MIN || calm || camp(a.side) === camp(b.side)) continue;
                if ((a.bumpWith === b && frame - a.bumpAt < Combat.COLLIDE_REST) || (b.bumpWith === a && frame - b.bumpAt < Combat.COLLIDE_REST)) continue;
                a.bumpWith = b; a.bumpAt = frame; b.bumpWith = a; b.bumpAt = frame;
                bump(a, b, closing, CP.ax + nx * BA.r, CP.ay + ny * BA.r, CP.az + nz * BA.r);
            }
        }
    }

    /** The rocks whose squares come within `reach` of (x, z), each once, into ROCKS.near; how many. */
    function rocksNear(x, z, reach) {
        ROCKS.nearN = 0;
        if (!ROCKS.n || !ROCKS.start) return 0;
        const C = ROCKS.cell, cols = ROCKS.cols, rows = ROCKS.rows;
        let x0 = Math.floor((x - reach) / C), x1 = Math.floor((x + reach) / C), y0 = Math.floor((z - reach) / C), y1 = Math.floor((z + reach) / C);
        if (x1 < 0 || y1 < 0 || x0 >= cols || y0 >= rows) return 0;
        if (x0 < 0) x0 = 0;
        if (y0 < 0) y0 = 0;
        if (x1 >= cols) x1 = cols - 1;
        if (y1 >= rows) y1 = rows - 1;
        if (++ROCKS.query > 1e9) { ROCKS.query = 1; ROCKS.stamp.fill(0); }
        const q = ROCKS.query, start = ROCKS.start, items = ROCKS.items, stamp = ROCKS.stamp, near = ROCKS.near;
        let n = 0;
        for (let cy = y0; cy <= y1; cy++) {
            for (let cx = x0; cx <= x1; cx++) {
                const cell = cy * cols + cx;
                for (let i = start[cell]; i < start[cell + 1]; i++) { const k = items[i]; if (stamp[k] !== q) { stamp[k] = q; near[n++] = k; } }
            }
        }
        ROCKS.nearN = n;
        return n;
    }

    /** Every craft in the air against the rocks: pushed out of them (a rock does not move), slowed, and hurt by how fast it met one. */
    function collideRocks() {
        if (!ROCKS.n || !ROCKS.start) return;
        for (let i = 0; i < crafts.length; i++) {
            const c = crafts[i];
            if (!bodyOf(c, BA)) continue;
            const count = rocksNear(BA.x, BA.z, BA.h + BA.r + 1);
            for (let j = 0; j < count; j++) {
                const k = ROCKS.near[j], cx = ROCKS.x[k], cy = ROCKS.y[k], cz = ROCKS.z[k], reach = BA.r + ROCKS.r[k];
                if (Math.abs(cx - BA.x) > reach + BA.h || Math.abs(cy - BA.y) > reach + BA.h || Math.abs(cz - BA.z) > reach + BA.h) continue;
                // The nearest point of its length, tail to nose, to the rock's middle.
                closest(BA.x - BA.fx * BA.h, BA.y - BA.fy * BA.h, BA.z - BA.fz * BA.h, BA.fx * 2 * BA.h, BA.fy * 2 * BA.h, BA.fz * 2 * BA.h, cx, cy, cz, 0, 0, 0);
                const gap = Math.sqrt(CP.d2);
                if (gap >= reach) continue;
                // Toward the rock: from that point to its middle (nose on, where the two are one).
                let nx = BA.fx, ny = BA.fy, nz = BA.fz;
                if (gap > 1e-6) { nx = (cx - CP.ax) / gap; ny = (cy - CP.ay) / gap; nz = (cz - CP.az) / gap; }
                const closing = BA.vx * nx + BA.vy * ny + BA.vz * nz, depth = reach - gap;
                const hx = CP.ax + nx * BA.r, hy = CP.ay + ny * BA.r, hz = CP.az + nz * BA.r;
                shove(c, BA, -nx * depth, -ny * depth, -nz * depth, nx, ny, nz);
                if (closing >= Combat.COLLIDE_MIN && !(c.rockWith === k && frame - c.rockAt < Combat.COLLIDE_REST)) {
                    c.rockWith = k; c.rockAt = frame;
                    rockBump(c, closing, hx, hy, hz);
                }
                if (!bodyOf(c, BA)) break;
            }
        }
    }

    /** A tick of the player's craft shot down: its wreck tumbles where the ride carries it, the second blast, the fade, what follows. */
    function lossTick() {
        const p = root.$gamePlayer, e = LOSS.event, d = p ? p._rrDrive : null;
        LOSS.t++;
        if (d && e && p._vehicleType === "reactor") {
            d.thr = 0; d.v *= 0.96;
            // (Blown up where it hit, it does not tumble: the view would turn over with it.)
            if (!LOSS.crash) {
                rotate(LOSS, LOSS.fx, LOSS.fy, LOSS.fz, 260 * DEG * DT);
                rotate(LOSS, LOSS.fy * LOSS.uz - LOSS.fz * LOSS.uy, LOSS.fz * LOSS.ux - LOSS.fx * LOSS.uz, LOSS.fx * LOSS.uy - LOSS.fy * LOSS.ux, -50 * DEG * DT);
            }
            square(LOSS);
            const att = attitudeOf(LOSS);
            e._rrYaw = att.yaw; e._rrPitch = att.pitch; e._rrLean = att.roll;
            e._rrPose = ((e._rrPose | 0) + 1) % 1000000000;
            if (LOSS.t % 5 === 0 && !LOSS.crash) spark(e._realX + 0.5, d.alt + liftOf(LOSS.craft), e._realY + 0.5, LOSS.craft.size * 0.1, 10, HOSTILE);
        }
        if (LOSS.t === Combat.LOSS.boom) lossBoom();
        // Mended (a battle lost that can be lost gets its fallen up), or off it: the wreck is over.
        const battler = LOSS.craft ? LOSS.craft.battler : null;
        if ((battler && battler.isAlive()) || !d || p._vehicleType !== "reactor") { lossOver(); return; }
        // No battle here to decide what follows (flown into a rock, rammed): the party went with its craft, and the
        // game is over as when the party falls on the map, once the blast has had its moment. (A battle lost ends
        // the game itself, or mends the craft where the map lets play go on; the map's Note has no say outside one.)
        const alone = LOSS.boomed && !LOSS.over && !fightHere(), flight = LOSS.craft && LOSS.craft.type && LOSS.craft.type.flight;
        const pilot = !!flight && flight.crash === "pilot";
        if (alone && pilot && LOSS.t === Combat.LOSS.over - 30 && root.$gameScreen) root.$gameScreen.startFadeOut(30);
        if (alone && LOSS.t >= Combat.LOSS.over) {
            LOSS.over = true;
            if (pilot) { pilotLost(LOSS.craft); return; }
            if (root.SceneManager && typeof root.SceneManager.goto === "function" && typeof root.Scene_Gameover !== "undefined") root.SceneManager.goto(root.Scene_Gameover);
        }
    }

    /**
     * The nearest points of two lines, (px, py, pz) + s (ux, uy, uz) and (qx, qy, qz) + t (vx, vy, vz), s and t
     * each 0 to 1, into CP: the shares, the points, and the square of how far apart they are.
     */
    function closest(px, py, pz, ux, uy, uz, qx, qy, qz, vx, vy, vz) {
        const wx = px - qx, wy = py - qy, wz = pz - qz;
        const a = ux * ux + uy * uy + uz * uz, b = ux * vx + uy * vy + uz * vz, c = vx * vx + vy * vy + vz * vz;
        const d = ux * wx + uy * wy + uz * wz, e = vx * wx + vy * wy + vz * wz, den = a * c - b * b;
        let s = 0, t = 0;
        if (a < 1e-12 && c < 1e-12) { s = 0; t = 0; }
        else if (a < 1e-12) { t = e / c; }
        else if (c < 1e-12) { s = -d / a; }
        else {
            s = den > 1e-12 ? (b * e - c * d) / den : 0;
            s = s < 0 ? 0 : s > 1 ? 1 : s;
            t = (b * s + e) / c;
            if (t < 0) { t = 0; s = -d / a; } else if (t > 1) { t = 1; s = (b - d) / a; }
        }
        s = s < 0 ? 0 : s > 1 ? 1 : s; t = t < 0 ? 0 : t > 1 ? 1 : t;
        CP.s = s; CP.t = t;
        CP.ax = px + ux * s; CP.ay = py + uy * s; CP.az = pz + uz * s;
        CP.bx = qx + vx * t; CP.by = qy + vy * t; CP.bz = qz + vz * t;
        const dx = CP.ax - CP.bx, dy = CP.ay - CP.by, dz = CP.az - CP.bz;
        CP.d2 = dx * dx + dy * dy + dz * dz;
        return CP;
    }

    /**
     * Where a bolt's step from (x, y, z) by (sx, sy, sz) meets a craft's capsule: its middle (cx, cy, cz), its line
     * along (ax, ay, az) by `h` either way, `r` round it. 0 to 1 along the step (the nearest it comes, a sphere's
     * entry where the line is a point), or -1.
     */
    function meets(x, y, z, sx, sy, sz, cx, cy, cz, ax, ay, az, h, r) {
        if (!(h > 0)) return enters(x, y, z, sx, sy, sz, cx, cy, cz, r);
        const reach = h + r + Math.abs(sx) + Math.abs(sy) + Math.abs(sz);
        if (Math.abs(x - cx) > reach || Math.abs(y - cy) > reach || Math.abs(z - cz) > reach) return -1;
        closest(x, y, z, sx, sy, sz, cx - ax * h, cy - ay * h, cz - az * h, ax * 2 * h, ay * 2 * h, az * 2 * h);
        return CP.d2 <= r * r ? CP.s : -1;
    }

    /** Where a bolt's step from (x, y, z) by (sx, sy, sz) first enters a sphere: 0 to 1 along it, or -1. */
    function enters(x, y, z, sx, sy, sz, cx, cy, cz, r) {
        const fx = x - cx, fy = y - cy, fz = z - cz;
        const c = fx * fx + fy * fy + fz * fz - r * r;
        if (c <= 0) return 0;
        const a = sx * sx + sy * sy + sz * sz, b = 2 * (fx * sx + fy * sy + fz * sz);
        if (a < 1e-12 || b >= 0) return -1;
        const disc = b * b - 4 * a * c;
        if (disc < 0) return -1;
        const t = (-b - Math.sqrt(disc)) / (2 * a);
        return t >= 0 && t <= 1 ? t : -1;
    }

    /** Each bolt flies a tick: into the first craft in its way, the ground, the map's edge, or the end of its range. */
    function stepBolts() {
        if (liveBolts <= 0) return;
        const R = world(), data = root.$dataMap, map = root.$gameMap, width = map.width(), height = map.height();
        const space = groundless(data), deep = !!(R && R.groundHeightAt && data && R.isMap3D && R.isMap3D(data)) && !space;
        const D = root.$gamePlayer ? root.$gamePlayer._rrDrive : null, solid = deep && R.SolidField && R.SolidField.data === data && R.SolidField.w ? R.SolidField : null;
        const solidTop = solid && finite(solid.maxTop) ? solid.maxTop + 1 : Infinity;
        // Precompute live target crafts once per tick instead of computing sin/cos per bolt x per craft.
        const cLen = crafts.length < BC_MAX ? crafts.length : BC_MAX;
        let nCraft = 0;
        for (let j = 0; j < cLen; j++) {
            const c = crafts[j], e = c.event;
            if (e._erased || e._pageIndex < 0) continue;
            const P = e._rrPilot;
            if (P && P.mode === GONE) continue;
            const alt = finite(e._reactorAlt) ? e._reactorAlt : c.restY;
            let ax = 0, ay = 0, az = -1;
            if (P && P.mode > ASLEEP) { ax = P.fx; ay = P.fy; az = P.fz; }
            else if (c.side === PLAYER && D && D.fly > 0) { ax = D.fx; ay = D.fy; az = D.fz; }
            else if (finite(e._rrYaw)) { ax = Math.sin(e._rrYaw); az = -Math.cos(e._rrYaw); }
            const o = nCraft * BC_STRIDE;
            BC_data[o] = e._realX + 0.5; BC_data[o + 1] = alt + liftOf(c); BC_data[o + 2] = e._realY + 0.5;
            BC_data[o + 3] = ax; BC_data[o + 4] = ay; BC_data[o + 5] = az;
            BC_data[o + 6] = c.half; BC_data[o + 7] = c.radius; BC_data[o + 8] = c.half + c.radius;
            BC_camp[nCraft] = camp(c.side);
            BC_ref[nCraft++] = c;
        }
        let count = 0;
        for (let i = 0; i < BOLTS; i++) {
            const b = bolts[i];
            if (!b.live) continue;
            const sx = b.vx * DT, sy = b.vy * DT, sz = b.vz * DT, step = b.speed * DT;
            const bCamp = camp(b.side);
            let best = 2, struck = null;
            // A wall, a roof or a tree in its way: skip when bolt stays cleanly above the highest rasterized solid.
            let wall = 2;
            if (solid && (b.y <= solidTop || b.y + sy <= solidTop)) {
                for (let d = 0.35; d <= step; d += 0.7) { const f = d / step; if (solid.inside(b.x + sx * f, b.y + sy * f, b.z + sz * f)) { wall = f; break; } }
            }
            const minBy = b.y < b.y + sy ? b.y : b.y + sy, maxBy = b.y > b.y + sy ? b.y : b.y + sy;
            for (let j = 0; j < nCraft; j++) {
                const c = BC_ref[j];
                if (c === b.from || BC_camp[j] === bCamp) continue;
                const o = j * BC_STRIDE, reach = BC_data[o + 8];
                const cy = BC_data[o + 1];
                // Cheap vertical slab rejection skips all parked ground vehicles when dogfighting overhead.
                if (minBy > cy + reach || maxBy < cy - reach) continue;
                const t = meets(b.x, b.y, b.z, sx, sy, sz, BC_data[o], cy, BC_data[o + 2], BC_data[o + 3], BC_data[o + 4], BC_data[o + 5], BC_data[o + 6], BC_data[o + 7]);
                if (t >= 0 && t < best) { best = t; struck = c; }
            }
            // A rock in its way first: it stops there, with a spark.
            if (ROCKS.n && ROCKS.start) {
                let rock = -1;
                const count = rocksNear(b.x + sx / 2, b.z + sz / 2, step);
                for (let j = 0; j < count; j++) {
                    const k = ROCKS.near[j], t = enters(b.x, b.y, b.z, sx, sy, sz, ROCKS.x[k], ROCKS.y[k], ROCKS.z[k], ROCKS.r[k]);
                    if (t >= 0 && t < best) { best = t; rock = k; }
                }
                if (rock >= 0) {
                    spark(b.x + sx * best, b.y + sy * best, b.z + sz * best, 0.8, 8, b.side);
                    b.live = false; b.from = null; liveBolts--;
                    continue;
                }
            }
            if (wall < best) {
                spark(b.x + sx * wall, b.y + sy * wall, b.z + sz * wall, 0.9, 8, b.side);
                b.live = false; b.from = null; liveBolts--;
                continue;
            }
            if (struck) {
                const hx = b.x + sx * best, hy = b.y + sy * best, hz = b.z + sz * best;
                b.live = false; liveBolts--;
                landHit(b, struck, hx, hy, hz);
                b.from = null;
                continue;
            }
            b.x += sx; b.y += sy; b.z += sz; b.left -= step; b.run += step;
            if (b.x < 0 || b.z < 0 || b.x > width || b.z > height || b.left <= 0) { b.live = false; b.from = null; liveBolts--; continue; }
            if (deep) {
                const ground = R.groundHeightAt(data, b.x, b.z, b.y);
                if (b.y < ground) { spark(b.x, ground + 0.05, b.z, 0.6, 7, b.side); b.live = false; b.from = null; liveBolts--; continue; }
            } else if (b.y < 0 && !space) { b.live = false; b.from = null; liveBolts--; continue; }
            count++;
        }
        Combat.last.bolts = count;
    }

    /** A bit of light or a glowing fragment: from (x, y, z) at (vx, vy, vz) tiles a second, `wide` tiles thick, gone in `frames` ticks. */
    function bit(x, y, z, vx, vy, vz, wide, frames, color, power, trail, weight) {
        const k = nextBit; nextBit = (nextBit + 1) % BITS;
        if (B_life[k] <= 0) fxLive++;
        const o = k * 3;
        B_at[o] = x; B_at[o + 1] = y; B_at[o + 2] = z; B_v[o] = vx; B_v[o + 1] = vy; B_v[o + 2] = vz;
        B_rgb[o] = color[0]; B_rgb[o + 1] = color[1]; B_rgb[o + 2] = color[2];
        B_wide[k] = wide; B_life[k] = B_all[k] = frames; B_power[k] = power; B_trail[k] = trail; B_weight[k] = weight;
    }
    /** A ball of fire and the smoke it turns into: `size` tiles across at its widest, over `frames` ticks; `heat` 1 fire, 0 smoke. */
    function puff(x, y, z, vx, vy, vz, size, frames, heat, wait) {
        const k = nextPuff; nextPuff = (nextPuff + 1) % PUFFS;
        if (F_life[k] <= 0) fxLive++;
        const o = k * 3;
        F_at[o] = x; F_at[o + 1] = y; F_at[o + 2] = z; F_v[o] = vx; F_v[o + 1] = vy; F_v[o + 2] = vz;
        F_size[k] = size; F_life[k] = F_all[k] = frames; F_heat[k] = heat; F_wait[k] = wait; F_seed[k] = Math.random() * 100;
    }
    function either(r) { return (Math.random() - 0.5) * 2 * r; }
    /**
     * A muzzle flash (a few frames), a hit (a flash and sparks that fly and fall) or, held longer, a puff of smoke with
     * fire in it: `size` tiles across, over `frames` ticks, in the colors of whose shot it was.
     */
    function spark(x, y, z, size, frames, side) {
        const color = camp(side) === PLAYER ? SHOT.cool : SHOT.warm;
        if (frames >= 10) { puff(x, y, z, either(0.6), 0.8, either(0.6), size * 1.5, frames * 3, 0.55, 0); bit(x, y, z, 0, 0, 0, size * 0.35, 4, SHOT.fire, 1.2, 0, 0); return; }
        bit(x, y, z, 0, 0, 0, size * (frames <= 4 ? 0.42 : 0.42), frames <= 4 ? 4 : 5, frames <= 4 ? color : SHOT.fire, 1.5, 0, 0);
        if (frames <= 4) return;
        const n = 7 + Math.min(7, Math.round(size * 2)), fast = 5 + size * 4;
        for (let i = 0; i < n; i++) bit(x, y, z, either(fast), Math.random() * fast * 0.9 - fast * 0.15, either(fast), 0.035 + size * 0.012, 14 + Math.floor(Math.random() * 16), i % 3 ? SHOT.fire : color, 1, 0.05, 16);
        puff(x, y, z, either(0.5), 0.5, either(0.5), size * 0.8, 20, 0.35, 0);
    }

    /** An explosion `size` tiles across: a flash, fire that rolls out and darkens into smoke, and burning pieces trailing down. */
    function blast(x, y, z, size) {
        bit(x, y, z, 0, 0, 0, size * 0.75, 7, SHOT.flash, 1.6, 0, 0);
        for (let i = 0; i < 9; i++) { const out = size * 0.32; puff(x + either(out * 0.6), y + either(out * 0.45), z + either(out * 0.6), either(out * 1.5), Math.random() * out * 1.3, either(out * 1.5), size * (0.45 + Math.random() * 0.4), 40 + Math.floor(Math.random() * 34), 1, Math.floor(i * 0.7)); }
        for (let i = 0; i < 4; i++) puff(x + either(size * 0.2), y + size * 0.1, z + either(size * 0.2), either(0.8), 1.6 + Math.random() * 1.4, either(0.8), size * (0.7 + Math.random() * 0.4), 90 + Math.floor(Math.random() * 40), 0, 10 + i * 5);
        const fast = 6 + size * 1.6;
        for (let i = 0; i < 22; i++) bit(x, y, z, either(fast), Math.random() * fast, either(fast), 0.05 + size * 0.008, 24 + Math.floor(Math.random() * 34), SHOT.fire, 1.1, 0.075, 14);
    }

    /** What flies and flashes, placed for this frame: every shot, flash and fragment in one draw, fire and smoke in another. */
    /** The lights' and smoke's programs built before the first shot: begun at the trigger, a new map's first second of fire was not seen. */
    function warmFx() {
        const scene = mapScene();
        if (!scene || (fx && fx.scene === scene && fx.group === scene.modelsGroup() && !(fx.warm > 0))) return;
        if (fx && (fx.scene !== scene || fx.group !== scene.modelsGroup())) dropFx();
        if (!fx) { buildFx(scene); if (!fx) return; fx.warm = 360; fx.streaks.geometry.instanceCount = 0; fx.puffs.geometry.instanceCount = 0; }
        fx.warm--;
        fx.streaks.visible = fx.warm > 0 || fx.streaks.geometry.instanceCount > 0; fx.puffs.visible = fx.warm > 0 || fx.puffs.geometry.instanceCount > 0;
    }
    /** One light laid into the streaks' lists at place `n`: from its head to its tail, `wide` thick, in the color at `at` of `color`. */
    function lay(n, hx, hy, hz, tx, ty, tz, wide, color, at, power) {
        const o = n * 4, A = fx.head.array, B = fx.tail.array, C = fx.tint.array;
        A[o] = hx; A[o + 1] = hy; A[o + 2] = hz; A[o + 3] = wide; B[o] = tx; B[o + 1] = ty; B[o + 2] = tz; B[o + 3] = power;
        C[o] = color[at]; C[o + 1] = color[at + 1]; C[o + 2] = color[at + 2]; C[o + 3] = 1;
    }
    /** The first `n` of a list sent to the graphics card. */
    function sendList(list, n) { list.clearUpdateRanges(); list.addUpdateRange(0, n * 4); list.needsUpdate = true; }
    function drawFx() {
        const scene = mapScene();
        if (!scene) return;
        // Another scene, or the same one with its models' group made again (another map): the bodies are made there.
        if (fx && (fx.scene !== scene || fx.group !== scene.modelsGroup())) dropFx();
        if (!fx) { if (liveBolts <= 0 && fxLive <= 0) return; buildFx(scene); if (!fx) return; }
        let n = 0;
        for (let i = 0; i < BOLTS; i++) {
            const b = bolts[i];
            if (!b.live) continue;
            // (A bigger craft's shots are longer and thicker, as its guns are.)
            const big = b.from && b.from.size > 6 ? Math.min(2.4, b.from.size / 6) : 1, most = BOLT_LENGTH * 1.8 * big, length = b.run + 0.4 < most ? b.run + 0.4 : most, k = length / b.speed;
            lay(n++, b.x, b.y, b.z, b.x - b.vx * k, b.y - b.vy * k, b.z - b.vz * k, 0.06 + 0.05 * big, camp(b.side) !== PLAYER ? SHOT.warm : SHOT.cool, 0, 1.15);
        }
        let live = 0;
        if (fxLive > 0) {
            for (let i = 0; i < BITS; i++) {
                if (B_life[i] <= 0) continue;
                if (--B_life[i] <= 0) continue;
                live++;
                const o = i * 3, left = B_life[i] / B_all[i];
                B_v[o + 1] -= B_weight[i] * DT;
                B_at[o] += B_v[o] * DT; B_at[o + 1] += B_v[o + 1] * DT; B_at[o + 2] += B_v[o + 2] * DT;
                const t = B_trail[i];
                lay(n++, B_at[o], B_at[o + 1], B_at[o + 2], B_at[o] - B_v[o] * t, B_at[o + 1] - B_v[o + 1] * t, B_at[o + 2] - B_v[o + 2] * t, B_wide[i] * (t ? 0.4 + 0.6 * left : 0.55 + 0.45 * left), B_rgb, o, B_power[i] * left);
            }
        }
        fx.streaks.geometry.instanceCount = n; fx.streaks.visible = n > 0 || fx.warm > 0;
        if (n > 0) { sendList(fx.head, n); sendList(fx.tail, n); sendList(fx.tint, n); }
        let m = 0;
        if (fxLive > 0) {
            const P = fx.place.array, Q = fx.state.array;
            for (let i = 0; i < PUFFS; i++) {
                if (F_life[i] <= 0) continue;
                live++;
                if (F_wait[i] > 0) { F_wait[i]--; continue; }
                if (--F_life[i] <= 0) { live--; continue; }
                const o = i * 3, t = 1 - F_life[i] / F_all[i], q = m * 4, drag = Math.exp(-2.6 * DT);
                F_at[o] += F_v[o] * DT; F_at[o + 1] += F_v[o + 1] * DT; F_at[o + 2] += F_v[o + 2] * DT;
                F_v[o] *= drag; F_v[o + 1] = F_v[o + 1] * drag + 0.9 * DT; F_v[o + 2] *= drag;
                P[q] = F_at[o]; P[q + 1] = F_at[o + 1]; P[q + 2] = F_at[o + 2]; P[q + 3] = F_size[i] * (0.35 + 0.65 * Math.sqrt(t));
                Q[q] = F_seed[i]; Q[q + 1] = t; Q[q + 2] = F_heat[i]; Q[q + 3] = 1; m++;
            }
            fxLive = live;
        }
        fx.puffs.geometry.instanceCount = m; fx.puffs.visible = m > 0 || fx.warm > 0;
        if (m > 0) { sendList(fx.place, m); sendList(fx.state, m); }
    }

    function mapScene() {
        const scene = root.SceneManager ? root.SceneManager._scene : null;
        const live = scene && scene._spriteset && scene._spriteset._reactor3d;
        return typeof THREE !== "undefined" && live && live.scene && typeof live.scene.modelsGroup === "function" ? live.scene : null;
    }

    function setBar(sprite, x, y, w, h) {
        if (sprite.x !== x) sprite.x = x;
        if (sprite.y !== y) sprite.y = y;
        if (sprite.width !== w) sprite.width = w;
        if (sprite.height !== h) sprite.height = h;
        if (!sprite.visible) sprite.visible = true;
    }

    /** The enemies' bars and marks over them, and the player's hull, while a dogfight is on. */
    function drawHud(ride) {
        const scene = root.SceneManager ? root.SceneManager._scene : null;
        if (hud && hud.scene !== scene) { hud = null; hudShown = false; }
        const own = TGT.craft || (ride ? craftOf(ride) : null);
        // (While enemies fly, or a battle in the air lasts; under a message, the message's.)
        const message = root.$gameMessage, busy = !!message && message.isBusy();
        // (The Flight/Vehicle HUD of Database › User Interfaces shows the hull itself, or the vehicle chose None.)
        const ui = root.ReactorUI, flightHud = !!ui && ((typeof ui.flightHudShown === "function" && ui.flightHudShown()) || (typeof ui.vehicleHudSuppressed === "function" && ui.vehicleHudSuppressed()));
        const show = !flightHud && !!own && !!own.battler && !busy && (Combat.last.awake > 0 || !!airFight()) && !!scene && !!scene._spriteset && !!scene._spriteset._reactor3d;
        if (!show) { if (hud && hudShown) { hud.layer.visible = false; hudShown = false; } return; }
        if (!hud) { buildHud(scene); if (!hud) return; }
        if (!hudShown) { hud.layer.visible = true; hudShown = true; }
        const R = world(), vp = R && R.viewport ? R.viewport() : null, camera = vp && vp.camera ? vp.camera() : null;
        const width = root.Graphics ? root.Graphics.width : 816, height = root.Graphics ? root.Graphics.height : 624;
        let used = 0;
        for (let i = 0; i < crafts.length && used < MARKS; i++) {
            const c = crafts[i], P = c.event._rrPilot;
            if (c.side !== HOSTILE || !P || P.mode === ASLEEP || P.mode >= WRECK || P.roll || !camera || !R.projectToScreen) continue;
            const mark = hud.marks[used++];
            R.projectToScreen(camera, P.x, P.alt + c.lift + c.radius * 0.7, P.z, PROJ);
            const inside = PROJ.visible && PROJ.x >= 0 && PROJ.x <= width && PROJ.y >= 0 && PROJ.y <= height;
            // Off the picture: only the mark, at its edge, on the side the craft is.
            const x = PROJ.x < 14 ? 14 : PROJ.x > width - 14 ? width - 14 : PROJ.x;
            const y = PROJ.y < 14 ? 14 : PROJ.y > height - 14 ? height - 14 : PROJ.y;
            setBar(mark.mark, Math.round(x), Math.round(inside ? y - 12 : y), 9, 9);
            if (!inside) { mark.back.visible = false; mark.fill.visible = false; continue; }
            // (In a battle an enemy's HP is its unit's: its pilot's.)
            const b = c.unit && c.unit.enemy ? c.unit.enemy : c.battler, rate = b && b.mhp > 0 ? b.hp / b.mhp : 1;
            setBar(mark.back, Math.round(x - 29), Math.round(y - 4), 58, 7);
            setBar(mark.fill, Math.round(x - 28), Math.round(y - 3), Math.max(0, Math.round(56 * rate)), 5);
        }
        for (let i = used; i < MARKS; i++) {
            const mark = hud.marks[i];
            if (mark.mark.visible) { mark.mark.visible = false; mark.back.visible = false; mark.fill.visible = false; }
        }
        const b = own.battler, rate = b.mhp > 0 ? b.hp / b.mhp : 0, left = Math.round(width / 2 - 130), top = height - 34;
        setBar(hud.hullBack, left, top, 260, 10);
        setBar(hud.hullFill, left + 2, top + 2, Math.max(0, Math.round(256 * rate)), 6);
        const tint = rate > 0.5 ? 0x4ad0ff : rate > 0.25 ? 0xffb340 : 0xff4a3a;
        if (hud.hullFill.tint !== tint) hud.hullFill.tint = tint;
    }

    /** One tick of the map's dogfight: the enemies, the bolts, what is drawn of them. */
    Combat.tick = function tick(sceneActive) {
        const map = root.$gameMap;
        if (!map || !map._events) return;
        if (GROUND.event) groundLoss();
        gather(map);
        // What stands on the map as it is seen, taken in a little a frame where airplanes are (Reactor3D.SolidField).
        const field = world() && world().SolidField;
        // (Where only craft that hover stand, once the player is aboard one: a town with a parked airship pays nothing.)
        const pilot = root.$gamePlayer, aloft = !!pilot && !!pilot._rrDrive && pilot._rrDrive.fly > 0;
        const riddenNow = pilot && pilot._rrFree && pilot._vehicleType === "reactor" && typeof V.ridden === "function" ? V.ridden() : null;
        const riddenType = riddenNow && typeof V.type === "function" ? V.type(riddenNow._rrVehicle) : null;
        const groundArmed = !aloft && !!riddenNow && !!riddenType && riddenType.medium !== "air" && Combat.isArmed(riddenNow);
        if (field && field.enabled && (winged || aloft) && !groundless(root.$dataMap)) { const live = mapScene(); let top = live ? live.modelsGroup() : null; while (top && top.parent) top = top.parent; if (top) field.tick(top, root.$dataMap); }
        if (pilots > 0 || aloft || groundArmed) warmFx();
        if (aloft || (canopy && canopy.warm > 0)) warmChute();
        // The props' rocks as they come in; a map with rocks is looked at while the player rides there.
        if (ROCKS.pending.length && --ROCKS.wait <= 0) rocksLook();
        const rider = root.$gamePlayer, rocky = ROCKS.n > 0 && !!rider && !!rider._rrFree && rider._vehicleType === "reactor";
        if (pilots === 0 && liveBolts <= 0 && fxLive <= 0 && !hudShown && !LOSS.on && !rocky && !BAIL.on && !BOOMS.length && aiChutesLive <= 0 && !groundArmed && !(rider && (rider._rrChute || rider._rrPackWas || rider._reactorAir > Combat.CHUTE_FALL)) && !(canopy && canopy.shown)) return;
        // (A battle on the ground here holds the craft; one in the air is this file's to fly.)
        if (fightHere() && !airFight()) return;
        frame++;
        const p = root.$gamePlayer;
        const ride = p && p._rrFree && p._vehicleType === "reactor" && typeof V.ridden === "function" ? V.ridden() : null;
        for (let i = 0; i < crafts.length; i++) {
            const c = crafts[i];
            if (c.event._rrConvoyAir && c.event._rrBoarded && c.event !== ride) {
                c.friend = true; c.piloted = true;
                if (!c.event._rrPilot || typeof c.event._rrPilot !== "object" || c.event._rrPilot.v !== 1) c.event._rrPilot = newPilot();
            }
            c.side = c.event === ride ? PLAYER : c.hostile ? HOSTILE : c.friend ? FRIEND : NEUTRAL;
            c.hunted = 0;
        }
        for (let i = 0; i < crafts.length; i++) { const c = crafts[i], P = c.event._rrPilot; if (c.foe && P && P.mode > ASLEEP && P.mode < WRECK) c.foe.hunted++; }
        const message = root.$gameMessage;
        const air = airFight();
        // (An event that only waits for this battle's end holds nobody.)
        const calm = !sceneActive || (typeof map.isEventRunning === "function" && map.isEventRunning() && !(air && typeof air.waitingInterpreter === "function" && air.waitingInterpreter()))
            || (!!message && message.isBusy());
        noteTarget(ride);
        // A battle in the air: the map's craft matched to its units, and each aircraft unit's height kept.
        if (air && (air._serial !== LINK.serial || air._units.length !== LINK.count || air._mapId !== LINK.map)) linkUnits(air);
        if (air) {
            for (let i = 0; i < crafts.length; i++) { const c = crafts[i], u = c.unit; if (u) u.z = finite(c.event._reactorAlt) ? c.event._reactorAlt : c.restY; }
            const lead = LINK.leader, d = p ? p._rrDrive : null;
            if (lead && d && finite(d.alt)) lead.z = d.alt;
        }
        Combat.last.awake = 0;
        for (let i = 0; i < crafts.length; i++) if (crafts[i].piloted && crafts[i].side !== PLAYER) pilotTick(crafts[i], calm);
        if (BAIL.on) { const left = craftOf(BAIL.event), P = left && left.event._rrPilot; if (P && P.mode === WRECK && !left.event._erased) wreckTick(left); else { BAIL.on = false; BAIL.event = null; } }
        if (BOOMS.length) boomTick();
        if (aiChutesLive > 0) aiChuteTick();
        if (air && !ride && !LOSS.on && !(p && p._rrChute) && !air._ending && !hasAliveAllyAir(air) && root.ReactorFight) {
            air.end(root.ReactorFight.LOSE);
        }
        if (p && !p._rrChute && p._reactorAir > Combat.CHUTE_FALL && p._vehicleType === "walk" && p._reactorVz < 0 && !p._reactorSwim && chuteWorn(root.$gameParty.leader())) openChute(p);
        if (p && p._rrChute) chuteTick(p);
        else if (p && p._rrPackWas) takeOffChute(p);
        collide(calm);
        collideRocks();
        stepBolts();
        if (LOSS.on) lossTick();
        // A model's own muzzles, once it is drawn: asked once a second until each type's are known.
        // (Its muzzles are its type's, read on an earlier map too: the weapons are put on each model of it that has none.)
        if (frame % 60 === 0) for (let i = 0; i < crafts.length; i++) { if (!crafts[i].guns.model) Combat.lookGuns(crafts[i]); else Combat.remount(crafts[i]); }
        drawFx();
        drawChute(p);
        drawAiChutes();
        drawHud(ride);
    };

    // (The end of the tick's path.)

    // The parachute and the pack on the player's back it comes out of: made the first time one opens in a scene.
    // (Drawn only while a pack is worn, so not in the part of the file that makes nothing.)
    let canopy = null;
    const PACK = { of: null, bones: null, made: false };
    /** The joints of the player's figure the pack hangs by: null where it has none (a figure with no rig). */
    function packBones(object) {
        if (PACK.of === object) return PACK.bones;
        const found = {};
        object.traverse(node => { const u = node.userData, part = u && u.__reactorRigBone && u.parts && u.parts[0]; if (part && !found[part.name]) found[part.name] = node; });
        PACK.of = object;
        return PACK.bones = found.Hips && found.LeftUpperArm && found.RightUpperArm && (found.Neck || found.Chest) ? { hips: found.Hips, neck: found.Neck || found.Chest, left: found.LeftUpperArm, right: found.RightUpperArm } : null;
    }
    /**
     * The pack put on the player's back this frame, and where its risers leave it (into `canopy.top`): by the hips, the
     * neck and the shoulders of the figure as it is posed now, so it leans and swings with the body; by the figure's
     * height and facing where it has no joints.
     */
    function placePack(p) {
        const R = world(), k = canopy, holder = R && R.modelHolderFor ? R.modelHolderFor(p) : null, object = holder && holder.object, bones = object ? packBones(object) : null;
        const up = k.v[0], side = k.v[1], back = k.v[2], at = k.v[3], a = k.v[4], b = k.v[5];
        let tall = 0;
        if (bones) {
            a.setFromMatrixPosition(bones.hips.matrixWorld); b.setFromMatrixPosition(bones.neck.matrixWorld);
            up.copy(b).sub(a); tall = up.length(); at.copy(a).addScaledVector(up, 0.66);
            a.setFromMatrixPosition(bones.right.matrixWorld); b.setFromMatrixPosition(bones.left.matrixWorld); side.copy(b).sub(a);
        }
        // (Its left is +x where it faces +z.)
        if (!(tall > 0.05) || !(side.lengthSq() > 1e-4)) {
            const high = R && R.characterHeightTiles ? R.characterHeightTiles(p) : 1.8, look = { 2: 0, 4: -1, 6: 1, 8: 2 }[p.direction ? p.direction() : 2] || 0, turn = look * Math.PI / 2;
            tall = high * 0.3; up.set(0, 1, 0); side.set(Math.cos(turn), 0, -Math.sin(turn));
            at.set(p._realX + 0.5, (finite(p._reactorAlt) ? p._reactorAlt : 0) + high * 0.68, p._realY + 0.5);
        }
        const wide = side.length() || tall * 0.6;
        up.normalize(); side.addScaledVector(up, -side.dot(up)).normalize(); // (The wearer's front: left x up.)
        const unit = tall / 0.52 * 1.15;
        k.pack.matrix.makeBasis(side, up, back.crossVectors(side, up)).scale(a.set(unit, unit, unit)).setPosition(at);
        k.pack.matrixWorldNeedsUpdate = true;
        k.top.copy(at).addScaledVector(up, 0.3 * unit).addScaledVector(back, -0.1 * unit);
        k.unit = unit; k.wide = wide; k.turn = Math.atan2(back.x, back.z);
    }
    /** The worn parachute's own model shown, or not while the pack with the open flap stands in for it. */
    function wornPack(p, show) {
        const R = world(), holder = p && R && R.modelHolderFor ? R.modelHolderFor(p) : null, list = holder && holder.worn;
        if (!list || !list.length || !R.databaseModelSpec) return;
        const item = chuteWorn(root.$gameParty.leader()), spec = item ? R.databaseModelSpec("armors", item.id) : null;
        for (const worn of list) if (worn.__rrPut && (spec ? worn.__rrPut.spec.name === spec.name : show)) worn.visible = show;
    }
    /** The canopy and the pack for this scene, made if they are not there. */
    function readyCanopy(T, parent) {
        if (canopy && canopy.parent === parent) return;
        if (canopy) { for (const top of [canopy.group, canopy.pack]) if (top.parent) top.parent.remove(top); for (const part of canopy.parts) { part.geometry.dispose(); part.material.dispose(); } }
        canopy = buildCanopy(T); canopy.parent = parent; canopy.warm = 0; parent.add(canopy.group, canopy.pack);
        PACK.of = null;
    }
    /** Made while the player flies, and drawn far below the map a few seconds: begun at the ejection, the pack was not seen until its programs were built. */
    function warmChute() {
        const scene = mapScene(), T = typeof THREE !== "undefined" ? THREE : null, parent = scene ? scene.modelsGroup() : null;
        if (!parent || !T || (canopy && canopy.shown)) return;
        if (!canopy || canopy.parent !== parent) {
            readyCanopy(T, parent); canopy.warm = 300;
            canopy.group.position.set(0, -900, 0); canopy.pack.matrix.makeTranslation(0, -900, 0); canopy.pack.matrixWorldNeedsUpdate = true;
        }
        if (canopy.warm > 0) { canopy.warm--; canopy.group.visible = canopy.pack.visible = canopy.warm > 0; }
    }
    function drawChute(p) {
        // (From the ejection until the canopy is folded; before and after it is what the wearer has on: Reactor3D.Worn.)
        const c = p ? p._rrChute : null, worn = !!c && p._vehicleType === "walk", on = !!c && (c.open || c.down > 0);
        if (!worn) { if (canopy && canopy.shown) { canopy.group.visible = false; canopy.pack.visible = false; canopy.shown = false; wornPack(p, true); } return; }
        wornPack(p, false);
        const scene = mapScene(), T = typeof THREE !== "undefined" ? THREE : null, parent = scene ? scene.modelsGroup() : null;
        if (!parent || !T) return;
        readyCanopy(T, parent);
        canopy.shown = true; canopy.warm = 0;
        placePack(p);
        canopy.pack.visible = !(typeof p.isTransparent === "function" && p.isTransparent());
        // Packed, its flap is shut; once the canopy is out it stands open.
        const out = on ? (c.down ? 1 : Math.min(1, c.spread * 4)) : 0;
        canopy.flap.rotation.x = -2.1 * out;
        canopy.group.visible = on;
        if (!on) return;
        // Out of the pack: a thin streamer drawn up from it first, then it fills. Down, it sinks and folds beside its wearer.
        const e = c.spread, drawn = Math.min(1, e / 0.45), fill = e <= 0.3 ? 0 : (e - 0.3) / 0.7, soft = fill * fill * (3 - 2 * fill);
        const open = c.down ? Math.max(0, 1 - c.down / 45) : soft, wide = c.down ? 1 + (1 - open) * 0.25 : 0.05 + 0.95 * soft, sway = Math.sin(c.t * 0.035) * 0.06 * open;
        const g = canopy.group;
        g.position.copy(canopy.top);
        g.rotation.set(sway, canopy.turn, sway * 0.7, "YXZ");
        g.scale.set(wide, Math.max(0.05, c.down ? open : 0.12 + 0.88 * drawn), wide);
        g.updateMatrixWorld(true);
    }


    //-------------------------------------------------------------------------
    // Out by the ejection seat: the pilot under a parachute, the craft flying on to its crash.

    /** HP fraction at or below which an airborne AI pilot with an ejection seat bails out under a parachute. */
    Combat.AI_EJECT_HP = 0.22;
    /** The seat's push up (tiles a tick), how fast a parachute lets one down (tiles a tick), and the longest an empty craft flies. */
    Combat.EJECT = { up: 1.5, push: 0.34, fall: 0.07, most: 1500 };
    Combat.EJECT_SOUND = { name: "explosion-01", volume: 60, pitch: 150, pan: 0 };
    // The craft left in the air (no pilot of its own flies it), and the blasts still to come of a crash.
    const BAIL = { on: false, event: null };
    const BOOMS = [];
    // Lightweight pool of descending 3D parachutes for ejecting AI pilots (both ally and enemy).
    const AI_CHUTES_MAX = 16;
    const aiChutes = [];
    for (let i = 0; i < AI_CHUTES_MAX; i++) aiChutes.push({ live: false, x: 0, y: 0, z: 0, vx: 0, vz: 0, vy: 0, yaw: 0, t: 0, spread: 0, down: 0, mesh: null });
    let aiChutesLive = 0, aiChuteProto = null, aiChuteParent = null;

    /** Whether any living non-player ally (or party convoy) aircraft remains airborne/standing in this fight. */
    function hasAliveAllyAir(fight) {
        for (let i = 0; i < crafts.length; i++) {
            const c = crafts[i], e = c.event;
            if (c.side === PLAYER || e._erased || e._pageIndex < 0) continue;
            if (!c.friend && !e._rrConvoyAir) continue;
            const P = e._rrPilot;
            if (P && P.mode >= WRECK) continue;
            if (c.unit && (c.unit.gone || c.unit.defeated)) continue;
            const b = c.unit && fight ? fight.battler(c.unit) : c.battler;
            if (b && b.isDead()) continue;
            return true;
        }
        return false;
    }
    Combat.hasAliveAllyAir = hasAliveAllyAir;

    /** Player boarded a fresh aircraft during an active air dogfight after ejecting: re-bind them to the fight. */
    Combat.rejoinAir = function(event) {
        const fight = airFight();
        if (!fight || !event) return false;
        gather(root.$gameMap);
        fight._air.craft = event._eventId;
        LINK.serial = -1;
        const craft = craftOf(event);
        if (craft) { craft.side = PLAYER; if (!craft.asked) battlerOf(craft); }
        linkUnits(fight);
        return true;
    };

    /** Spawn a descending 3D parachute for an ejecting AI pilot. */
    function spawnAiChute(x, y, z, vx, vz, yaw) {
        let slot = null;
        for (let i = 0; i < AI_CHUTES_MAX; i++) if (!aiChutes[i].live) { slot = aiChutes[i]; break; }
        if (!slot) slot = aiChutes[0];
        if (!slot.live) aiChutesLive++;
        slot.live = true; slot.x = x; slot.y = y; slot.z = z;
        slot.vx = vx * 0.25; slot.vz = vz * 0.25; slot.vy = Combat.EJECT.push * 0.9;
        slot.yaw = yaw; slot.t = 0; slot.spread = 0; slot.down = 0;
    }

    /** AI pilot bails out of a critically damaged airborne aircraft under a parachute. */
    function aiEject(craft) {
        const e = craft.event, P = e._rrPilot;
        if (!craft || !P || P.mode >= WRECK || e._rrAiEjected) return false;
        const flight = craft.type && craft.type.flight;
        if (!flight || flight.eject !== true) return false;
        if (!(P.alt > P.g + 6)) return false;
        e._rrAiEjected = true;
        const yaw = finite(e._rrYaw) ? e._rrYaw : 0;
        spawnAiChute(P.x, P.alt + craft.lift + 1.4, P.z, P.fx * P.vel * DT, P.fz * P.vel * DT, yaw);
        spark(P.x, P.alt + craft.lift + 1, P.z, 1.4, 14, craft.side);
        if (TGT.on) {
            const far = Math.hypot(P.x - TGT.x, P.alt - TGT.y, P.z - TGT.z);
            if (far < 140) {
                SE.name = Combat.EJECT_SOUND.name; SE.volume = Math.round(Combat.EJECT_SOUND.volume * (1 - far / 160));
                SE.pitch = Combat.EJECT_SOUND.pitch; SE.pan = 0;
                playSound(SE);
            }
        }
        P.mode = WRECK; P.glide = true; P.t = 0; P.vy = 0;
        e._rrWrecked = true;
        // If a party convoy follower was piloting this jet, unseat them cleanly.
        if (e._rrConvoyAir && typeof V.Convoy === "object" && typeof V.Convoy.riders === "function") {
            const match = V.Convoy.riders().find(r => r.event === e);
            if (match && typeof V.unseatFollower === "function") V.unseatFollower(match.follower);
        }
        const fight = airFight();
        if (fight && craft.unit && !craft.unit.defeated) {
            const b = fight.battler(craft.unit);
            if (b && !b.isDead()) b.setHp(0);
            fight.defeat(craft.unit);
        } else if (craft.battler && !craft.battler.isDead()) {
            craft.battler.setHp(0);
        }
        emit("vehicleEject", craft, 0);
        return true;
    }

    /** Check whether a damaged AI aircraft should eject now (HP <= AI_EJECT_HP). */
    function maybeAiEject(craft) {
        if (!craft || !craft.piloted || craft.side === PLAYER || !(Combat.AI_EJECT_HP > 0)) return false;
        const P = craft.event._rrPilot;
        if (!P || P.mode <= ASLEEP || P.mode >= WRECK || P.roll) return false;
        const fight = airFight();
        const b = craft.unit && fight ? fight.battler(craft.unit) : craft.battler;
        if (!b || !(b.mhp > 0)) return false;
        if (b.hp / b.mhp <= Combat.AI_EJECT_HP) return aiEject(craft);
        return false;
    }

    function aiChuteTick() {
        const R = world(), data = root.$dataMap, space = groundless(data);
        let live = 0;
        for (let i = 0; i < AI_CHUTES_MAX; i++) {
            const c = aiChutes[i];
            if (!c.live) continue;
            c.t++;
            if (c.down > 0) {
                c.spread = Math.max(0, c.spread - 1 / 45);
                if (++c.down > 45) { c.live = false; if (c.mesh) c.mesh.visible = false; continue; }
                live++; continue;
            }
            c.vx *= 0.96; c.vz *= 0.96;
            if (c.t > 8 && c.vy <= 0) {
                c.spread = Math.min(1, c.spread + 0.032);
                c.vy = -Combat.EJECT.fall * 1.1;
            } else {
                c.vy -= 0.015;
            }
            c.x += c.vx; c.z += c.vz; c.y += c.vy;
            const ground = space ? -200 : R && R.groundHeightAt && data ? R.groundHeightAt(data, c.x, c.z, c.y) : 0;
            if (c.y <= ground + 0.4 || c.t > 2400) { c.y = Math.max(c.y, ground + 0.4); c.down = 1; }
            live++;
        }
        aiChutesLive = live;
    }

    function drawAiChutes() {
        const scene = mapScene(), T = typeof THREE !== "undefined" ? THREE : null, parent = scene ? scene.modelsGroup() : null;
        if (!parent || !T) return;
        if (aiChuteParent !== parent) {
            for (let i = 0; i < AI_CHUTES_MAX; i++) { if (aiChutes[i].mesh && aiChutes[i].mesh.parent) aiChutes[i].mesh.parent.remove(aiChutes[i].mesh); aiChutes[i].mesh = null; }
            aiChuteProto = null; aiChuteParent = parent;
        }
        if (aiChutesLive <= 0) return;
        if (!aiChuteProto) aiChuteProto = buildCanopy(T).group;
        for (let i = 0; i < AI_CHUTES_MAX; i++) {
            const c = aiChutes[i];
            if (!c.live) { if (c.mesh) c.mesh.visible = false; continue; }
            if (!c.mesh) { c.mesh = aiChuteProto.clone(); parent.add(c.mesh); }
            const e = c.spread, drawn = Math.min(1, e / 0.45), fill = e <= 0.3 ? 0 : (e - 0.3) / 0.7, soft = fill * fill * (3 - 2 * fill);
            const open = c.down ? Math.max(0, 1 - c.down / 45) : soft, wide = c.down ? 1 + (1 - open) * 0.25 : 0.06 + 0.94 * soft;
            const sway = Math.sin(c.t * 0.035 + i) * 0.07 * open;
            c.mesh.visible = true;
            c.mesh.position.set(c.x, c.y, c.z);
            c.mesh.rotation.set(sway, c.yaw, sway * 0.7, "YXZ");
            c.mesh.scale.set(wide, Math.max(0.05, c.down ? open : 0.14 + 0.86 * drawn), wide);
            c.mesh.updateMatrixWorld(true);
        }
    }

    /** Whether the ridden craft is going down, its HP gone. */
    Combat.falling = function() { return LOSS.on && !LOSS.boomed; };
    /** Whether the player can leave this craft in the air: its type has the seat, and it is not blown up yet. */
    Combat.canEject = function(event) {
        const type = event && typeof V.type === "function" ? V.type(event._rrVehicle) : null;
        return !!type && !!type.flight && type.flight.eject === true && !LOSS.boomed;
    };
    /** Out of it: the player is thrown up and comes down under a parachute; the craft flies on, or falls, and crashes. */
    Combat.eject = function(event) {
        const p = root.$gamePlayer, d = p ? p._rrDrive : null, map = root.$gameMap;
        if (!d || !(d.air > 0) || !map || typeof V.bail !== "function") return false;
        gather(map);
        const craft = craftOf(event);
        if (!craft) return false;
        const P = newPilot(), burning = LOSS.on;
        P.x = event._realX + 0.5; P.z = event._realY + 0.5; P.alt = d.alt; P.g = d.alt;
        P.fx = d.fx; P.fy = d.fy; P.fz = d.fz; P.ux = d.ux; P.uy = d.uy; P.uz = d.uz; square(P);
        P.vel = Math.max(0, d.v); P.vy = -(d.sink > 0 ? d.sink : 0); P.mode = WRECK; P.glide = !burning;
        if (burning) lossOver();
        if (!V.bail(Combat.EJECT.up, Combat.EJECT.push)) return false;
        event._rrPilot = P; event._rrWrecked = true;
        BAIL.on = !craft.piloted; BAIL.event = event; craft.side = NEUTRAL;
        putOnChute(p);
        const activeAir = airFight();
        p._rrChute = { t: 0, open: false, spread: 0, map: map.mapId(), lost: !!activeAir && !hasAliveAllyAir(activeAir) };
        p._reactorChute = 0;
        const look = world() && world().Camera && world().Camera.look;
        if (look && finite(look.pitch)) look.pitch = 12;
        if (craft.unit && activeAir) craft.unit.defeated = true;
        spark(P.x, P.alt + craft.lift + 1, P.z, 1.6, 16, HOSTILE); spark(P.x, P.alt + craft.lift + 2.4, P.z, 1, 22, HOSTILE);
        playSound(Combat.EJECT_SOUND);
        if (root.$gameScreen && root.$gameScreen.startShake) root.$gameScreen.startShake(4, 8, 14);
        emit("vehicleEject", craft, 0);
        return true;
    };
    /** A crash to remember: one great blast, others after it round where it lies, the screen lit and shaken. */
    function dramatic(craft, x, y, z) {
        explode(craft, x, y, z, 2);
        for (let i = 0; i < 4; i++) BOOMS.push({ t: 7 + i * 8, craft, x: x + (Math.random() - 0.5) * craft.size * 0.7, y: y + Math.random() * craft.size * 0.25, z: z + (Math.random() - 0.5) * craft.size * 0.7, scale: 1.1 - i * 0.15 });
        const screen = root.$gameScreen, p = root.$gamePlayer, away = p ? Math.hypot(p._realX + 0.5 - x, p._realY + 0.5 - z) : 0;
        if (!screen || away > 60) return;
        if (screen.startShake) screen.startShake(9, 9, 45);
        if (screen.startFlash) screen.startFlash([255, 214, 160, away > 20 ? 70 : 170], 24);
    }
    /**
     * The player's craft gone with its pilot in it, outside a battle (a type's `flight.crash` "pilot"): the pilot is dead,
     * and the rest of the party stands where it was boarded, the next of them in front. Nobody left: the game is over.
     */
    function pilotLost(craft) {
        const p = root.$gamePlayer, party = root.$gameParty, d = p._rrDrive, dry = d && d.dry || [], event = craft.event, leader = party && party.leader ? party.leader() : null;
        if (leader) leader.setHp(0);
        if (!party || party.isAllDead()) { root.SceneManager.goto(root.Scene_Gameover); return; }
        lossOver();
        V.putOnFoot();
        V.lose(event);
        const place = finite(dry[8]) && finite(dry[9]) ? 8 : finite(dry[0]) ? 0 : -1;
        p.locate(place >= 0 ? Math.round(dry[place]) : p.x, place >= 0 ? Math.round(dry[place + 1]) : p.y);
        p._reactorAlt = undefined; p._reactorAir = 0; p._reactorVz = 0; p._reactorPeak = undefined; p._reactorGround = undefined;
        const next = party.allMembers().findIndex(actor => actor.isAlive());
        if (next > 0) party.swapOrder(0, next);
        // Said in the project's own words: the Death state's.
        const state = leader && root.$dataStates ? root.$dataStates[leader.deathStateId()] : null, message = root.$gameMessage;
        if (state && state.message1 && message && !message.isBusy()) message.add(state.message1.includes("%1") ? state.message1.replace("%1", leader.name()) : leader.name() + state.message1);
        root.$gameScreen.startFadeIn(40);
        emit("vehiclePilotLost", craft, 0);
    }

    /**
     * The pilot's parachute, an accessory like any other (an armor whose `rrParachute` is set, with a model of its own to
     * wear). One already worn is used. Otherwise one of the party's, or the seat's own where they have none, is put on as
     * the pilot leaves the craft, in place of what was there; `takeOffChute` puts that back once they are down. A project
     * with no such armor keeps the pack for the way down only.
     */
    function putOnChute(p) {
        const party = root.$gameParty, actor = party ? party.leader() : null;
        if (!actor || typeof actor.changeEquip !== "function" || chuteWorn(actor) || p._rrPackWas) return;
        const own = party.armors().find(item => item && item.rrParachute), item = own || (root.$dataArmors || []).find(armor => armor && armor.rrParachute);
        if (!item) return;
        const slots = actor.equipSlots(), had = actor.equips();
        let slot = -1;
        for (let i = 0; i < slots.length; i++) if (slots[i] === item.etypeId && actor.isEquipChangeOk(i) && (slot < 0 || (had[slot] && !had[i]))) slot = i;
        if (slot < 0 || !actor.canEquip(item)) return;
        const was = had[slot] ? had[slot].id : 0;
        if (!own) party.gainItem(item, 1);
        actor.changeEquip(slot, item);
        if (actor.equips()[slot] !== item) { if (!own) party.loseItem(item, 1, false); return; }
        p._rrPackWas = { actor: actor.actorId(), slot, item: item.id, was, lent: !own };
    }
    /** Down again: what the pilot wore before goes back on, and the seat's parachute is left behind. One the player changed meanwhile stays changed. */
    function takeOffChute(p) {
        const was = p._rrPackWas, party = root.$gameParty, item = root.$dataArmors ? root.$dataArmors[was.item] : null, actor = root.$gameActors ? root.$gameActors.actor(was.actor) : null;
        p._rrPackWas = null;
        if (!item || !actor || !party) return;
        if (actor.equips()[was.slot] === item) {
            const before = was.was ? root.$dataArmors[was.was] : null;
            actor.changeEquip(was.slot, before && party.hasItem(before) ? before : null);
        }
        if (was.lent && party.hasItem(item)) party.loseItem(item, 1, false);
    }
    /** A worn parachute opens on a long fall, with no aircraft in it. */
    function openChute(p) { p._rrChute = { t: 7, open: false, spread: 0, map: root.$gameMap.mapId(), lost: false }; }

    function buildCanopy(T) {
        const group = new T.Group(), RADIUS = 3.1, HIGH = 4.1, GORES = 16, ROWS = 10, R = world();
        // Each gore bulges between its cords and the hem draws in at them, as a filled canopy does; a vent at its crown.
        const place = [], colors = [], pale = new T.Color("#f4efe4"), bright = new T.Color("#ff7a1f"), STEPS = 4;
        const point = (row, i) => { const t = row / ROWS, a = i / (GORES * STEPS) * Math.PI * 2, in01 = (i % STEPS) / STEPS, puff = Math.sin(in01 * Math.PI), pol = (0.045 + 0.4 * t) * Math.PI;
            const r = RADIUS * Math.sin(pol) * (1 + 0.055 * puff * (0.3 + t)), y = RADIUS * 0.74 * (Math.cos(pol) - Math.cos(0.445 * Math.PI)) + 0.1 * puff * t + HIGH + (row === ROWS ? 0.16 * puff : 0); return [Math.cos(a) * r, y, Math.sin(a) * r]; };
        for (let row = 0; row < ROWS; row++) for (let i = 0; i < GORES * STEPS; i++) {
            const a = point(row, i), b = point(row, i + 1), c = point(row + 1, i), d = point(row + 1, i + 1), color = Math.floor(i / STEPS) % 2 ? bright : pale;
            for (const q of [a, b, c, b, d, c]) { place.push(...q); const lit = 0.72 + 0.28 * Math.min(1, (q[1] - HIGH) / (RADIUS * 0.7)); colors.push(color.r * lit, color.g * lit, color.b * lit); }
        }
        const dome = new T.BufferGeometry(); dome.setAttribute("position", new T.Float32BufferAttribute(place, 3)); dome.setAttribute("color", new T.Float32BufferAttribute(colors, 3)); dome.computeVertexNormals();
        const cloth = new T.Mesh(dome, new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide }));
        // The cords, half to each riser: the two straps that come up out of the pack at the shoulders.
        const cords = [], rim = RADIUS * Math.sin(0.445 * Math.PI);
        for (let i = 0; i < GORES; i++) { const a = i / GORES * Math.PI * 2, x = Math.cos(a) * rim; cords.push(x, HIGH, Math.sin(a) * rim, x < -0.01 || (Math.abs(x) <= 0.01 && i % 2) ? -0.2 : 0.2, 0.55, 0); }
        for (const x of [-0.2, 0.2]) for (const z of [-0.02, 0, 0.02]) cords.push(x, 0.55, z, x * 0.8, 0, z);
        const lines = new T.BufferGeometry(); lines.setAttribute("position", new T.Float32BufferAttribute(cords, 3));
        const lined = new T.LineSegments(lines, new T.LineBasicMaterial({ color: 0xe8e2d2 }));
        cloth.frustumCulled = false; lined.frustumCulled = false;
        group.add(cloth, lined);
        // The pack, in a figure's own measure (0.52 from hips to neck): up +y, the wearer's left +x, the wearer's front +z.
        const pack = new T.Group(), shell = [], tint = [], put = (geometry, color, x, y, z, rx = 0, ry = 0, rz = 0) => {
            const g = geometry.index ? geometry.toNonIndexed() : geometry; g.applyMatrix4(new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz)), new T.Vector3(1, 1, 1)));
            const p = g.attributes.position, n = g.attributes.normal, shade = new T.Color(color); for (let i = 0; i < p.count; i++) { shell.push(p.getX(i), p.getY(i), p.getZ(i)); const lit = 0.62 + 0.3 * Math.max(0, n.getY(i)) + 0.12 * Math.abs(n.getX(i)); tint.push(shade.r * lit, shade.g * lit, shade.b * lit); }
        };
        const pillow = (w, h, d, bulge) => { const g = new T.BoxGeometry(w, h, d, 6, 8, 3), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i) / w * 2, y = p.getY(i) / h * 2, z = p.getZ(i) / d * 2, r = 1 - 0.1 * (x * x * y * y); p.setXYZ(i, p.getX(i) * r * (1 - 0.06 * z * z), p.getY(i) * r * (1 - 0.05 * z * z), p.getZ(i) * (1 + bulge * (1 - x * x) * (1 - y * y))); } g.computeVertexNormals(); return g; };
        const CLOTH = "#5b6440", DARK = "#33372a", STRAP = "#2b2d28", METAL = "#a9adb0", BACK = -0.235;
        put(pillow(0.34, 0.43, 0.15, 0.55), CLOTH, 0, 0, BACK);
        put(pillow(0.27, 0.13, 0.07, 0.4), DARK, 0, -0.13, BACK - 0.1);
        for (const x of [-0.09, 0.09]) put(new T.BoxGeometry(0.03, 0.44, 0.012), STRAP, x, 0, BACK - 0.112);
        for (const x of [-0.09, 0.09]) put(new T.BoxGeometry(0.042, 0.026, 0.016), METAL, x, -0.045, BACK - 0.122);
        const strap = (list, w, t) => { const at = list.map(q => new T.Vector3(...q)); for (let i = 0; i + 1 < at.length; i++) { const a = at[i], b = at[i + 1], along = b.clone().sub(a), g = new T.BoxGeometry(w, along.length() + t, t); g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), along.normalize())); put(g, STRAP, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2); } };
        for (const s of [-1, 1]) {
            strap([[0.11 * s, 0.17, BACK + 0.06], [0.125 * s, 0.245, -0.1], [0.13 * s, 0.262, 0], [0.13 * s, 0.225, 0.09], [0.12 * s, 0.1, 0.155], [0.125 * s, -0.04, 0.155], [0.175 * s, -0.15, 0.07], [0.17 * s, -0.17, BACK + 0.06]], 0.046, 0.016);
            put(new T.BoxGeometry(0.056, 0.036, 0.02), METAL, 0.12 * s, 0.06, 0.162);
        }
        strap([[-0.12, 0.05, 0.166], [0.12, 0.05, 0.166]], 0.03, 0.014);
        put(new T.TorusGeometry(0.026, 0.008, 5, 10), "#d8372c", 0.12, 0.0, 0.176);
        const shellGeometry = () => { const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(shell.splice(0), 3)); g.setAttribute("color", new T.Float32BufferAttribute(tint.splice(0), 3)); g.computeVertexNormals(); return g; };
        const plain = () => new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide });
        const body = new T.Mesh(shellGeometry(), plain());
        // Its top flap, hinged at its front edge: thrown open when the canopy goes.
        put(pillow(0.32, 0.03, 0.2, 0.5), DARK, 0, 0.012, -0.09);
        const flap = new T.Mesh(shellGeometry(), plain());
        flap.position.set(0, 0.215, BACK + 0.08);
        body.frustumCulled = false; flap.frustumCulled = false;
        pack.add(body, flap); pack.matrixAutoUpdate = false;
        return { group, pack, flap, parts: [cloth, lined, body, flap], parent: null, shown: false, v: Array.from({ length: 6 }, () => new T.Vector3()), top: new T.Vector3(), unit: 1, wide: 1, turn: 0 };
    }

    //-------------------------------------------------------------------------
    // A hit, a craft shot down: each happens once, and may make what it shows (a number, an animation).

    /** The stock battle math of one bolt: the shooter's attack on the target, a share of its damage. */
    Combat.strike = function(subject, target, share) {
        if (!subject || !target || typeof root.Game_Action === "undefined") return null;
        if (!hitAction) hitAction = new root.Game_Action(subject);
        hitAction.setSubject(subject);
        hitAction.setAttack();
        gunRate = share > 0 ? share : 1;
        applying = true;
        try { hitAction.apply(target); } finally { applying = false; gunRate = 1; }
        Combat.last.strikes++;
        return target.result();
    };

    function emit(name, craft, damage) {
        const feed = typeof root.ReactorEvents !== "undefined" ? root.ReactorEvents : null;
        if (!feed || !feed._listeners || !feed._listeners[name]) return;
        const e = craft.event, b = craft.battler;
        feed.emit(name, { vehicle: typeof V.idOf === "function" ? V.idOf(e) : "", type: e._rrVehicle, eventId: e._eventId,
            hostile: craft.hostile, damage, hp: b ? b.hp : 0 });
    }

    function playSound(sound) {
        const audio = typeof root.AudioManager !== "undefined" ? root.AudioManager : null;
        if (audio && typeof audio.playSe === "function" && sound && sound.name) audio.playSe(sound);
    }

    function landHit(bolt, craft, x, y, z) {
        Combat.last.hits++;
        spark(x, y, z, 1 + craft.size * 0.03, 8, bolt.side);
        const shooter = bolt.from;
        if (!shooter || craft.side === NEUTRAL || shooter.side === NEUTRAL || camp(craft.side) === camp(bolt.side)) return;
        // The player's hit (and, the craft's last HP taken, kill) for a HUD's marks.
        const mine = bolt.side === PLAYER, alive = mine && standing(craft);
        if (mine) Combat.feedback.hits++;
        // A sleeping enemy shot at wakes, and the battle with it begins.
        const P = craft.event._rrPilot;
        if (craft.hostile && P && P.mode === ASLEEP && engage(craft)) wakeUp(craft);
        const fight = airFight();
        if (fight) {
            // In a battle: the fight's own damage path, from the shooter's unit to the target's.
            const subject = unitFor(fight, shooter), target = unitFor(fight, craft);
            if (subject && target) {
                landFight(fight, subject, target, bolt.share, craft, shooter);
                if (standing(craft)) maybeAiEject(craft);
                if (alive && !standing(craft)) Combat.feedback.kills++;
                return;
            }
        }
        const party = typeof root.$gameParty !== "undefined" ? root.$gameParty : null;
        const subject = shooter.battler || (bolt.side === PLAYER && party && party.leader ? party.leader() : null);
        const target = craft.battler;
        if (!subject || !target || target.isDead()) return;
        const result = Combat.strike(subject, target, bolt.share);
        const damage = result && result.hpAffected ? result.hpDamage : 0;
        if (damage > 0) {
            const F = root.ReactorFight, S = F && F.Stage;
            if (S && typeof S.flash === "function") { try { S.flash(craft.event, [255, 240, 220, 170], 8); } catch (error) { /* no model to flash */ } }
            const scene = root.SceneManager ? root.SceneManager._scene : null, spriteset = scene && scene._spriteset;
            if (frame - craft.popAt >= Combat.POPUP_EVERY && spriteset && typeof spriteset.rrFightPopup === "function") {
                craft.popAt = frame;
                try { spriteset.rrFightPopup(craft.event, target); } catch (error) { /* the number is only shown */ }
            }
            if (craft.side === PLAYER || shooter.side === PLAYER) playSound(Combat.HIT_SOUND);
        }
        emit("vehicleHit", craft, damage);
        if (alive && target.isDead()) Combat.feedback.kills++;
        if (target.isDead()) destroy(craft);
        else maybeAiEject(craft);
    }

    /** Whether a craft still has HP: its pilot's unit's in a battle in the air, else its own battler's. */
    function standing(craft) {
        const fight = airFight(), unit = fight ? unitFor(fight, craft) : null, battler = unit ? fight.battler(unit) : craft.battler;
        return !!battler && !battler.isDead();
    }

    /** A craft's HP is gone: an enemy blows up and falls; the player's own blows up and is gone (`beginLoss`). */
    function destroy(craft) {
        if (craft.side === PLAYER && craft.type.medium === "air") { beginLoss(craft); return; }
        Combat.last.destroyed++;
        if (craft.side === PLAYER) GROUND.event = craft.event;
        else if (!craft.piloted && V.Mount && V.Mount.wreck) V.Mount.wreck(craft.event, true);
        const e = craft.event, alt = finite(e._reactorAlt) ? e._reactorAlt : craft.restY;
        explode(craft, e._realX + 0.5, alt + liftOf(craft), e._realY + 0.5, 0.8);
        emit("vehicleDestroyed", craft, 0);
        const P = e._rrPilot;
        if (!craft.piloted || !P || craft.side === PLAYER) return;
        // Shot down while airborne with an ejection seat: pilot still bails out before impact if not already ejected.
        if (P.mode > ASLEEP && P.mode < WRECK && !e._rrAiEjected && craft.type && craft.type.flight && craft.type.flight.eject === true && P.alt > P.g + 6) {
            e._rrAiEjected = true;
            spawnAiChute(P.x, P.alt + craft.lift + 1.4, P.z, P.fx * P.vel * DT, P.fz * P.vel * DT, finite(e._rrYaw) ? e._rrYaw : 0);
        }
        // Shot where it stands, it goes down where it is.
        if (P.mode === ASLEEP) { wakeUp(craft); P.fy = 0; P.uy = 1; P.ux = 0; P.uz = 0; square(P); P.vel = 0; }
        P.mode = WRECK; P.t = 0; P.vy = 0;
    }

    /** Two craft met at `closing` tiles a second: a share of each one's max HP by that speed, a bump, sparks where they touched. */
    function bump(a, b, closing, x, y, z) {
        Combat.last.bumps++;
        const share = Combat.COLLIDE_DAMAGE * Math.min(1, closing / ((a.top + b.top) || 1));
        spark(x, y, z, 1 + (a.size + b.size) * 0.03, 12, HOSTILE);
        spark(x, y + 0.5, z, 0.6 + (a.size + b.size) * 0.02, 18, PLAYER);
        const player = a.side === PLAYER || b.side === PLAYER, Feel = V.Feel;
        if (!(player && Feel && typeof Feel.sound === "function" && Feel.sound("bump", (a.side === PLAYER ? a : b).type))) playSound(Combat.BUMP_SOUND);
        if (player && Feel && typeof Feel.kick === "function") Feel.kick(Math.min(1.5, closing / 20), true);
        // A ram by the player is a hit (and a kill) for a HUD's marks, as a bolt is.
        const other = a.side === PLAYER ? b : b.side === PLAYER ? a : null, alive = !!other && standing(other);
        hurt(a, share); hurt(b, share);
        if (other) { Combat.feedback.hits++; if (alive && !standing(other)) Combat.feedback.kills++; }
    }

    function hurt(craft, share) {
        const P = craft.event._rrPilot;
        if (craft.wing && P && P.mode === FIGHT && !(P.spin > 0) && Math.random() < 0.3) { P.spin = 1.35; P.spinTo = Math.random() < 0.5 ? -1 : 1; }
        const fight = airFight(), unit = fight ? unitFor(fight, craft) : null;
        if (unit) { hurtUnit(fight, unit, share); return; }
        const battler = craft.battler;
        if (!battler || battler.isDead()) return;
        const damage = Math.max(1, Math.round(battler.mhp * share));
        battler.gainHp(-damage);
        const scene = root.SceneManager ? root.SceneManager._scene : null, spriteset = scene && scene._spriteset;
        if (spriteset && typeof spriteset.rrFightPopup === "function") { craft.popAt = frame; try { spriteset.rrFightPopup(craft.event, battler); } catch (error) { /* only shown */ } }
        emit("vehicleHit", craft, damage);
        if (battler.isDead()) destroy(craft);
    }

    /** The player's craft shot down: the first blast, the screen shaken, and its wreck's sequence begun (`lossTick`). */
    function beginLoss(craft) {
        if (LOSS.on) return;
        const p = root.$gamePlayer, d = p ? p._rrDrive : null, e = craft.event;
        Combat.last.destroyed++;
        LOSS.on = true; LOSS.t = 0; LOSS.craft = craft; LOSS.event = e; LOSS.was = !!e._transparent; LOSS.over = false;
        LOSS.fx = d && finite(d.fx) ? d.fx : 0; LOSS.fy = d && finite(d.fy) ? d.fy : 0; LOSS.fz = d && finite(d.fz) ? d.fz : -1;
        LOSS.ux = d && finite(d.ux) ? d.ux : 0; LOSS.uy = d && finite(d.uy) ? d.uy : 1; LOSS.uz = d && finite(d.uz) ? d.uz : 0;
        square(LOSS);
        const alt = d && finite(d.alt) ? d.alt : finite(e._reactorAlt) ? e._reactorAlt : craft.restY;
        explode(craft, e._realX + 0.5, alt + liftOf(craft), e._realY + 0.5, 0.8);
        const S = Combat.SHAKE;
        if (root.$gameScreen && typeof root.$gameScreen.startShake === "function") root.$gameScreen.startShake(S.power, S.speed, S.ticks);
        emit("vehicleDestroyed", craft, 0);
        // In a battle in the air its unit has fallen (a battle that can be lost mends it as the fallen get up).
        if (craft.unit && airFight()) craft.unit.defeated = true;
    }

    /** The wreck's sequence is over: the craft mended (a battle lost that could be), or the ride ended. It is seen again. */
    function lossOver() {
        const e = LOSS.event, p = root.$gamePlayer;
        LOSS.on = false; LOSS.craft = null; LOSS.event = null;
        if (e) { e._transparent = LOSS.was; e._rrPose = ((e._rrPose | 0) + 1) % 1000000000; }
        if (LOSS.boomed && p && p._vehicleType === "reactor") p._transparent = LOSS.rider;
        LOSS.boomed = false; LOSS.crash = false;
    }

    /** The second, larger blast: the wreck is gone from sight, and its rider with it. */
    function lossBoom() {
        const craft = LOSS.craft, e = LOSS.event, p = root.$gamePlayer, d = p ? p._rrDrive : null;
        const alt = d && finite(d.alt) ? d.alt : finite(e._reactorAlt) ? e._reactorAlt : craft.restY;
        if (LOSS.crash) dramatic(craft, e._realX + 0.5, alt + liftOf(craft), e._realY + 0.5);
        else explode(craft, e._realX + 0.5, alt + liftOf(craft), e._realY + 0.5, 1.6);
        e._transparent = true;
        // In a battle in the air the party's craft gone is the battle lost ONLY if no living ally aircraft remain.
        const fight = airFight();
        if (fight && !fight._ending && root.ReactorFight && !hasAliveAllyAir(fight)) fight.end(root.ReactorFight.LOSE);
        LOSS.boomed = true; LOSS.rider = !!(p && p._transparent);
        if (p && p._vehicleType === "reactor") p._transparent = true;
    }

    /** A wreck met the ground: the last blast, and it is gone (until the map is entered again, as an erased event). */
    function crash(craft) {
        const e = craft.event, P = e._rrPilot;
        if (e._rrWrecked) dramatic(craft, P.x, P.alt + craft.lift * 0.5, P.z); else explode(craft, P.x, P.alt + craft.lift * 0.5, P.z, 1);
        P.mode = GONE;
        lost(craft);
        emit("vehicleCrashed", craft, 0);
    }

    function explode(craft, x, y, z, scale) {
        blast(x, y, z, craft.size * 0.55 * scale);
        for (let i = 0; i < 4; i++) spark(x + (Math.random() - 0.5) * craft.size * 0.3, y + (Math.random() - 0.5) * craft.size * 0.2, z + (Math.random() - 0.5) * craft.size * 0.3, craft.size * 0.15, 14, HOSTILE);
        const A = root.ReactorFight && root.ReactorFight.Action;
        // The project's explosion animation where it has one (it plays its own sound), else the blast's sound.
        let shown = false;
        if (A && typeof A.burst === "function" && typeof root.$dataAnimations !== "undefined" && root.$dataAnimations) {
            try { A.burst(x, y, z); shown = A._burstId > 0; } catch (error) { shown = false; }
        }
        if (!shown) playSound(Combat.BLAST_SOUND);
    }

    //-------------------------------------------------------------------------
    // The bodies and the HUD: made once a scene, used in turn.

    const parts = { made: false };
    /**
     * The shots' and fires' two meshes. A streak is a card along its way, turned to the eye: white-hot along its middle,
     * its color glowing out round it, thinning and fading to its tail; one with no length is a round flash. Laid with
     * light and cover both (premultiplied), so it glows in space and still shows on a bright day's sky, where light
     * alone added nothing (owner, 2026-12-23). Never thinner on the picture than about a pixel.
     */
    function buildFx(scene) {
        const T = typeof THREE !== "undefined" ? THREE : null;
        if (!T || !scene) return;
        if (!parts.made) {
            const laid = (vertexShader, fragmentShader) => { const m = new T.ShaderMaterial({ vertexShader, fragmentShader, transparent: true, depthWrite: false, blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, uniforms: { uCover: { value: 0.8 } }, side: T.DoubleSide }); m.toneMapped = false; return m; };
            parts.streak = laid(`
                attribute vec4 rrHead; attribute vec4 rrTail; attribute vec4 rrTint;
                varying vec2 vAt; varying float vLong; varying float vWide; varying vec3 vTint; varying float vPower;
                void main() {
                    vec4 a = viewMatrix * vec4(rrHead.xyz, 1.0), b = viewMatrix * vec4(rrTail.xyz, 1.0);
                    vec3 eye = normalize(a.xyz + b.xyz), way = b.xyz - a.xyz;
                    way -= eye * dot(way, eye);
                    float len = length(way);
                    vec3 along = len > 1e-4 ? way / len : normalize(cross(eye, vec3(0.0, 1.0, 0.01)));
                    vec3 side = normalize(cross(eye, along));
                    float wide = max(rrHead.w, -a.z * 0.0011), reach = wide * 7.0;
                    vec3 at = mix(a.xyz, b.xyz, position.y) + along * (position.y * 2.0 - 1.0) * reach + side * position.x * reach;
                    vAt = vec2(position.x * reach, position.y * len + (position.y * 2.0 - 1.0) * reach);
                    vLong = len; vWide = wide; vTint = rrTint.rgb; vPower = rrTail.w;
                    gl_Position = projectionMatrix * vec4(at, 1.0);
                }`, `
                uniform float uCover;
                varying vec2 vAt; varying float vLong; varying float vWide; varying vec3 vTint; varying float vPower;
                void main() {
                    float t = vLong > 1e-4 ? clamp(vAt.y / vLong, 0.0, 1.0) : 0.0, thin = 1.0 - 0.78 * t;
                    float d = length(vec2(vAt.x, vAt.y - t * vLong)) / (vWide * thin), fade = pow(1.0 - t, 1.35);
                    float core = exp(-d * d * 0.9), halo = exp(-d * 0.95) * 0.75, edge = 1.0 - smoothstep(4.6, 6.8, length(vec2(vAt.x, vAt.y - t * vLong)) / vWide);
                    float light = (core + halo) * fade * edge * vPower;
                    vec3 color = mix(vTint, vec3(1.0, 0.98, 0.92), clamp(core * 1.25 * (1.0 - 0.6 * t), 0.0, 1.0));
                    float a = clamp(light, 0.0, 1.0);
                    if (a < 0.004) discard;
                    gl_FragColor = vec4(color * light, a * uCover);
                    #include <colorspace_fragment>
                    gl_FragColor.rgb *= 1.0;
                }`);
            parts.puff = laid(`
                attribute vec4 rrPlace; attribute vec4 rrState;
                varying vec2 vAt; varying vec4 vState;
                void main() {
                    vec4 a = viewMatrix * vec4(rrPlace.xyz, 1.0);
                    a.xy += (position.xy * vec2(1.0, 2.0) - vec2(0.0, 1.0)) * rrPlace.w * 0.6;
                    vAt = position.xy * vec2(1.0, 2.0) - vec2(0.0, 1.0); vState = rrState;
                    gl_Position = projectionMatrix * a;
                }`, `
                varying vec2 vAt; varying vec4 vState;
                float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
                float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
                float cloud(vec2 p) { return noise(p) * 0.52 + noise(p * 2.1 + 7.0) * 0.28 + noise(p * 4.3 + 3.0) * 0.14 + noise(p * 8.7) * 0.06; }
                void main() {
                    float t = vState.y, r = length(vAt), spin = vState.x + t * (fract(vState.x) - 0.5) * 1.6;
                    vec2 p = mat2(cos(spin), -sin(spin), sin(spin), cos(spin)) * vAt;
                    float c = cloud(p * 2.2 + vState.x * 3.7 + vec2(0.0, -t * 0.8)), body = 1.0 - smoothstep(0.25, 1.0, r + (c - 0.5) * 0.95);
                    float a = body * smoothstep(0.0, 0.04, t) * (1.0 - smoothstep(0.45, 1.0, t)) * mix(0.62, 0.95, vState.z);
                    // Fire: white to yellow to orange to red as it cools, hottest at its middle; what is left is smoke, lit from above.
                    float hot = vState.z * clamp(1.25 - t * 2.3 + (c - 0.5) * 1.5 - r * 0.35, 0.0, 1.0);
                    vec3 fire = mix(vec3(0.55, 0.05, 0.01), vec3(1.0, 0.36, 0.05), smoothstep(0.05, 0.4, hot)); fire = mix(fire, vec3(1.0, 0.82, 0.35), smoothstep(0.35, 0.72, hot)); fire = mix(fire, vec3(1.0, 0.97, 0.86), smoothstep(0.72, 1.0, hot));
                    vec3 smoke = mix(vec3(0.035), vec3(0.23, 0.22, 0.21), clamp(c * 0.9 + vAt.y * 0.28 + 0.1 + t * 0.15, 0.0, 1.0));
                    float burn = smoothstep(0.02, 0.35, hot);
                    if (a < 0.004) discard;
                    gl_FragColor = vec4(mix(smoke, fire * 1.25, burn) * a, a * (1.0 - 0.25 * burn));
                    #include <colorspace_fragment>
                }`);
            parts.made = true;
        }
        const group = scene.modelsGroup(), space = groundless(root.$dataMap);
        parts.streak.uniforms.uCover.value = space ? 0.35 : 0.9;
        // Gold for the player's side and red for the other over land; in space the cold blue and the orange they were.
        const linear = hex => { const c = new T.Color(hex); return [c.r, c.g, c.b]; };
        SHOT.cool = linear(space ? "#36c4ff" : "#ffa514"); SHOT.warm = linear(space ? "#ff5a36" : "#ff2413"); SHOT.fire = linear("#ff9a35"); SHOT.flash = linear("#ffd9a0");
        const card = most => { const g = new T.InstancedBufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.instanceCount = 0; g.most = most; return g; };
        const row = (g, name) => { const a = new T.InstancedBufferAttribute(new Float32Array(g.most * 4), 4); a.setUsage(T.DynamicDrawUsage); g.setAttribute(name, a); return a; };
        const made = { scene, group };
        const mesh = (g, material, order) => { const m = new T.Mesh(g, material); m.visible = false; m.castShadow = false; m.receiveShadow = false; m.frustumCulled = false; m.renderOrder = order; group.add(m); return m; };
        const g1 = card(BOLTS + BITS), g2 = card(PUFFS);
        made.head = row(g1, "rrHead"); made.tail = row(g1, "rrTail"); made.tint = row(g1, "rrTint"); made.place = row(g2, "rrPlace"); made.state = row(g2, "rrState");
        made.puffs = mesh(g2, parts.puff, 5); made.streaks = mesh(g1, parts.streak, 6);
        fx = made;
    }

    /** The bodies of a scene left behind: taken out of it (the scene itself may come back). */
    function dropFx() {
        const old = fx;
        fx = null; fxLive = 0; B_life.fill(0); F_life.fill(0);
        if (!old) return;
        for (const m of [old.streaks, old.puffs]) { if (m.parent) m.parent.remove(m); m.geometry.dispose(); }
    }

    function buildHud(scene) {
        const P = typeof PIXI !== "undefined" ? PIXI : null;
        if (!P || !P.Sprite || !P.Container || !P.Texture || !scene || typeof scene.addChild !== "function") return;
        const layer = new P.Container();
        const bar = (tint, alpha) => {
            const s = new P.Sprite(P.Texture.WHITE);
            s.tint = tint; s.alpha = alpha; s.visible = false;
            layer.addChild(s);
            return s;
        };
        const made = { scene, layer, marks: [], hullBack: null, hullFill: null };
        for (let i = 0; i < MARKS; i++) {
            const mark = bar(0xff5a40, 0.9);
            if (mark.anchor && mark.anchor.set) mark.anchor.set(0.5);
            mark.rotation = Math.PI / 4;
            made.marks.push({ back: bar(0x0c1014, 0.7), fill: bar(0xff5a40, 0.95), mark });
        }
        made.hullBack = bar(0x0c1014, 0.7);
        made.hullFill = bar(0x4ad0ff, 0.95);
        // Over the map's picture, under its windows.
        const at = scene._spriteset && scene.children ? scene.children.indexOf(scene._spriteset) : -1;
        if (at >= 0 && typeof scene.addChildAt === "function") scene.addChildAt(layer, at + 1); else scene.addChild(layer);
        layer.visible = false;
        hud = made; hudShown = false;
    }

    //-------------------------------------------------------------------------
    // The dogfight as a battle on the map.

    /** The ridden craft while the player flies freely, else null. */
    function flyingRide() {
        const p = typeof root.$gamePlayer !== "undefined" ? root.$gamePlayer : null, d = p ? p._rrDrive : null;
        if (!p || p._vehicleType !== "reactor" || !p._rrFree || !d || !(d.fly > 0)) return null;
        return typeof V.ridden === "function" ? V.ridden() : null;
    }

    /**
     * The map's craft matched to a battle's units: each enemy craft to its event's unit, the party's craft to the
     * party's vehicle unit (reactor_vehicles_mount.js, id -eventId), the leader to the craft it flies in (`rides`).
     * Each is a flyer with a height (`z`, kept every tick).
     */
    function linkUnits(fight) {
        LINK.serial = fight._serial; LINK.count = fight._units.length; LINK.map = fight._mapId; LINK.leader = null;
        const own = fight._air ? fight._air.craft : 0;
        for (const craft of crafts) craft.unit = null;
        for (const unit of fight._units) {
            if (unit.gone) continue;
            if (unit.party && fight.character(unit) === root.$gamePlayer) { LINK.leader = unit; unit.rides = own; unit.flyer = true; }
            const craft = unit.eventId ? crafts.find(c => c.event._eventId === unit.eventId) : null;
            if (craft && craft.piloted) {
                // The side its unit is on now (Change Unit Side changes it in play).
                craft.hostile = unit.team === "enemy"; craft.friend = !craft.hostile;
                craft.unit = unit; bodyOnUnit(unit, craft);
            }
        }
        const mine = crafts.find(c => c.event._eventId === own);
        if (mine && typeof fight.vehicleUnit === "function") { mine.unit = fight.vehicleUnit(own) || null; if (mine.unit) bodyOnUnit(mine.unit, mine); }
        if (LINK.leader && mine) bodyOnUnit(LINK.leader, mine);
    }

    /**
     * What a battle knows of an aircraft unit's body (plain numbers, saved with the fight): a flyer; its capsule
     * (`body`: `length` tail to nose, `radius` round that line, `height` of its body, in tiles); its height (`z`, the
     * keel's, kept every tick). Its middle is its event's (`_realX`, `_realY`), its attitude the event's drawn one
     * (`_rrYaw`, `_rrPitch`, `_rrLean`); the tiles it covers are its event's footprint (Reactor3D's, from its model).
     */
    function bodyOnUnit(unit, craft) {
        unit.flyer = true;
        unit.body = { length: craft.size, radius: craft.radius, height: craft.lift * 2 };
    }

    /** The unit a craft is in a battle: the party's craft its vehicle unit (else the leader's), an enemy its own. */
    function unitFor(fight, craft) {
        if (craft.side === PLAYER) return craft.unit || LINK.leader || (typeof fight.playerUnit === "function" ? fight.playerUnit() : null);
        return craft.unit && !craft.unit.gone ? craft.unit : null;
    }

    /**
     * An enemy craft wakes into a battle: it joins the one in the air running here, or starts one (the map's own
     * rules: it can be escaped, and lost where the Note says `<battle lose: continue>`). False where it cannot (a
     * battle on the ground runs here); true with no on-map battles to be had (it fights as a craft alone).
     */
    function engage(craft) {
        const F = root.ReactorFight, fight = typeof root.$gameFight !== "undefined" ? root.$gameFight : null;
        if (!F || !F.Action || !fight || typeof fight.start !== "function" || (typeof F.mapBattlesOn === "function" && !F.mapBattlesOn())) return true;
        if (!flyingRide()) return false;
        if (fight._active && fight.isHere()) {
            if (!fight._air || fight._ending) return false;
            const unit = fight.join(craft.event, true);
            if (unit) linkUnits(fight);
            return !!unit;
        }
        const start = typeof F.mapStart === "function" ? F.mapStart(root.$dataMap) : null;
        const serial = fight.start({ taken: [craft.event], canEscape: true, canLose: !!start && start.lose === "continue" });
        if (!serial) return false;
        linkUnits(fight);
        return !!craft.unit;
    }

    /** A bolt through the battle's damage path (Action's `land`: the stock math at the bolt's share, the popup, the fall, the hooks). */
    function landFight(fight, subject, target, share, craft, shooter) {
        const A = root.ReactorFight && root.ReactorFight.Action, acting = fight.actingBattler ? fight.actingBattler(subject) : fight.battler(subject);
        if (!acting) return;
        const skillId = acting.attackSkillId();
        let landed = false;
        if (A && typeof A.land === "function") landed = !!A.land(fight, subject, [target], "skill", skillId, share, 0, true);
        else {
            const run = { subjectId: subject.id, targetIds: [target.id], kind: "skill", itemId: skillId, attack: true, frame: 0, applied: false, rate: share, reach: 0, traced: true };
            const action = fight.runAction(run);
            if (action && action.item()) { fight.applyRun(run, action, [target]); landed = true; }
        }
        Combat.last.strikes++;
        const battler = fight.battler(target), result = battler ? battler.result() : null;
        if (landed && result && result.hpAffected && result.hpDamage > 0) {
            const S = root.ReactorFight.Stage;
            // Throttle hit flashes on AI-vs-AI rapid railgun bolts so 20 jets don't clone materials & dissolve StillParts every tick.
            const fc = typeof Graphics !== "undefined" && Graphics.frameCount || 0;
            const playerInvolved = craft.side === PLAYER || shooter.side === PLAYER;
            if (S && typeof S.flash === "function" && (playerInvolved || fc - (craft._flashAt || -99) >= 18)) {
                craft._flashAt = fc;
                try { S.flash(craft.event, HIT_FLASH_COLOR, 8); } catch (error) { /* no model to flash */ }
            }
            if (playerInvolved) playSound(Combat.HIT_SOUND);
        }
        emit("vehicleHit", craft, result && result.hpAffected ? result.hpDamage : 0);
    }

    /** A meeting through the battle: a share of the unit's max HP, shown over it, and its fall when that was all. */
    function hurtUnit(fight, unit, share) {
        const battler = fight.battler(unit);
        if (!battler || battler.isDead()) return;
        const damage = Math.max(1, Math.round(battler.mhp * share));
        battler.clearResult();
        battler.gainHp(-damage);
        fight.popup(unit, battler);
        if (fight._action) fight._action.rev++;
        if (battler.isDead()) fight.defeat(unit);
    }

    if (typeof root.Game_Fight !== "undefined") {
        const proto = root.Game_Fight.prototype;
        // A battle that starts while the player flies freely is fought in the air, as Action (First Person where
        // that was asked; Tactical takes aircraft on its grid; a Classic one is fought as Action for now, the mode
        // asked for kept). The party stays
        // aboard and flying: the vehicle file's start (it halts the ride, or puts the party on foot) is passed by.
        const start = proto.start;
        proto.start = function(options) {
            const ride = flyingRide(), F = root.ReactorFight;
            if (!ride || !F || !F.Action || (this._active && this.isHere())) return start.apply(this, arguments);
            const asked = options && F.isOnMap(options.mode) ? options.mode : F.resolveMode(options && options.troopId > 0 ? options.troopId : 0);
            // A Tactical battle is fought on the grid, the craft a flying unit there (reactor_vehicles_mount.js, reactor_fight_tactical.js).
            if (asked === "tactical") return start.apply(this, arguments);
            const own = Object.assign({}, options || {}, { mode: asked === "firstPerson" ? "firstPerson" : "action", air: { craft: ride._eventId, asked: asked || "" } });
            const p = root.$gamePlayer, type = p._vehicleType;
            p._vehicleType = "rrAir";
            let serial = 0;
            try { serial = start.call(this, own); } finally { p._vehicleType = type; }
            if (serial) linkUnits(this);
            return serial;
        };
        // The party stays as it rides: nobody is set down on the map to fight beside the craft, nor walked back after.
        const prepareParty = proto.prepareParty;
        proto.prepareParty = function() { if (this._air) { this._followers = null; return; } return prepareParty.apply(this, arguments); };
        const restoreParty = proto.restoreParty;
        proto.restoreParty = function() { if (this._air) { this._followers = null; return; } return restoreParty.apply(this, arguments); };
        // An enemy craft that falls is a wreck: it falls tumbling and is gone where it meets the ground (`wreckTick`).
        const fell = proto.fell;
        proto.fell = function(unit, event) {
            const craft = this._air && event ? craftOf(event) : null;
            if (craft && craft.piloted) {
                const P = event._rrPilot;
                if (!(P && P.mode >= WRECK)) destroy(craft);
                return;
            }
            return fell.apply(this, arguments);
        };
        // The battle's end waits for its wrecks to come down, as it waits for the fallen to fade: the victory follows the crash.
        const isFading = proto.isFading;
        proto.isFading = function() {
            if (this._air) for (const craft of crafts) { const P = craft.event._rrPilot; if (craft.piloted && P && P.mode === WRECK && !craft.event._erased) return true; }
            return isFading.apply(this, arguments);
        };
        // The party's craft down is the battle lost (`beginLoss`): it is not set down as a wreck with its rider beside it.
        const wreckVehicle = proto.wreckVehicle;
        if (typeof wreckVehicle === "function") proto.wreckVehicle = function(unit) {
            if (this._air && unit && unit.eventId === this._air.craft) {
                const craft = craftOf(root.$gameMap.event(unit.eventId));
                if (craft) { craft.side = PLAYER; beginLoss(craft); }
                return;
            }
            return wreckVehicle.apply(this, arguments);
        };
        // Its end leaves the ride in the air: the mount file's end of a battle seats a ride on the ground.
        const finish = proto.finish;
        proto.finish = function() {
            if (!this._air) return finish.apply(this, arguments);
            // An enemy craft still flying as the battle ends (escaped from, or lost where play goes on) is held: it
            // starts no other until the player has been out of its wake once (`pilotTick`). Saved with its event.
            if (this.isHere()) for (const craft of crafts) { const P = craft.event._rrPilot; if (craft.hostile && craft.unit && P && P.mode !== WRECK && P.mode !== GONE) P.held = true; craft.foe = null; }
            const p = root.$gamePlayer, type = p ? p._vehicleType : "";
            if (p && type === "reactor") p._vehicleType = "rrAir";
            try { return finish.apply(this, arguments); } finally {
                if (p && p._vehicleType === "rrAir") p._vehicleType = type;
                LINK.serial = -1; LINK.leader = null;
                for (const craft of crafts) craft.unit = null;
            }
        };
    }

    // The Action driver stands aside for aircraft: it neither walks nor aims them, takes no keys or camera of the
    // ride's, and its HUD gives way to this file's. An escape is flying out of every enemy's reach for a while.
    const installAction = function() {
        const F = root.ReactorFight, A = F && F.Action;
        if (!A || A.__rrCombat) return;
        A.__rrCombat = true;
        const enter = A.enter;
        A.enter = function(fight) {
            if (!fight || !fight._air) return enter.apply(this, arguments);
            A._entered = true;
            if (A.Input && A.Input.reset) A.Input.reset();
            A._retake = false;
        };
        const leave = A.leave;
        A.leave = function(fight) {
            const R = world(), look = fight && fight._air && R && R.Camera ? R.Camera.look : null, locked = look ? look.locked : false;
            // (The mouse stays the flight's.)
            if (look) look.locked = false;
            try { return leave.apply(this, arguments); } finally { if (look) look.locked = locked; }
        };
        const updatePlayer = A.updatePlayer;
        A.updatePlayer = function(fight) { if (fight && fight._air) return; return updatePlayer.apply(this, arguments); };
        const updateUnit = A.updateUnit;
        A.updateUnit = function(fight, st, unit) {
            if (fight && fight._air && unit && (unit.party || unit.flyer)) return;
            return updateUnit.apply(this, arguments);
        };
        const updateGetaway = A.updateGetaway;
        A.updateGetaway = function(fight, st) {
            if (!fight || !fight._air) return updateGetaway.apply(this, arguments);
            if (fight._ending || !fight.canRetreat()) return;
            const p = root.$gamePlayer, d = p ? p._rrDrive : null;
            if (!d) return;
            let nearest = Infinity;
            for (const craft of crafts) {
                const P = craft.event._rrPilot;
                if (!craft.unit || !craft.hostile || !P || P.mode === ASLEEP || P.mode >= WRECK || !fight.isAlive(craft.unit)) continue;
                nearest = Math.min(nearest, Math.hypot(P.x - p._realX - 0.5, P.alt - d.alt, P.z - p._realY - 0.5));
            }
            if (nearest === Infinity) return;
            if (nearest <= Combat.ESCAPE_RANGE) { st.away = 0; return; }
            if ((st.away = (st.away || 0) + 1) >= Combat.ESCAPE_TICKS) fight.commandRetreat();
        };
        if (A.Hud && typeof A.Hud.update === "function") {
            const hudUpdate = A.Hud.update;
            A.Hud.update = function() {
                if (airFight()) { if (this.layer && this.hide) this.hide(); return; }
                return hudUpdate.apply(this, arguments);
            };
        }
        // A project's own Action HUD (a User Interfaces record, reactor_ui.js) stands down too: it is made only while
        // `actionNow` names a battle, and its actor, hotbar and weapon panels are no aircraft's.
        const UI = root.ReactorUI;
        if (UI && typeof UI.actionNow === "function" && !UI.actionNow.__rrCombat) {
            const actionNow = UI.actionNow;
            UI.actionNow = function() { return airFight() ? null : actionNow.apply(this, arguments); };
            UI.actionNow.__rrCombat = true;
        }
        const C = root.ReactorControls;
        if (C && typeof C.setAction === "function") {
            const setAction = C.setAction;
            // (W, S, Space, Ctrl, C and the mouse fly the craft: the battle's own keys would take them.)
            C.setAction = function(on) { if (on && airFight()) return; return setAction.apply(this, arguments); };
        }
    };
    installAction();

    //-------------------------------------------------------------------------
    // Script calls

    /** Mends a craft (an event, its id, or "ridden"): its HP and states as new. */
    Combat.repair = function(what) {
        const event = typeof V.find === "function" ? V.find(what === undefined ? "ridden" : what) : null;
        const battler = event && typeof V.battler === "function" ? V.battler(event) : null;
        if (!battler) return false;
        battler.recoverAll();
        return true;
    };

    /** Wakes an enemy craft at once, wherever the player is. */
    Combat.wake = function(what) {
        const map = root.$gameMap;
        if (!map) return false;
        gather(map);
        const event = typeof V.find === "function" ? V.find(what) : null, craft = event ? craftOf(event) : null;
        if (!craft || !craft.hostile || !event._rrPilot || event._rrPilot.mode !== ASLEEP) return false;
        wakeUp(craft);
        return true;
    };

    /** The bolts in flight and the map's craft, for a test or a harness: read them, do not keep or change them. */
    Combat.bolts = () => bolts;
    Combat.crafts = () => crafts;

    /**
     * The guns of the player's ridden craft, for a HUD, into `out` (made once by the caller, `newGunsView`): `n`
     * muzzles, and for each its weapon's id, rounds left in its magazine (magazine 0: no magazine), its reload
     * done (0 to 1; 0 while it is not reloading), its spread in degrees and whether it fires; `spare` the weapons
     * equipped that no muzzle fires (`spareN` of them); `firing` while the trigger is held. Nothing is made.
     */
    Combat.playerGuns = function(out) {
        out.n = 0; out.spareN = 0; out.firing = false;
        const ride = typeof V.ridden === "function" ? V.ridden() : null, craft = ride ? craftOf(ride) : null;
        if (!craft || !craft.asked) return out;
        const n = craft.guns && craft.guns.n > 0 ? craft.guns.n : 1;
        for (let i = 0; i < n && i < GUNS_MOST; i++) {
            const gun = craft.gunsBy[i];
            out.weapon[i] = gun.weapon; out.magazine[i] = gun.magazine; out.on[i] = gun.on ? 1 : 0; out.spread[i] = gun.spread;
            out.left[i] = gun.magazine > 0 ? (craft.loading[i] > 0 ? 0 : gun.magazine - craft.shots[i]) : 0;
            // (Above 0 from the reload's first tick: 0 is "not reloading".)
            out.reload[i] = craft.loading[i] > 0 ? Math.max(0.001, 1 - craft.cools[i] / craft.loading[i]) : 0;
            out.n++;
        }
        for (let i = 0; i < craft.spareN; i++) out.spare[out.spareN++] = craft.spare[i];
        out.firing = Combat.firing();
        return out;
    };
    /** A record for `playerGuns` to fill. */
    Combat.newGunsView = () => ({ n: 0, weapon: new Int32Array(GUNS_MOST), left: new Int32Array(GUNS_MOST), magazine: new Int32Array(GUNS_MOST),
        reload: new Float64Array(GUNS_MOST), spread: new Float64Array(GUNS_MOST), on: new Uint8Array(GUNS_MOST), spare: new Int32Array(GUNS_MOST), spareN: 0, firing: false });

    //-------------------------------------------------------------------------
    // Hooks. Each falls through after one test of its own when no craft fights.

    // After the ride's tick: the guns, or no power.
    if (V.Drive && typeof V.Drive.tick === "function" && !V.Drive.tick.__rrCombat) {
        const driveTick = V.Drive.tick;
        V.Drive.tick = function tick(sceneActive) {
            // Blown up where it hit: nothing flies it on (it stalled and tipped over, and the view with it).
            if (LOSS.on && LOSS.crash) return;
            const p = root.$gamePlayer, d = p ? p._rrDrive : null, before = d ? d.alt : NaN;
            driveTick.call(this, sceneActive);
            afterDrive(sceneActive, before);
        };
        V.Drive.tick.__rrCombat = true;
    }

    /**
     * Fixed wings flown into the ground or a wall at `speed` (a share of its top speed; 1 for anything met in the air):
     * hurt by it, and blown up where that takes the last of its HP (about half its top speed). Its pilot goes with it
     * unless it was left in time (`Combat.eject`): what follows is `lossTick`'s.
     */
    Combat.CRASH_DAMAGE = 1.8;
    if (V.Drive) V.Drive.crashed = function(event, speed) {
        const map = root.$gameMap;
        if (!map || !event || LOSS.on) return;
        gather(map);
        const craft = craftOf(event);
        if (!craft) return;
        craft.side = PLAYER;
        if (!craft.asked) battlerOf(craft);
        const H = craft.type.handling;
        if (speed < 1 && speed * craft.top < H.crashSpeed) return;
        const share = Math.min(1, speed * (H.crashDamage >= 0 ? H.crashDamage / 100 : Combat.CRASH_DAMAGE)), fight = airFight();
        if (!(share > 0)) return;
        spark(event._realX + 0.5, (finite(event._reactorAlt) ? event._reactorAlt : craft.restY) + 0.5, event._realY + 0.5, 1 + craft.size * 0.08, 18, HOSTILE);
        if (fight && unitFor(fight, craft)) hurt(craft, share);
        else if (craft.battler) hurt(craft, share);
        else if (share >= 1) beginLoss(craft);
        // Blown up where it hit: no fall to its second blast.
        if (LOSS.on) { LOSS.crash = true; LOSS.t = Math.max(LOSS.t, Combat.LOSS.boom - 1); }
    };

    /** The share of its HP a vehicle of this type loses to a hit at `speed` tiles a second (Database: Damaged above, Damage at top speed). */
    Combat.crashShare = function(type, speed) {
        const H = type && type.handling;
        if (!H || !(H.crashDamage > 0) || !(speed > H.crashSpeed)) return 0;
        return Math.min(1, speed / (H.speed > 0 ? H.speed : 20) * H.crashDamage / 100);
    };
    /** The vehicle whose body is on tile (x, y), but for `except`; null for none. */
    function vehicleOn(x, y, except) {
        const R = world();
        for (let i = 0; i < crafts.length; i++) {
            const e = crafts[i].event;
            if (e === except || e._erased) continue;
            if (e._x === x && e._y === y) return crafts[i];
            const body = R && R.eventBody ? R.eventBody(e) : null;
            if (!body) continue;
            const i0 = x - e._x - body.ox, j0 = y - e._y - body.oy;
            if (i0 >= 0 && j0 >= 0 && i0 < body.w && j0 < body.h && (!body.cells || body.cells[j0 * body.w + i0])) return crafts[i];
        }
        return null;
    }
    /**
     * The ridden vehicle was stopped dead at `speed` tiles a second, against the body on tile (x, y) (-1: a wall):
     * it is hurt by its type's tolerance, and a vehicle it ran into by its own. (Fixed wings: `crashed`.)
     */
    if (V.Drive) V.Drive.struck = function(event, speed, x, y) {
        const map = root.$gameMap;
        if (!map || !event || LOSS.on || fightHere()) return;
        gather(map);
        const craft = craftOf(event);
        if (!craft || craft.wing) return;
        const share = Combat.crashShare(craft.type, speed), other = x >= 0 ? vehicleOn(x, y, event) : null, theirs = other ? Combat.crashShare(other.type, speed) : 0;
        if (!(share > 0) && !(theirs > 0)) return;
        craft.side = PLAYER;
        const yaw = finite(event._rrYaw) ? event._rrYaw : 0, d = root.$gamePlayer._rrDrive, dir = d && d.v < 0 ? -1 : 1;
        const base = finite(event._reactorAlt) ? event._reactorAlt : craft.restY, reach = craft.size * 0.45 * dir;
        for (let i = 0; i < 3; i++) spark(event._realX + 0.5 + Math.sin(yaw) * reach + either(0.5), base + 0.7 + i * 0.3, event._realY + 0.5 - Math.cos(yaw) * reach + either(0.5), 0.5 + craft.size * 0.05, 10 + i * 4, HOSTILE);
        if (share > 0) { if (!craft.battler) battlerOf(craft); hurt(craft, share); }
        if (theirs > 0) { if (!other.battler) battlerOf(other); hurt(other, theirs); }
    };
    /** The ridden ground vehicle is finished: it lies wrecked and the party is out beside it. (Taken in the tick after, not in the middle of the drive's own.) */
    function groundLoss() {
        const e = GROUND.event;
        GROUND.event = null;
        if (typeof V.ridden === "function" && V.ridden() === e && typeof V.getOff === "function") V.getOff({ instant: true });
        if (V.Mount && V.Mount.wreck) V.Mount.wreck(e, true);
    }

    if (typeof root.Game_Player !== "undefined") {
        const update = root.Game_Player.prototype.update;
        root.Game_Player.prototype.update = function(sceneActive) {
            const result = update.apply(this, arguments);
            if (this === root.$gamePlayer) Combat.tick(sceneActive);
            return result;
        };
    }

    // A click aboard fires (or steers): it never sends the party walking to where it points.
    if (typeof root.Scene_Map !== "undefined" && root.Scene_Map.prototype.isMapTouchOk) {
        const isMapTouchOk = root.Scene_Map.prototype.isMapTouchOk;
        root.Scene_Map.prototype.isMapTouchOk = function() {
            const p = root.$gamePlayer;
            if (p && p._rrFree && p._vehicleType === "reactor") return false;
            return isMapTouchOk.apply(this, arguments);
        };
    }

    // An enemy in the air is flown by its pilot: its page's own movement waits until it is down again.
    if (typeof root.Game_Event !== "undefined") {
        const updateSelfMovement = root.Game_Event.prototype.updateSelfMovement;
        root.Game_Event.prototype.updateSelfMovement = function() {
            const P = this._rrPilot;
            if (P && P.mode > ASLEEP && P.mode < GONE) return;
            return updateSelfMovement.apply(this, arguments);
        };
    }

    // A bolt's share of an attack: the stock damage (its variance, a critical, a guard, the elements), then scaled.
    if (typeof root.Game_Action !== "undefined") {
        // On the map, out of battle, the stock test takes a blow for nothing to do: a bolt lands on whoever is alive.
        const testApply = root.Game_Action.prototype.testApply;
        root.Game_Action.prototype.testApply = function(target) {
            if (applying && this === hitAction) return this.testLifeAndDeath(target);
            return testApply.apply(this, arguments);
        };
        const makeDamageValue = root.Game_Action.prototype.makeDamageValue;
        root.Game_Action.prototype.makeDamageValue = function(target, critical) {
            const value = makeDamageValue.apply(this, arguments);
            if (!applying || this !== hitAction || gunRate === 1) return value;
            const scaled = Math.round(value * gunRate);
            return value > 0 && scaled < 1 ? 1 : scaled;
        };
    }

    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
        document.addEventListener("mousedown", event => { if (event.button === 0) Combat.mouse.down = true; });
        document.addEventListener("mouseup", event => { if (event.button === 0) Combat.mouse.down = false; });
        document.addEventListener("keydown", event => { if (event.code === "KeyF") Combat.keyFire = true; });
        document.addEventListener("keyup", event => { if (event.code === "KeyF") Combat.keyFire = false; });
        document.addEventListener("pointerlockchange", () => {
            const canvas = root.Graphics ? root.Graphics._canvas : null;
            if (!canvas || document.pointerLockElement !== canvas) Combat.mouse.down = false;
        });
        if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("blur", () => { Combat.mouse.down = false; Combat.keyFire = false; });
    }
})(typeof window !== "undefined" ? window : globalThis);
