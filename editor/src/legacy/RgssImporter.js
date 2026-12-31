/**
 * RgssImporter - imports an RPG Maker VX Ace game into a new RPG Reactor
 * project. Node only (files and PNGs); LegacyImporter routes an Ace folder
 * here, so the CLI, the editor's worker and the dialog need nothing new.
 *
 * The game may be a project folder (Data/*.rvdata2 on disk) or a released
 * game (Data, and often Graphics, inside Game.rgss3a); both are read through
 * one source that prefers the archive, as the engine does.
 *
 * What converts: the database, tilesets, maps and their events, common events,
 * troops, the system data and its vocabulary, graphics, audio and fonts. What
 * cannot: Ruby. The game's own script sections are copied into the project's
 * legacy/Scripts folder for reference and counted in the report; Script
 * commands and move-route scripts are translated where they only use stock
 * calls and kept as comments otherwise.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const A = require('./RgssArchive.js');
const M = require('./RubyMarshal.js');
const C = require('./RgssConvert.js');
const KL = require('./KeyedLocalization.js');
const { phrase, logger, reporter } = require('./Phrases.js');

/** The script sections every VX Ace project starts with; anything else is the game's own. */
const STOCK_SCRIPTS = new Set(['Vocab', 'Sound', 'Cache', 'DataManager', 'SceneManager', 'BattleManager', 'Game_Temp', 'Game_System', 'Game_Timer', 'Game_Message', 'Game_Switches', 'Game_Variables', 'Game_SelfSwitches', 'Game_Screen', 'Game_Picture', 'Game_Pictures', 'Game_BaseItem', 'Game_Action', 'Game_ActionResult', 'Game_BattlerBase', 'Game_Battler', 'Game_Actor', 'Game_Enemy', 'Game_Actors', 'Game_Unit', 'Game_Party', 'Game_Troop', 'Game_Map', 'Game_CommonEvent', 'Game_CharacterBase', 'Game_Character', 'Game_Player', 'Game_Follower', 'Game_Followers', 'Game_Vehicle', 'Game_Event', 'Game_Interpreter', 'Sprite_Base', 'Sprite_Character', 'Sprite_Battler', 'Sprite_Picture', 'Sprite_Timer', 'Spriteset_Weather', 'Spriteset_Map', 'Spriteset_Battle', 'Window_Base', 'Window_Selectable', 'Window_Command', 'Window_HorzCommand', 'Window_Help', 'Window_Gold', 'Window_MenuCommand', 'Window_MenuStatus', 'Window_MenuActor', 'Window_ItemCategory', 'Window_ItemList', 'Window_SkillCommand', 'Window_SkillStatus', 'Window_SkillList', 'Window_EquipStatus', 'Window_EquipCommand', 'Window_EquipSlot', 'Window_EquipItem', 'Window_Status', 'Window_SaveFile', 'Window_ShopCommand', 'Window_ShopBuy', 'Window_ShopSell', 'Window_ShopNumber', 'Window_ShopStatus', 'Window_NameEdit', 'Window_NameInput', 'Window_ChoiceList', 'Window_NumberInput', 'Window_KeyItem', 'Window_Message', 'Window_ScrollText', 'Window_MapName', 'Window_BattleLog', 'Window_PartyCommand', 'Window_ActorCommand', 'Window_BattleStatus', 'Window_BattleActor', 'Window_BattleEnemy', 'Window_BattleSkill', 'Window_BattleItem', 'Window_TitleCommand', 'Window_GameEnd', 'Window_DebugLeft', 'Window_DebugRight', 'Scene_Base', 'Scene_Title', 'Scene_Map', 'Scene_MenuBase', 'Scene_Menu', 'Scene_ItemBase', 'Scene_Item', 'Scene_Skill', 'Scene_Equip', 'Scene_Status', 'Scene_File', 'Scene_Save', 'Scene_Load', 'Scene_End', 'Scene_Shop', 'Scene_Name', 'Scene_Debug', 'Scene_Battle', 'Scene_Gameover', 'Main']);

/** Ace graphics folders and where MZ keeps the same kind of image. */
const GRAPHICS = { Animations: 'img/animations', Battlebacks1: 'img/battlebacks1', Battlebacks2: 'img/battlebacks2', Battlers: 'img/enemies', Characters: 'img/characters', Faces: 'img/faces', Parallaxes: 'img/parallaxes', Pictures: 'img/pictures', System: 'img/system', Tilesets: 'img/tilesets', Titles1: 'img/titles1', Titles2: 'img/titles2' };
const AUDIO = { BGM: 'audio/bgm', BGS: 'audio/bgs', ME: 'audio/me', SE: 'audio/se' };
const ARCHIVES = ['Game.rgss3a', 'Game.rgss2a', 'Game.rgssad'];

/**
 * A file name a zip tool mangled: Shift-JIS bytes read as code page 437 and
 * saved as UTF-8 (Battle_01_îÄë║é╠… for Battle_01_月下の…). Returns the name
 * the game's data uses, or the name unchanged when it is not such a name.
 */
