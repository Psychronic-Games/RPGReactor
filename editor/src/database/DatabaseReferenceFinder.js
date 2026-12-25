/**
 * DatabaseReferenceFinder - answers "what else in the database points at this
 * entry?" for the database list's Referenced by command.
 *
 * Scope is deliberately narrow: structured fields of the database records
 * themselves. Two things are out on purpose.
 *   - Note boxes. A note is free text whose meaning belongs to whichever
 *     plugin reads it, so nothing here could resolve `<Aura State: 12>` to
 *     state 12 without guessing at a syntax the editor does not own.
 *   - Map events. They live in Map###.json, not in the database, and would
 *     mean reading every map file off disk to answer one context-menu click.
 *     A map's music and battle music sequences live there too, for the same
 *     reason unlisted.
 *
 * Command parameter layouts are taken from the Reactor runtime's own
 * Game_Interpreter (runtime/reactor_objects_interpreter.js), not from memory of MZ.
 */
class DatabaseReferenceFinder {

    /** Types a lookup can be run on. */
    static get targetTypes() {
        return ['actors', 'classes', 'skills', 'items', 'weapons', 'armors',
            'enemies', 'troops', 'states', 'animations', 'tilesets', 'commonEvents', 'actionSequences', 'musicSequences'];
    }

    /**
     * Trait codes that carry a database id in `dataId`. The rest either carry
     * a System type id (elements, skill/weapon/armor/equip types) or no id at
     * all, and System types are not list entries.
     */
    static get traitRefs() {
        return {
            13: { type: 'states', where: 'State Rate' },
            14: { type: 'states', where: 'State Resist' },
            32: { type: 'states', where: 'Attack State' },
            35: { type: 'skills', where: 'Attack Skill' },
            43: { type: 'skills', where: 'Add Skill' },
            44: { type: 'skills', where: 'Seal Skill' }
        };
    }

    /** Effect codes that carry a database id in `dataId`. */
    static get effectRefs() {
        return {
            21: { type: 'states', where: 'Add State' },
            22: { type: 'states', where: 'Remove State' },
            43: { type: 'skills', where: 'Learn Skill' },
            44: { type: 'commonEvents', where: 'Common Event' }
        };
    }

    /** Enemy drop `kind`, 1-based, as Game_Enemy.makeDropItems reads it. */
    static get dropKinds() {
        return { 1: 'items', 2: 'weapons', 3: 'armors' };
    }

    constructor(databaseManager) {
        this.databaseManager = databaseManager;
    }

    /**
     * Every database record that references (targetType, targetId).
     *
     * @returns {Array<{type: string, id: number, where: string,
     *                  whereKind: 'text'|'eventCommand', page: number|null,
     *                  count: number}>}
     *   `type`/`id` locate the referring record ('system' with id 0 for
     *   System.json). `where` is an English phrase naming the field, which
     *   the caller translates through the matching I18n entry point:
     *   tEventCommandName for 'eventCommand', tText otherwise. Repeats of the
     *   same site collapse into one row with `count` above 1.
     */
    findReferences(targetType, targetId) {
        const id = Number(targetId);
        if (!DatabaseReferenceFinder.targetTypes.includes(targetType)) return [];
        if (!Number.isInteger(id) || id <= 0) return [];

        const found = new Map();
        this.scan((hit) => {
            if (hit.refType !== targetType || hit.refId !== id) return;
            // Self-reference is noise: a skill whose effect learns itself
            // still is not "referenced by" anything the author can navigate to.
            if (hit.type === targetType && hit.id === id) return;
            // JSON rather than a joined string: `where` is a phrase with
            // spaces in it, so no plain separator is safely outside the parts.
            const key = JSON.stringify([hit.type, hit.id, hit.where, hit.page ?? null]);
            const existing = found.get(key);
            if (existing) { existing.count++; return; }
            found.set(key, {
                type: hit.type,
                id: hit.id,
                where: hit.where,
                whereKind: hit.whereKind || 'text',
                page: hit.page ?? null,
                count: 1
            });
        });
        return Array.from(found.values());
    }

