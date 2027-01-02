const { source3D } = require('./helpers/runtime-3d-source.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const runtimeRoot = path.join(repoRoot, 'runtime');

const Reactor3D = require(path.join(runtimeRoot, 'reactor_3d.js'));
const mainSource = fs.readFileSync(path.join(runtimeRoot, 'reactor_main.js'), 'utf8');
const managersSource = fs.readFileSync(path.join(runtimeRoot, 'reactor_managers.js'), 'utf8');
const moduleSource = source3D();

test('a map is 2D unless it says otherwise', () => {
    // The whole backwards-compatibility story rests on this default.
    assert.equal(Reactor3D.mapMode(null), Reactor3D.MODE_2D);
    assert.equal(Reactor3D.mapMode({}), Reactor3D.MODE_2D);
    assert.equal(Reactor3D.mapMode({ width: 20, height: 15, data: [], events: [] }),
        Reactor3D.MODE_2D);
    assert.equal(Reactor3D.isMap3D({ meta: {} }), false);
});

test('the map note opts a map in, and survives a round trip through RPG Maker', () => {
    // <3d> lives in the map's own note field, which RPG Maker preserves, so a
    // 3D map opened and re-saved by the original editor keeps its declaration.
    assert.equal(Reactor3D.mapMode({ meta: { '3d': true } }), Reactor3D.MODE_3D);
    assert.equal(Reactor3D.isMap3D({ meta: { '3d': true } }), true);
});

test('the note is the switch and the sidecar can only downgrade', () => {
    // The sidecar is the authored source; the note is a declaration that can
    // be left behind after 3D is switched back off.
    assert.equal(Reactor3D.mapMode({ meta: { '3d': true }, reactor3d: { mode: '2d' } }),
        Reactor3D.MODE_2D);
    assert.equal(Reactor3D.mapMode({ reactor3d: { mode: '3d' } }), Reactor3D.MODE_2D,
        'a sidecar left saying 3d cannot promote a map whose note no longer says <3d>');
    assert.equal(Reactor3D.mapMode({ note: 'x\n<3d>', reactor3d: { mode: '3d' } }), Reactor3D.MODE_3D, 'the note text counts when meta is absent (editor)');
    // An unrecognised mode is not a licence to guess.
    assert.equal(Reactor3D.mapMode({ reactor3d: { mode: 'isometric' } }), Reactor3D.MODE_2D);
});

test('elevation reads flat wherever data is absent', () => {
    // A 3D map with no elevation painted is a flat plane, not an error: that is
    // the state every existing 2D map is in the moment it is switched over.
    const bare = { width: 4, height: 4 };
    assert.equal(Reactor3D.elevationAt(bare, 0, 0), 0);
    assert.equal(Reactor3D.elevationAt(bare, 3, 3), 0);
    assert.equal(Reactor3D.elevationAt(null, 0, 0), 0);
    assert.equal(Reactor3D.elevationAt({ width: 2, height: 2, reactor3d: {} }, 1, 1), 0);
});

test('elevation is indexed row-major like the tile planes', () => {
    // Same layout as $dataMap.data, so the two can be walked together.
    const map = { width: 3, height: 2, reactor3d: { elevation: [0, 1, 2, 3, 4, 5] } };
    assert.equal(Reactor3D.elevationAt(map, 0, 0), 0);
    assert.equal(Reactor3D.elevationAt(map, 2, 0), 2);
    assert.equal(Reactor3D.elevationAt(map, 0, 1), 3);
    assert.equal(Reactor3D.elevationAt(map, 2, 1), 5);
});

test('out-of-range and malformed elevation cannot throw', () => {
    const map = { width: 2, height: 2, reactor3d: { elevation: [0, 'x', null, undefined] } };
    assert.equal(Reactor3D.elevationAt(map, -1, 0), 0);
    assert.equal(Reactor3D.elevationAt(map, 0, -1), 0);
    assert.equal(Reactor3D.elevationAt(map, 5, 5), 0);
    assert.equal(Reactor3D.elevationAt(map, 1, 0), 0, 'a non-number reads as flat');
    assert.equal(Reactor3D.elevationAt(map, 0, 1), 0);
    assert.equal(Reactor3D.elevationAt({ width: 2, height: 2, reactor3d: { elevation: 'nope' } }, 0, 0), 0);
});

test('a fresh sidecar covers the whole grid', () => {
    const sidecar = Reactor3D.createSidecar(20, 15);
    assert.equal(sidecar.elevation.length, 20 * 15);
    assert.ok(sidecar.elevation.every(value => value === 0));
    assert.equal(sidecar.mode, Reactor3D.MODE_3D);
    assert.equal(sidecar.version, 1);
    assert.ok(sidecar.camera && Number.isFinite(sidecar.camera.pitch));
});

test('three.js is not in the boot manifest', () => {
    // It is ~2 MB. A project with no 3D maps must never download or parse it,
    // so it loads on demand rather than at startup.
    // Match the URL, not the word: the manifest comment explains why three.js
    // is absent, and would otherwise trip this.
    assert.doesNotMatch(mainSource, /"js\/libs\/three\.js"/,
        'three.js must not be a startup script');
    assert.match(mainSource, /"js\/reactor_3d\.js"/,
        'but the small namespace module is, so map mode can be read at boot');
    assert.match(moduleSource, /Reactor3D\.ensureLoaded = function/);
});

test('the namespace module loads before the managers that use it', () => {
    // DataManager.loadMapSidecar reads Reactor3D.SIDECAR_SUFFIX.
    const three = mainSource.indexOf('"js/reactor_3d.js"');
    const managers = mainSource.indexOf('"js/reactor_managers.js"');
    assert.ok(three >= 0 && managers > three);
});

test('every map asks for its sidecar; nothing is gated on a note', () => {
    // Placing a light (or a prop, or an event model) is the whole opt-in —
    // automatic, like the 3D checkbox replaced the <3d> note. On disk a
    // missing file is skipped for free; on the web it costs one 404 probe.
    const at = managersSource.indexOf('DataManager.loadMapSidecar = function');
    assert.ok(at >= 0);
    const body = managersSource.slice(at, managersSource.indexOf('\n};', at));
    assert.doesNotMatch(body, /mapData\.meta/, 'no note designation gates the fetch');
    assert.match(body, /if \(!fs\.existsSync\(path\.join\(base, url\)\)\) return;/, 'on disk: only when the file exists');
    assert.match(body, /typeof Reactor3D === "undefined"/,
        'and it degrades if the namespace is somehow absent');
});

test('a 3D map with no painted sidecar issues no doomed request', () => {
    // A <3d> map whose elevation was never painted has no sidecar file, and
    // the request for it logs a network error the page cannot suppress —
    // console noise on every entry to that map. Under NW.js the disk answers
    // first and the request is skipped entirely.
    const at = managersSource.indexOf('DataManager.loadMapSidecar = function');
    const body = managersSource.slice(at, managersSource.indexOf('\n};', at));
    assert.match(body, /Utils\.isNwjs\(\)/);
    assert.match(body, /fs\.existsSync\(path\.join\(base, url\)\)/);
    const check = body.indexOf('existsSync');
    const send = body.indexOf('xhr.send');
    assert.ok(check >= 0 && check < send, 'the disk check precedes the request');
});

test('a missing or broken sidecar does not block the map', () => {
    const at = managersSource.indexOf('DataManager.loadMapSidecar = function');
    const body = managersSource.slice(at, managersSource.indexOf('\n};', at));
    // A 404 clears the gate rather than stalling isMapLoaded forever.
    assert.match(body, /xhr\.onerror = \(\) => \{\s*\n\s*this\._mapSidecarPending = false;/);
    assert.match(body, /if \(xhr\.status < 400\)/);
    assert.match(body, /catch \(e\) \{[\s\S]*console\.error/, 'bad JSON is reported, not thrown');
});

test('the scene waits for the sidecar before choosing a renderer', () => {
    assert.match(managersSource,
        /return !!\$dataMap && !this\._mapSidecarPending;/);
    // And a new map load clears the gate up front, so a previous map's pending
    // flag cannot leak into this one.
    const at = managersSource.indexOf('DataManager.loadMapData = function');
    const body = managersSource.slice(at, managersSource.indexOf('\n};', at));
    assert.match(body, /this\._mapSidecarPending = false;/);
});

test('the 3D canvas sits under the game canvas and takes no input', () => {
    // PIXI keeps drawing every window, picture and plugin sprite on top; the
    // pattern matches the Effekseer overlay the runtime already ships.
    // The canvas path; on a shared context there is no second canvas at all.
    const at = moduleSource.indexOf('Reactor3D.Viewport.prototype._initializeCanvas');
    const body = moduleSource.slice(at, moduleSource.indexOf('\n};', at));
    assert.match(body, /style\.zIndex = 0;/);
    assert.match(body, /style\.pointerEvents = "none";/);

    // Placement is re-applied on every resize, not just at construction, so the
    // two canvases cannot drift apart when the window scales.
    const resizeAt = moduleSource.indexOf('Reactor3D.Viewport.prototype.resize');
    const resize = moduleSource.slice(resizeAt, moduleSource.indexOf('\n};', resizeAt));
    assert.match(resize, /Reactor3D\.centerCanvas\(this\._canvas\)/);
    const centreAt = moduleSource.indexOf('Reactor3D.centerCanvas = function');
    assert.match(moduleSource.slice(centreAt, moduleSource.indexOf('\n};', centreAt)), /Graphics\._centerElement/,
        'reusing the engine centring so the canvases cannot drift apart');
    assert.match(resize, /Graphics\.width/);
});

test('the vendored three.js is a classic script exposing window.THREE', () => {
    // The runtime injects plain <script> tags; three ships ESM and CJS only.
    const lib = path.join(runtimeRoot, 'libs', 'three.js');
    assert.ok(fs.existsSync(lib), 'the vendored build is committed');
    const head = fs.readFileSync(lib, 'utf8').slice(0, 1200);
    assert.match(head, /GENERATED FILE/);
    assert.match(head, /vendor-three\.js/, 'and says how to regenerate it');
    const tail = fs.readFileSync(lib, 'utf8').slice(-400);
    assert.match(tail, /root\.THREE = \{ \.\.\.THREE \};/);
});

test('the vendored build actually loads and exposes what the renderer needs', () => {
    const sandbox = { window: {} };
    sandbox.globalThis = sandbox;
    const vm = require('node:vm');
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(runtimeRoot, 'libs', 'three.js'), 'utf8'), sandbox);
    const THREE = sandbox.THREE;
    assert.ok(THREE, 'window.THREE is defined');
    for (const name of ['Scene', 'WebGLRenderer', 'PerspectiveCamera', 'InstancedMesh',
                        'BoxGeometry', 'MeshBasicMaterial', 'Texture', 'Sprite']) {
        assert.equal(typeof THREE[name], 'function', `THREE.${name} is present`);
    }
});

test('every runtime module has a boot or on-demand loader', () => {
    // reactor_3d_geometry.js was committed, synced to the Demo, and covered by
    // tests while never being loaded by a running game: the existing guards
    // check that manifest entries are committed and that the Demo matches
    // runtime/, but nothing checked the reverse direction.
    const manifest = new Set(
        (mainSource.match(/"js\/[^"]+\.js"/g) || [])
            .map(entry => entry.replace(/^"js\/|"$/g, ''))
    );
    const unwired = fs.readdirSync(runtimeRoot, { withFileTypes: true })
        .filter(entry => entry.isFile() && entry.name.endsWith('.js'))
        // reactor_main.js is the entry point itself: index.html loads it, and
        // it is what declares the manifest.
        .filter(entry => !['reactor_main.js', 'reactor_3d_motions.js'].includes(entry.name))
        .map(entry => entry.name)
        .filter(name => !manifest.has(name));

    assert.ok(!manifest.has('reactor_3d_motions.js'), '2D games do not eagerly parse the humanoid motion library');
    const models = fs.readFileSync(path.join(runtimeRoot, 'reactor_3d_models.js'), 'utf8');
    assert.match(models, /script\.src = "js\/reactor_3d_motions\.js"/, 'rigged models load the shared library on demand');
    assert.match(models, /library\.loadAsync\("js\/reactor_3d_motions\.bin"\)/, 'the loader reads the matching motion pack');
    assert.deepEqual(unwired, [],
        `these runtime modules are never loaded by the game:\n${unwired.join('\n')}`);
});

test('the geometry section depends on neither THREE nor the DOM', () => {
    // That independence is what lets the tile-addressing arithmetic be verified
    // in Node rather than by looking at a viewport. It lives in the same file as
    // the viewport now — runtime code is organised as a few large modules, not
    // one per function — so the boundary is held by this test rather than by a
    // file split.
    const at = moduleSource.indexOf('Reactor3D.Geometry = {};');
    assert.ok(at >= 0, 'the geometry section is present');
    // Bounded by the next section banner: the sections after it legitimately
    // use THREE, and slicing to end-of-file would sweep them in.
    const nextSection = moduleSource.indexOf('\n//----', at);
    assert.ok(nextSection > at, 'the geometry section is followed by another');
    const raw = moduleSource.slice(at, nextSection);
    // Comments explain the boundary, so they name the very things the code must
    // not touch; strip them before looking.
    const code = raw
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/.*$/gm, '$1');
    assert.doesNotMatch(code, /\bTHREE\b/, 'no three.js');
    assert.doesNotMatch(code, /\bdocument\b|\bwindow\b|\bcanvas\b/i, 'no DOM');
    // And it must keep returning plain typed arrays rather than THREE objects.
    assert.match(code, /Float32Array\.from/);
});

test('the 3D subsystem is the core and the extensions the core names', () => {
    // Projects carry their own copy of every runtime file, so a file per feature
    // turns each project's js/ into a directory nobody can scan. The convention
    // is a few large modules organised by concern: reactor_3d.js holds the
    // namespace, viewport, geometry, scene, room and camera, and each concern
    // that grows past it (the world builder, lighting, models) is one
    // reactor_3d_<concern>.js that the core lists in EXTENSIONS. A file on disk
    // the core does not list would boot in nothing.
    const roots = fs.readdirSync(runtimeRoot, { withFileTypes: true })
        .filter(entry => entry.isFile() && entry.name.endsWith('.js'))
        .map(entry => entry.name);
    const threeD = roots.filter(name => name.startsWith('reactor_3d') && name !== 'reactor_3d_motions.js');
    const listed = Reactor3D.EXTENSIONS.map(extension => extension.file);
    assert.deepEqual(threeD, ['reactor_3d.js', ...listed].sort(),
        'every reactor_3d_*.js file is named in Reactor3D.EXTENSIONS, and nothing else is');
    for (const extension of Reactor3D.EXTENSIONS) {
        assert.match(extension.file, /^reactor_3d_[a-z]+\.js$/);
        assert.ok(Reactor3D[extension.namespace], `${extension.file} sets Reactor3D.${extension.namespace} once loaded`);
    }
    // Speech/audio, quests and the shared JSON decoding boundary have their own modules.
    // 25 since 2026-09-21: reactor_screen_fx.js (screen texts, named sprites, particle effects) is its own concern.
    // 27 since 2026-09-26: reactor_controls.js (keys and buttons) and reactor_physics.js (jumping, gravity) are their own concerns.
    // 28 since 2026-09-26: reactor_rig_motions.js (the rig presets, shared byte for byte with the editor) is its own concern.
    // 35 since 2026-09-29: reactor_core.js and reactor_objects.js are split by class into parts (runtime-core-split.test.cjs).
    // 36 since 2026-10-02: reactor_3d_foliage.js (grass, flowers, ferns, reeds and bushes) is its own 3D extension.
    // 37 since 2026-10-02: reactor_3d_doors.js (doors that open, framed windows) is its own 3D extension.
    // 38 since 2026-10-02: reactor_fight.js (battles on the live map) is its own concern.
    // 39 since 2026-10-03: reactor_fight_stage.js (Action Sequences on the live map) is its own concern.
    // 42 since 2026-10-03: reactor_fight_tactical.js (the tactical driver), reactor_fight_camera.js (the cinematic camera)
    // and reactor_ui_fight.js (the tactical HUD's drawing, shared byte for byte with the editor) are their own concerns.
    // 43 since 2026-10-03: reactor_3d_surround.js (the land past a map's border) is its own 3D extension.
    // 44 since 2026-10-03: reactor_fight_action.js (the real-time driver of Action and First Person battles) is its own concern.
    // 45 since 2026-10-03: reactor_ui_action.js (the Action and First Person battle HUD's drawing, shared byte for byte with the editor) is its own concern.
    // 46 since 2026-10-04: reactor_ui_victory.js (the Victory interface's pages and drawing, shared byte for byte with the editor) is its own concern.
    // 47 since 2026-10-04: reactor_image_layers.js (map image layers: the pure rules shared with the editor, and their game hooks) is its own concern.
    // 48 since 2026-10-04: reactor_objects_followers.js (the party's followers: formations, orders and their commands) is a part of reactor_objects.js.
    // 50 since 2026-10-04: reactor_fight_look.js (what a battle unit stands as: the pure rule, shared byte for byte with the editor) is its own concern.
    // 50 since 2026-10-04: reactor_fight_classic.js (placed enemies on a Classic map open the battle screen) is its own concern.
    // 51 since 2026-10-04: reactor_speaker_face.js (the speaker's face in the message box: the rules shared with the editor, and their game hooks) is its own concern.
    // 53 since 2026-10-05: reactor_fight_flow.js (how a battle on the map begins by itself: the map's own start, the Test battle)
    // and reactor_fight_menu.js (the battle menu of the on-map modes) are their own concerns, out of the tactical driver.
    // 59 since 2026-10-05: vehicles are two 3D extensions the editor also loads (reactor_3d_vehicles.js: what is true of a vehicle
    // model, the handling step, the drawn attitude; reactor_3d_rider.js: the rider held to seat, grips and rests) and four game
    // files (reactor_vehicles.js: a vehicle in the world; _drive: free movement; _feel: the camera and the sound; _hints: the label and the strip).
    // 60 since 2026-10-11: reactor_vehicles_mount.js (fighting from a vehicle: a mounted unit of a Tactical battle, the
    // vehicle's commands on the battle screen, a rider seated in a Battle Room) is its own concern.
    // 61 since 2026-10-18: the humanoid motion library is shared with the Builder and loaded on demand.
    // 62 since 2026-10-25: reactor_hdr_overlay.js (opt-in HDR rendering of Effekseer effects) is its own concern.
    // 63 since 2026-10-25: reactor_features.js (which of Reactor's additions the project uses: Database › Reactor Features) is its own concern.
    // 67 since 2026-11-01: online worlds are their own concern (reactor_online.js: players and the connection; _ui: accounts, the shared
    // world and chat; _voice: speaking as a character), and reactor_character_creator.js serves single-player games too.
    // 71 since 2026-11-03: shared play is four more online files (reactor_online_party.js: parties; _battle: a battle others
    // join; _classic and _action: what the Classic and the real-time modes each need of it).
    // 70 since 2026-11-12: reactor_vehicles_hints.js, which held only an empty namespace, is gone.
    // 71 since 2026-11-21: reactor_steam.js, a game's own Steam app (achievements, stats), is its own concern.
    // 72 since 2026-11-25: reactor_text.js, RPG Reactor's own words in the game's language, is its own concern.
    // 73 since 2026-11-28: reactor_vehicles_combat.js (guns on a flying vehicle, and enemy craft that dogfight) is its own concern.
    // 74 since 2026-12-17: reactor_target_flash.js (how a flash changes its target's colors, shared byte for byte with the editor) is its own concern.
    // 75 since 2026-12-23: reactor_enemy_foresight.js (enemies that try out the next turns) is its own concern.
    // 76 since 2026-12-23: reactor_hit_animations.js (animations by the result of a hit) is its own concern.
    // 77 since 2026-12-23: reactor_hit_frames.js (the frames of an animation a hit lands on) is its own concern.
    // 78 since 2026-12-26: reactor_3d_webgpu.js (WebGPU NodeMaterial and renderer parity extension) is its own concern.
    // 79 since 2026-12-30: reactor_3d_particles.js (fireflies and smoke placed on a 3D map) is its own 3D extension.
    // 80 since 2027-01-01: reactor_battle_feed.js (the battle events told from outside the plugins) is its own concern.
    // 81 since 2027-01-01: reactor_damage_breakdown.js (how each hit came to its number, in a playtest) is its own concern.
    assert.ok(roots.length <= 81, `runtime js/ root has grown to ${roots.length} files`);
});

test('the game boots every extension straight after the core, before anything reads them', () => {
    const scripts = Array.from(mainSource.match(/"js\/[^"]+"/g), quoted => quoted.slice(4, -1));
    const core = scripts.indexOf('reactor_3d.js');
    assert.ok(core >= 0);
    Reactor3D.EXTENSIONS.forEach((extension, index) => {
        assert.equal(scripts[core + 1 + index], extension.file, `${extension.file} boots right after the core`);
    });
    assert.ok(scripts.indexOf('reactor_managers.js') > core + Reactor3D.EXTENSIONS.length);
    for (const file of ['build.js', 'build-worker.js', 'dist-editor-worker.js']) {
        const preflight = fs.readFileSync(path.join(repoRoot, 'editor', 'build-scripts', file), 'utf8');
        for (const extension of Reactor3D.EXTENSIONS) assert.ok(preflight.includes(`'${extension.file}'`), `${file} preflights ${extension.file}`);
    }
});

//-----------------------------------------------------------------------------
// Scene integration
//
// The switch is the part that must not disturb 2D projects, so these check the
// shape of the integration rather than what it renders.

const spritesSource = fs.readFileSync(path.join(runtimeRoot, 'reactor_sprites.js'), 'utf8');
const scenesSource = fs.readFileSync(path.join(runtimeRoot, 'reactor_scenes.js'), 'utf8');

test('the tilemap survives 3D mode; only its ground layers are hidden', () => {
    // Characters, the shadow, the destination marker and every plugin-authored
    // sprite parent to the Tilemap, and it is the effects container. Replacing
    // it would take all of that with it.
    const at = spritesSource.indexOf('Spriteset_Map.prototype.createReactor3D');
    assert.ok(at >= 0);
    const body = spritesSource.slice(at, spritesSource.indexOf('\n};', at));
    assert.match(body, /_lowerLayer\.visible = false/);
    assert.match(body, /_upperLayer\.visible = false/);
    // createTilemap must still build one unconditionally.
    const create = spritesSource.slice(
        spritesSource.indexOf('Spriteset_Map.prototype.createTilemap'),
        spritesSource.indexOf('Spriteset_Map.prototype.createReactor3D'));
    assert.match(create, /const tilemap = new Tilemap\(\);/);
    assert.doesNotMatch(create, /if \(.*Reactor3D.*\)\s*\{[\s\S]*new Tilemap/,
        'the tilemap is not built conditionally');
});

test('a 2D map takes none of the 3D path', () => {
    const at = spritesSource.indexOf('Spriteset_Map.prototype.createReactor3D');
    const body = spritesSource.slice(at, spritesSource.indexOf('\n};', at));
    assert.match(body, /if \(typeof Reactor3D === "undefined"\) return;/);
    assert.match(body, /if \(!Reactor3D\.shouldRender3D\(\$dataMap\)\) \{/,
        'the gate is still the first thing after the module check');
    assert.match(body, /this\._reactor3d = null;/, 'and leaves no state behind');

    // It returns before anything is acquired: a 2D map must not create a
    // viewport, a scene or a camera. The gate may explain itself on the way
    // out — see `renderBlocker` — but it must still leave.
    const gate = body.indexOf('shouldRender3D');
    assert.ok(gate < body.indexOf('acquireViewport'), 'and before the viewport');
    assert.ok(gate < body.indexOf('new Reactor3D.MapScene'), 'and before the scene');
});

test('the camera is aimed before the sprites that project through it', () => {
    // Otherwise characters read last frame's camera and trail the ground while
    // scrolling.
    const update = spritesSource.slice(
        spritesSource.indexOf('Spriteset_Map.prototype.update = function'),
        spritesSource.indexOf('Spriteset_Map.prototype.updateTileset'));
    const aim = update.indexOf('this.updateReactor3DCamera();');
    const tilemap = update.indexOf('this.updateTilemap();');
    const base = update.indexOf('Spriteset_Base.prototype.update.call(this);');
    const render = update.indexOf('this.updateReactor3D();');
    assert.ok(aim >= 0 && aim < tilemap, 'aimed before the tilemap receives the camera');
    assert.ok(aim < base, 'and before character sprites project through it');
    assert.ok(render > base, 'the 3D world renders after child updates');
});

test('runtime 3D advances A1 UVs from the tilemap animation clock', () => {
    const at = spritesSource.indexOf('Spriteset_Map.prototype.updateReactor3D = function');
    const body = spritesSource.slice(at, spritesSource.indexOf('\n};', at));
    const animate = body.indexOf('state.scene.setAnimationFrame(frame);');
    const render = body.indexOf('this.drawReactor3D(state)');
    assert.match(body, /this\._tilemap\.animationFrame/);
    assert.ok(animate >= 0 && animate < render,
        'animated UVs move before either runtime render pass is captured');
});

test('the combined 3D preview draws starred colour after ordinary colour', () => {
    assert.match(moduleSource,
        /mesh\.renderOrder = \(group\.above \? 10 : 0\) \+ \(group\.layer \|\| 0\);/,
        'transparent sheet centroids cannot invert tilemap passes or authored map layers');
    assert.doesNotMatch(moduleSource, /_supportMeshes/,
        'starred alpha is not duplicated into a runtime-only lower colour pass');
});

test('character sprites fall back to the stock position in 2D', () => {
    const at = spritesSource.indexOf('Sprite_Character.prototype.updateReactor3DPosition');
    assert.ok(at >= 0);
    const body = spritesSource.slice(at, spritesSource.indexOf('\n};', at));
    assert.match(body, /if \(typeof Reactor3D === "undefined"\) return false;/);
    assert.match(body, /if \(!camera \|\| !Reactor3D\.shouldRender3D\(\$dataMap\)\) return false;/);
    // And the stock path runs whenever that returns false.
    const position = spritesSource.slice(
        spritesSource.indexOf('Sprite_Character.prototype.updatePosition = function'),
        at);
    assert.match(position, /if \(this\.updateReactor3DPosition\(\)\) return;/);
    assert.match(position, /this\.x = this\._character\.screenX\(\);/);
});

test('the map waits for three.js before building its spriteset', () => {
    assert.match(scenesSource, /Reactor3D\.beginPrepare\(\$dataMap\)/);
    assert.match(scenesSource, /if \(typeof Reactor3D !== "undefined" && !Reactor3D\.isPrepared\(\)\) return false;/);
});

test('a 3D map releases its GPU allocations on the way out', () => {
    // Geometry, materials and textures are not reclaimed by the collector, so
    // leaving them behind leaks a map's worth on every transfer.
    // The spriteset gives its world back through releaseReactor3D, which a map change also calls
    // before the next map loads.
    const at = spritesSource.indexOf('Spriteset_Map.prototype.destroy = function');
    assert.match(spritesSource.slice(at, spritesSource.indexOf('\n};', at)), /this\.releaseReactor3D\(true\);/, 'with the spriteset the world goes at once, a border crossing or not');
    const release = spritesSource.indexOf('Spriteset_Map.prototype.releaseReactor3D = function');
    const body = spritesSource.slice(release, spritesSource.indexOf('\n};', release));
    assert.match(body, /this\._reactor3d\.scene\.destroy\(\)/);
    assert.match(body, /this\._reactor3d = null;/);

    const clear = moduleSource.slice(
        moduleSource.indexOf('Reactor3D.MapScene.prototype.clear'),
        moduleSource.indexOf('Reactor3D.MapScene.prototype.destroy'));
    assert.match(clear, /geometry\.dispose\(\)/);
    assert.match(clear, /material\.dispose\(\)/);
    assert.match(clear, /texture\.dispose\(\)/);
});

test('tile textures stay crisp when enlarged and preserve alpha when reduced', () => {
    const at = moduleSource.indexOf('Reactor3D.MapScene.prototype.textureFor');
    const body = moduleSource.slice(at, moduleSource.indexOf('\n};', at));
    assert.match(body, /magFilter = THREE\.NearestFilter/);
    assert.match(body, /minFilter = THREE\.LinearFilter/);
    assert.match(body, /generateMipmaps = false/);
});

test('the sheet size comes from the bitmap, not an assumed 768', () => {
    // A project can ship a sheet of any size; assuming one stretches its UVs.
    const at = moduleSource.indexOf('Reactor3D.MapScene.prototype.build');
    const body = moduleSource.slice(at, moduleSource.indexOf('\n};', at));
    assert.match(body, /\(bitmap && bitmap\.width\) \|\| 768/);
    assert.match(body, /\(bitmap && bitmap\.height\) \|\| 768/);
});
