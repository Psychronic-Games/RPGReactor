/**
 * XpImporter - imports an RPG Maker XP game into a new RPG Reactor project.
 * Node only; LegacyImporter routes an XP folder here.
 *
 * The game may be a project folder (Data/*.rxdata) or a released game
 * (Game.rgssad); both read through RgssImporter's source.
 *
 * XP differs from MZ more than Ace does, and every difference lands in
 * something the author can see and edit: tilesets are re-cut into MZ sheets
 * (XpConvert), the database is re-expressed in MZ's eight parameters
 * (XpDatabase), XP's fog, transitions, event opacity and battle arithmetic
 * are the RR_XpCompat plugin, configured in the Plugin Manager, and its
 * settings read from map notes and event comments the importer writes.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const M = require('./RubyMarshal.js');
const C = require('./RgssConvert.js');
const { phrase, logger, reporter } = require('./Phrases.js');
const X = require('./XpConvert.js');
const D = require('./XpDatabase.js');
const R = require('./RgssImporter.js');

/** The script sections every XP project starts with. */
const STOCK_SCRIPTS = new Set(['Game_Temp', 'Game_System', 'Game_Switches', 'Game_Variables', 'Game_SelfSwitches', 'Game_Screen', 'Game_Picture', 'Game_Battler 1', 'Game_Battler 2', 'Game_Battler 3', 'Game_BattleAction', 'Game_Actor', 'Game_Enemy', 'Game_Actors', 'Game_Party', 'Game_Troop', 'Game_Map', 'Game_CommonEvent', 'Game_Character 1', 'Game_Character 2', 'Game_Character 3', 'Game_Event', 'Game_Player', 'Sprite_Character', 'Sprite_Battler', 'Sprite_Picture', 'Sprite_Timer', 'Spriteset_Map', 'Spriteset_Battle', 'Arrow_Base', 'Arrow_Enemy', 'Arrow_Actor', 'Interpreter 1', 'Interpreter 2', 'Interpreter 3', 'Interpreter 4', 'Interpreter 5', 'Interpreter 6', 'Interpreter 7', 'Window_Base', 'Window_Selectable', 'Window_Command', 'Window_Help', 'Window_Gold', 'Window_PlayTime', 'Window_Steps', 'Window_MenuStatus', 'Window_Item', 'Window_Skill', 'Window_SkillStatus', 'Window_Target', 'Window_EquipLeft', 'Window_EquipRight', 'Window_EquipItem', 'Window_Status', 'Window_SaveFile', 'Window_ShopCommand', 'Window_ShopBuy', 'Window_ShopSell', 'Window_ShopNumber', 'Window_ShopStatus', 'Window_NameEdit', 'Window_NameInput', 'Window_InputNumber', 'Window_Message', 'Window_PartyCommand', 'Window_BattleStatus', 'Window_BattleResult', 'Window_DebugLeft', 'Window_DebugRight', 'Scene_Title', 'Scene_Map', 'Scene_Menu', 'Scene_Item', 'Scene_Skill', 'Scene_Equip', 'Scene_Status', 'Scene_File', 'Scene_Save', 'Scene_Load', 'Scene_End', 'Scene_Battle 1', 'Scene_Battle 2', 'Scene_Battle 3', 'Scene_Battle 4', 'Scene_Shop', 'Scene_Name', 'Scene_Gameover', 'Scene_Debug', 'Main']);

/** XP graphics folders copied as they are, and where MZ keeps the same kind of image. */
const GRAPHICS = { Animations: 'img/animations', Battlebacks: 'img/battlebacks1', Battlers: 'img/enemies', Panoramas: 'img/parallaxes', Pictures: 'img/pictures', Titles: 'img/titles1', Fogs: 'img/fogs', Transitions: 'img/transitions', Gameovers: 'img/gameovers', Faces: 'img/faces' };
/** Folders consumed into something else: characters are renamed, tilesets re-cut, icons packed, window skins converted. */
const CONVERTED = new Set(['characters', 'tilesets', 'autotiles', 'icons', 'windowskins']);

function gameIni(src) {
    const b = src.read('Game.ini');
    const text = R.iniText(b);   // a Japanese game's title is Shift_JIS
    const get = (k) => { const m = new RegExp(`^[ \\t]*${k}[ \\t]*=[ \\t]*(.*)$`, 'mi').exec(text); return m ? m[1].trim() : ''; };
    return { title: get('Title'), rtp: [get('RTP1'), get('RTP2'), get('RTP3')].filter(Boolean) };
}