    /**
     * Walk every structured reference in the database once, reporting each as
     * {type, id, refType, refId, where, whereKind, page}. Kept separate from
     * findReferences so the traversal can be exercised on its own.
     */
    scan(visit) {
        const emit = (type, id, refType, refId, where, options = {}) => {
            if (!refType || !Number.isInteger(refId) || refId <= 0) return;
            visit({ type, id, refType, refId, where, whereKind: options.whereKind || 'text', page: options.page ?? null });
        };

        for(const kind of ['skills','items','weapons','actors','enemies'])for(const [id,binding] of Object.entries(this.databaseManager.data?.battlePresentation?.[kind]||{})){
            if(binding.mode==='sequence')emit(kind,Number(id),'actionSequences',binding.sequenceId,'Action Sequence');
            if(kind==='actors'&&binding.unarmed?.mode==='sequence')emit(kind,Number(id),'actionSequences',binding.unarmed.sequenceId,'Unarmed Attack Sequence');
        }
        this._records('actionSequences').forEach(sequence=>{
            for(const step of sequence.steps||[])if(step.type==='animation')emit('actionSequences',sequence.id,'animations',step.animationId,'Animation');
        });

        // Hit Animations (rrHitAnimations: animation ids by outcome).
        const hitAnimations = (type, id, record) => {
            for (const animationId of Object.values(record?.rrHitAnimations || {})) emit(type, id, 'animations', Number(animationId), 'Hit Animations');
        };
        for (const type of ['skills', 'items', 'weapons', 'enemies']) this._records(type).forEach(entry => hitAnimations(type, entry.id, entry));
        hitAnimations('system', 0, this.databaseManager?.getSystem?.());
        for (const [id, record] of Object.entries(this.databaseManager?.getSystem?.()?.rrElements || {})) hitAnimations('elements', Number(id), record);

        this._records('actors').forEach(actor => {
            emit('actors', actor.id, 'classes', actor.classId, 'Class');
            this._equipBindings(actor).forEach(({ etypeId, slotIndex }) => {
                // initEquips binds slot to $dataWeapons when the slot's equip
                // type is 1, and to $dataArmors otherwise.
                emit('actors', actor.id, etypeId === 1 ? 'weapons' : 'armors',
                    Number(actor.equips?.[slotIndex]), 'Equipment');
            });
            this._traits('actors', actor, emit);
        });

        this._records('classes').forEach(klass => {
            (klass.learnings || []).forEach(learning => {
                emit('classes', klass.id, 'skills', Number(learning?.skillId), 'Learnable Skills');
            });
            this._traits('classes', klass, emit);
        });

        for (const type of ['skills', 'items']) {
            this._records(type).forEach(entry => {
                emit(type, entry.id, 'animations', Number(entry.animationId), 'Animation');
                (entry.effects || []).forEach(effect => {
                    const ref = DatabaseReferenceFinder.effectRefs[effect?.code];
                    // dataId 0 on Add/Remove State means the attacker's own
                    // normal-attack state, which is not a state id.
                    if (ref) emit(type, entry.id, ref.type, Number(effect.dataId), ref.where);
                });
            });
        }

        this._records('weapons').forEach(weapon => {
            emit('weapons', weapon.id, 'animations', Number(weapon.animationId), 'Animation');
            this._traits('weapons', weapon, emit);
        });

        this._records('armors').forEach(armor => this._traits('armors', armor, emit));
        this._records('states').forEach(state => this._traits('states', state, emit));

        this._records('enemies').forEach(enemy => {
            (enemy.actions || []).forEach(action => {
                // A row with no skill and an rrItemId uses that item (Enemy Items).
                if (!(Number(action?.skillId) > 0) && Number(action?.rrItemId) > 0) {
                    emit('enemies', enemy.id, 'items', Number(action.rrItemId), 'Action Patterns');
                } else {
                    emit('enemies', enemy.id, 'skills', Number(action?.skillId), 'Action Patterns');
                }
            });
            (enemy.rrItems || []).forEach(row => {
                if (Number(row?.itemId) > 0) emit('enemies', enemy.id, 'items', Number(row.itemId), 'Items');
            });
            (enemy.dropItems || []).forEach(drop => {
                const type = DatabaseReferenceFinder.dropKinds[drop?.kind];
                if (type) emit('enemies', enemy.id, type, Number(drop.dataId), 'Drop Items');
            });
            (enemy.rrEquipment || []).forEach(row => {
                const type = DatabaseReferenceFinder.dropKinds[row?.kind];
                if (type && Number(row.itemId) > 0) emit('enemies', enemy.id, type, Number(row.itemId), 'Equipment');
            });
            this._traits('enemies', enemy, emit);
        });

        this._records('troops').forEach(troop => {
            const battleMusic = /^library:(\d+)$/.exec(String(troop.battleBgm?.sequence || ''));
            if (battleMusic) emit('troops', troop.id, 'musicSequences', Number(battleMusic[1]), 'Battle Music');
            (troop.members || []).forEach(member => {
                emit('troops', troop.id, 'enemies', Number(member?.enemyId), 'Members');
            });
            (troop.pages || []).forEach((page, index) => {
                const pageNumber = index + 1;
                if (page?.conditions?.actorValid) {
                    emit('troops', troop.id, 'actors', Number(page.conditions.actorId),
                        'Conditions', { page: pageNumber });
                }
                this._commands('troops', troop.id, page?.list, emit, pageNumber);
            });
        });

        this._records('commonEvents').forEach(event => {
            this._commands('commonEvents', event.id, event.list, emit, null);
        });

        const system = this.databaseManager?.getSystem?.();
        (system?.partyMembers || []).forEach(actorId => {
            emit('system', 0, 'actors', Number(actorId), 'Starting Party');
        });
        const hooks = system?.rrCommonEventHooks;
        if (hooks && typeof hooks === 'object') {
            Object.values(hooks).forEach(ceId => {
                if (Number(ceId) > 0) emit('system', 0, 'commonEvents', Number(ceId), 'Common Event Hooks');
            });
        }
    }