const CP437_HIGH = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';
const CP437_BYTE = new Map(Array.from(CP437_HIGH).map((c, i) => [c, 128 + i]));
function repairName(name) {
    if (!/[^\x00-\x7f]/.test(name)) return name;
    const bytes = [];
    for (const ch of name) {
        const code = ch.charCodeAt(0);
        if (code < 128) bytes.push(code);
        else if (CP437_BYTE.has(ch)) bytes.push(CP437_BYTE.get(ch));
        else return name;
    }
    let decoded;
    try { decoded = new TextDecoder('shift_jis', { fatal: true }).decode(Uint8Array.from(bytes)); } catch (_) { return name; }
    // Only a name that reads as Japanese is taken: Falltür and Höhle are real names that happen to
    // decode to a kanji or two. Mojibake of Shift-JIS nearly always shows box-drawing or Greek
    // letters (the trail bytes), or decodes to several Japanese characters.
    if (/[^\x00-\x7f\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/.test(decoded)) return name;
    const kana = (decoded.match(/[\u3040-\u30ff\u3400-\u9fff]/g) || []).length;
    const telltale = /[\u2500-\u25ff\u0391-\u03c9\u2190-\u22ff\u2320\u2321\u207f\u00b1\u00b2\u00b7\u00b0\u00f7]/.test(name);
    // (A European name has its accents one at a time; a Shift-JIS pair shows as two high characters together.)
    const paired = /[^\x00-\x7f]{2}/.test(name), alternating = /[^\x00-\x7f][\x40-\x7e][^\x00-\x7f][\x40-\x7e]/.test(name);
    return kana >= 3 || (kana >= 1 && (telltale || paired)) || (kana >= 2 && alternating) ? decoded : name;
}
const repairPath = (rel) => rel.split('/').map(repairName).join('/');

/**
 * Game.ini's text. The editor wrote it in the Windows code page it ran under: UTF-8 when the
 * bytes are valid UTF-8, Shift_JIS when they read as Japanese, Windows-1252 otherwise.
 */
function iniText(bytes) {
    if (!bytes || !bytes.length) return '';
    const decode = (name) => { try { return new TextDecoder(name, { fatal: true }).decode(bytes); } catch (_) { return null; } };
    if (!bytes.some(b => b >= 0x80)) return Buffer.from(bytes).toString('latin1');
    const utf8 = decode('utf-8');
    if (utf8 !== null) return utf8;
    const sjis = decode('shift_jis');
    if (sjis !== null && !/[^\x00-\x7f\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/.test(sjis) && (sjis.match(/[\u3040-\u30ff\u3400-\u9fff]/g) || []).length >= 2) return sjis;
    return new TextDecoder('windows-1252').decode(bytes);
}

/** A game folder and its archive, read as one tree; the archive wins, as in the engine. */
function source(folder) {
    const dirCache = new Map();
    const entries = (dir) => { if (!dirCache.has(dir)) { try { dirCache.set(dir, fs.readdirSync(dir, { withFileTypes: true })); } catch (_) { dirCache.set(dir, []); } } return dirCache.get(dir); };
    const onDisk = (rel) => {
        let at = folder;
        for (const part of rel.replace(/\\/g, '/').split('/').filter(Boolean)) {
            const hit = entries(at).find(e => e.name === part) || entries(at).find(e => e.name.toLowerCase() === part.toLowerCase());
            if (!hit) return null;
            at = path.join(at, hit.name);
        }
        return at;
    };
    const archiveName = ARCHIVES.find(n => onDisk(n));
    const archive = archiveName ? A.open(fs.readFileSync(onDisk(archiveName))) : null;
    return {
        folder, archive: archiveName || null,
        read(rel) {
            if (archive && archive.has(rel)) return Buffer.from(archive.read(rel));
            const p = onDisk(rel);
            return p && fs.statSync(p).isFile() ? fs.readFileSync(p) : null;
        },
        /** Every file under a folder, relative to it (archive and disk merged, archive spelling first). */
        files(dir) {
            const seen = new Map();
            const prefix = dir.replace(/\/?$/, '/').toLowerCase();
            if (archive) for (const p of archive.list()) if (p.toLowerCase().startsWith(prefix)) { const rel = p.slice(prefix.length); seen.set(rel.toLowerCase(), rel); }
            const root = onDisk(dir);
            const walk = (abs, rel) => { for (const e of entries(abs)) { const r = rel ? rel + '/' + e.name : e.name; if (e.isDirectory()) walk(path.join(abs, e.name), r); else if (!seen.has(r.toLowerCase())) seen.set(r.toLowerCase(), r); } };
            if (root && fs.statSync(root).isDirectory()) walk(root, '');
            return Array.from(seen.values());
        },
        folders(dir) {
            const out = new Map();
            const prefix = dir.replace(/\/?$/, '/').toLowerCase();
            if (archive) for (const p of archive.list()) if (p.toLowerCase().startsWith(prefix)) { const top = p.slice(prefix.length).split('/')[0]; if (p.slice(prefix.length).includes('/')) out.set(top.toLowerCase(), top); }
            const root = onDisk(dir);
            if (root) for (const e of entries(root)) if (e.isDirectory() && !out.has(e.name.toLowerCase())) out.set(e.name.toLowerCase(), e.name);
            return Array.from(out.values());
        }
    };
}

/**
 * JavaScript ports of the published scripts a game carried, installed as the
 * project's plugins (visible and switchable in the Plugin Manager), configured
 * from the scripts' own settings. `read(relativePath)` hands a settings reader
 * a file the game shipped (bytes, or null). Returns the installed entries.
 */
function installPlugins(dest, families, constants, scriptTexts, skipped, log, read = () => null, list = () => []) {
    log = logger(log);
    const mkdir = (p) => fs.mkdirSync(p, { recursive: true });
    const installed = [];
    const wanted = [];
    for (const base of families.basePlugins || []) wanted.push(typeof base === 'string' ? { name: base } : base);
    // Ports install in the game's script order, so a script replacing another's method replaces its port's too.
    const joined = scriptTexts.join('\n'), starts = [];
    scriptTexts.reduce((at, text) => (starts.push(at), at + text.length + 1), 0);
    const position = (f) => {
        f.detect.lastIndex = 0;
        const m = f.detect.exec(joined);
        return m ? starts.filter(s => s <= m.index).length : Infinity;
    };
    const ordered = C.FAMILIES.filter(f => families.has(f.key) && f.plugin).map((f, i) => ({ f, i, at: position(f) }))
        .sort((a, b) => a.at - b.at || a.i - b.i).map(e => e.f);
    for (const f of ordered) {
        // A port built on another port installs that one first, with this family's settings for it.
        for (const base of f.requires || []) wanted.push({ name: base, parameters: f.parameters });
        wanted.push({ name: f.plugin, parameters: f.requires ? null : f.parameters });
    }
    for (const extra of families.extraPlugins || []) wanted.push(typeof extra === 'string' ? { name: extra } : extra);
    for (const family of wanted) {
        if (installed.some(p => p.name === family.name)) continue;
        const file = path.join(__dirname, 'plugins', family.name + '.js');
        if (!fs.existsSync(file)) continue;
        mkdir(path.join(dest, 'js', 'plugins'));
        require('./EditorPaths.js').copyFile(file, path.join(dest, 'js', 'plugins', family.name + '.js'));
        const description = (/@plugindesc\s+(.*)/.exec(fs.readFileSync(file, 'utf8')) || [, ''])[1].trim();
        // A plugin's settings come from the game's own script: a .params.js beside it reads them.
        const extractor = path.join(__dirname, 'plugins', family.name + '.params.js');
        let parameters = family.parameters ? family.parameters(constants) : {};
        if (fs.existsSync(extractor)) {
            try { parameters = Object.assign(parameters, require(extractor).extract({ scripts: scriptTexts, constants, read, list })); }
            catch (error) { skipped.push(`${family.name}: settings could not be read from the game's script (${error.message}); defaults used`); }
        }
        // Settings the importer worked out itself, from the game's data rather than its scripts.
        Object.assign(parameters, (families.settings || {})[family.name]);
        installed.push({ name: family.name, status: true, description, parameters });
    }
    if (installed.length) {
        const manifest = path.join(dest, 'js', 'reactor_plugins.js');
        let existing = [];
        try { existing = JSON.parse(/\$plugins\s*=\s*(\[[\s\S]*\]);?/.exec(fs.readFileSync(manifest, 'utf8'))[1]); } catch (_) { existing = []; }
        const all = existing.concat(installed);
        // Written beside and renamed into place, so a failed write never leaves a half manifest.
        const temp = manifest + '.part';
        fs.writeFileSync(temp, '// Generated by RPG Maker.\n// Do not edit this file directly.\nvar $plugins =\n[\n' + all.map(p => JSON.stringify(p)).join(',\n') + '\n];\n');
        fs.renameSync(temp, manifest);
        const names = installed.map(p => p.name).join(', ');
        log(installed.length === 1 ? phrase('  Installed 1 plugin ported from the game\'s scripts: {names}.', { names }) : phrase('  Installed {count} plugins ported from the game\'s scripts: {names}.', { count: installed.length, names }), 'info');
    }
    return installed;
}

/**
 * Hime's Parameter Tables: a class's (or enemy's) stats per level read from a CSV the game shipped
 * (Data/Params/class3.csv: level, MHP, MMP, ATK, DEF, MAT, MDF, AGI, LUK), written into the database.
 * A level the table leaves out is 0; an enemy takes the level 1 row. Per-actor tables have no MZ
 * home and are reported. Returns the number of tables applied.
 */
function applyParamTables(db, scriptText, constants, read, skipped = []) {
    if (!/\$imported\["TH_ParamTables"\]\s*=\s*true/.test(scriptText)) return 0;
    const k = (name, d) => String(constants['TH::Param_Tables::' + name] ?? d);
    const dir = k('Param_Directory', 'Data/Params').replace(/\\/g, '/').replace(/\/$/, '');
    const table = (prefix, id) => {
        const bytes = read(`${dir}/${prefix}${id}.csv`);
        if (!bytes) return null;
        const rows = bytes.toString('utf8').split(/\s+/).slice(1).filter(Boolean).map(line => line.split(',').map(v => parseInt(v, 10) || 0));
        if (!rows.length) return null;
        const top = Math.max(99, ...rows.map(r => r[0]));
        const params = Array.from({ length: 8 }, () => new Array(top + 1).fill(0));
        for (const r of rows) for (let i = 0; i < 8; i++) if (r[0] >= 0) params[i][r[0]] = r[i + 1] || 0;
        return params;
    };
    let applied = 0;
    for (const cls of db.classes) {
        const params = cls && table(k('Class_Prefix', 'class'), cls.id);
        if (params) { cls.params = params; applied++; }
    }
    for (const enemy of db.enemies) {
        const params = enemy && table(k('Enemy_Prefix', 'enemy'), enemy.id);
        if (params) { enemy.params = params.map(row => row[1]); applied++; }
    }
    for (const actor of db.actors) {
        if (actor && table(k('Actor_Prefix', 'actor'), actor.id)) skipped.push(`${dir}/${k('Actor_Prefix', 'actor')}${actor.id}.csv: per-actor stat tables have no place in the database; the class's stats are used`);
    }
    return applied;
}

/**
 * Hime's Large Troops: a troop whose first page has a `<parent troop: n>` comment adds its members and
 * pages to troop n, its pages' enemy numbers shifted past the members troop n already had, in troop order.
 * Returns the number of troops merged.
 */
function applyLargeTroops(db, scriptText) {
    if (!/\$imported\["TH_LargeTroops"\]\s*=\s*true/.test(scriptText)) return 0;
    let merged = 0;
    for (const troop of db.troops) {
        if (!troop || !troop.pages || !troop.pages[0]) continue;
        for (const cmd of troop.pages[0].list || []) {
            const m = cmd.code === 108 && /<parent troop: (\d+)/i.exec(String(cmd.parameters[0]));
            const parent = m && db.troops[Number(m[1])];
            if (!parent) continue;
            const offset = parent.members.length;
            for (const page of troop.pages) {
                const copy = JSON.parse(JSON.stringify(page));
                for (const c of copy.list) {
                    const p = c.parameters;
                    if ([331, 332, 333, 336, 337].includes(c.code) && p[0] !== -1) p[0] += offset;
                    else if (c.code === 335 && p[0] !== -1) c.parameters = p.map(v => v + offset);
                    else if (c.code === 339 && p[0] === 0) p[1] += offset;
                }
                parent.pages.push(copy);
            }
            parent.members.push(...troop.members.map(x => Object.assign({}, x)));
            merged++;
        }
    }
    return merged;
}

/**
 * The skeleton's system picture a game file stands for when only the case differs (the game's
 * iconset.png, MZ's IconSet.png): the game's picture takes the name the runtime loads, or on a
 * case-sensitive disk MZ's own would be drawn. Other paths come back unchanged.
 */
function systemTwin(out, found = () => {}) {
    if (!/[\\/]img[\\/]system$/i.test(path.dirname(out))) return out;
    const base = path.basename(out);
    const twin = fs.readdirSync(path.dirname(out)).find(n => n !== base && n.toLowerCase() === base.toLowerCase());
    if (!twin) return out;
    found();
    return path.join(path.dirname(out), twin);
}

/** Aliased audio whose file sits in another folder (an ME table playing a BGM file) is copied to the folder that plays it. */
function copyAliasedAudio(dest, aliases) {
    let copied = 0;
    for (const [kind, table] of Object.entries(aliases || {})) {
        for (const { name, from } of table.values()) {
            if (!from || from === kind) continue;
            const dir = path.join(dest, 'audio', from, path.dirname(name));
            if (!fs.existsSync(dir)) continue;
            for (const f of fs.readdirSync(dir)) {
                if (f.replace(/\.[^.]+$/, '').toLowerCase() !== path.basename(name).toLowerCase()) continue;
                const target = path.join(dest, 'audio', kind, path.dirname(name), f);
                if (fs.existsSync(target)) continue;
                fs.mkdirSync(path.dirname(target), { recursive: true });
                require('./EditorPaths.js').copyFile(path.join(dir, f), target);
                copied++;
            }
        }
    }
    return copied;
}

/** References spelled as their files are on disk (ProjectFiles.matchFileCase). */
const matchFileCase = (dest) => require('./ProjectFiles.js').matchFileCase(dest);

/**
 * Quests a game's journal script defined (a family's `quests(scripts, constants)`),
 * written as Reactor's own: data/ReactorQuests.json, edited in Database › Quests.
 * Returns how many.
 */
function writeFamilyQuests(dest, families, scriptTexts, constants) {
    const records = [];
    // Item names for reward texts, from the database the import already wrote.
    const table = (name) => { try { return JSON.parse(fs.readFileSync(path.join(dest, 'data', name + '.json'), 'utf8')) || []; } catch (_) { return []; } };
    const db = { items: table('Items'), weapons: table('Weapons'), armors: table('Armors') };
    for (const family of C.FAMILIES) {
        if (!families.has(family.key) || typeof family.quests !== 'function') continue;
        for (const q of family.quests(scriptTexts, constants, db) || []) {
            records.push({
                id: records.length + 1, name: q.name || q.key, key: q.key || '', category: q.category || '', iconIndex: q.iconIndex || 0, difficulty: '',
                from: q.from || '', location: q.location || '', description: q.description || '',
                objectives: (q.objectives || []).map(o => (typeof o === 'string' ? { text: o, hidden: false, switchId: 0 } : { text: String(o.text || ''), hidden: !!o.hidden, switchId: 0 })),
                rewards: (q.rewards || []).map(text => ({ text, hidden: false })),
                subtext: '', quotes: '', activation: { type: 'command', switchId: 0, variableId: 0, operator: '>=', value: 0 }, completion: { type: 'command', switchId: 0 },
                note: `<Imported from: ${family.key}>`
            });
        }
    }
    if (records.length) fs.writeFileSync(path.join(dest, 'data', 'ReactorQuests.json'), (typeof RRJson !== 'undefined' && RRJson.stringify ? RRJson.stringify([null].concat(records)) : JSON.stringify([null].concat(records), null, 2)));
    return records.length;
}

function open(folder, destination, options) {
    options = options || {};
    folder = path.resolve(folder);
    const src = source(folder);
    const ext = '.rvdata2';
    const data = (name) => { const b = src.read(`Data/${name}${ext}`); return b ? M.load(b) : null; };
    const ace = {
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
    // Main starts the game loop and never returns, so the sections after it never run.
    const mainAt = scripts.findIndex(s => s.name.trim() === 'Main');
    const active = mainAt >= 0 ? scripts.slice(0, mainAt) : scripts;
    // Settings the game makes before its first scene (screen size, default font) can be in Main itself.
    const settingsScripts = (mainAt >= 0 ? scripts.slice(0, mainAt + 1) : scripts).map(s => s.text);
    const custom = active.filter(s => s.text.trim() && !STOCK_SCRIPTS.has(s.name));
    const mapIds = (infos instanceof Map ? Array.from(infos.keys()) : Object.keys(infos)).map(Number).filter(n => n > 0).sort((a, b) => a - b);
    const title = String(system.game_title || '') || path.basename(folder);

    function inventory() {
        const count = (arr) => (arr || []).filter(Boolean).length;
        return {
            engine: 'RPG Maker VX Ace', title, archive: src.archive,
            database: Object.fromEntries(Object.entries(ace).map(([k, v]) => [k, count(v)])),
            maps: mapIds.length,
            scripts: { sections: scripts.length, custom: custom.length, customLines: custom.reduce((n, s) => n + s.text.split('\n').length, 0), names: custom.map(s => s.name) }
        };
    }

    // ---- writing the project ---------------------------------------------------
    function importProject() {
        const { PNG } = require('pngjs');
        const log = logger(options.log);
        const report = reporter(options.progress);
        const span = (from, to) => (done, total, status) => report(from + (to - from) * (total ? Math.min(1, done / total) : 1), status);
        const EditorPaths = require('./EditorPaths.js');
        const editorPackage = EditorPaths.editorPackage();
        const runtime = EditorPaths.runtime();
        const dest = path.resolve(destination);
        const mkdir = (p) => fs.mkdirSync(p, { recursive: true });
        const writeJson = (p, v) => fs.writeFileSync(p, JSON.stringify(v));
        const notes = {};
        const skipped = [];
        const images = {};
        const add = (bucket, key, n = 1) => { bucket[key] = (bucket[key] || 0) + n; };
        if (fs.existsSync(dest) && fs.readdirSync(dest).length && !options.force) throw new Error(`${dest} exists and is not empty.`);
        mkdir(dest);
        const t0 = Date.now();

        log(phrase('Copying the project skeleton and runtime…'), 'stage');
        report(0, phrase('Copying the project skeleton and runtime…'));
        const copyTree = (from, to) => {
            for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
                const s = path.join(from, entry.name), d = path.join(to, entry.name);
                if (entry.isDirectory()) { mkdir(d); copyTree(s, d); } else { mkdir(path.dirname(d)); require('./EditorPaths.js').copyFile(s, d); }
            }
        };
        EditorPaths.copySkeleton(dest, r => r.startsWith('js/'));
        mkdir(path.join(dest, 'js'));
        copyTree(runtime, path.join(dest, 'js'));
        require('./EditorPaths.js').copyFile(EditorPaths.skeletonFile('js/reactor_plugins.js'), path.join(dest, 'js', 'reactor_plugins.js'));
        for (const f of [...Object.values(GRAPHICS), ...Object.values(AUDIO), 'img/sv_actors', 'img/sv_enemies', 'movies']) mkdir(path.join(dest, f));

        log(phrase('Converting the database…'), 'stage');
        report(0.05, phrase('Converting the database…'));
        // Constants and families from every section: a game may carry its own code inside a stock one.
        const familyTexts = active.map(s => s.text);
        const constants = C.scriptConstants(familyTexts);
        // What the game's message scripts add, so their text codes convert (see RgssConvert.messageText).
        const scriptText = custom.map(s => s.text).join('\n');
        const messageCodes = {
            nameBox: /YEA-MessageSystem|\\\\N[CR]?<|\bname_window\b/i.test(scriptText),
            yeaIcons: /YEA-MessageSystem/.test(scriptText),
            messageFace: /Message Face Control|message_face_control/i.test(scriptText)
        };
        const nameTable = (records) => { const out = []; for (const r of records || []) if (r && r.id) out[r.id] = { name: String(r.name || ''), icon: Number(r.icon_index) || 0 }; return out; };
        const families = C.scriptFamilies(familyTexts);
        // VX Ace's own window layouts and drawing, which the script ports build on: installed first.
        // The buff icons' first numbers, where the game's own Game_BattlerBase moved them.
        const baseText = (active.find(x => x.name === 'Game_BattlerBase') || {}).text || '';
        const iconConst = (name, d) => { const m = new RegExp(name + '\\s*=\\s*(\\d+)').exec(baseText); return String(m ? Number(m[1]) : d); };
        families.basePlugins = [{ name: 'RR_AceCompat', parameters: () => ({ iconBuffStart: iconConst('ICON_BUFF_START', 64), iconDebuffStart: iconConst('ICON_DEBUFF_START', 80) }) }];
        C.setContext({ constants, messageCodes, families, names: { items: nameTable(ace.items), weapons: nameTable(ace.weapons), armors: nameTable(ace.armors), skills: nameTable(ace.skills), states: nameTable(ace.states) } });
        const db = C.database(ace, notes);
        // Music a script of the game's plays in place of what its events name.
        const aliases = C.audioAliases(custom.map(s => s.text));
        const aliased = (value) => { const n = C.applyAudioAliases(value, aliases); if (n) add(notes, 'audioAliased', n); return value; };
        aliased(db.troops); aliased(db.commonEvents);
        { const n = applyParamTables(db, scriptText, constants, (rel) => src.read(rel), skipped); if (n) add(notes, 'paramTables', n); }
        { const n = applyLargeTroops(db, scriptText); if (n) add(notes, 'largeTroops', n); }
        const files = { Actors: db.actors, Classes: db.classes, Skills: db.skills, Items: db.items, Weapons: db.weapons, Armors: db.armors, Enemies: db.enemies, Troops: db.troops, States: db.states, Animations: db.animations, CommonEvents: db.commonEvents, Tilesets: db.tilesets };
        for (const [file, records] of Object.entries(files)) writeJson(path.join(dest, 'data', `${file}.json`), records);
        const base = JSON.parse(fs.readFileSync(EditorPaths.skeletonFile('data/System.json'), 'utf8'));
        const sys = aliased(C.system(base, system, notes));
        const vocab = scripts.find(s => s.name === 'Vocab');
        if (vocab) Object.assign(sys.terms.messages, C.vocabMessages(vocab.text));
        // Fonts the game ships. The main font is the first its scripts name (Font.default_name) that RGSS
        // would find: a shipped file, or a Windows font every player had (Arial), drawn by that CSS family.
        // Ace's own default is VL Gothic.
        const fonts = src.files('Fonts').filter(f => /\.(ttf|otf|woff2?)$/i.test(f));
        const fontSettings = C.fontDefaults(settingsScripts, constants);
        const chosen = C.chooseFont(fontSettings.name, fonts) || C.chooseFont(['VL Gothic'], fonts);
        if (fonts.length) {
            mkdir(path.join(dest, 'fonts'));
            for (const f of fonts) fs.writeFileSync(path.join(dest, 'fonts', path.basename(f)), src.read('Fonts/' + f));
            sys.advanced.mainFontFilename = path.basename((chosen && chosen.file) || fonts[0]);
            add(images, 'Fonts', fonts.length);
        }
        let scale = 0.787;   // VL Gothic's, when the font is not shipped
        if (chosen && chosen.family) {
            sys.advanced.mainFontFilename = '';
            const quote = (n) => (/^[A-Za-z-]+$/.test(n) ? n : `"${n}"`);
            sys.advanced.fallbackFonts = [chosen.family, ...chosen.fallbacks].map(quote).concat(['sans-serif']).join(', ');
            scale = chosen.scale;
            add(notes, 'systemFont');
        } else {
            const mainFont = sys.advanced.mainFontFilename && fonts.find(f => path.basename(f) === sys.advanced.mainFontFilename);
            scale = (mainFont && C.rgssFontScale(src.read('Fonts/' + mainFont))) || scale;
        }
        // RGSS sizes a font by its cell, a browser by its em (see rgssFontScale).
        const rgssSize = typeof fontSettings.size === 'number' ? fontSettings.size : 24;
        sys.advanced.fontSize = Math.round(rgssSize * scale * 10) / 10;
        // \{ and \} step 8 RGSS units in Ace (MZ steps 12 px).
        sys.advanced.fontSizeStep = Math.round(8 * scale * 10) / 10;
        // Yanfly's message system draws the speaker's name without a window, over the message frame.
        const yeaName = (key, d) => { const v = constants[key]; return typeof v === 'number' ? v : d; };
        if (messageCodes.nameBox && /YEA-MessageSystem/.test(scriptText)) {
            sys.advanced.rrNameBox = { opacity: yeaName('NAME_WINDOW_OPACITY', 255), offsetX: yeaName('NAME_WINDOW_X_BUFFER', -20), offsetY: yeaName('NAME_WINDOW_Y_BUFFER', 0) };
        }
        // Runtime rules only an Ace game needs, switched on in its own data (an MV or MZ project never has them):
        // 32 px balloons, and [fN] character sheets when the game carries Victor Engine's Multi Frames.
        sys.rrBalloonSize = 32;

        if (custom.some(s => /\$imported\[:ve_multi_frames\]/.test(s.text))) { sys.rrMultiFrames = true; add(notes, 'multiFrames'); }
        // The screen the game's scripts resized to (most Ace games run at 640×480 through one).
        const screen = C.screenSize(settingsScripts, constants) || [544, 416];
        Object.assign(sys.advanced, { screenWidth: screen[0], screenHeight: screen[1], uiAreaWidth: screen[0], uiAreaHeight: screen[1] });
        if (fontSettings.outline === false) sys.advanced.textOutlineWidth = 0;
        // Shadowed text without an outline (Font.default_shadow): the runtime's 1 px drop shadow stands in for the outline.
        if (fontSettings.shadow === true && fontSettings.outline === false) Object.assign(sys.advanced, { textOutlineWidth: 1, rrTextShadow: true });
        // A "Skip Title" script: the game boots into a new game and has no title screen.
        if (C.skipsTitle(active.map(s => s.text))) { sys.rrSkipTitle = true; add(notes, 'skipTitle'); }
        sys.rrCharacterShiftY = 4;   // VX Ace lifts characters 4 px (shift_y); MZ's is 6
        // Yanfly's System Options names the Options command (on the menu, and on the title with Theo's add-on).
        if (typeof constants['YEA::SYSTEM::COMMAND_NAME'] === 'string') sys.terms.commands[11] = constants['YEA::SYSTEM::COMMAND_NAME'];
        // Ace lists choices in a window of their own (right of the message); a script that embeds them has its own port.
        sys.rrNoItemBackgrounds = true;   // the old engines draw no bar behind each item of a list, only the cursor
        Object.assign(sys, { rrRgssWindows: true, rrMapNameStays: true, rrTouchUiOff: true, rrRgssKeys: true });
        // Theo's Skip Missing Resources: a file the game names but lacks is skipped instead of stopping the game.
        if (/\[:Theo_SkipResource\]/.test(scriptText)) Object.assign(sys, { rrSkipMissingAudio: true, rrSkipMissingImages: true });   // rows one line tall, the map name through messages, no touch buttons, A/S/D as the X/Y/Z buttons
        sys.rrRgssFades = true;   // Ace's 30-frame fades, and the black held 15 frames on a transfer
        // RGSS shows its screen 1:1 and zooms sprites without smoothing: open at a whole-number scale and enlarge
        // with hard pixel edges, so text and window frames stay sharp.
        sys.advanced.screenScale = C.windowScale(sys.advanced.screenWidth, sys.advanced.screenHeight);
        sys.advanced.pixelatedRendering = true;
        writeJson(path.join(dest, 'data', 'System.json'), sys);

        log(phrase('Writing {count} maps and their events…', { count: mapIds.length }), 'stage');
        const mapProgress = span(0.12, 0.4);
        const mapInfos = C.mapInfos(infos);
        // Parallax-mapped ground, sky, light and shadow images (GDS Ultimate Parallax), named as the files are.
        const gds = C.gdsParallaxLayers(custom.map(s => s.text));
        const parallaxFiles = new Map(src.files('Graphics/Parallaxes').map(f => [f.replace(/\.png$/i, '').toLowerCase(), f.replace(/\.png$/i, '')]));
        const imageLayersFor = (id) => {
            if (!gds) return null;
            const out = [];
            for (const g of gds) {
                if (!g.maps.includes(id)) continue;
                const name = parallaxFiles.get(`${id}${g.suffix}`.toLowerCase());
                if (!name) { skipped.push(`Graphics/Parallaxes/${id}${g.suffix}: named by the parallax script but not shipped`); continue; }
                const suffix = name.slice(String(id).length);
                const layer = { name, layer: g.layer };
                if (g.variable) { layer.variable = g.variable; layer.variantName = `${id}-%1${suffix}`; }
                if (g.switch) layer.switch = g.switch;
                out.push(layer);
            }
            if (out.length) add(notes, 'imageLayerMap');
            return out.length ? out : null;
        };
        mapIds.forEach((id, index) => {
            const mapName = (mapInfos[id] && mapInfos[id].name) || '';
            mapProgress(index, mapIds.length, mapName ? phrase('Map {index} of {count}: {name}', { index: index + 1, count: mapIds.length, name: mapName }) : phrase('Map {index} of {count}', { index: index + 1, count: mapIds.length }));
            const raw = data(`Map${String(id).padStart(3, '0')}`);
            if (!raw) { skipped.push(`Data/Map${String(id).padStart(3, '0')}${ext}: missing`); return; }
            const json = aliased(C.map(raw, notes));
            const layers = imageLayersFor(id);
            if (layers) json.rrImageLayers = layers;
            writeJson(path.join(dest, 'data', `Map${String(id).padStart(3, '0')}.json`), json);
        });
        writeJson(path.join(dest, 'data', 'MapInfos.json'), mapInfos);

        log(phrase('Copying graphics, audio and movies…'), 'stage');
        const graphicsFolders = src.folders('Graphics');
        const plan = [];
        // The engine asks for name + ".png" / ".ogg"; an upper-case extension (wait1.PNG) only loads on a
        // case-insensitive disk, so it is written lower-case.
        const lowerExt = (f) => f.replace(/\.[A-Za-z0-9]+$/, (e) => e.toLowerCase());
        const rgssFrames = [];   // skins whose frame cell was kept (RGSS frames repeat their edges)
        for (const folderName of graphicsFolders) {
            const target = GRAPHICS[Object.keys(GRAPHICS).find(k => k.toLowerCase() === folderName.toLowerCase())] || ('img/' + folderName);
            if (!GRAPHICS[folderName]) add(notes, 'scriptGraphicsFolder');
            for (const f of src.files('Graphics/' + folderName)) plan.push(['Graphics/' + folderName + '/' + f, path.join(target, lowerExt(f)), folderName]);
        }
        for (const [folderName, target] of Object.entries(AUDIO)) for (const f of src.files('Audio/' + folderName)) plan.push(['Audio/' + folderName + '/' + f, path.join(target, lowerExt(f)), folderName]);
        for (const f of src.files('Movies')) plan.push(['Movies/' + f, path.join('movies', lowerExt(f)), 'Movies']);
        require('./ProjectFiles.js').refreshConvertedMedia(dest, plan.map(([, to]) => repairPath(to)));
        const assetProgress = span(0.4, 1);
        plan.forEach(([from, to, bucket], index) => {
            if (index % 10 === 0) assetProgress(index, plan.length, `${bucket}: ${path.basename(from)}`);
            if (/\.(txt|rtf|db|ini)$/i.test(from)) return;
            const bytes = src.read(from);
            if (!bytes) return;
            // Zero-byte files are placeholders a script plays something else for (see audioAliases).
            if (!bytes.length) { add(notes, 'emptyPlaceholder'); return; }
            let out = path.join(dest, repairPath(to.replace(/\\/g, '/')));
            mkdir(path.dirname(out));
            out = systemTwin(out, () => add(notes, 'systemFileCase'));
            // Ace's skins (Window.png and the others a game's scripts switch to, any 128 × 128 Window… in System)
            // in MZ's layout, each with its frame cell beside it for RGSS's repeating edges.
            if (/^Graphics\/System\/Window[^/]*\.png$/i.test(from)) {
                try {
                    const skin = PNG.sync.read(bytes), baseFile = EditorPaths.skeletonFile('img/system/Window.png');
                    if (skin.width !== 128 || skin.height !== 128) throw Object.assign(new Error('not a skin'), { notSkin: true });
                    const baseImg = fs.existsSync(baseFile) ? PNG.sync.read(fs.readFileSync(baseFile)) : null;
                    const rgba = (png) => ({ width: png.width, height: png.height, data: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.length) });
                    const write = (file, img) => { const png = new PNG({ width: img.width, height: img.height }); png.data = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length); fs.writeFileSync(file, PNG.sync.write(png)); };
                    write(out, C.windowSkin(rgba(skin), baseImg ? rgba(baseImg) : null));
                    write(out.replace(/\.png$/i, '_frame.png'), C.frameCell(rgba(skin), 64));
                    rgssFrames.push(path.basename(out).replace(/\.png$/i, ''));
                    add(images, bucket);
                    return;
                } catch (error) { if (!error.notSkin) skipped.push(`${from}: window skin ${error.message}`); }
            }
            fs.writeFileSync(out, bytes);
            add(images, bucket);
        });

        if (rgssFrames.length) {
            const sysFile = path.join(dest, 'data', 'System.json');
            const sysNow = JSON.parse(fs.readFileSync(sysFile, 'utf8'));
            sysNow.rrRgssFrames = rgssFrames;
            writeJson(sysFile, sysNow);
        }
        copyAliasedAudio(dest, aliases);
        { const n = require('./ProjectFiles.js').copyAcrossAudio(dest); if (n) add(notes, 'audioCopiedAcross', n); }
        { const n = matchFileCase(dest); if (n) add(notes, 'fileNameCase', n); }
        { const n = require('./ProjectFiles.js').raisePictureLimit(dest); if (n) add(notes, 'pictureLimitRaised', n); }
        { const n = require('./ProjectFiles.js').clearMissingSystemFiles(dest); if (n) add(notes, 'systemFileCleared', n); }
        { const n = writeFamilyQuests(dest, families, custom.map(s => s.text), constants); if (n) add(notes, 'questsImported', n); }
        // A game that keeps its text in Local/<Language>.csv files under keys: the chosen language goes into the data.
        if (KL.usedBy(familyTexts)) {
            const langs = KL.languages((dir) => src.files(dir));
            if (langs.length) {
                const language = langs.find(l => l.toLowerCase() === String(options.language || '').toLowerCase()) || KL.shippedLanguage((rel) => src.read(rel), M, langs, familyTexts);
                log(phrase('Writing the {language} text into the data…', { language }), 'stage');
                const n = KL.bakeProject(dest, KL.load(language, (rel) => src.read(rel), (dir) => src.files(dir)), fs);
                add(notes, 'keyedTextResolved', n);
                families.extraPlugins = (families.extraPlugins || []).concat([{ name: 'RR_KeyedLocalization', parameters: () => ({ language }) }]);
            }
        }
        const installed = installPlugins(dest, families, constants, familyTexts, skipped, log, (rel) => src.read(rel), (dir) => src.files(dir));

        // The game's own Ruby, kept beside the project for whoever ports it by hand.
        if (custom.length) {
            const dir = path.join(dest, 'legacy', 'Scripts');
            mkdir(dir);
            custom.forEach((s, i) => fs.writeFileSync(path.join(dir, `${String(i + 1).padStart(3, '0')} ${s.name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'Untitled'}.rb`), s.text));
        }

        // Identity.
        const pkg = JSON.parse(fs.readFileSync(path.join(dest, 'package.json'), 'utf8'));
        pkg.name = require('./ProjectFiles.js').packageName(title);
        pkg.version = editorPackage.version;
        const [sw, sh] = [sys.advanced.screenWidth, sys.advanced.screenHeight];
        const [ww, wh] = [sw * sys.advanced.screenScale, sh * sys.advanced.screenScale];
        pkg.window = Object.assign({}, pkg.window, { title, width: ww, height: wh, min_width: sw, min_height: sh });
        pkg['chromium-args'] = `--force-color-profile=srgb --window-size=${ww},${wh}`;
        writeJson(path.join(dest, 'package.json'), pkg);
        const now = new Date().toISOString();
        writeJson(path.join(dest, 'project.rpgreactor'), { name: title, version: editorPackage.version, engine: 'RPG Reactor', engineVersion: editorPackage.version, imported: true, importedFrom: 'RPG Maker VX Ace', importedAt: now, created: now, modified: now });

        const summary = { source: folder, engine: 'RPG Maker VX Ace', archive: src.archive, title, writtenAt: now, ms: Date.now() - t0, maps: mapIds.length, approximations: notes, files: images, skipped, scripts: inventory().scripts, plugins: installed.map(p => p.name) };
        // Files the game names that are nowhere: listed for the author (MIDI and movies converting later still count as present).
        summary.missingFiles = require('./ProjectFiles.js').missingList(dest);
        summary.missingMapReferences = options.maps && options.maps.length ? [] : require('./ProjectFiles.js').missingMapReferences(dest);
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
        const ruby = (notes.rubyScript || 0) + (notes.moveRouteScript || 0) + (notes.rubyCondition || 0) + (notes.rubyOperand || 0);
        if (notes.rubyTranslated || ruby) log(phrase('  Ruby in events: {translated} translated to JavaScript, {kept} kept as comments (they call the game\'s own scripts).', { translated: notes.rubyTranslated || 0, kept: ruby }), ruby ? 'warn' : 'info');
        if (custom.length) log(phrase('  {count} script sections of the game\'s own ({lines} lines of Ruby) are in legacy/Scripts; their behaviour needs a plugin or a hand port.', { count: custom.length, lines: summary.scripts.customLines }), 'warn');
        if (notes.scriptGraphicsFolder) log(phrase('  {count} graphics folders only the game\'s scripts used were copied under img/.', { count: notes.scriptGraphicsFolder }), 'info');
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

module.exports = { open, report, importProject, source, installPlugins, applyParamTables, applyLargeTroops, systemTwin, writeFamilyQuests, copyAliasedAudio, matchFileCase, repairName, repairPath, iniText, STOCK_SCRIPTS, GRAPHICS, AUDIO };