function open(folder, destination, options) {
    options = options || {};
    folder = path.resolve(folder);
    const src = R.source(folder);
    const data = (name) => { const b = src.read(`Data/${name}.rxdata`); return b ? M.load(b) : null; };
    const xp = {
        actors: data('Actors') || [], classes: data('Classes') || [], skills: data('Skills') || [], items: data('Items') || [], weapons: data('Weapons') || [], armors: data('Armors') || [],
        enemies: data('Enemies') || [], troops: data('Troops') || [], states: data('States') || [], animations: data('Animations') || [], commonEvents: data('CommonEvents') || [], tilesets: data('Tilesets') || []
    };
    const system = data('System') || {};
    const infos = data('MapInfos') || {};
    const scripts = (data('Scripts') || []).map(([id, name, body]) => {
        let text = '';
        try { text = body instanceof Uint8Array || Buffer.isBuffer(body) ? zlib.inflateSync(Buffer.from(body)).toString('utf8') : String(body || ''); } catch (_) { text = ''; }
        return { id, name: String(name || ''), text };
    });
    const mainAt = scripts.findIndex(s => s.name.trim() === 'Main');
    const active = mainAt >= 0 ? scripts.slice(0, mainAt) : scripts;
    // Settings the game makes before its first scene (screen size, default font) can be in Main itself.
    const settingsScripts = (mainAt >= 0 ? scripts.slice(0, mainAt + 1) : scripts).map(s => s.text);
    const custom = active.filter(s => s.text.trim() && !STOCK_SCRIPTS.has(s.name.trim()));
    const mapIds = (infos instanceof Map ? Array.from(infos.keys()) : Object.keys(infos)).map(Number).filter(n => n > 0).sort((a, b) => a - b);
    const ini = gameIni(src);
    const title = ini.title || path.basename(folder);

    function inventory() {
        const count = (arr) => (arr || []).filter(Boolean).length;
        return {
            engine: 'RPG Maker XP', title, archive: src.archive,
            database: Object.fromEntries(Object.entries(xp).map(([k, v]) => [k, count(v)])),
            maps: mapIds.length,
            scripts: { sections: scripts.length, custom: custom.length, customLines: custom.reduce((n, s) => n + s.text.split('\n').length, 0), names: custom.map(s => s.name) }
        };
    }

    async function importProject() {
        const { PNG } = require('pngjs');
        // The worker shares the editor's process: synchronous PNG loops keep their memory until the
        // event loop turns, so the image passes breathe.
        const breathe = () => new Promise(resolve => setImmediate(resolve));
        let sinceBreath = 0;
        const maybeBreathe = async () => { if (++sinceBreath >= 16) { sinceBreath = 0; await breathe(); } };
        const log = logger(options.log);
        const report = reporter(options.progress);
        const span = (from, to) => (done, total, status) => report(from + (to - from) * (total ? Math.min(1, done / total) : 1), status);
        const EditorPaths = require('./EditorPaths.js');
        const editorPackage = EditorPaths.editorPackage();
        const runtime = EditorPaths.runtime();
        const dest = path.resolve(destination);
        const mkdir = (p) => fs.mkdirSync(p, { recursive: true });
        const writeJson = (p, v) => fs.writeFileSync(p, JSON.stringify(v));
        const notes = {}, skipped = [], images = {};
        const add = (bucket, key, n = 1) => { bucket[key] = (bucket[key] || 0) + n; };
        const rgba = (png) => ({ width: png.width, height: png.height, data: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.length) });
        const decodedImages = new Map();
        const readPng = (rel) => {
            const b = decodedImages.has(rel) ? decodedImages.get(rel) : src.read(rel);
            if (!b) return null;
            try { return require('./LegacyImage.js').decode(b); }
            catch (error) { skipped.push(`${rel}: ${error.message}`); return null; }
        };
        const writePng = (file, img) => { const png = new PNG({ width: img.width, height: img.height }); png.data = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length); mkdir(path.dirname(file)); fs.writeFileSync(file, PNG.sync.write(png)); };
        /** A graphic by its XP name (no extension), in any of the formats RGSS loads. */
        const findGraphic = (folderName, name) => {
            if (!name) return null;
            const files = graphicFiles(folderName);
            return files.find(f => f.replace(/\.(png|jpg|jpeg|bmp)$/i, '').toLowerCase() === name.replace(/\\/g, '/').toLowerCase()) || null;
        };
        const fileCache = new Map();
        const graphicFiles = (folderName) => { if (!fileCache.has(folderName)) fileCache.set(folderName, src.files('Graphics/' + folderName)); return fileCache.get(folderName); };
        if (fs.existsSync(dest) && fs.readdirSync(dest).length && !options.force) throw new Error(`${dest} exists and is not empty.`);
        mkdir(dest);
        const t0 = Date.now();

        log(phrase('Copying the project skeleton and runtime…'), 'stage');
        report(0, phrase('Copying the project skeleton and runtime…'));
        const copyTree = (from, to) => {
            for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
                const s = path.join(from, entry.name), d = path.join(to, entry.name);
                if (entry.isDirectory()) { mkdir(d); copyTree(s, d); } else { mkdir(path.dirname(d)); EditorPaths.copyFile(s, d); }
            }
        };
        EditorPaths.copySkeleton(dest, r => r.startsWith('js/'));
        mkdir(path.join(dest, 'js'));
        copyTree(runtime, path.join(dest, 'js'));
        EditorPaths.copyFile(EditorPaths.skeletonFile('js/reactor_plugins.js'), path.join(dest, 'js', 'reactor_plugins.js'));
        for (const f of [...Object.values(GRAPHICS), ...Object.values(R.AUDIO), 'img/characters', 'img/tilesets', 'img/faces', 'img/sv_actors', 'img/sv_enemies', 'img/battlebacks2', 'img/titles2', 'movies']) mkdir(path.join(dest, f));

        // ---- the database ------------------------------------------------------
        log(phrase('Converting the database…'), 'stage');
        report(0.05, phrase('Converting the database…'));
        const constants = C.scriptConstants(custom.map(s => s.text));
        const scriptText = custom.map(s => s.text).join('\n');
        const families = C.scriptFamilies(custom.map(s => s.text));
        C.setContext({ constants, messageCodes: {}, families, names: {}, engine: 'xp' });
        const ruby = (source, kind, context) => C.ruby(source, kind, Object.assign({ constants, families, engine: 'xp' }, context));

        // JPEG cannot be decoded synchronously. Prepare the art that must be re-cut before
        // the synchronous tile/skin constructors run; ordinary copied art converts in the media pass.
        for (const folderName of ['Tilesets', 'Autotiles', 'Icons', 'Windowskins']) {
            for (const file of graphicFiles(folderName).filter(f => /\.jpe?g$/i.test(f))) {
                await breathe();
                const rel = 'Graphics/' + folderName + '/' + file;
                try {
                    const image = await require('./LegacyMedia.js').decodeImage(src.read(rel), options);
                    decodedImages.set(rel, PNG.sync.write({ width: image.width, height: image.height, data: Buffer.from(image.data) }));
                }
                catch (error) { decodedImages.set(rel, null); skipped.push(`${rel}: ${error.message}`); }
            }
        }
        // Icons are one file each in XP; MZ reads them from one IconSet sheet, 16 across.
        const iconNames = new Map();
        const iconFiles = graphicFiles('Icons').filter(f => /\.(png|bmp|jpe?g)$/i.test(f));
        if (iconFiles.length) {
            const perRow = 16, size = 24;
            const sheet = X.blank(perRow * size, Math.ceil((iconFiles.length + 1) / perRow) * size);
            for (const [i, f] of iconFiles.entries()) {
                await maybeBreathe();
                const img = readPng('Graphics/Icons/' + f);
                if (!img) continue;
                const index = i + 1;
                X.blit(sheet, img, 0, 0, size, size, (index % perRow) * size, Math.floor(index / perRow) * size);
                iconNames.set(f.replace(/\.(png|bmp|jpe?g)$/i, '').toLowerCase(), index);
            }
            writePng(path.join(dest, 'img', 'system', 'IconSet.png'), sheet);
            add(images, 'Icons', iconFiles.length);
        }
        const icons = (name) => iconNames.get(String(name || '').toLowerCase()) || 0;
        const db = D.database(xp, notes, icons);
        const troops = X.troops(xp.troops, notes, ruby);
        const commonEvents = X.commonEvents(xp.commonEvents, notes, ruby);
        // Pokémon Essentials keeps its game data in files of its own: they become database records too.
        const essentials = families.has('pokemonEssentials') ? require('./EssentialsData.js').open({ read: (rel) => src.read(rel), scripts: custom.map(s => s.text), constants, skipped, characterName: X.characterName }) : null;
        if (essentials) {
            const first = Math.max(essentials.FIRST_ICON, iconFiles.length + 1), itemIcons = new Map(), drawnAt = new Map(), pictures = [];
            const itemFiles = new Map(graphicFiles('Items').filter(f => /\.png$/i.test(f)).map(f => [f.slice(0, -4).toLowerCase(), f]));
            for (const [key, names] of essentials.itemPictures()) {
                await maybeBreathe();
                const file = names.map(n => itemFiles.get(n.toLowerCase())).find(Boolean);
                if (file && !drawnAt.has(file)) {
                    const img = readPng('Graphics/Items/' + file);
                    if (img) { drawnAt.set(file, first + pictures.length); pictures.push(img); }
                }
                if (drawnAt.has(file)) itemIcons.set(key, drawnAt.get(file));
            }
            essentials.apply(db, troops, system, (key) => itemIcons.get(key) || 0);
            if (pictures.length) {
                const perRow = 16, size = 24, sheet = X.blank(perRow * size, Math.ceil((first + pictures.length) / perRow) * size);
                const drawn = iconFiles.length ? rgba(PNG.sync.read(fs.readFileSync(path.join(dest, 'img', 'system', 'IconSet.png')))) : null;
                if (drawn) X.blit(sheet, drawn, 0, 0, drawn.width, drawn.height, 0, 0);
                pictures.forEach((img, i) => X.blit(sheet, X.shrink(img, size, size), 0, 0, size, size, ((first + i) % perRow) * size, Math.floor((first + i) / perRow) * size));
                writePng(path.join(dest, 'img', 'system', 'IconSet.png'), sheet);
                add(images, 'Items', pictures.length);
            }
        }

        // ---- tilesets ----------------------------------------------------------
        log(phrase('Re-cutting tilesets into MZ sheets…'), 'stage');
        const tilesetProgress = span(0.1, 0.2);
        const tilesets = [null];
        const bases = [];
        const cutSheets = new Map();
        const tilesetList = xp.tilesets.filter(Boolean);
        // An image taller than MZ's ids reach becomes several tilesets, chosen by what each map shows.
        const mapCuts = new Map();
        let nextTileset = tilesetList.reduce((n, ts) => Math.max(n, ts.id), 0) + 1;
        let usage = null;
        const tileUsage = async (tilesetId) => {
            if (!usage) {
                usage = new Map();
                for (const id of mapIds) {
                    await maybeBreathe();
                    const raw = data(`Map${String(id).padStart(3, '0')}`);
                    if (!raw) continue;
                    if (!usage.has(raw.tileset_id)) usage.set(raw.tileset_id, new Map());
                    usage.get(raw.tileset_id).set(id, X.usedTiles(raw));
                }
            }
            return usage.get(tilesetId);
        };
        for (const [index, ts] of tilesetList.entries()) {
            await breathe();
            tilesetProgress(index, tilesetList.length, ts.name ? phrase('Tileset {id}: {name}', { id: ts.id, name: ts.name }) : phrase('Tileset {id}', { id: ts.id }));
            const image = ts.tileset_name ? findGraphic('Tilesets', ts.tileset_name) : null;
            if (ts.tileset_name && !image) skipped.push(`Graphics/Tilesets/${ts.tileset_name}: not shipped (RTP?)`);
            const autotiles = (ts.autotile_names || []).map(n => {
                const f = findGraphic('Autotiles', n);
                if (n && !f) skipped.push(`Graphics/Autotiles/${n}: not shipped (RTP?)`);
                return f ? readPng('Graphics/Autotiles/' + f) : null;
            });
            const picture = image ? readPng('Graphics/Tilesets/' + image) : null;
            const { sheets, autotiles: b } = X.tilesetSheets(null, autotiles);
            bases[ts.id] = b;
            const stem = `XP${String(ts.id).padStart(3, '0')}`;
            const writeSheet = (name, img) => { writePng(path.join(dest, 'img', 'tilesets', name + '.png'), img); add(images, 'Tilesets'); return name; };
            const autotileNames = {};
            for (const key of ['A1', 'A2']) if (sheets[key]) autotileNames[key] = writeSheet(`${stem}_${key}`, sheets[key]);
            const count = X.imageTiles(picture);
            // The passages count the image's tiles too, for one that is not shipped.
            const tall = Math.max(count, (ts.passages && ts.passages.data ? ts.passages.data.length : 0) - 384) > X.IMAGE_TILES;
            const cuts = X.tileCuts(count, tall ? await tileUsage(ts.id) : null);
            for (const [at, cut] of cuts.entries()) {
                const id = at ? nextTileset++ : ts.id, names = Object.assign({}, autotileNames);
                const mapName = cut.pages ? '' : `Map${String(cut.maps[0]).padStart(3, '0')}`;
                for (const [slot, key] of X.IMAGE_SHEETS.entries()) {
                    // A page only depends on the tileset image, so tilesets sharing one share the sheets.
                    const page = cut.pages ? cut.pages[slot] : undefined;
                    if (cut.pages && page === undefined) continue;
                    const shared = cut.pages ? `${ts.tileset_name}_${X.IMAGE_SHEETS[page] || page + 1}` : null;
                    if (shared && cutSheets.has(shared)) { names[key] = cutSheets.get(shared); continue; }
                    const img = X.imageSheet(picture, cut.tiles, slot);
                    if (!img) continue;
                    names[key] = writeSheet((shared || `${stem}_${mapName}_${key}`).replace(/[\\/:*?"<>|]/g, '_'), img);
                    if (shared) cutSheets.set(shared, names[key]);
                }
                const record = at ? Object.assign({}, ts, { id, name: `${ts.name || ''} (${mapName || at + 1})`.trim() }) : ts;
                tilesets[id] = X.tilesetRecord(record, names, X.tilesetFlags(ts, b, cut.tiles));
                if (essentials) essentials.applyTileset(tilesets[id].flags);
                if (at) { const places = X.tilePlaces(cut.tiles); for (const map of cut.maps) mapCuts.set(map, { id, places }); }
                if (cut.lost) skipped.push(`${mapName}: shows ${cut.lost + X.IMAGE_TILES - 1} tiles of Graphics/Tilesets/${ts.tileset_name}; the last ${cut.lost} do not fit in one tileset and were left blank`);
            }
            if (cuts.length > 1) add(notes, 'tilesetSplit', cuts.length - 1);
        }
        for (let i = 1; i < tilesets.length; i++) if (tilesets[i] === undefined) tilesets[i] = null;

        // Music a script of the game's plays in place of what its events name.
        const aliases = C.audioAliases(custom.map(s => s.text));
        const aliased = (value) => { const n = C.applyAudioAliases(value, aliases); if (n) add(notes, 'audioAliased', n); return value; };
        aliased(troops); aliased(commonEvents);
        const files = { Actors: db.actors, Classes: db.classes, Skills: db.skills, Items: db.items, Weapons: db.weapons, Armors: db.armors, Enemies: db.enemies, Troops: troops, States: db.states, Animations: db.animations, CommonEvents: commonEvents, Tilesets: tilesets };
        // An Essentials map asks for its wild Pokémon as it is written: enemies and troops wait for the last map.
        const later = essentials ? ['Enemies', 'Troops'] : [];
        for (const [file, records] of Object.entries(files)) if (!later.includes(file)) writeJson(path.join(dest, 'data', `${file}.json`), records);
        const base = JSON.parse(fs.readFileSync(EditorPaths.skeletonFile('data/System.json'), 'utf8'));
        const sys = aliased(D.system(base, system, title, notes));
        sys.rrGuardSkillId = db.guardSkillId;
        // One weapon/armour type per set of classes that equips the same items (XP classes equip by id).
        sys.weaponTypes = db.weaponTypes; sys.armorTypes = db.armorTypes;
        // Every XP character sheet is one character, four frames a row ($name[f4]).
        sys.rrMultiFrames = true;
        sys.rrBalloonSize = 32;
        const fontSettings = C.fontDefaults(settingsScripts, constants);
        if (typeof fontSettings.size === 'number') sys.advanced.fontSize = fontSettings.size;
        const screen = essentials ? essentials.screen : C.screenSize(settingsScripts, constants);
        if (screen) Object.assign(sys.advanced, { screenWidth: screen[0], screenHeight: screen[1], uiAreaWidth: screen[0], uiAreaHeight: screen[1] });
        if (essentials) {
            essentials.applySystem(sys);
            families.settings = { RR_PokemonEssentials: essentials.settings(system.switches, (text) => ruby(text, 'expression', {})) };
        }
        if (system.windowskin_name) sys.rrWindowskin = String(system.windowskin_name);
        // XP's own message codes take one number; lists belong to the game's message script, which is not here.
        if (custom.some(s => /gsub!?\(\/\\\\\[?[A-Za-z]/.test(s.text))) sys.advanced.rrCodeLists = true;
        // A title or battleback the game does not ship (a script drew its own) would stop the game loading.
        for (const [key, folderName] of [['title1Name', 'Titles'], ['battleback1Name', 'Battlebacks']]) {
            if (sys[key] && !findGraphic(folderName, sys[key])) { skipped.push(`Graphics/${folderName}/${sys[key]}: named by the system data but not shipped`); sys[key] = ''; }
        }
        // A "Skip Title" script: the game boots into a new game and has no title screen.
        if (C.skipsTitle(active.map(s => s.text))) { sys.rrSkipTitle = true; add(notes, 'skipTitle'); }
        sys.rrCharacterShiftY = 0;   // XP draws characters on the tile's bottom edge; MZ's is 6
        sys.rrChoicesInMessage = true;   // choices are listed inside the message window, after the text
        sys.rrNoItemBackgrounds = true;   // the old engines draw no bar behind each item of a list, only the cursor
        Object.assign(sys, { rrRgssWindows: true, rrMapNameStays: true, rrTouchUiOff: true, rrRgssKeys: true });   // rows one line tall, the map name through messages, no touch buttons, A/S/D as the X/Y/Z buttons
        // RGSS shows its screen 1:1 and zooms sprites without smoothing: open at a whole-number scale and enlarge
        // with hard pixel edges, so text and window frames stay sharp.
        sys.advanced.screenScale = C.windowScale(sys.advanced.screenWidth, sys.advanced.screenHeight);
        sys.advanced.pixelatedRendering = true;
        writeJson(path.join(dest, 'data', 'System.json'), sys);

        // ---- maps --------------------------------------------------------------
        log(phrase('Writing {count} maps and their events…', { count: mapIds.length }), 'stage');
        const mapProgress = span(0.2, 0.45);
        const mapInfos = C.mapInfos(infos);
        for (const [index, id] of mapIds.entries()) {
            await maybeBreathe();
            const mapName = (mapInfos[id] && mapInfos[id].name) || '';
            mapProgress(index, mapIds.length, mapName ? phrase('Map {index} of {count}: {name}', { index: index + 1, count: mapIds.length, name: mapName }) : phrase('Map {index} of {count}', { index: index + 1, count: mapIds.length }));
            const file = `Map${String(id).padStart(3, '0')}`;
            const raw = data(file);
            if (!raw) { skipped.push(`Data/${file}.rxdata: missing`); continue; }
            const ts = xp.tilesets[raw.tileset_id] || null;
            const json = aliased(X.map(raw, ts, bases[raw.tileset_id] || [], notes, ruby, mapCuts.get(id)));
            if (essentials) {
                essentials.applyMap(json, id, (tilesets[json.tilesetId] || { flags: [] }).flags);
                essentials.scan(json.events);
            }
            // XP names a map in MapInfos only; MZ shows displayName on entry, which XP never did.
            writeJson(path.join(dest, 'data', `${file}.json`), json);
        }
        writeJson(path.join(dest, 'data', 'MapInfos.json'), mapInfos);
        if (essentials) {
            essentials.scan(commonEvents);
            for (const file of later) writeJson(path.join(dest, 'data', `${file}.json`), files[file]);
        }

        // ---- graphics, audio ---------------------------------------------------
        log(phrase('Copying graphics and audio…'), 'stage');
        // The engine asks for name + ".png" / ".ogg"; an upper-case extension (wait1.PNG) is written lower-case.
        const lowerExt = (f) => f.replace(/\.[A-Za-z0-9]+$/, (e) => e.toLowerCase());
        const plan = [];
        for (const folderName of src.folders('Graphics')) {
            const lower = folderName.toLowerCase();
            if (CONVERTED.has(lower)) continue;
            const key = Object.keys(GRAPHICS).find(k => k.toLowerCase() === lower);
            const target = key ? GRAPHICS[key] : 'img/' + folderName;
            if (!key) add(notes, 'scriptGraphicsFolder');
            for (const f of graphicFiles(folderName)) plan.push(['Graphics/' + folderName + '/' + f, path.join(target, lowerExt(f)), folderName]);
        }
        for (const f of graphicFiles('Characters')) plan.push(['Graphics/Characters/' + f, path.join('img/characters', path.dirname(f), X.characterName(path.basename(f).replace(/\.(png|bmp|jpe?g)$/i, '')) + path.extname(f).toLowerCase()), 'Characters']);
        for (const [folderName, target] of Object.entries(R.AUDIO)) for (const f of src.files('Audio/' + folderName)) plan.push(['Audio/' + folderName + '/' + f, path.join(target, lowerExt(f)), folderName]);
        if (essentials) for (const name of essentials.sprites()) plan.push([`Graphics/Pokemon/Front/${name}.png`, `img/enemies/${name}.png`, 'Battlers']);
        require('./ProjectFiles.js').refreshConvertedMedia(dest, plan.map(([, to]) => R.repairPath(to)));
        const assetProgress = span(0.45, 0.95);
        for (const [index, [from, to, bucket]] of plan.entries()) {
            if (index % 10 === 0) { assetProgress(index, plan.length, `${bucket}: ${path.basename(from)}`); await breathe(); }
            if (/\.(txt|rtf|db|ini)$/i.test(from)) continue;
            const bytes = src.read(from);
            if (!bytes) continue;
            // Zero-byte files are placeholders a script plays something else for (see audioAliases).
            if (!bytes.length) { add(notes, 'emptyPlaceholder'); continue; }
            const out = R.systemTwin(path.join(dest, R.repairPath(to.replace(/\\/g, '/'))));
            mkdir(path.dirname(out));
            fs.writeFileSync(out, bytes);
            add(images, bucket);
        }
        // XP's game-over image is MZ's img/system/GameOver.png.
        const gameover = findGraphic('Gameovers', system.gameover_name);
        if (gameover) {
            try { writePng(path.join(dest, 'img', 'system', 'GameOver.png'), await require('./LegacyMedia.js').decodeImage(src.read('Graphics/Gameovers/' + gameover), options)); }
            catch (error) { skipped.push(`Graphics/Gameovers/${gameover}: ${error.message}`); }
        }
        // Window skins: each converted into MZ's layout under img/windowskins (Change Windowskin picks
        // among them); the game's own becomes img/system/Window.png.
        const baseSkinFile = EditorPaths.skeletonFile('img/system/Window.png');
        const baseSkin = fs.existsSync(baseSkinFile) ? rgba(PNG.sync.read(fs.readFileSync(baseSkinFile))) : null;
        // A game whose system data names no skin sets one from an event: the skin events pick most.
        const skinCounts = notes.windowskinNames || {};
        // Failing both, a full skin the game's scripts load by name.
        const scriptSkins = Array.from(scriptText.matchAll(/windowskin\(\s*"([^"]+)"\s*\)/g)).map(m => m[1])
            .filter(n => { const f = findGraphic('Windowskins', n); const img = f && readPng('Graphics/Windowskins/' + f); return img && img.width === 192 && img.height === 128; });
        const defaultSkin = String(system.windowskin_name || '') || Object.keys(skinCounts).sort((a, b) => skinCounts[b] - skinCounts[a])[0] || scriptSkins[0] || '';
        for (const f of graphicFiles('Windowskins').filter(n => /\.(png|bmp|jpe?g)$/i.test(n))) {
            await maybeBreathe();
            const skin = readPng('Graphics/Windowskins/' + f);
            if (!skin) continue;
            // Only full skins (192×128) convert; the rest are images scripts draw themselves.
            const full = skin.width === 192 && skin.height === 128;
            if (full) {
                const converted = X.windowSkin(skin, baseSkin);
                writePng(path.join(dest, 'img', 'windowskins', f.replace(/\.(bmp|jpe?g)$/i, '.png')), converted);
                if (f.replace(/\.(png|bmp|jpe?g)$/i, '').toLowerCase() === defaultSkin.toLowerCase()) writePng(path.join(dest, 'img', 'system', 'Window.png'), converted);
            } else {
                mkdir(path.join(dest, 'img', 'windowskins'));
                fs.writeFileSync(path.join(dest, 'img', 'windowskins', f), src.read('Graphics/Windowskins/' + f));
            }
            add(images, 'Windowskins');
        }

        // ---- plugins -----------------------------------------------------------
        // XP's own rules (fog, transitions, event opacity, battle arithmetic, 40 fps movement) always come along.
        families.extraPlugins = [{ name: 'RR_ShazMultiFog', parameters: () => ({ keepOnTransfer: 'false', folder: 'img/fogs/' }) }, 'RR_XpCompat'];
        R.copyAliasedAudio(dest, aliases);
        { const n = require('./ProjectFiles.js').copyAcrossAudio(dest); if (n) add(notes, 'audioCopiedAcross', n); }
        { const n = R.matchFileCase(dest); if (n) add(notes, 'fileNameCase', n); }
        { const n = require('./ProjectFiles.js').clearMissingSystemFiles(dest); if (n) add(notes, 'systemFileCleared', n); }
        { const n = R.writeFamilyQuests(dest, families, custom.map(s => s.text), constants); if (n) add(notes, 'questsImported', n); }
        const installed = R.installPlugins(dest, families, constants, custom.map(s => s.text), skipped, log);

        if (custom.length) {
            const dir = path.join(dest, 'legacy', 'Scripts');
            mkdir(dir);
            custom.forEach((s, i) => fs.writeFileSync(path.join(dir, `${String(i + 1).padStart(3, '0')} ${s.name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'Untitled'}.rb`), s.text));
        }
        if (ini.rtp.length) skipped.push(`Game.ini names the ${ini.rtp.join(', ')} RTP: graphics and sounds it expected from there are not in the game folder and were not copied`);

        // ---- identity ----------------------------------------------------------
        const pkg = JSON.parse(fs.readFileSync(path.join(dest, 'package.json'), 'utf8'));
        pkg.name = require('./ProjectFiles.js').packageName(title);
        pkg.version = editorPackage.version;
        const [sw, sh] = [sys.advanced.screenWidth, sys.advanced.screenHeight];
        const [ww, wh] = [sw * sys.advanced.screenScale, sh * sys.advanced.screenScale];
        pkg.window = Object.assign({}, pkg.window, { title, width: ww, height: wh, min_width: sw, min_height: sh });
        pkg['chromium-args'] = `--force-color-profile=srgb --window-size=${ww},${wh}`;
        writeJson(path.join(dest, 'package.json'), pkg);
        const now = new Date().toISOString();
        writeJson(path.join(dest, 'project.rpgreactor'), { name: title, version: editorPackage.version, engine: 'RPG Reactor', engineVersion: editorPackage.version, imported: true, importedFrom: 'RPG Maker XP', importedAt: now, created: now, modified: now });

        const summary = { source: folder, engine: 'RPG Maker XP', archive: src.archive, title, writtenAt: now, ms: Date.now() - t0, maps: mapIds.length, approximations: notes, files: images, skipped, scripts: inventory().scripts, plugins: installed.map(p => p.name) };
        // Files the game names that are nowhere: listed for the author (MIDI and movies converting later still count as present).
        summary.missingFiles = require('./ProjectFiles.js').missingList(dest);
        summary.missingMapReferences = options.maps && options.maps.length ? [] : require('./ProjectFiles.js').missingMapReferences(dest);
        if (essentials) summary.essentials = essentials.counts;
        if (summary.missingMapReferences.length) {
            summary.skipped.push(...summary.missingMapReferences);
            log(phrase('  {count} map references need attention (listed in the import report).', { count: summary.missingMapReferences.length }), 'warn');
        }
        if (summary.missingFiles.length) log(phrase('  {count} files the game names are not in it (listed in the import report).', { count: summary.missingFiles.length }), 'warn');
        fs.writeFileSync(path.join(dest, 'import-report.json'), JSON.stringify(summary, null, 2));
        summary.destination = dest;
        report(1, phrase('Done'));
        log(phrase('Wrote "{title}" to {folder} in {seconds} s: {maps} maps.', { title, folder: dest, seconds: (summary.ms / 1000).toFixed(1), maps: mapIds.length }), 'done');
        log(phrase('  Files: {list}', { list: Object.entries(images).map(([k, v]) => `${k} ${v}`).join(', ') }), 'info');
        const rubyLeft = (notes.rubyScript || 0) + (notes.moveRouteScript || 0) + (notes.rubyCondition || 0);
        if (notes.rubyTranslated || rubyLeft) log(phrase('  Ruby in events: {translated} translated to JavaScript, {kept} kept as comments (they call the game\'s own scripts).', { translated: notes.rubyTranslated || 0, kept: rubyLeft }), rubyLeft ? 'warn' : 'info');
        if (custom.length) log(phrase('  {count} script sections of the game\'s own ({lines} lines of Ruby) are in legacy/Scripts; their behaviour needs a plugin or a hand port.', { count: custom.length, lines: summary.scripts.customLines }), 'warn');
        if (skipped.length) {
            log(phrase('  Skipped {count}:', { count: skipped.length }), 'warn');
            // What was skipped is the report's own English, as import-report.json keeps it.
            for (const s of skipped.slice(0, 10)) log(`    ${s}`, 'warn');
            if (skipped.length > 10) log(phrase('    … and {count} more (import-report.json)', { count: skipped.length - 10 }), 'warn');
        }
        log(phrase('  Details in import-report.json.'), 'info');
        return summary;
    }

    return { inventory, importProject };
}

function report(folder, options) { return open(folder, null, options).inventory(); }
function importProject(folder, destination, options) { return open(folder, destination, options).importProject(); }

module.exports = { open, report, importProject, STOCK_SCRIPTS };