    /** Live records of one list type, skipping the reserved id-0 slot. */
    _records(type) {
        const list = this.databaseManager?.data?.[type];
        if (!Array.isArray(list)) return [];
        return list.filter(entry => entry && Number.isInteger(entry.id) && entry.id > 0);
    }

    _traits(type, entry, emit) {
        (entry.traits || []).forEach(trait => {
            const ref = DatabaseReferenceFinder.traitRefs[trait?.code];
            if (ref) emit(type, entry.id, ref.type, Number(trait.dataId), ref.where);
        });
    }

    /**
     * An actor's {etypeId, slotIndex} pairs. Uses the shared resolver so a
     * class `<equip slots>` note and Dual Wield land on the same slots the
     * actor editor shows; falls back to the engine default when the helper
     * is not loaded (tests that exercise the finder alone).
     */
    _equipBindings(actor) {
        const equips = Array.isArray(actor?.equips) ? actor.equips : [];
        if (typeof RREquipSlots !== 'undefined' && RREquipSlots.resolveInitialBindings) {
            return RREquipSlots.resolveInitialBindings(
                this.databaseManager, null, actor, this._isDualWield(actor));
        }
        return equips.map((_, slotIndex) => ({ etypeId: slotIndex + 1, slotIndex }));
    }

    /** Trait 55 (Slot Type) with dataId 1 is Dual Wield, on actor or class. */
    _isDualWield(actor) {
        const dualWield = traits => (traits || []).some(t => t && t.code === 55 && t.dataId === 1);
        if (dualWield(actor?.traits)) return true;
        return dualWield(this.databaseManager?.getClass?.(actor?.classId)?.traits);
    }

    _commands(type, id, list, emit, page) {
        if (!Array.isArray(list)) return;
        list.forEach(command => {
            if (!command || !Array.isArray(command.parameters)) return;
            const name = DatabaseReferenceFinder.commandNames[command.code];
            if (!name) return;
            DatabaseReferenceFinder.commandReferences(command.code, command.parameters)
                .forEach(ref => emit(type, id, ref.type, ref.id, name, { whereKind: 'eventCommand', page }));
        });
    }

    /**
     * Event command names, as EventCommandList prints them, for the commands
     * this finder reads. tEventCommandName translates them.
     */
    static get commandNames() {
        return {
            111: 'Conditional Branch', 117: 'Common Event', 122: 'Control Variables',
            132: 'Change Battle BGM', 126: 'Change Items',
            127: 'Change Weapons', 128: 'Change Armors', 129: 'Change Party Member',
            212: 'Show Animation', 282: 'Change Tileset', 301: 'Battle Processing',
            302: 'Shop Processing', 605: 'Shop Processing', 303: 'Name Input Processing',
            311: 'Change HP', 312: 'Change MP', 313: 'Change State', 314: 'Recover All',
            315: 'Change EXP', 316: 'Change Level', 317: 'Change Parameter',
            318: 'Change Skill', 319: 'Change Equipment', 320: 'Change Name',
            321: 'Change Class', 322: 'Change Actor Images', 324: 'Change Nickname',
            325: 'Change Profile', 326: 'Change TP', 333: 'Change Enemy State',
            336: 'Enemy Transform', 337: 'Show Battle Animation', 339: 'Force Action'
        };
    }

