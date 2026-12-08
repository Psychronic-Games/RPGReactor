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
        burst: 100, pause: 50, react: 180, bank: 60, gain: 4, ease: 6, bankEase: 4, orbit: 30, avoid: 1.5 };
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
    /** The left mouse button, as this file's own listeners see it. */
    Combat.mouse = { down: false };

    const BOLTS = 96, SPARKS = 24, BLASTS = 4, MARKS = 6, GUNS_MOST = 8;
    const BOLT_LENGTH = 5, BOLT_WIDTH = 0.18, GLOW = 3.2;
    const ASLEEP = 0, FIGHT = 1, BREAK = 2, PATROL = 3, WRECK = 4, GONE = 5;
    const PLAYER = 0, HOSTILE = 1, NEUTRAL = 2;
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
    let hostiles = 0, frame = 0;
    // The ridden craft as the player's: where its middle is, how fast it goes, and whether it is a target now.
    const TGT = { on: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, speed: 0, craft: null };
    const PV = { seen: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
    // Who fires: its middle, its nose, top and right, its velocity.
    const SH = { mx: 0, my: 0, mz: 0, fx: 0, fy: 0, fz: 1, ux: 0, uy: 1, uz: 0, rx: 1, ry: 0, rz: 0, vx: 0, vy: 0, vz: 0 };
    // Where the guns aim, and a lead point.
    const AIM = { x: 0, y: 0, z: 0 };
    const LEAD = { x: 0, y: 0, z: 0, dist: 0 };
    // The point on the aim cursor's ray at a craft it passes through (`underCursor`).
    const UNDER = { x: 0, y: 0, z: 0, craft: null };
    const ATT = { yaw: 0, pitch: 0, roll: 0 };
    const SE = { name: "", volume: 90, pitch: 100, pan: 0 };
    const PROJ = { x: 0, y: 0, visible: false };
    // Two bodies that may meet: middle, radius, velocity.
    const BA = { x: 0, y: 0, z: 0, r: 0, h: 0, vx: 0, vy: 0, vz: 0, fx: 0, fy: 0, fz: 0 }, BB = { x: 0, y: 0, z: 0, r: 0, h: 0, vx: 0, vy: 0, vz: 0, fx: 0, fy: 0, fz: 0 };
    // The closest points of two lines (`closest`): the share along each, and how far apart.
    const CP = { s: 0, t: 0, d2: 0, ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0 };
    // The player's craft shot down: its tumbling wreck (a nose and a top), the ticks since, what follows.
    const LOSS = { on: false, t: 0, craft: null, event: null, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0, was: false, boomed: false, rider: false, over: false };
    // The battle the map's craft were last matched to its units for (`linkUnits`), and the leader's unit.
    const LINK = { serial: -1, count: -1, map: -1, leader: null };
    // The 3D bodies (per scene) and the HUD (per map scene); null until a scene is there to hold them.
    let fx = null, hud = null;
    let fxLive = 0, hudShown = false;
    // The stock damage scaled for a bolt: set only while a bolt's own action applies.
    let hitAction = null, applying = false, gunRate = 1;

    //-------------------------------------------------------------------------
    // Data: who is hostile, what its guns do, where its muzzles are. Read when the map's craft are gathered.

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

    /** The enemy (Database › Enemies) that pilots a craft, or null. */
    Combat.pilotOf = function(event) {
        const spec = event ? unitOf(event) : null, list = root.$dataEnemies;
        return spec && spec.record === "enemy" && list && list[spec.id] ? list[spec.id] : null;
    };

    function unitOf(event) {
        const data = authoredOf(event), F = root.ReactorFight;
        if (!data || !F || typeof F.unitSpecOf !== "function") return null;
        try { return F.unitSpecOf(data, null); } catch (error) { return null; }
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
        object.updateMatrixWorld(true);
        list.forEach((point, h) => {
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
                object.add(gun);
                craft.mounts.push(gun);
            }).catch(() => null);
        });
    };

    function newPilot() {
        return { v: 1, mode: ASLEEP, t: 0, age: 0, x: 0, z: 0, alt: 0, g: 0, vel: 0, vy: 0, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0,
            wx: 0, wy: 0, wz: 0, bx: 0, by: 0, bz: 0, hx: 0, hz: 0, halt: 0, orbit: 0 };
    }

    /** The map's vehicle events as craft, made again when its event list is another. */
    function rebuild(map) {
        known.events = map._events; known.count = map._events ? map._events.length : 0; known.mapId = map._mapId; known.placed = V.placed || 0;
        crafts.length = 0; hostiles = 0;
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
            const wake = Combat.hostileOf(event);
            const top = handling.speed > 0 ? handling.speed : 20;
            const turn = Math.max(handling.turnRate > 0 ? handling.turnRate : 60, (flight.pitchRate > 0 ? flight.pitchRate : 90) * 0.7) * Combat.AI.turn * DEG;
            let restY = finite(event._reactorGround) ? event._reactorGround : 0;
            if (!finite(event._reactorGround) && R && R.characterGround && data && R.isMap3D && R.isMap3D(data)) {
                try { restY = R.characterGround(data, event) || 0; } catch (error) { restY = 0; }
            }
            const craft = { event, type, record: recordOf(event), hostile: wake > 0, wake, side: wake > 0 ? HOSTILE : NEUTRAL, battler: null, asked: false,
                size, lift, radius: size * Combat.HIT_SHARE, half: Math.max(0, size * (0.5 - Combat.HIT_SHARE)), top, turn, toTop: handling.toTopSpeed > 0 ? handling.toTopSpeed : 2,
                ceiling: flight.ceiling > 0 ? flight.ceiling : 60, near: Math.max(Combat.AI.near, size * 0.8), restY,
                gun: newGun(), guns: muzzlesOf(type, size, lift), gunsBy: [], cools: new Float64Array(GUNS_MOST), shots: new Int32Array(GUNS_MOST),
                loading: new Float64Array(GUNS_MOST), spare: new Int32Array(GUNS_MOST), spareN: 0,
                mounts: [], mounted: false, popAt: -1e9, looks: 0, bumpWith: null, bumpAt: -1e9, rockWith: -1, rockAt: -1e9, unit: null };
            for (let g = 0; g < GUNS_MOST; g++) craft.gunsBy.push(newGun());
            // The battler of an enemy and of the ridden craft now; another's when it is first ridden (one is made for each that is asked).
            if (craft.hostile || event._rrBoarded) battlerOf(craft); else gunOf(craft);
            Combat.lookGuns(craft);
            crafts.push(craft);
            const battler = craft.battler;
            if (!craft.hostile) continue;
            hostiles++;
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
        P.mode = FIGHT; P.t = 0; P.age = 0; P.orbit = 0;
    }

    /** Where the player's craft will be when a bolt from (mx, my, mz) reaches it, into LEAD. */
    function lead(craft, mx, my, mz, svx, svy, svz) {
        const speed = craft.gun.speed;
        let lx = TGT.x, ly = TGT.y, lz = TGT.z;
        const dist = Math.hypot(lx - mx, ly - my, lz - mz);
        let t = dist / speed;
        for (let i = 0; i < 2; i++) {
            lx = TGT.x + (TGT.vx - svx) * t; ly = TGT.y + (TGT.vy - svy) * t; lz = TGT.z + (TGT.vz - svz) * t;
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
        spark(px, py, pz, 0.5 + craft.size * 0.02, 3, side);
        shotSound(craft, gun, px, py, pz, side);
    }

    function shotSound(craft, gun, x, y, z, side) {
        const audio = typeof root.AudioManager !== "undefined" ? root.AudioManager : null;
        if (!audio || typeof audio.playSe !== "function") return;
        let volume = Combat.SOUND.volume;
        if (side !== PLAYER && TGT.on) {
            const far = Math.hypot(x - TGT.x, y - TGT.y, z - TGT.z) / gun.range;
            volume *= far >= 1 ? 0 : 1 - far;
            if (volume < 4) return;
        }
        SE.name = gun.sound; SE.volume = Math.round(volume); SE.pitch = Combat.SOUND.pitch - 10 + Math.floor(Math.random() * 21); SE.pan = 0;
        audio.playSe(SE);
    }

    /** Whether the player holds the guns' trigger: the left button with the mouse taken by the view, or a pad's right trigger. */
    Combat.firing = function firing() {
        const input = root.Input, pad = input && input.padAnalog;
        if (pad && pad.rt > 0.5) return true;
        if (!Combat.mouse.down && !(root.TouchInput && typeof root.TouchInput.isPressed === "function" && root.TouchInput.isPressed())) return false;
        const doc = typeof document !== "undefined" ? document : null, canvas = root.Graphics ? root.Graphics._canvas : null;
        if (doc && canvas && doc.pointerLockElement === canvas) return true;
        // Where the view could not take the mouse, a held button fires all the same.
        const R = world(), look = R && R.Camera && R.Camera.look;
        return !!(look && look.refused);
    };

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
     * After the ride's own tick: the guns of the ridden craft, or, its HP gone, no power: the throttle shut, no
     * climbing, and down it comes where it is.
     */
    function afterDrive(sceneActive, altBefore) {
        const p = root.$gamePlayer, map = root.$gameMap, d = p ? p._rrDrive : null;
        if (!d || !map || !(d.fly > 0) || p._vehicleType !== "reactor") return;
        const event = typeof V.ridden === "function" ? V.ridden() : null;
        if (!event) return;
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
    function underCursor(craft, aim) {
        const range = craft.gun && craft.gun.range > 0 ? craft.gun.range : Combat.RANGE;
        let best = Infinity, hit = null;
        for (let j = 0; j < crafts.length; j++) {
            const c = crafts[j], e = c.event;
            if (c === craft || e._erased || e._pageIndex < 0 || (e._rrPilot && e._rrPilot.mode === GONE)) continue;
            const alt = finite(e._reactorAlt) ? e._reactorAlt : c.restY;
            const cx = e._realX + 0.5 - aim.ox, cy = alt + liftOf(c) - aim.oy, cz = e._realY + 0.5 - aim.oz;
            const t = cx * aim.dx + cy * aim.dy + cz * aim.dz;
            if (!(t > 0) || t >= best || t > range * 1.5) continue;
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
        if (e._rrBoarded) { P.mode = ASLEEP; return; }
        if (P.mode === WRECK) { wreckTick(craft); return; }
        const on = TGT.on && !calm;
        if (P.mode === ASLEEP) {
            if (!on) return;
            // One the battle in the air has as a unit takes off wherever it is; another, when the player comes near.
            if (!craft.unit) {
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
        if (on && !craft.unit && P.age % 60 === 0) {
            const gx = P.x - TGT.x, gy = P.alt + craft.lift - TGT.y, gz = P.z - TGT.z;
            if (gx * gx + gy * gy + gz * gz > craft.wake * craft.wake) P.held = false;
            else if (!P.held) engage(craft);
        }
        Combat.last.awake++;
        coolDown(craft);
        // (One held neither chases nor fires: it circles where it woke, as with nobody to fight.)
        if (!TGT.on || P.held) P.mode = PATROL;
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
                if (AI.avoid > 0 && TGT.craft) {
                    const qx = TGT.x - mx, qy = TGT.y - my, qz = TGT.z - mz;
                    const wx = TGT.vx - P.fx * P.vel, wy = TGT.vy - P.fy * P.vel, wz = TGT.vz - P.fz * P.vel, w2 = wx * wx + wy * wy + wz * wz;
                    const soonest = w2 > 1 ? -(qx * wx + qy * wy + qz * wz) / w2 : -1;
                    if (soonest > 0 && soonest < AI.avoid) {
                        const miss = Math.hypot(qx + wx * soonest, qy + wy * soonest, qz + wz * soonest);
                        ram = miss < (craft.radius + TGT.craft.radius) * Combat.COLLIDE_SHARE * 1.5;
                    }
                }
                if (ram || (P.t <= 0 && ((dist < craft.near && ahead > 0.8) || dist < craft.near * 0.5))) {
                    // Too close: away to one side and up, for a while, then round again.
                    const side = Math.random() < 0.5 ? -1 : 1, n = dist > 1e-6 ? dist : 1;
                    const rx = P.fy * P.uz - P.fz * P.uy, ry = P.fz * P.ux - P.fx * P.uz, rz = P.fx * P.uy - P.fy * P.ux;
                    // (Up while it is not well over the player, else level and a little down.)
                    P.bx = -dx / n * 0.3 + rx * side + P.fx * 0.6; P.by = (P.alt < TGT.y + 10 ? 0.35 : -0.15) + ry * side * 0.2; P.bz = -dz / n * 0.3 + rz * side + P.fz * 0.6;
                    const bn = Math.hypot(P.bx, P.by, P.bz) || 1;
                    P.bx /= bn; P.by /= bn; P.bz /= bn;
                    P.mode = BREAK; P.t = AI.breakTicks;
                } else {
                    const chase = TGT.speed + 4, off = (dx * P.fx + dy * P.fy + dz * P.fz) / (Math.hypot(dx, dy, dz) || 1);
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
        const R = world(), data = root.$dataMap, look = P.vel * 1.2, space = groundless(data);
        // (In space or a sky with no ground: no ground to keep clear of and no ceiling.)
        const here = space ? -Infinity : R && R.groundHeightAt ? R.groundHeightAt(data, mx, mz, P.alt) : 0;
        const ahead = space ? -Infinity : R && R.groundHeightAt ? R.groundHeightAt(data, mx + P.fx * look, mz + P.fz * look, P.alt) : 0;
        const floor = (here > ahead ? here : ahead) + AI.clear, soon = P.alt + P.fy * P.vel * 1.5;
        // Pulled up before the ground is near: on where a dive would take it in a second and a half, and hard when it is low already.
        if (P.alt < floor || soon < floor) { const up = P.alt < floor - 4 ? 0.85 : soon < floor - 6 ? 0.7 : 0.45; if (dy < up) dy = up; }
        if (!space && P.alt > here + craft.ceiling - 4 && dy > -0.1) dy = -0.1;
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
        steer(P, dx, dy, dz, craft.turn);
        // Its speed: toward what it wants, never so slow it would hang.
        const accel = top / craft.toTop * DT, gap = want - P.vel;
        P.vel += gap > accel ? accel : gap < -accel ? -accel : gap;
        if (P.vel < top * 0.3) P.vel = top * 0.3;
        P.x += P.fx * P.vel * DT; P.z += P.fz * P.vel * DT; P.alt += P.fy * P.vel * DT;
        if (P.x < 0.5) P.x = 0.5; else if (P.x > width - 0.5) P.x = width - 0.5;
        if (P.z < 0.5) P.z = 0.5; else if (P.z > height - 0.5) P.z = height - 0.5;
        const ground = space ? P.alt : R && R.groundHeightAt ? R.groundHeightAt(data, P.x, P.z, P.alt) : 0;
        if (P.alt < ground) P.alt = ground;
        if (!space && P.alt > ground + craft.ceiling) P.alt = ground + craft.ceiling;
        P.g = ground;
        writeCraft(craft);
        // The guns: the player inside the cone and in range, in bursts; the guns themselves turn to the lead point.
        if (P.mode !== FIGHT || !on || P.age <= AI.react || !craft.gun.on || dist > craft.gun.range * 0.9) return;
        if ((P.age % (AI.burst + AI.pause)) >= AI.burst) return;
        const lx = TGT.x - P.x, ly = TGT.y - (P.alt + craft.lift), lz = TGT.z - P.z, ln = Math.hypot(lx, ly, lz);
        if (!(ln > 1e-6) || (lx * P.fx + ly * P.fy + lz * P.fz) / ln < Math.cos(Combat.CONE * DEG)) return;
        fromPilot(craft, P);
        aimAt(SH, true, LEAD.x, LEAD.y, LEAD.z, Combat.GIMBAL * DEG);
        fireReady(craft, SH, HOSTILE, AI.spread);
    }

    /** A shot-down craft: it falls, tumbling, until it meets the ground. */
    function wreckTick(craft) {
        const e = craft.event, P = e._rrPilot, R = world(), data = root.$dataMap, map = root.$gameMap;
        P.t++;
        // (In space it drifts away tumbling; in a sky with no ground it falls; with nothing to meet, both are gone in time.)
        const space = groundless(data);
        if (!inSpace(data)) P.vy -= Combat.FALL * DT;
        P.vel *= 0.99;
        rotate(P, P.fx, P.fy, P.fz, 200 * DEG * DT);
        square(P);
        P.x += P.fx * P.vel * DT; P.z += P.fz * P.vel * DT; P.alt += (P.fy * P.vel + P.vy) * DT;
        if (P.x < 0.5) P.x = 0.5; else if (P.x > map.width() - 0.5) P.x = map.width() - 0.5;
        if (P.z < 0.5) P.z = 0.5; else if (P.z > map.height() - 0.5) P.z = map.height() - 0.5;
        const ground = space ? -Infinity : R && R.groundHeightAt ? R.groundHeightAt(data, P.x, P.z, P.alt) : 0;
        P.g = space ? P.alt : ground;
        if (P.alt <= ground || P.t > Combat.WRECK_MOST) { if (P.alt < ground) P.alt = ground; writeCraft(craft); crash(craft); return; }
        writeCraft(craft);
        if (P.t % 6 === 0) spark(P.x, P.alt + craft.lift, P.z, craft.size * 0.08, 10, HOSTILE);
    }

    //-------------------------------------------------------------------------
    // Craft meeting in the air.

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
            if (craft.side !== HOSTILE || !P || P.mode === ASLEEP || P.mode >= WRECK) return false;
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
            d.v *= keep;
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
    function collide() {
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
                if (closing < Combat.COLLIDE_MIN) continue;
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
            rotate(LOSS, LOSS.fx, LOSS.fy, LOSS.fz, 260 * DEG * DT);
            rotate(LOSS, LOSS.fy * LOSS.uz - LOSS.fz * LOSS.uy, LOSS.fz * LOSS.ux - LOSS.fx * LOSS.uz, LOSS.fx * LOSS.uy - LOSS.fy * LOSS.ux, -50 * DEG * DT);
            square(LOSS);
            const att = attitudeOf(LOSS);
            e._rrYaw = att.yaw; e._rrPitch = att.pitch; e._rrLean = att.roll;
            e._rrPose = ((e._rrPose | 0) + 1) % 1000000000;
            if (LOSS.t % 5 === 0) spark(e._realX + 0.5, d.alt + liftOf(LOSS.craft), e._realY + 0.5, LOSS.craft.size * 0.1, 10, HOSTILE);
        }
        if (LOSS.t === Combat.LOSS.boom) lossBoom();
        // Mended (a battle lost that can be lost gets its fallen up), or off it: the wreck is over.
        const battler = LOSS.craft ? LOSS.craft.battler : null;
        if ((battler && battler.isAlive()) || !d || p._vehicleType !== "reactor") { lossOver(); return; }
        // No battle here to decide what follows (flown into a rock, rammed): the party went with its craft, and the
        // game is over as when the party falls on the map, once the blast has had its moment. (A battle lost ends
        // the game itself, or mends the craft where the map lets play go on; the map's Note has no say outside one.)
        if (LOSS.boomed && !LOSS.over && LOSS.t >= Combat.LOSS.over && !fightHere()) {
            LOSS.over = true;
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
        const D = root.$gamePlayer ? root.$gamePlayer._rrDrive : null;
        let count = 0;
        for (let i = 0; i < BOLTS; i++) {
            const b = bolts[i];
            if (!b.live) continue;
            const sx = b.vx * DT, sy = b.vy * DT, sz = b.vz * DT, step = b.speed * DT;
            let best = 2, struck = null;
            for (let j = 0; j < crafts.length; j++) {
                const c = crafts[j], e = c.event;
                if (c === b.from || c.side === b.side || e._erased || e._pageIndex < 0) continue;
                const P = e._rrPilot;
                if (P && P.mode === GONE) continue;
                const alt = finite(e._reactorAlt) ? e._reactorAlt : c.restY;
                // Its length: the pilot's nose, the ride's, else level along the way it faces.
                let ax = 0, ay = 0, az = -1;
                if (P && P.mode > ASLEEP) { ax = P.fx; ay = P.fy; az = P.fz; }
                else if (c.side === PLAYER && D && D.fly > 0) { ax = D.fx; ay = D.fy; az = D.fz; }
                else if (finite(e._rrYaw)) { ax = Math.sin(e._rrYaw); az = -Math.cos(e._rrYaw); }
                const t = meets(b.x, b.y, b.z, sx, sy, sz, e._realX + 0.5, alt + liftOf(c), e._realY + 0.5, ax, ay, az, c.half, c.radius);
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

    /** A spark, a muzzle flash or a puff of a wreck: one of the pool, `size` tiles across, gone in `frames` frames. */
    function spark(x, y, z, size, frames, side) {
        if (!fx) { const scene = mapScene(); if (scene) buildFx(scene); if (!fx) return; }
        const s = fx.sparks[fx.nextSpark];
        fx.nextSpark = (fx.nextSpark + 1) % SPARKS;
        if (s.life < 0) fxLive++;
        s.life = 0; s.frames = frames; s.size = size;
        s.mesh.material = side === PLAYER ? fx.sparkCool : fx.sparkWarm;
        s.mesh.position.set(x, y, z);
        s.mesh.scale.setScalar(size);
        s.mesh.visible = true;
    }

    /** A fireball: one of the pool, swelling to `size` tiles and fading. */
    function blast(x, y, z, size) {
        // (Made here when nothing has flown yet: a craft can blow up before a bolt is fired.)
        if (!fx) { const scene = mapScene(); if (scene) buildFx(scene); if (!fx) return; }
        const s = fx.blasts[fx.nextBlast];
        fx.nextBlast = (fx.nextBlast + 1) % BLASTS;
        if (s.life < 0) fxLive++;
        s.life = 0; s.size = size;
        s.mesh.position.set(x, y, z);
        s.mesh.scale.setScalar(size * 0.2);
        s.material.opacity = 1;
        s.mesh.visible = true;
    }

    /** What flies and flashes, placed for this frame. */
    function drawFx() {
        const R = world(), scene = mapScene();
        if (!scene) return;
        // Another scene, or the same one with its models' group made again (another map): the bodies are made there.
        if (fx && (fx.scene !== scene || fx.group !== scene.modelsGroup())) dropFx();
        if (!fx) { if (liveBolts <= 0 && fxLive <= 0) return; buildFx(scene); if (!fx) return; }
        const vp = R && R.viewport ? R.viewport() : null, camera = vp && vp.camera ? vp.camera() : null, eye = camera ? camera.position : null;
        for (let i = 0; i < BOLTS; i++) {
            const b = bolts[i], pair = fx.bolts[i];
            if (!b.live) { if (pair.core.visible) { pair.core.visible = false; pair.glow.visible = false; } continue; }
            const ux = b.vx / b.speed, uy = b.vy / b.speed, uz = b.vz / b.speed;
            const length = b.run + 0.5 < BOLT_LENGTH ? b.run + 0.5 : BOLT_LENGTH;
            const cx = b.x - ux * length / 2, cy = b.y - uy * length / 2, cz = b.z - uz * length / 2;
            const far = eye ? Math.hypot(cx - eye.x, cy - eye.y, cz - eye.z) : 0;
            // Never thinner on the picture than about a pixel and a half: a far bolt is drawn wider.
            const w = far * 0.003 > BOLT_WIDTH ? far * 0.003 : BOLT_WIDTH;
            fx.v.set(ux, uy, uz);
            pair.core.quaternion.setFromUnitVectors(fx.z, fx.v);
            pair.glow.quaternion.copy(pair.core.quaternion);
            pair.core.position.set(cx, cy, cz); pair.glow.position.set(cx, cy, cz);
            pair.core.scale.set(w, w, length); pair.glow.scale.set(w * GLOW, w * GLOW, length * 1.08);
            const hostile = b.side !== PLAYER;
            pair.core.material = hostile ? fx.coreWarm : fx.coreCool;
            pair.glow.material = hostile ? fx.glowWarm : fx.glowCool;
            pair.core.visible = true; pair.glow.visible = true;
        }
        if (fxLive <= 0) return;
        let live = 0;
        for (let i = 0; i < SPARKS; i++) {
            const s = fx.sparks[i];
            if (s.life < 0) continue;
            if (++s.life > s.frames) { s.life = -1; s.mesh.visible = false; continue; }
            s.mesh.scale.setScalar(s.size * (1 - s.life / (s.frames + 1)));
            live++;
        }
        for (let i = 0; i < BLASTS; i++) {
            const s = fx.blasts[i];
            if (s.life < 0) continue;
            const t = ++s.life / 36;
            if (t >= 1) { s.life = -1; s.mesh.visible = false; continue; }
            s.mesh.scale.setScalar(s.size * (0.2 + 0.8 * Math.sqrt(t)));
            s.material.opacity = 1 - t * t;
            live++;
        }
        fxLive = live;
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
        // (The Flight HUD of Database › User Interfaces shows the hull itself: reactor_ui.js.)
        const ui = root.ReactorUI, flightHud = !!ui && typeof ui.flightHudShown === "function" && ui.flightHudShown();
        const show = !flightHud && !!own && !!own.battler && !busy && (Combat.last.awake > 0 || !!airFight()) && !!scene && !!scene._spriteset && !!scene._spriteset._reactor3d;
        if (!show) { if (hud && hudShown) { hud.layer.visible = false; hudShown = false; } return; }
        if (!hud) { buildHud(scene); if (!hud) return; }
        if (!hudShown) { hud.layer.visible = true; hudShown = true; }
        const R = world(), vp = R && R.viewport ? R.viewport() : null, camera = vp && vp.camera ? vp.camera() : null;
        const width = root.Graphics ? root.Graphics.width : 816, height = root.Graphics ? root.Graphics.height : 624;
        let used = 0;
        for (let i = 0; i < crafts.length && used < MARKS; i++) {
            const c = crafts[i], P = c.event._rrPilot;
            if (c.side !== HOSTILE || !P || P.mode === ASLEEP || P.mode >= WRECK || !camera || !R.projectToScreen) continue;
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
        gather(map);
        // The props' rocks as they come in; a map with rocks is looked at while the player rides there.
        if (ROCKS.pending.length && --ROCKS.wait <= 0) rocksLook();
        const rider = root.$gamePlayer, rocky = ROCKS.n > 0 && !!rider && !!rider._rrFree && rider._vehicleType === "reactor";
        if (hostiles === 0 && liveBolts <= 0 && fxLive <= 0 && !hudShown && !LOSS.on && !rocky) return;
        // (A battle on the ground here holds the craft; one in the air is this file's to fly.)
        if (fightHere() && !airFight()) return;
        frame++;
        const p = root.$gamePlayer;
        const ride = p && p._rrFree && p._vehicleType === "reactor" && typeof V.ridden === "function" ? V.ridden() : null;
        for (let i = 0; i < crafts.length; i++) { const c = crafts[i]; c.side = c.event === ride ? PLAYER : c.hostile ? HOSTILE : NEUTRAL; }
        const message = root.$gameMessage;
        const calm = !sceneActive || (typeof map.isEventRunning === "function" && map.isEventRunning()) || (!!message && message.isBusy());
        noteTarget(ride);
        // A battle in the air: the map's craft matched to its units, and each aircraft unit's height kept.
        const air = airFight();
        if (air && (air._serial !== LINK.serial || air._units.length !== LINK.count || air._mapId !== LINK.map)) linkUnits(air);
        if (air) {
            for (let i = 0; i < crafts.length; i++) { const c = crafts[i], u = c.unit; if (u) u.z = finite(c.event._reactorAlt) ? c.event._reactorAlt : c.restY; }
            const lead = LINK.leader, d = p ? p._rrDrive : null;
            if (lead && d && finite(d.alt)) lead.z = d.alt;
        }
        Combat.last.awake = 0;
        for (let i = 0; i < crafts.length; i++) if (crafts[i].side === HOSTILE) pilotTick(crafts[i], calm);
        collide();
        collideRocks();
        stepBolts();
        if (LOSS.on) lossTick();
        // A model's own muzzles, once it is drawn: asked once a second until each type's are known.
        // (Its muzzles are its type's, read on an earlier map too: the weapons are put on each model of it that has none.)
        if (frame % 60 === 0) for (let i = 0; i < crafts.length; i++) { if (!crafts[i].guns.model) Combat.lookGuns(crafts[i]); else Combat.remount(crafts[i]); }
        drawFx();
        drawHud(ride);
    };

    // (The end of the tick's path.)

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
        if (!shooter || craft.side === NEUTRAL || shooter.side === NEUTRAL || craft.side === bolt.side) return;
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
            if (subject && target) { landFight(fight, subject, target, bolt.share, craft, shooter); if (alive && !standing(craft)) Combat.feedback.kills++; return; }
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
    }

    /** Whether a craft still has HP: its pilot's unit's in a battle in the air, else its own battler's. */
    function standing(craft) {
        const fight = airFight(), unit = fight ? unitFor(fight, craft) : null, battler = unit ? fight.battler(unit) : craft.battler;
        return !!battler && !battler.isDead();
    }

    /** A craft's HP is gone: an enemy blows up and falls; the player's own blows up and is gone (`beginLoss`). */
    function destroy(craft) {
        if (craft.side === PLAYER) { beginLoss(craft); return; }
        Combat.last.destroyed++;
        const e = craft.event, alt = finite(e._reactorAlt) ? e._reactorAlt : craft.restY;
        explode(craft, e._realX + 0.5, alt + liftOf(craft), e._realY + 0.5, 0.8);
        emit("vehicleDestroyed", craft, 0);
        const P = e._rrPilot;
        if (!craft.hostile || !P || craft.side === PLAYER) return;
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
        LOSS.boomed = false;
    }

    /** The second, larger blast: the wreck is gone from sight, and its rider with it. */
    function lossBoom() {
        const craft = LOSS.craft, e = LOSS.event, p = root.$gamePlayer, d = p ? p._rrDrive : null;
        const alt = d && finite(d.alt) ? d.alt : finite(e._reactorAlt) ? e._reactorAlt : craft.restY;
        explode(craft, e._realX + 0.5, alt + liftOf(craft), e._realY + 0.5, 1.6);
        e._transparent = true;
        // In a battle in the air the party's craft gone is the battle lost: its end follows the blast.
        const fight = airFight();
        if (fight && !fight._ending && root.ReactorFight) fight.end(root.ReactorFight.LOSE);
        LOSS.boomed = true; LOSS.rider = !!(p && p._transparent);
        if (p && p._vehicleType === "reactor") p._transparent = true;
    }

    /** A wreck met the ground: the last blast, and it is gone (until the map is entered again, as an erased event). */
    function crash(craft) {
        const e = craft.event, P = e._rrPilot;
        explode(craft, P.x, P.alt + craft.lift * 0.5, P.z, 1);
        P.mode = GONE;
        if (typeof e.erase === "function") e.erase();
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
    function buildFx(scene) {
        const T = typeof THREE !== "undefined" ? THREE : null;
        if (!T || !scene) return;
        if (!parts.made) {
            const glow = color => { const m = new T.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, blending: T.AdditiveBlending, depthWrite: false, fog: false }); m.toneMapped = false; return m; };
            const solid = color => { const m = new T.MeshBasicMaterial({ color, transparent: true, opacity: 1, blending: T.AdditiveBlending, depthWrite: false, fog: false }); m.toneMapped = false; return m; };
            parts.box = new T.BoxGeometry(1, 1, 1);
            parts.ball = new T.IcosahedronGeometry(1, 1);
            // (A fireball is seen large: round, where a spark's few faces never show.)
            parts.round = new T.IcosahedronGeometry(1, 3);
            parts.coreCool = solid("#e8fbff"); parts.glowCool = glow("#36c4ff");
            parts.coreWarm = solid("#fff1df"); parts.glowWarm = glow("#ff5a36");
            parts.sparkCool = solid("#c4f2ff"); parts.sparkWarm = solid("#ffcf7a");
            parts.made = true;
        }
        const group = scene.modelsGroup();
        const made = { scene, group, bolts: [], sparks: [], blasts: [], nextSpark: 0, nextBlast: 0, v: new T.Vector3(), z: new T.Vector3(0, 0, 1),
            coreCool: parts.coreCool, glowCool: parts.glowCool, coreWarm: parts.coreWarm, glowWarm: parts.glowWarm, sparkCool: parts.sparkCool, sparkWarm: parts.sparkWarm };
        const mesh = (geometry, material) => {
            const m = new T.Mesh(geometry, material);
            m.visible = false; m.castShadow = false; m.receiveShadow = false; m.frustumCulled = false; m.renderOrder = 5;
            group.add(m);
            return m;
        };
        for (let i = 0; i < BOLTS; i++) made.bolts.push({ core: mesh(parts.box, parts.coreCool), glow: mesh(parts.box, parts.glowCool) });
        for (let i = 0; i < SPARKS; i++) made.sparks.push({ mesh: mesh(parts.ball, parts.sparkWarm), life: -1, frames: 1, size: 1 });
        for (let i = 0; i < BLASTS; i++) {
            const material = new T.MeshBasicMaterial({ color: "#ff9a3c", transparent: true, opacity: 1, blending: T.AdditiveBlending, depthWrite: false, fog: false });
            material.toneMapped = false;
            made.blasts.push({ mesh: mesh(parts.round, material), material, life: -1, size: 1 });
        }
        fx = made; fxLive = 0;
    }

    /** The bodies of a scene left behind: taken out of it (the scene itself may come back). */
    function dropFx() {
        const old = fx;
        fx = null; fxLive = 0;
        if (!old) return;
        const take = mesh => { if (mesh.parent) mesh.parent.remove(mesh); };
        for (const pair of old.bolts) { take(pair.core); take(pair.glow); }
        for (const s of old.sparks) take(s.mesh);
        for (const s of old.blasts) { take(s.mesh); s.material.dispose(); }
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
            if (craft && craft.hostile) { craft.unit = unit; bodyOnUnit(unit, craft); }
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
            if (S && typeof S.flash === "function") { try { S.flash(craft.event, [255, 240, 220, 170], 8); } catch (error) { /* no model to flash */ } }
            if (craft.side === PLAYER || shooter.side === PLAYER) playSound(Combat.HIT_SOUND);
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
            if (craft && craft.hostile) { destroy(craft); return; }
            return fell.apply(this, arguments);
        };
        // The battle's end waits for its wrecks to come down, as it waits for the fallen to fade: the victory follows the crash.
        const isFading = proto.isFading;
        proto.isFading = function() {
            if (this._air) for (const craft of crafts) { const P = craft.event._rrPilot; if (craft.hostile && P && P.mode === WRECK && !craft.event._erased) return true; }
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
            if (this.isHere()) for (const craft of crafts) { const P = craft.event._rrPilot; if (craft.hostile && craft.unit && P && P.mode !== WRECK && P.mode !== GONE) P.held = true; }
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
                if (!craft.unit || !P || P.mode === ASLEEP || P.mode >= WRECK || !fight.isAlive(craft.unit)) continue;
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
            const p = root.$gamePlayer, d = p ? p._rrDrive : null, before = d ? d.alt : NaN;
            driveTick.call(this, sceneActive);
            afterDrive(sceneActive, before);
        };
        V.Drive.tick.__rrCombat = true;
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
        document.addEventListener("pointerlockchange", () => {
            const canvas = root.Graphics ? root.Graphics._canvas : null;
            if (!canvas || document.pointerLockElement !== canvas) Combat.mouse.down = false;
        });
        if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("blur", () => { Combat.mouse.down = false; });
    }
})(typeof window !== "undefined" ? window : globalThis);
