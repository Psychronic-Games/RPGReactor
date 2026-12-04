/**
 * Where each switch and variable is used, for the Database's Switches & Variables page: map events (their page
 * conditions and commands), common events (their trigger switch and commands) and troops (their battle event
 * conditions and commands).
 *
 * Read from the event data, with the parameter layouts of the runtime's Game_Interpreter
 * (runtime/reactor_objects_interpreter.js); scripts are read for `$gameSwitches` and `$gameVariables` calls
 * with a plain number. Plugin commands and note boxes are not read: their meaning belongs to the plugin.
 *
 * The open map is read from memory (its unsaved edits included), the other maps from their files, a few per frame.
 *
 *   RRSwitchVariableUses.commandRefs(code, params)   [[kind, id], ...] for one command ('switch' | 'variable')
 *   RRSwitchVariableUses.scan(source)                an index of every use in { maps, commonEvents, troops }
 *   RRSwitchVariableUses.collect(options)            the same for the open project, read without blocking (a Promise)
 */
(function(root) {
    'use strict';

    // A Control Switches or Control Variables range wider than this is read only to here (a slip of the number).
    const RANGE_LIMIT = 5000;

    // Event command names as EventCommandList prints them (I18n.tEventCommandName translates them).
    const COMMAND_NAMES = {
        103: 'Input Number', 104: 'Select Item', 111: 'Conditional Branch', 121: 'Control Switches', 122: 'Control Variables',
        125: 'Change Gold', 126: 'Change Items', 127: 'Change Weapons', 128: 'Change Armors', 201: 'Transfer Player',
        202: 'Set Vehicle Location', 203: 'Set Event Location', 231: 'Show Picture', 232: 'Move Picture', 285: 'Get Location Info',
        311: 'Change HP', 312: 'Change MP', 313: 'Change State', 314: 'Recover All', 315: 'Change EXP', 316: 'Change Level',
        205: 'Set Movement Route', 301: 'Battle Processing', 357: 'Plugin Command', 317: 'Change Parameter', 318: 'Change Skill', 326: 'Change TP', 331: 'Change Enemy HP', 332: 'Change Enemy MP',
        342: 'Change Enemy TP', 355: 'Script', 655: 'Script'
    };

    const SCRIPT_CALL = /\$game(Switches|Variables)\s*\.\s*(?:value|setValue)\s*\(\s*(\d+)\s*[,)]/g;

    function scriptRefs(text, out = []) {
        if (typeof text !== 'string' || text.indexOf('$game') < 0) return out;
        SCRIPT_CALL.lastIndex = 0;
        let match;
        while ((match = SCRIPT_CALL.exec(text))) out.push([match[1] === 'Switches' ? 'switch' : 'variable', Number(match[2])]);
        return out;
    }

    /** The switches and variables one event command reads or sets: [[kind, id], ...]. */
    /** A movement route's uses: Switch ON (27) and Switch OFF (28) by number, and what its Script steps (45) name. */
    function routeRefs(route, out = []) {
        for (const step of (route && Array.isArray(route.list) ? route.list : [])) {
            if (!step) continue;
            if (step.code === 27 || step.code === 28) out.push(['switch', Number(step.parameters && step.parameters[0])]);
            else if (step.code === 45) scriptRefs(step.parameters && step.parameters[0], out);
        }
        return out;
    }

    /** The switches and variables Reactor's own commands name in their settings. */
    function reactorRefs(name, args, out = []) {
        const a = args && typeof args === 'object' ? args : {};
        const id = value => Math.round(Number(value));
        if (name === 'StartMapBattle' || name === 'ChangeBattleGoal') {
            if (a.objective === 'switch') out.push(['switch', id(a.goalSwitchId)]);
            if (a.objective === 'variable') out.push(['variable', id(a.goalVariableId)]);
            if (name === 'StartMapBattle') out.push(['variable', id(a.resultVariable)]);
        } else if (name === 'SpawnUnit') {
            if (a.at === 'variables') { out.push(['variable', id(a.x)]); out.push(['variable', id(a.y)]); }
        } else if (name === 'ScopedWait' || name === 'WaitForModelAnimation') {
            if (a.mode === 'switch') out.push(['switch', id(a.switchId)]);
            if (a.mode === 'variable') out.push(['variable', id(a.variableId)]);
        } else if (name === 'CharacterCreation') {
            out.push(['switch', id(a.switchId)]);
        }
        return out;
    }

    function commandRefs(code, params) {
        const p = Array.isArray(params) ? params : [];
        const out = [];
        const v = id => out.push(['variable', id]);
        const range = (kind, from, to) => {
            const a = Math.min(from, to), b = Math.min(Math.max(from, to), a + RANGE_LIMIT);
            for (let id = a; id <= b; id++) out.push([kind, id]);
        };
        switch (code) {
            case 103: case 104: v(p[0]); break;
            case 111:
                if (p[0] === 0) out.push(['switch', p[1]]);
                else if (p[0] === 1) { v(p[1]); if (p[2] !== 0) v(p[3]); }
                else if (p[0] === 12) scriptRefs(p[1], out);
                break;
            case 121: range('switch', p[0], p[1]); break;
            case 122: range('variable', p[0], p[1]); if (p[3] === 1) v(p[4]); else if (p[3] === 4) scriptRefs(p[4], out); break;
            case 125: if (p[1] === 1) v(p[2]); break;
            case 126: case 127: case 128: if (p[2] === 1) v(p[3]); break;
            case 201: if (p[0] === 1) { v(p[1]); v(p[2]); v(p[3]); } break;
            case 202: if (p[1] === 1) { v(p[2]); v(p[3]); v(p[4]); } break;
            case 203: if (p[1] === 1) { v(p[2]); v(p[3]); } break;
            // A movement route's Switch ON / OFF steps and its scripts (the game reads the route on the 205;
            // its 505 rows only show it in the list).
            case 205: routeRefs(p[1], out); break;
            case 231: case 232: if (p[3] === 1) { v(p[4]); v(p[5]); } break;
            case 285: v(p[0]); if (p[2] === 1) { v(p[3]); v(p[4]); } break;
            case 301: if (p[0] === 1) v(p[1]); break;
            case 311: case 312: case 315: case 316: case 326:
                if (p[0] === 1) v(p[1]);
                if (p[3] === 1) v(p[4]);
                break;
            case 313: case 314: case 318: if (p[0] === 1) v(p[1]); break;
            case 317: if (p[0] === 1) v(p[1]); if (p[4] === 1) v(p[5]); break;
            case 331: case 332: case 342: if (p[2] === 1) v(p[3]); break;
            case 355: case 655: scriptRefs(p[0], out); break;
            case 357: if (p[0] === 'RPGReactor') reactorRefs(p[1], p[3], out); break;
        }
        return out.filter(([, id]) => Number.isInteger(id) && id > 0);
    }

    class Index {
        constructor() {
            this.switch = new Map();
            this.variable = new Map();
        }

        add(kind, id, use) {
            const map = this[kind];
            if (!map || !Number.isInteger(id) || id <= 0) return;
            let list = map.get(id);
            if (!list) map.set(id, list = []);
            // One command naming the same number twice (Transfer Player by variables 5, 5, 6) is one use.
            const last = list[list.length - 1];
            if (last && last.key === use.key) return;
            list.push(use);
        }

        uses(kind, id) {
            return (this[kind] && this[kind].get(id)) || [];
        }

        /** Every use from one source (a map, the common events, the troops) is dropped, to be read again. */
        drop(source) {
            for (const map of [this.switch, this.variable]) {
                for (const [id, list] of map) {
                    const kept = list.filter(use => use.source !== source);
                    if (kept.length) map.set(id, kept); else map.delete(id);
                }
            }
        }
    }

    function scanCommands(index, list, base) {
        if (!Array.isArray(list)) return;
        list.forEach((command, at) => {
            if (!command) return;
            for (const [kind, id] of commandRefs(command.code, command.parameters)) {
                index.add(kind, id, Object.assign({}, base, {
                    what: 'command', code: command.code, command: at,
                    key: `${base.source}|${base.eventId || base.id || 0}|${base.page ?? ''}|${at}`
                }));
            }
        });
    }

    function scanMap(index, mapId, mapName, map) {
        const source = `map:${mapId}`;
        for (const event of (map && map.events) || []) {
            if (!event) continue;
            (event.pages || []).forEach((page, pageIndex) => {
                if (!page) return;
                const base = { source, area: 'map', mapId, mapName: mapName || '', eventId: event.id, eventName: event.name || '', page: pageIndex };
                const c = page.conditions || {};
                const condition = (kind, id) => index.add(kind, id, Object.assign({}, base, { what: 'condition', key: `${source}|${event.id}|${pageIndex}|c${kind}${id}` }));
                if (c.switch1Valid) condition('switch', c.switch1Id);
                if (c.switch2Valid) condition('switch', c.switch2Id);
                if (c.variableValid) condition('variable', c.variableId);
                // The page's own route (Autonomous Movement: Custom).
                routeRefs(page.moveRoute).filter(([, id]) => Number.isInteger(id) && id > 0).forEach(([kind, id]) => index.add(kind, id,
                    Object.assign({}, base, { what: 'route', key: `${source}|${event.id}|${pageIndex}|route${kind}${id}` })));
                scanCommands(index, page.list, base);
            });
        }
    }

    function scanCommonEvents(index, commonEvents) {
        for (const event of commonEvents || []) {
            if (!event) continue;
            const base = { source: 'commonEvents', area: 'commonEvent', id: event.id, name: event.name || '' };
            // A trigger of Autorun (1) or Parallel (2) runs while its switch is on.
            if ((event.trigger === 1 || event.trigger === 2) && event.switchId > 0) {
                index.add('switch', event.switchId, Object.assign({}, base, { what: 'trigger', key: `commonEvents|${event.id}|t` }));
            }
            scanCommands(index, event.list, base);
        }
    }

    function scanTroops(index, troops) {
        for (const troop of troops || []) {
            if (!troop) continue;
            (troop.pages || []).forEach((page, pageIndex) => {
                if (!page) return;
                const base = { source: 'troops', area: 'troop', id: troop.id, name: troop.name || '', page: pageIndex };
                const c = page.conditions || {};
                if (c.switchValid) index.add('switch', c.switchId, Object.assign({}, base, { what: 'condition', key: `troops|${troop.id}|${pageIndex}|c` }));
                scanCommands(index, page.list, base);
            });
        }
    }

    /** Every use in `{ maps: [{ id, name, data }], commonEvents, troops }`, at once (the tests, a small project). */
    function scan(source = {}) {
        const index = new Index();
        scanCommonEvents(index, source.commonEvents);
        scanTroops(index, source.troops);
        for (const map of source.maps || []) scanMap(index, map.id, map.name, map.data);
        return index;
    }

    /**
     * The open project's uses, read a few maps per frame. `options`: `db` (the DatabaseManager), `projectPath`,
     * `currentMap` (the open map, read from memory), `onProgress(index, done, total)` after each batch,
     * `cancelled()` to stop. Resolves with the index.
     */
    function collect(options = {}) {
        const index = new Index();
        const db = options.db;
        const data = (db && db.data) || {};
        scanCommonEvents(index, data.commonEvents);
        scanTroops(index, data.troops);
        const infos = (db && db.getMapInfos && db.getMapInfos()) || [];
        const current = options.currentMap;
        const queue = infos.filter(info => info && info.id);
        const total = queue.length;
        let done = 0;
        const fs = typeof require === 'function' ? require('fs') : null, path = typeof require === 'function' ? require('path') : null;
        return new Promise(resolve => {
            const step = () => {
                if (options.cancelled && options.cancelled()) { resolve(index); return; }
                const started = Date.now();
                while (queue.length && Date.now() - started < 12) {
                    const info = queue.shift();
                    done++;
                    let map = null;
                    if (current && current.id === info.id) map = current;
                    else if (fs && options.projectPath) {
                        try { map = JSON.parse(fs.readFileSync(path.join(options.projectPath, 'data', `Map${String(info.id).padStart(3, '0')}.json`), 'utf8')); } catch (_) { map = null; }
                    }
                    if (map) scanMap(index, info.id, info.name, map);
                }
                if (options.onProgress) options.onProgress(index, done, total);
                if (queue.length) setTimeout(step, 0); else resolve(index);
            };
            step();
        });
    }

    const api = { commandRefs, scriptRefs, routeRefs, reactorRefs, scan, collect, Index, COMMAND_NAMES, RANGE_LIMIT };
    root.RRSwitchVariableUses = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