    /**
     * Database ids one event command names directly. Commands that reach a
     * record through a variable are skipped: the id is not in the data.
     */
    static commandReferences(code, params) {
        const refs = [];
        const push = (type, id) => {
            const value = Number(id);
            if (Number.isInteger(value) && value > 0) refs.push({ type, id: value });
        };
        // Change HP/MP/TP/EXP/Level/Parameter/State/Skill/Recover All share a
        // leading (0 = direct actor id, 1 = variable) selector.
        const actorEx = () => { if (params[0] === 0) push('actors', params[1]); };

        switch (code) {
            case 111:
                switch (params[0]) {
                    case 4: // Actor
                        push('actors', params[1]);
                        if (params[2] === 2) push('classes', params[3]);
                        else if (params[2] === 3) push('skills', params[3]);
                        else if (params[2] === 4) push('weapons', params[3]);
                        else if (params[2] === 5) push('armors', params[3]);
                        else if (params[2] === 6) push('states', params[3]);
                        break;
                    case 5: if (params[2] === 1) push('states', params[3]); break; // Enemy state
                    case 8: push('items', params[1]); break;
                    case 9: push('weapons', params[1]); break;
                    case 10: push('armors', params[1]); break;
                }
                break;
            case 117: push('commonEvents', params[0]); break;
            case 122:
                if (params[3] === 3) {
                    const gameData = { 0: 'items', 1: 'weapons', 2: 'armors', 3: 'actors' }[params[4]];
                    if (gameData) push(gameData, params[5]);
                }
                break;
            case 132: {
                const match = /^library:(\d+)$/.exec(String(params[0]?.sequence || ''));
                if (match) push('musicSequences', match[1]);
                break;
            }
            case 126: push('items', params[0]); break;
            case 127: push('weapons', params[0]); break;
            case 128: push('armors', params[0]); break;
            case 129: push('actors', params[0]); break;
            case 212: push('animations', params[1]); break;
            case 282: push('tilesets', params[0]); break;
            case 301: if (params[0] === 0) push('troops', params[1]); break;
            case 302: case 605: {
                const goods = { 0: 'items', 1: 'weapons', 2: 'armors' }[params[0]];
                if (goods) push(goods, params[1]);
                break;
            }
            case 303: push('actors', params[0]); break;
            case 311: case 312: case 314: case 315: case 316: case 317: case 326:
                actorEx();
                break;
            case 313: actorEx(); push('states', params[3]); break;
            case 318: actorEx(); push('skills', params[3]); break;
            case 319:
                push('actors', params[0]);
                // changeEquipById picks weapons only for a slot whose equip
                // type is 1; without the actor's slot list that is the honest
                // approximation, and it is right for every default layout.
                push(params[1] === 1 ? 'weapons' : 'armors', params[2]);
                break;
            case 320: case 322: case 324: case 325: push('actors', params[0]); break;
            case 321: push('actors', params[0]); push('classes', params[1]); break;
            case 333: push('states', params[2]); break;
            case 336: push('enemies', params[1]); break;
            case 337: push('animations', params[1]); break;
            case 339:
                if (params[0] === 1) push('actors', params[1]);
                push('skills', params[2]);
                break;
        }
        return refs;
    }

    /**
     * Remap one event command's structured database references in place (or count
     * them when `dryRun` is true). Supports one-way redirect (`fromId -> toId`)
     * and collision-free swaps (`swap: true`).
     */
    static remapCommandParameters(code, params, targetType, fromId, toId, options = {}) {
        const src = Number(fromId);
        const dst = Number(toId);
        if (!Array.isArray(params)
            || !Number.isInteger(src) || src <= 0
            || !Number.isInteger(dst) || dst <= 0
            || src === dst) {
            return 0;
        }
        const dryRun = !!options.dryRun;
        const swap = !!options.swap;
        const mapId = value => {
            const n = Number(value);
            if (!Number.isInteger(n) || n <= 0) return null;
            if (n === src) return dst;
            if (swap && n === dst) return src;
            return null;
        };
        let changes = 0;
        const touch = (type, index) => {
            if (type !== targetType) return;
            const next = mapId(params[index]);
            if (next === null) return;
            changes++;
            if (!dryRun) params[index] = next;
        };
        const actorEx = () => { if (params[0] === 0) touch('actors', 1); };

        switch (code) {
            case 111:
                switch (params[0]) {
                    case 4:
                        touch('actors', 1);
                        if (params[2] === 2) touch('classes', 3);
                        else if (params[2] === 3) touch('skills', 3);
                        else if (params[2] === 4) touch('weapons', 3);
                        else if (params[2] === 5) touch('armors', 3);
                        else if (params[2] === 6) touch('states', 3);
                        break;
                    case 5: if (params[2] === 1) touch('states', 3); break;
                    case 8: touch('items', 1); break;
                    case 9: touch('weapons', 1); break;
                    case 10: touch('armors', 1); break;
                }
                break;
            case 117: touch('commonEvents', 0); break;
            case 122:
                if (params[3] === 3) {
                    const gameData = { 0: 'items', 1: 'weapons', 2: 'armors', 3: 'actors' }[params[4]];
                    if (gameData) touch(gameData, 5);
                }
                break;
            case 132:
                if (targetType === 'musicSequences' && params[0] && typeof params[0].sequence === 'string') {
                    const match = /^library:(\d+)$/.exec(params[0].sequence);
                    if (match) {
                        const next = mapId(Number(match[1]));
                        if (next !== null) {
                            changes++;
                            if (!dryRun) params[0].sequence = `library:${next}`;
                        }
                    }
                }
                break;
            case 126: touch('items', 0); break;
            case 127: touch('weapons', 0); break;
            case 128: touch('armors', 0); break;
            case 129: touch('actors', 0); break;
            case 212: touch('animations', 1); break;
            case 282: touch('tilesets', 0); break;
            case 301: if (params[0] === 0) touch('troops', 1); break;
            case 302: case 605: {
                const goods = { 0: 'items', 1: 'weapons', 2: 'armors' }[params[0]];
                if (goods) touch(goods, 1);
                break;
            }
            case 303: touch('actors', 0); break;
            case 311: case 312: case 314: case 315: case 316: case 317: case 326:
                actorEx();
                break;
            case 313: actorEx(); touch('states', 3); break;
            case 318: actorEx(); touch('skills', 3); break;
            case 319:
                touch('actors', 0);
                touch(params[1] === 1 ? 'weapons' : 'armors', 2);
                break;
            case 320: case 322: case 324: case 325: touch('actors', 0); break;
            case 321: touch('actors', 0); touch('classes', 1); break;
            case 333: touch('states', 2); break;
            case 336: touch('enemies', 1); break;
            case 337: touch('animations', 1); break;
            case 339:
                if (params[0] === 1) touch('actors', 1);
                touch('skills', 2);
                break;
        }
        return changes;
    }

    /**
     * Scan project maps (Map###.json on disk, using the live open `currentMap`
     * in memory for its own map ID) for structured references to `(targetType, targetId)`.
     */
    findMapReferences(targetType, targetId, options = {}) {
        const id = Number(targetId);
        if (!DatabaseReferenceFinder.targetTypes.includes(targetType)) return [];
        if (!Number.isInteger(id) || id <= 0) return [];

        const maps = this._loadProjectMaps(options);
        const found = new Map();
        const addHit = (mapId, mapName, eventId, eventName, where, opts = {}) => {
            const key = JSON.stringify([mapId, eventId ?? 0, where, opts.page ?? null]);
            const existing = found.get(key);
            if (existing) { existing.count++; return; }
            found.set(key, {
                type: 'map',
                id: mapId,
                mapId,
                mapName,
                eventId: eventId ?? null,
                eventName: eventName || '',
                where,
                whereKind: opts.whereKind || 'text',
                page: opts.page ?? null,
                commandIndex: opts.commandIndex ?? null,
                count: 1
            });
        };

        for (const entry of maps) {
            const { mapId, mapName, mapData } = entry;
            if (!mapData || typeof mapData !== 'object') continue;
            if (targetType === 'tilesets' && Number(mapData.tilesetId) === id) {
                addHit(mapId, mapName, null, '', 'Tileset');
            }
            if (targetType === 'troops' && Array.isArray(mapData.encounterList)) {
                for (const enc of mapData.encounterList) {
                    if (Number(enc?.troopId) === id) addHit(mapId, mapName, null, '', 'Encounters');
                }
            }
            if (targetType === 'musicSequences') {
                if (Number(mapData.bgmSequenceId) === id) {
                    addHit(mapId, mapName, null, '', 'BGM');
                }
                const battleMatch = /^library:(\d+)$/.exec(String(mapData.battleBgm?.sequence || ''));
                if (battleMatch && Number(battleMatch[1]) === id) {
                    addHit(mapId, mapName, null, '', 'Battle BGM');
                }
            }
            for (const ev of Array.isArray(mapData.events) ? mapData.events : []) {
                if (!ev || !Number.isInteger(ev.id) || ev.id <= 0) continue;
                const pages = Array.isArray(ev.pages) ? ev.pages : [];
                pages.forEach((page, idx) => {
                    const pageNumber = idx + 1;
                    const cond = page?.conditions;
                    if (targetType === 'items' && cond?.itemValid && Number(cond.itemId) === id) {
                        addHit(mapId, mapName, ev.id, ev.name, 'Page condition', { page: pageNumber });
                    }
                    if (targetType === 'actors' && cond?.actorValid && Number(cond.actorId) === id) {
                        addHit(mapId, mapName, ev.id, ev.name, 'Page condition', { page: pageNumber });
                    }
                    const list = Array.isArray(page?.list) ? page.list : [];
                    list.forEach((command, commandIndex) => {
                        if (!command || !Array.isArray(command.parameters)) return;
                        const name = DatabaseReferenceFinder.commandNames[command.code];
                        if (!name) return;
                        for (const ref of DatabaseReferenceFinder.commandReferences(command.code, command.parameters)) {
                            if (ref.type === targetType && ref.id === id) {
                                addHit(mapId, mapName, ev.id, ev.name, name, { whereKind: 'eventCommand', page: pageNumber, commandIndex });
                            }
                        }
                    });
                });
            }
        }
        return Array.from(found.values());
    }

    /**
     * Remap structured references to `(targetType, fromId)` to `toId` (or swap
     * `fromId <-> toId` when `options.swap` is true) across the entire database
     * and optionally across project maps (`options.includeMaps`).
     *
     * Pass `{ dryRun: true }` to preview counts without mutating data or writing files.
     */
    remapReferences(targetType, fromId, toId, options = {}) {
        const src = Number(fromId);
        const dst = Number(toId);
        if (!DatabaseReferenceFinder.targetTypes.includes(targetType)
            || !Number.isInteger(src) || src <= 0
            || !Number.isInteger(dst) || dst <= 0
            || src === dst) {
            return { databaseChanges: 0, mapChanges: 0, mapsTouched: [] };
        }
        const dryRun = !!options.dryRun;
        const swap = !!options.swap;
        const mapId = value => {
            const n = Number(value);
            if (!Number.isInteger(n) || n <= 0) return null;
            if (n === src) return dst;
            if (swap && n === dst) return src;
            return null;
        };

        let databaseChanges = 0;
        const touchObj = (type, obj, key) => {
            if (type !== targetType || !obj) return;
            const next = mapId(obj[key]);
            if (next === null) return;
            databaseChanges++;
            if (!dryRun) obj[key] = next;
        };
        const touchTraits = entry => {
            for (const trait of entry?.traits || []) {
                const ref = DatabaseReferenceFinder.traitRefs[trait?.code];
                if (ref) touchObj(ref.type, trait, 'dataId');
            }
        };
        const touchCommandList = list => {
            if (!Array.isArray(list)) return;
            for (const cmd of list) {
                if (!cmd || !Array.isArray(cmd.parameters)) continue;
                databaseChanges += DatabaseReferenceFinder.remapCommandParameters(
                    cmd.code, cmd.parameters, targetType, src, dst, { dryRun, swap }
                );
            }
        };

        // Battle presentation & action sequences
        for (const kind of ['skills', 'items', 'weapons', 'actors', 'enemies']) {
            for (const binding of Object.values(this.databaseManager?.data?.battlePresentation?.[kind] || {})) {
                if (binding?.mode === 'sequence') touchObj('actionSequences', binding, 'sequenceId');
                if (kind === 'actors' && binding?.unarmed?.mode === 'sequence') {
                    touchObj('actionSequences', binding.unarmed, 'sequenceId');
                }
            }
        }
        this._records('actionSequences').forEach(sequence => {
            for (const step of sequence.steps || []) {
                if (step?.type === 'animation') touchObj('animations', step, 'animationId');
            }
        });

        const hitAnimationRecords = ['skills', 'items', 'weapons', 'enemies'].flatMap(type => this._records(type));
        for (const record of [...hitAnimationRecords, this.databaseManager?.getSystem?.(), ...Object.values(this.databaseManager?.getSystem?.()?.rrElements || {})]) {
            for (const key of Object.keys(record?.rrHitAnimations || {})) touchObj('animations', record.rrHitAnimations, key);
        }

        this._records('actors').forEach(actor => {
            touchObj('classes', actor, 'classId');
            this._equipBindings(actor).forEach(({ etypeId, slotIndex }) => {
                if (Array.isArray(actor.equips)) {
                    touchObj(etypeId === 1 ? 'weapons' : 'armors', actor.equips, slotIndex);
                }
            });
            touchTraits(actor);
        });

        this._records('classes').forEach(klass => {
            for (const learning of klass.learnings || []) touchObj('skills', learning, 'skillId');
            touchTraits(klass);
        });

        for (const type of ['skills', 'items']) {
            this._records(type).forEach(entry => {
                touchObj('animations', entry, 'animationId');
                for (const effect of entry.effects || []) {
                    const ref = DatabaseReferenceFinder.effectRefs[effect?.code];
                    if (ref) touchObj(ref.type, effect, 'dataId');
                }
            });
        }

        this._records('weapons').forEach(weapon => {
            touchObj('animations', weapon, 'animationId');
            touchTraits(weapon);
        });
        this._records('armors').forEach(touchTraits);
        this._records('states').forEach(touchTraits);

        this._records('enemies').forEach(enemy => {
            for (const action of enemy.actions || []) {
                if (!(Number(action?.skillId) > 0) && Number(action?.rrItemId) > 0) {
                    touchObj('items', action, 'rrItemId');
                } else {
                    touchObj('skills', action, 'skillId');
                }
            }
            for (const row of enemy.rrItems || []) touchObj('items', row, 'itemId');
            for (const drop of enemy.dropItems || []) {
                const type = DatabaseReferenceFinder.dropKinds[drop?.kind];
                if (type) touchObj(type, drop, 'dataId');
            }
            for (const row of enemy.rrEquipment || []) {
                const type = DatabaseReferenceFinder.dropKinds[row?.kind];
                if (type) touchObj(type, row, 'itemId');
            }
            touchTraits(enemy);
        });

        this._records('troops').forEach(troop => {
            if (targetType === 'musicSequences' && troop.battleBgm && typeof troop.battleBgm.sequence === 'string') {
                const match = /^library:(\d+)$/.exec(troop.battleBgm.sequence);
                if (match) {
                    const next = mapId(Number(match[1]));
                    if (next !== null) {
                        databaseChanges++;
                        if (!dryRun) troop.battleBgm.sequence = `library:${next}`;
                    }
                }
            }
            for (const member of troop.members || []) touchObj('enemies', member, 'enemyId');
            for (const page of troop.pages || []) {
                if (page?.conditions?.actorValid) touchObj('actors', page.conditions, 'actorId');
                touchCommandList(page?.list);
            }
        });

        this._records('commonEvents').forEach(event => touchCommandList(event.list));

        const system = this.databaseManager?.getSystem?.();
        if (Array.isArray(system?.partyMembers)) {
            for (let i = 0; i < system.partyMembers.length; i++) {
                touchObj('actors', system.partyMembers, i);
            }
        }
        const hooks = system?.rrCommonEventHooks;
        if (hooks && typeof hooks === 'object') {
            for (const key of Object.keys(hooks)) {
                touchObj('commonEvents', hooks, key);
            }
        }

        // Optional map scan & remap
        let mapChanges = 0;
        const mapsTouched = [];
        const failedMaps = [];
        if (options.includeMaps) {
            const maps = this._loadProjectMaps(options);
            const fsMod = options.fs || this.databaseManager?.fs || null;
            for (const entry of maps) {
                const { mapId: idNum, mapData, filePath, isCurrentMap } = entry;
                if (!mapData || typeof mapData !== 'object') continue;
                let count = 0;
                const touchMapField = (type, obj, key) => {
                    if (type !== targetType || !obj) return;
                    const next = mapId(obj[key]);
                    if (next === null) return;
                    count++;
                    if (!dryRun) obj[key] = next;
                };
                touchMapField('tilesets', mapData, 'tilesetId');
                for (const enc of Array.isArray(mapData.encounterList) ? mapData.encounterList : []) {
                    touchMapField('troops', enc, 'troopId');
                }
                if (targetType === 'musicSequences') {
                    touchMapField('musicSequences', mapData, 'bgmSequenceId');
                    if (mapData.battleBgm && typeof mapData.battleBgm.sequence === 'string') {
                        const match = /^library:(\d+)$/.exec(mapData.battleBgm.sequence);
                        if (match) {
                            const next = mapId(Number(match[1]));
                            if (next !== null) {
                                count++;
                                if (!dryRun) mapData.battleBgm.sequence = `library:${next}`;
                            }
                        }
                    }
                }
                for (const ev of Array.isArray(mapData.events) ? mapData.events : []) {
                    if (!ev) continue;
                    for (const page of Array.isArray(ev.pages) ? ev.pages : []) {
                        if (page?.conditions?.itemValid) touchMapField('items', page.conditions, 'itemId');
                        if (page?.conditions?.actorValid) touchMapField('actors', page.conditions, 'actorId');
                        for (const cmd of Array.isArray(page?.list) ? page.list : []) {
                            if (!cmd || !Array.isArray(cmd.parameters)) continue;
                            count += DatabaseReferenceFinder.remapCommandParameters(
                                cmd.code, cmd.parameters, targetType, src, dst, { dryRun, swap }
                            );
                        }
                    }
                }
                if (count > 0) {
                    if (!dryRun && !isCurrentMap && filePath && fsMod) {
                        const serialized = typeof RRMapJson !== 'undefined' && RRMapJson.stringify
                            ? RRMapJson.stringify(mapData)
                            : JSON.stringify(mapData);
                        try {
                            if (typeof options.writeFile === 'function') {
                                options.writeFile(filePath, serialized);
                            } else if (typeof this.databaseManager?._writeFileAtomic === 'function') {
                                this.databaseManager._writeFileAtomic(fsMod, filePath, serialized);
                            } else if (typeof fsMod.writeFileSync === 'function') {
                                fsMod.writeFileSync(filePath, serialized, 'utf8');
                            }
                            mapChanges += count;
                            mapsTouched.push(idNum);
                        } catch (error) {
                            console.error(`Error writing updated Map${String(idNum).padStart(3, '0')}.json:`, error);
                            failedMaps.push(idNum);
                        }
                    } else {
                        mapChanges += count;
                        mapsTouched.push(idNum);
                    }
                }
            }
        }

        if (!dryRun && databaseChanges > 0 && this.databaseManager) {
            this.databaseManager.mutationGeneration = (this.databaseManager.mutationGeneration || 0) + 1;
        }
        const out = { databaseChanges, mapChanges, mapsTouched };
        if (failedMaps.length > 0) out.failedMaps = failedMaps;
        return out;
    }

    /** Load map data records from disk plus the live `currentMap` when provided. */
    _loadProjectMaps(options = {}) {
        const fsMod = options.fs || this.databaseManager?.fs || null;
        const pathMod = options.path || this.databaseManager?.path || null;
        const projectPath = options.projectPath || this.databaseManager?.projectPath || null;
        const currentMap = options.currentMap || null;
        const currentMapId = Number(currentMap?.id) || 0;
        const out = [];
        const seen = new Set();

        const mapInfos = Array.isArray(this.databaseManager?.data?.mapInfos)
            ? this.databaseManager.data.mapInfos
            : [];
        const nameById = new Map();
        for (const info of mapInfos) {
            if (info && Number.isInteger(info.id) && info.id > 0) {
                nameById.set(info.id, info.name || '');
            }
        }

        if (currentMap && currentMapId > 0) {
            seen.add(currentMapId);
            out.push({
                mapId: currentMapId,
                mapName: nameById.get(currentMapId) || currentMap.displayName || '',
                mapData: currentMap,
                filePath: (projectPath && pathMod)
                    ? pathMod.join(projectPath, 'data', `Map${String(currentMapId).padStart(3, '0')}.json`)
                    : null,
                isCurrentMap: true
            });
        }

        if (projectPath && fsMod && pathMod) {
            const dataDir = pathMod.join(projectPath, 'data');
            const candidateIds = new Set(nameById.keys());
            if (candidateIds.size === 0 && typeof fsMod.readdirSync === 'function' && fsMod.existsSync?.(dataDir)) {
                try {
                    for (const file of fsMod.readdirSync(dataDir)) {
                        const match = /^Map(\d{3})\.json$/i.exec(file);
                        if (match) candidateIds.add(parseInt(match[1], 10));
                    }
                } catch (_) { /* ignore unreadable directory */ }
            }
            for (const mapId of [...candidateIds].sort((a, b) => a - b)) {
                if (seen.has(mapId) || mapId <= 0) continue;
                const filePath = pathMod.join(dataDir, `Map${String(mapId).padStart(3, '0')}.json`);
                if (!fsMod.existsSync?.(filePath)) continue;
                try {
                    const parsed = typeof RRJson !== 'undefined' && RRJson.read
                        ? RRJson.read(fsMod, filePath)
                        : JSON.parse(fsMod.readFileSync(filePath, 'utf8'));
                    if (parsed && typeof parsed === 'object') {
                        seen.add(mapId);
                        out.push({
                            mapId,
                            mapName: nameById.get(mapId) || parsed.displayName || '',
                            mapData: parsed,
                            filePath,
                            isCurrentMap: false
                        });
                    }
                } catch (_) { /* skip unreadable map file */ }
            }
        }
        out.sort((a, b) => a.mapId - b.mapId);
        return out;
    }
}

if (typeof module !== 'undefined' && module.exports) module.exports = DatabaseReferenceFinder;
