// RPG Reactor - Database Manager
// Handles loading and managing all database JSON files

class DatabaseManager {
    /** The stock files that hold a list of records numbered from 1. */
    static get RECORD_LISTS() {
        return ['Actors.json', 'Classes.json', 'Skills.json', 'Items.json', 'Weapons.json', 'Armors.json', 'Enemies.json',
            'Troops.json', 'States.json', 'Animations.json', 'Tilesets.json', 'CommonEvents.json'];
    }

    static maximumEntries(dataKey) {
        const limits = globalThis.RR_LIMITS?.DATABASE_ENTRIES || {
            actors: 9999,
            classes: 9999,
            skills: 9999,
            items: 9999,
            weapons: 9999,
            armors: 9999,
            enemies: 9999,
            troops: 9999,
            states: 9999,
            animations: 5000,
            tilesets: 1000,
            commonEvents: 9999,
            userInterfaces: 9999,
            quests: 9999,
            vehicles: 9999,
            structures: 9999,
            musicSequences: 9999,
            actionSequences: 9999,
            elements: 512,
            skillTypes: 128,
            weaponTypes: 256,
            armorTypes: 256,
            equipTypes: 128
        };
        return limits[dataKey] || 0;
    }

    // Atomic write for project data: write a temp sibling then rename over
    // the destination, so a crash/kill/full-disk mid-write can never destroy
    // the previous good file. Falls back to a plain write when the fs
    // implementation has no renameSync (test mocks, web host shims).
    _writeFileAtomic(fs, filePath, data, options) {
        const atomic = (typeof window !== 'undefined' && window.RRWriteFileAtomicSync) || null;
        if (atomic && fs && typeof fs.renameSync === 'function') {
            atomic(fs, filePath, data, options);
        } else {
            fs.writeFileSync(filePath, data, options);
        }
    }

    constructor() {
        this.fs = null;
        this.path = null;
        this.projectPath = null;
        this.dataGeneration = 0;
        this.mutationGeneration = 0;
        this.savedState = {};
        this.tileset3DLoadError = null;
        this.editorNamesLoadError = null;
        this.editorFoldersLoadError = null;
        const host = typeof window !== 'undefined' ? window.RPGReactorHost : null;
        if (host?.fs && host?.path) {
            this.fs = host.fs;
            this.path = host.path;
        }
        this.dataFiles = [
            ['actors', 'Actors.json'],
            ['classes', 'Classes.json'],
            ['skills', 'Skills.json'],
            ['items', 'Items.json'],
            ['weapons', 'Weapons.json'],
            ['armors', 'Armors.json'],
            ['enemies', 'Enemies.json'],
            ['troops', 'Troops.json'],
            ['states', 'States.json'],
            ['animations', 'Animations.json'],
            ['tilesets', 'Tilesets.json'],
            ['commonEvents', 'CommonEvents.json'],
            ['userInterfaces', 'UserInterfaces.json'],
            // Reactor's quests, stored beside the MZ files; absent in a
            // project that never authored one.
            ['actionSequences', 'ActionSequences.json'],
            ['quests', 'ReactorQuests.json'],
            ['vehicles', 'ReactorVehicles.json'],
            ['online', 'ReactorOnline.json'],
            ['steam', 'ReactorSteam.json'],
            ['characterCreation', 'ReactorCharacters.json'],
            ['system', 'System.json']
        ];

        // Database storage
        this.data = {
            actors: [],
            classes: [],
            skills: [],
            items: [],
            weapons: [],
            armors: [],
            enemies: [],
            troops: [],
            states: [],
            animations: [],
            tilesets: [],
            commonEvents: [],
            // Reactor's own database section, stored beside the MZ files;
            // absent in projects that never authored an interface.
            userInterfaces: [],
            quests: [],
            vehicles: [null],
            // Reactor's building plans: one record per file under 3d/Structures,
            // read on load and written back on save, so the list, search,
            // clipboard and undo are the database's own.
            structures: [null],
            actionSequences: [null],
            battlePresentation: null,
            system: null,
            mapInfos: [],
            // Per-tile 3D classification. Not one of the dataFiles: those are
            // the MZ database format, and this is ours, stored beside them.
            tileset3d: null,
            // 3D model bindings of actors, enemies, weapons, armors and items
            // (Database.r3d.json), edited and saved with the rest.
            modelBindings: null,
            // Editor-only labels for player-facing database entries.
            editorNames: null,
            // Editor-only folder assignments for database entries, switches, variables, and map events.
            editorFolders: null
        };
        // The music sequence library lives on System.json, so the runtime and a
        // battle test read it with the rest of $dataSystem. The list machinery
        // addresses every section as data[type]; this names that array. Not
        // enumerable, so nothing that walks `data` sees the library twice.
        Object.defineProperty(this.data, 'musicSequences', {
            configurable: true,
            enumerable: false,
            get: () => this.musicSequenceList(),
            set: value => { if (this.data.system) this.data.system.reactorMusicSequences = value; }
        });

        // Initialize Node.js modules if running in NW.js
        if (!this.fs && typeof nw !== 'undefined') {
            this.fs = require('fs');
            this.path = require('path');
        }
    }

    async _readJsonWithRetry(filePath, attempts = 3) {
        let lastError = null;
        for (let attempt = 0; attempt < attempts; attempt++) {
            try {
                return RRJson.read(this.fs, filePath);
            } catch (error) {
                lastError = error;
                if (attempt + 1 < attempts && typeof setTimeout === 'function') {
                    await new Promise(resolve => setTimeout(resolve, 25 * (attempt + 1)));
                }
            }
        }
        throw lastError;
    }

    async loadAllData(projectPath) {
        if (!this.fs || !this.path) {
            return false;
        }

        try {
            // Asked for in the project that was open: not this one's to be given.
            this.writeSeededInterfaces = false;
            this.recoverBattlePresentation(projectPath);
            const dataPath = this.path.join(projectPath, 'data');
            const loaded = {};
            this.lastLoadError = null;
            // The game's own files that were not there when the project opened (a sync still arriving, a partial
            // copy): read as empty, and not written as empty by a save unless edited (saveAllData). A data folder
            // with none of them is a new project's, written whole as before.
            const standard = ['System.json', ...DatabaseManager.RECORD_LISTS];
            const absent = standard.filter(name => !this.fs.existsSync(this.path.join(dataPath, name)));
            this.missingAtLoad = new Set(absent.length < standard.length ? this.dataFiles.filter(([, name]) => absent.includes(name)).map(([key]) => key) : []);
            if (this.missingAtLoad.size) console.warn('Database files missing when the project opened; they are not written until edited:', absent.join(', '));
            for (const [key, filename] of this.dataFiles) {
                loaded[key] = await this.loadJSON(dataPath, filename);
            }
            if (!Array.isArray(loaded.vehicles)) throw new Error('ReactorVehicles.json must be an array');
            if (!loaded.vehicles.length) loaded.vehicles = [null];
            // Settings objects; an absent file reads as [], which here means none.
            for (const key of ['online', 'steam', 'characterCreation']) if (Array.isArray(loaded[key])) loaded[key] = null;
            loaded.battlePresentation = await this.loadJSON(dataPath, 'BattlePresentation.json');
            loaded.structures = await this.loadStructures(projectPath);
            loaded.tileset3d = await this.loadTileset3D(projectPath);
            loaded.modelBindings = this.loadModelBindings(projectPath);
            loaded.editorNames = await this.loadEditorNames(projectPath);
            loaded.editorFolders = await this.loadEditorFolders(projectPath);
            // An absent file reads as []; records start at id 1 behind the
            // null slot every other database file keeps. A project that has
            // never authored an interface opens on baselines of its stock
            // scenes (they are written by the first save after one is
            // edited, bound in Use As or playtested; until then the project
            // gains no file and the game keeps its stock scenes).
            if (!Array.isArray(loaded.userInterfaces) || loaded.userInterfaces.length === 0) {
                const stock = typeof RRStockInterfaces !== 'undefined' ? RRStockInterfaces.build(loaded) : [];
                loaded.userInterfaces = [null, ...stock];
            }
            if (!Array.isArray(loaded.quests) || loaded.quests.length === 0) loaded.quests = [null];
            // Before the saved state is captured, so a project without a library
            // does not read as changed the moment the list is first touched.
            if (loaded.system && (!Array.isArray(loaded.system.reactorMusicSequences) || !loaded.system.reactorMusicSequences.length)) {
                loaded.system.reactorMusicSequences = [null];
            }
            const battle = typeof ReactorBattleData !== 'undefined' ? ReactorBattleData : require('../../runtime/reactor_battle_data.js');
            if (Array.isArray(loaded.actionSequences) && !loaded.actionSequences.length) loaded.actionSequences = [null];
            if (Array.isArray(loaded.battlePresentation) && !loaded.battlePresentation.length) loaded.battlePresentation = battle.empty();
            battle.validateStore(loaded.actionSequences, loaded.battlePresentation);
            Object.assign(this.data, loaded);
            this.equipTypeBaseline = this.equipSlots()?.named(this.data.system) || null;
            this.projectPath = projectPath;
            this.registerModelBindingStore();
            this.dataGeneration++;
            this.mutationGeneration++;
            this.captureSavedState();

            return true;
        } catch (error) {
            console.error('Error loading database:', error);
            // Its message names the file (loadJSON's "Could not parse Troops.json: ..."): said when the project fails to open.
            this.lastLoadError = error;
            return false;
        }
    }

    async loadJSON(basePath, filename) {
        const filePath = this.path.join(basePath, filename);

        if (!this.fs.existsSync(filePath)) {
            // A record list starts at 1: slot 0 is the empty one. Without it, New on a list whose file
            // was missing made record 0, which the game can never reach.
            if (DatabaseManager.RECORD_LISTS.includes(filename)) return [null];
            return filename === 'System.json' ? {} : [];
        }

        try {
            return await this._readJsonWithRetry(filePath);
        } catch (error) {
            console.error(`Error loading ${filename}:`, error);
            throw new Error(`Could not parse ${filename}: ${error.message}`);
        }
    }

    serialize(data) {
        return JSON.stringify(data);
    }

    /**
     * The per-tile 3D classification module, when the page has loaded it.
     *
     * Absent in the web host and in tests that exercise the database alone, and
     * a project without classification behaves exactly as it did, so every
     * caller here treats a missing module as "nothing to do".
     */
    tileset3DClasses() {
        return (typeof globalThis !== 'undefined' && globalThis.RRTileset3DClass) || null;
    }

    /**
     * The project's plugin list, straight off disk.
     *
     * The Plugin Manager's own array is empty until that screen has been
     * opened, so anything that needs to know what the game actually runs has
     * to read the manifest itself. Cache the parsed list until its path or
     * modification time changes; callers treat the shared snapshot as read-only.
     */
    getPluginManifest() {
        if (!this.projectPath || !this.fs || !this.path) return [];
        for (const name of ['reactor_plugins.js', 'plugins.js']) {
            const file = this.path.join(this.projectPath, 'js', name);
            if (!this.fs.existsSync(file)) continue;
            try {
                // The manifest runs to megabytes on a large project, so re-read
                // it only when the file itself has moved on. The editor
                // rewrites it whenever the Plugin Manager saves, and the
                // timestamp catches that without a parse.
                const stamp = `${file}:${this.fs.statSync(file).mtimeMs}`;
                if (this._pluginManifest && this._pluginManifest.stamp === stamp) {
                    return this._pluginManifest.plugins;
                }
                const match = this.fs.readFileSync(file, 'utf8')
                    .match(/(?:var|let|const)\s+\$plugins\s*=\s*(\[[\s\S]*\]);/);
                const plugins = match ? JSON.parse(match[1]) : [];
                this._pluginManifest = { stamp, plugins };
                return plugins;
            } catch (error) { console.warn('Could not read the plugin manifest:', error); }
            break;
        }
        return [];
    }

    getMaxBattleMembers() {
        if (typeof ReactorBattleData === 'undefined') return 4;
        return ReactorBattleData.maxBattleMembers(this.data.system, this.getPluginManifest());
    }

    /** The live classification store, created empty on first use. */
    getTileset3D() {
        const classes = this.tileset3DClasses();
        if (!classes) return null;
        if (!this.data.tileset3d) this.data.tileset3d = classes.create();
        return this.data.tileset3d;
    }

    async loadTileset3D(projectPath) {
        const classes = this.tileset3DClasses();
        if (!classes || !this.fs || !this.path) return null;
        const filePath = this.path.join(projectPath, 'data', classes.FILENAME);
        if (!this.fs.existsSync(filePath)) {
            this.tileset3DLoadError = null;
            return classes.create();
        }
        try {
            const parsed = await this._readJsonWithRetry(filePath);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
                || !parsed.tilesets || typeof parsed.tilesets !== 'object' || Array.isArray(parsed.tilesets)) {
                throw new Error(`${classes.FILENAME} must contain a 3D tileset data object`);
            }
            this.tileset3DLoadError = null;
            return classes.normalize(parsed);
        } catch (error) {
            // A damaged sidecar must not stop the database from opening: the
            // runtime falls back to its flag heuristic for anything it cannot
            // read, so the cost is a worse-looking 3D map, not a dead editor.
            console.error(`Error loading ${classes.FILENAME}:`, error);
            this.tileset3DLoadError = error;
            return classes.create();
        }
    }

    /** The folder a project's building plans live in. */
    structuresPath(projectPath) {
        return this.path.join(projectPath, '3d', 'Structures');
    }

    /**
     * One record per plan file: { id, name, file, plan }. A file that is not a
     * plan is left alone on disk and out of the list. The files seen are kept
     * so a save can remove the ones whose records were deleted.
     */
    async loadStructures(projectPath) {
        const records = [null];
        this._structureFiles = new Set();
        if (!this.fs || !this.path) return records;
        const directory = this.structuresPath(projectPath);
        if (!this.fs.existsSync(directory)) return records;
        for (const file of this.fs.readdirSync(directory).filter(name => /\.json$/i.test(name)).sort()) {
            try {
                const plan = JSON.parse(this.fs.readFileSync(this.path.join(directory, file), 'utf8'));
                if (!plan || !Array.isArray(plan.size)) continue;
                const normalize = typeof DatabaseStructureEditor !== 'undefined' ? (raw => DatabaseStructureEditor.normalizePlan(raw)) : (raw => raw);
                records.push({ id: records.length, name: String(plan.name || file.replace(/\.json$/i, '')), file, plan: normalize(plan) });
                this._structureFiles.add(file);
            } catch (error) {
                console.warn(`${file} is not a structure plan.`, error);
            }
        }
        return records;
    }

    getStructures() {
        return (this.data.structures || []).filter(entry => entry !== null);
    }

    /** A file name from a plan's name, unique among the names taken. */
    static structureFileName(name, taken) {
        const base = String(name || 'Plan').replace(/[\\/:*?"<>|]+/g, '').trim().replace(/\s+/g, '-') || 'Plan';
        // Without case: House.json and house.json are one file on a Windows disk.
        const used = new Set([...taken].map(other => String(other).toLowerCase()));
        let file = base + '.json', n = 2;
        while (used.has(file.toLowerCase())) file = `${base}-${n++}.json`;
        return file;
    }

    /**
     * Every named record to its file, written the way a person writes one;
     * a record with no name (cleared) or none at all takes its file with it.
     * A pasted record arrives with the file it was copied from, so a file
     * claimed twice is renamed after the record's name.
     */
    async saveStructures(projectPath) {
        if (!this.fs || !this.path) return true;
        const records = this.data.structures || [];
        const directory = this.structuresPath(projectPath);
        const seen = this._structureFiles || new Set();
        if (!records.some(entry => entry && entry.name) && !seen.size) {
            this.captureSavedState('structures');
            return true;
        }
        const trim = typeof DatabaseStructureEditor !== 'undefined' ? (plan => DatabaseStructureEditor.trimPlan(plan)) : (plan => plan);
        const normalize = typeof DatabaseStructureEditor !== 'undefined' ? (raw => DatabaseStructureEditor.normalizePlan(raw)) : (raw => raw);
        const taken = new Set();
        const keep = new Set();
        // The files the records have: a record with none (a pasted one) must not be named onto
        // the file of a record further down the list.
        const owned = records.filter(entry => entry && entry.plan && entry.file).map(entry => entry.file);
        let savedRecords = null;
        try { savedRecords = this.savedState.structures === undefined ? null : JSON.parse(this.savedState.structures); } catch (_) { savedRecords = null; }
        const written2D = [];
        try {
            this.fs.mkdirSync(directory, { recursive: true });
            for (const [index, entry] of records.entries()) {
                // A deleted record has no name and no file. One with a file keeps it while its name is retyped.
                if (!entry || !entry.plan || (!entry.name && !entry.file)) continue;
                if (!entry.file || taken.has(entry.file)) entry.file = DatabaseManager.structureFileName(entry.name, new Set([...owned, ...taken]));
                taken.add(entry.file);
                entry.plan.name = entry.name || entry.file.replace(/\.json$/i, '');
                keep.add(entry.file);
                const target = this.path.join(directory, entry.file);
                // A plan as the last save or load left it keeps its file as it is: each write is
                // a file the sync client sends to the other machine again.
                if (Array.isArray(savedRecords) && savedRecords[index]
                    && JSON.stringify(savedRecords[index]) === JSON.stringify(entry) && this.fs.existsSync(target)) continue;
                const plan = normalize(entry.plan);
                this._writeFileAtomic(this.fs, target, (typeof RRMapElevation !== 'undefined' && RRMapElevation.stringifySidecar ? RRMapElevation.stringifySidecar(trim(plan)) : JSON.stringify(trim(plan), null, 2)) + '\n');
                if (plan.dimension === '2d') written2D.push(entry);
            }
            // The files of the records deleted: a 2D structure among them leaves the maps it stood on.
            const gone = [];
            for (const file of seen) {
                if (keep.has(file)) continue;
                const stale = this.path.join(directory, file);
                if (this.fs.existsSync(stale)) this.fs.unlinkSync(stale);
                gone.push(file);
            }
            this._structureFiles = keep;
            this.captureSavedState('structures');
            if (written2D.length || gone.length) this.follow2DStructures(projectPath, written2D, directory, trim, gone);
            return true;
        } catch (error) {
            console.error('The structure plans could not be saved:', error);
            return false;
        }
    }

    /**
     * 2D structures just saved (docs/DESIGN-2D-STRUCTURES.md): one whose passability or layers changed on its
     * Database page is drawn again (its pictures and cells), and every map it stands on follows it.
     */
    async follow2DStructures(projectPath, entries, directory, trim, gone = null) {
        if (typeof Structure2DWorkshop === 'undefined' || typeof RRStructure2D === 'undefined') return;
        const reactor = typeof window !== 'undefined' ? window.reactor : null, tilemap = reactor?.tilemapManager || null;
        try {
            for (const entry of entries) {
                if (!entry.plan || !entry.plan._needsBake) continue;
                await Structure2DWorkshop.bake(entry.plan, entry.file, { tilemap, db: this, projectPath });
                delete entry.plan._needsBake;
                this._writeFileAtomic(this.fs, this.path.join(directory, entry.file), (typeof RRMapElevation !== 'undefined' && RRMapElevation.stringifySidecar ? RRMapElevation.stringifySidecar(trim(entry.plan)) : JSON.stringify(trim(entry.plan), null, 2)) + '\n');
            }
            this.captureSavedState('structures');
            Structure2DWorkshop.updateMaps(projectPath, null, Structure2DWorkshop.planOfFrom(this), tilemap, gone);
        } catch (error) {
            console.error('2D structures could not be brought onto their maps:', error);
        }
    }

    bindingsModule() {
        return (typeof globalThis !== 'undefined' && globalThis.RRDatabase3DBindings) || null;
    }

    /** Database.r3d.json as an object; {} when absent; null (and the error kept) when unreadable. */
    loadModelBindings(projectPath) {
        const bindings = this.bindingsModule();
        this.modelBindingsLoadError = null;
        if (!bindings) return null;
        try {
            const filePath = bindings.filePath(projectPath);
            if (!this.fs.existsSync(filePath)) return {};
            const parsed = RRJson.read(this.fs, filePath);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                throw new Error('Database.r3d.json must contain a JSON object');
            }
            return parsed;
        } catch (error) {
            // Readers then go to the file and show its error; it is never overwritten.
            console.error('Error loading Database.r3d.json:', error);
            this.modelBindingsLoadError = error;
            return null;
        }
    }

    /**
     * Bindings read and written while this project is loaded go to data.modelBindings,
     * so they are saved on OK/Apply, dropped by Cancel and restored by list Undo.
     */
    registerModelBindingStore() {
        const bindings = this.bindingsModule();
        if (!bindings || !bindings.useStore) return;
        const same = (a, b) => {
            if (!a || !b) return false;
            if (!this.path) return a === b;
            return this.path.resolve(a) === this.path.resolve(b);
        };
        bindings.useStore(projectPath => {
            if (!same(projectPath, this.projectPath) || this.modelBindingsLoadError) return null;
            if (!this.data.modelBindings || typeof this.data.modelBindings !== 'object') this.data.modelBindings = {};
            return this.data.modelBindings;
        });
    }

    saveModelBindings(projectPath) {
        const bindings = this.bindingsModule();
        if (!bindings || this.data.modelBindings === null || this.data.modelBindings === undefined) return true;
        if (this.modelBindingsLoadError && this.fs.existsSync(bindings.filePath(projectPath))) {
            console.error('Refusing to overwrite unreadable Database.r3d.json:', this.modelBindingsLoadError);
            return false;
        }
        try {
            bindings.writeStore(projectPath, this.data.modelBindings, this.fs);
            this.captureSavedState('modelBindings');
            return true;
        } catch (error) {
            console.error('Error saving Database.r3d.json:', error);
            return false;
        }
    }

    async saveTileset3D(projectPath) {
        const classes = this.tileset3DClasses();
        if (!classes || !this.fs || !this.path) return true;
        const filePath = this.path.join(projectPath, 'data', classes.FILENAME);
        if (this.tileset3DLoadError && this.fs.existsSync(filePath)) {
            console.error(`Refusing to overwrite unreadable ${classes.FILENAME}:`, this.tileset3DLoadError);
            return false;
        }
        // A project that never classifies a tile gains no file. One that had
        // classes and then cleared them keeps an empty file rather than a stale
        // one — deleting a file the author may have in version control is not
        // this function's call to make.
        const store = this.data.tileset3d;
        if (classes.isEmpty(store) && !this.fs.existsSync(filePath)) {
            // Nothing to write, but the save still happened: without this the
            // baseline stays unset and the first classification never registers
            // as unsaved work.
            this.captureSavedState('tileset3d');
            return true;
        }
        try {
            this._writeFileAtomic(this.fs, filePath, JSON.stringify(classes.normalize(store)));
            this.captureSavedState('tileset3d');
            // The open 3D map builds its shapes from this file: it is told when the file changes
            // (OK, Apply, the save before a playtest), now that an edit no longer writes it at once.
            if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
                document.dispatchEvent(new CustomEvent('rr-tileset-3d-saved', { detail: { tilesetId: null } }));
            }
            return true;
        } catch (error) {
            console.error(`Error saving ${classes.FILENAME}:`, error);
            return false;
        }
    }

    editorNamesModule() {
        return (typeof globalThis !== 'undefined' && globalThis.RREditorNames) || null;
    }

    async loadEditorNames(projectPath) {
        const names = this.editorNamesModule();
        if (!names || !this.fs || !this.path) return null;
        const filePath = this.path.join(projectPath, 'data', names.FILENAME);
        if (!this.fs.existsSync(filePath)) {
            this.editorNamesLoadError = null;
            return names.create();
        }
        try {
            const parsed = await this._readJsonWithRetry(filePath);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                throw new Error(`${names.FILENAME} must contain an editor names object`);
            }
            this.editorNamesLoadError = null;
            return names.normalize(parsed);
        } catch (error) {
            // Losing editor-only labels must not stop the project database from
            // opening, but the damaged source file must remain untouched.
            console.error(`Error loading ${names.FILENAME}:`, error);
            this.editorNamesLoadError = error;
            return names.create();
        }
    }

    async saveEditorNames(projectPath) {
        const names = this.editorNamesModule();
        if (!names || !this.fs || !this.path) return true;
        const filePath = this.path.join(projectPath, 'data', names.FILENAME);
        if (this.editorNamesLoadError && this.fs.existsSync(filePath)) {
            console.error(`Refusing to overwrite unreadable ${names.FILENAME}:`, this.editorNamesLoadError);
            return false;
        }
        const store = this.data.editorNames;
        if (names.isEmpty(store) && !this.fs.existsSync(filePath)) {
            this.captureSavedState('editorNames');
            return true;
        }
        try {
            this._writeFileAtomic(this.fs, filePath, JSON.stringify(names.normalize(store)));
            this.editorNamesLoadError = null;
            this.captureSavedState('editorNames');
            return true;
        } catch (error) {
            console.error(`Error saving ${names.FILENAME}:`, error);
            return false;
        }
    }

    canSaveEditorNames(projectPath) {
        const names = this.editorNamesModule();
        if (!names || !this.fs || !this.path) return true;
        const filePath = this.path.join(projectPath, 'data', names.FILENAME);
        if (this.editorNamesLoadError && this.fs.existsSync(filePath)) {
            console.error(`Refusing to overwrite unreadable ${names.FILENAME}:`, this.editorNamesLoadError);
            return false;
        }
        return true;
    }

    editorFoldersModule() {
        return (typeof globalThis !== 'undefined' && globalThis.RREditorFolders) || null;
    }

    async loadEditorFolders(projectPath) {
        const folders = this.editorFoldersModule();
        if (!folders || !this.fs || !this.path) return null;
        const filePath = this.path.join(projectPath, 'data', folders.FILENAME);
        if (!this.fs.existsSync(filePath)) {
            this.editorFoldersLoadError = null;
            return folders.create();
        }
        try {
            const parsed = await this._readJsonWithRetry(filePath);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                throw new Error(`${folders.FILENAME} must contain an editor folders object`);
            }
            this.editorFoldersLoadError = null;
            return folders.normalize(parsed);
        } catch (error) {
            console.error(`Error loading ${folders.FILENAME}:`, error);
            this.editorFoldersLoadError = error;
            return folders.create();
        }
    }

    async saveEditorFolders(projectPath) {
        const folders = this.editorFoldersModule();
        if (!folders || !this.fs || !this.path) return true;
        const filePath = this.path.join(projectPath, 'data', folders.FILENAME);
        if (this.editorFoldersLoadError && this.fs.existsSync(filePath)) {
            console.error(`Refusing to overwrite unreadable ${folders.FILENAME}:`, this.editorFoldersLoadError);
            return false;
        }
        const store = this.data.editorFolders;
        if (folders.isEmpty(store) && !this.fs.existsSync(filePath)) {
            this.captureSavedState('editorFolders');
            return true;
        }
        try {
            this._writeFileAtomic(this.fs, filePath, JSON.stringify(folders.normalize(store)));
            this.editorFoldersLoadError = null;
            this.captureSavedState('editorFolders');
            return true;
        } catch (error) {
            console.error(`Error saving ${folders.FILENAME}:`, error);
            return false;
        }
    }

    canSaveEditorFolders(projectPath) {
        const folders = this.editorFoldersModule();
        if (!folders || !this.fs || !this.path) return true;
        const filePath = this.path.join(projectPath, 'data', folders.FILENAME);
        if (this.editorFoldersLoadError && this.fs.existsSync(filePath)) {
            console.error(`Refusing to overwrite unreadable ${folders.FILENAME}:`, this.editorFoldersLoadError);
            return false;
        }
        return true;
    }

    getEntryFolder(section, id) {
        const folders = this.editorFoldersModule();
        return folders ? folders.get(this.data.editorFolders, section, id) : '';
    }

    setEntryFolder(section, id, folderName) {
        const folders = this.editorFoldersModule();
        if (!folders) return;
        this.data.editorFolders = folders.set(this.data.editorFolders, section, id, folderName);
        this.mutationGeneration++;
    }

    setEntriesFolder(section, ids, folderName) {
        const folders = this.editorFoldersModule();
        if (!folders) return;
        this.data.editorFolders = folders.setMany(this.data.editorFolders, section, ids, folderName);
        this.mutationGeneration++;
    }

    getSectionFolders(section, validIds = null) {
        const folders = this.editorFoldersModule();
        return folders ? folders.foldersIn(this.data.editorFolders, section, validIds) : [];
    }

    pruneSectionFolders(section, entriesOrMaximum) {
        const folders = this.editorFoldersModule();
        if (!folders || !this.data.editorFolders) return;
        this.data.editorFolders = folders.prune(this.data.editorFolders, section, entriesOrMaximum);
    }

    /**
     * Persist a single section (e.g. a map's event folders) into Database.folders.json
     * without prematurely saving unapplied Database folder edits in other sections, and
     * update the Database Cancel baseline so Cancel does not revert this section.
     */
    async saveSectionFolders(projectPath, section) {
        const folders = this.editorFoldersModule();
        if (!folders || !this.fs || !this.path || !section) return true;
        const filePath = this.path.join(projectPath, 'data', folders.FILENAME);
        if (this.editorFoldersLoadError && this.fs.existsSync(filePath)) {
            console.error(`Refusing to overwrite unreadable ${folders.FILENAME}:`, this.editorFoldersLoadError);
            return false;
        }
        let base;
        if (typeof this.savedState.editorFolders === 'string') {
            try { base = folders.normalize(JSON.parse(this.savedState.editorFolders)); } catch (_e) { base = folders.create(); }
        } else {
            base = folders.normalize(this.data.editorFolders);
        }
        const secData = this.data.editorFolders?.sections?.[section];
        if (secData && typeof secData === 'object' && Object.keys(secData).length > 0) {
            base.sections[section] = { ...secData };
        } else {
            delete base.sections[section];
        }
        const normalized = folders.normalize(base);
        if (folders.isEmpty(normalized) && !this.fs.existsSync(filePath)) {
            this.savedState.editorFolders = this.serialize(normalized);
            this.adoptSavedState(['editorFolders']);
            return true;
        }
        try {
            this._writeFileAtomic(this.fs, filePath, JSON.stringify(normalized));
            this.editorFoldersLoadError = null;
            this.savedState.editorFolders = this.serialize(normalized);
            this.adoptSavedState(['editorFolders']);
            return true;
        } catch (error) {
            console.error(`Error saving ${folders.FILENAME}:`, error);
            return false;
        }
    }

    captureSavedState(dataKey = null) {
        const entries = dataKey
            ? this.dataFiles.filter(([key]) => key === dataKey)
            : this.dataFiles;
        for (const [key] of entries) {
            this.savedState[key] = this.serialize(this.data[key]);
        }
        if (!dataKey || dataKey === 'battlePresentation') this.savedState.battlePresentation = this.serialize(this.data.battlePresentation || null);
        if (!dataKey || dataKey === 'tileset3d') {
            this.savedState.tileset3d = this.serialize(this.data.tileset3d || null);
        }
        if (!dataKey || dataKey === 'modelBindings') {
            this.savedState.modelBindings = this.serialize(this.data.modelBindings || null);
        }
        if (!dataKey || dataKey === 'structures') {
            this.savedState.structures = this.serialize(this.data.structures || null);
        }
        if (!dataKey || dataKey === 'editorNames') {
            this.savedState.editorNames = this.serialize(this.data.editorNames || null);
        }
        if (!dataKey || dataKey === 'editorFolders') {
            this.savedState.editorFolders = this.serialize(this.data.editorFolders || null);
        }
    }

    getDirtyKeys() {
        const dirty = this.dataFiles
            .filter(([key]) => this.savedState[key] !== undefined && this.serialize(this.data[key]) !== this.savedState[key])
            .map(([key]) => key);
        // Classification lives outside dataFiles but is still unsaved work, and
        // the close-without-saving prompt reads this list.
        if (this.savedState.tileset3d !== undefined
            && this.serialize(this.data.tileset3d || null) !== this.savedState.tileset3d) {
            dirty.push('tileset3d');
        }
        if (this.savedState.editorNames !== undefined
            && this.serialize(this.data.editorNames || null) !== this.savedState.editorNames) {
            dirty.push('editorNames');
        }
        if (this.savedState.editorFolders !== undefined
            && this.serialize(this.data.editorFolders || null) !== this.savedState.editorFolders) {
            dirty.push('editorFolders');
        }
        if (this.savedState.modelBindings !== undefined
            && this.serialize(this.data.modelBindings || null) !== this.savedState.modelBindings) {
            dirty.push('modelBindings');
        }
        if (this.savedState.structures !== undefined
            && this.serialize(this.data.structures || null) !== this.savedState.structures) {
            dirty.push('structures');
        }
        if (this.savedState.battlePresentation !== undefined && this.serialize(this.data.battlePresentation || null) !== this.savedState.battlePresentation) dirty.push('battlePresentation');
        return dirty;
    }

    /** The equipment-type rules (utils/EquipSlots.js), where the editor has loaded them. */
    equipSlots() {
        return typeof RREquipSlots !== 'undefined' ? RREquipSlots : null;
    }

    /** The equipment types that were named when the project was last saved or loaded. */
    equipTypesKnown() {
        return this.equipTypeBaseline || (this.equipTypeBaseline = this.equipSlots()?.named(this.data.system) || []);
    }

    /**
     * The equipment types a class does not show a slot for yet: for a class with no list of its own, a
     * type named since the last save (the save gives the class its own list without it). Empty otherwise.
     */
    unsettledEquipTypes(classId) {
        const slots = this.equipSlots(), classEntry = this.getClass(classId), out = new Set();
        if (!slots || (classEntry && Array.isArray(classEntry.rrEquipSlots))) return out;
        // Class Equipment Slots off (Database › Reactor Features): a save gives no class a list, so nothing waits.
        if (slots.featureOn && !slots.featureOn('classEquipSlots', this.data.system)) return out;
        const known = new Set(this.equipTypesKnown());
        for (const id of slots.named(this.data.system)) if (!known.has(id)) out.add(id);
        return out;
    }

    isDirty() {
        return this.getDirtyKeys().length > 0;
    }

    async saveJSON(projectPath, filename, data, options = {}) {
        if (!this.fs || !this.path) {
            return false;
        }

        try {
            const dataPath = this.path.join(projectPath, 'data');
            const filePath = this.path.join(dataPath, filename);

            // RPG Maker regenerates $dataSystem.versionId on every editor
            // save; the runtime's Scene_Load.reloadMapIfUpdated compares it
            // against the save file to force a fresh map setup when data
            // changed. Without the bump, loading a save made on an older
            // version of an edited map leaves the save's Game_Events
            // pointing at missing/renumbered $dataMap entries (per-frame
            // TypeError at map load — soft-lock).
            if (filename === 'System.json' && data) {
                data.versionId = DatabaseManager.newVersionId();
            }
            const text = (name, value) => (typeof RRJson !== 'undefined' && RRJson.stringify
                ? RRJson.stringify(this.fileContent(name, value)) : JSON.stringify(this.fileContent(name, value), null, 2));
            const systemPath = this.path.join(dataPath, 'System.json');
            // A Database window with edits not yet applied holds them in this same System object. A save
            // from outside it (a start position set on the map, another file's version stamp) writes the
            // System the Database opened on with only what that save is for, not the unapplied edits:
            // they were written with it, and the Database's Cancel could no longer take them back.
            const draft = options.wholeSave ? null : this.openDraftSystem();
            const systemUnderDraft = (keys) => {
                const onDisk = Object.assign({}, draft.system);
                for (const key of keys) {
                    if (this.data.system[key] === undefined) delete onDisk[key];
                    else onDisk[key] = JSON.parse(JSON.stringify(this.data.system[key]));
                }
                this._writeFileAtomic(this.fs, systemPath, text('System.json', onDisk));
                this.savedState.system = this.serialize(onDisk);
                draft.keep(onDisk);
            };

            if (filename === 'System.json' && draft && data === this.data.system && Array.isArray(options.only)) {
                systemUnderDraft(['versionId', ...options.only]);
                return true;
            }

            this._writeFileAtomic(this.fs, filePath, text(filename, data));
            const entry = this.dataFiles.find(([, file]) => file === filename);
            if (entry) this.captureSavedState(entry[0]);

            if (filename !== 'System.json' && !options.skipVersionBump && this.data && this.data.system) {
                this.data.system.versionId = DatabaseManager.newVersionId();
                if (draft) {
                    systemUnderDraft(['versionId']);
                    this.adoptSavedState([entry && entry[0]]);
                    return true;
                }
                this._writeFileAtomic(this.fs, systemPath, text('System.json', this.data.system));
                const systemEntry = this.dataFiles.find(([, file]) => file === 'System.json');
                if (systemEntry) this.captureSavedState(systemEntry[0]);
            }
            // A whole save retakes the Database's Cancel baseline itself, once, when it is done.
            if (!options.wholeSave) this.adoptSavedState(filename === 'System.json' ? ['system'] : [entry && entry[0], 'system']);
            return true;
        } catch (error) {
            console.error(`Error saving ${filename}:`, error);
            return false;
        }
    }

    /**
     * The System the open Database window would go back to on Cancel, when it has a copy to go back to:
     * `{ system, keep(onDisk) }`, `keep` making `onDisk` what Cancel goes back to. Null with no such window.
     */
    openDraftSystem() {
        try {
            const ui = typeof window !== 'undefined' ? window.reactor?.databaseEditorUI : null;
            if (!ui || ui.databaseManager !== this || typeof ui._dataSnapshot !== 'string') return null;
            const snapshot = JSON.parse(ui._dataSnapshot);
            if (!snapshot || !snapshot.system || typeof snapshot.system !== 'object') return null;
            return { system: snapshot.system, keep: onDisk => { snapshot.system = onDisk; ui._dataSnapshot = JSON.stringify(snapshot); } };
        } catch (error) {
            console.warn('The Database draft could not be read:', error);
            return null;
        }
    }

    /**
     * These sections were written outside a Database save (a start position set on the map, a
     * structure kept from a selection): an open Database's Cancel goes back to them as they
     * now are on disk. Without this its Cancel put the older data back in memory, and the
     * next save wrote that over the file.
     */
    adoptSavedState(keys) {
        try {
            const ui = typeof window !== 'undefined' ? window.reactor?.databaseEditorUI : null;
            if (ui && ui.databaseManager === this && typeof ui.adoptSaved === 'function') ui.adoptSaved(keys);
        } catch (error) {
            console.warn('The Database baseline was not updated:', error);
        }
    }

    static newVersionId() {
        return Math.floor(Math.random() * 100000000);
    }

    // Helper methods to get specific data types
    getActors() {
        return this.data.actors.filter(a => a !== null);
    }

    getActor(id) {
        return this.data.actors[id] || null;
    }

    getClasses() {
        return this.data.classes.filter(c => c !== null);
    }

    getClass(id) {
        return this.data.classes[id] || null;
    }

    getSkills() {
        return this.data.skills.filter(s => s !== null);
    }

    getSkill(id) {
        return this.data.skills[id] || null;
    }

    getItems() {
        return this.data.items.filter(i => i !== null);
    }

    getItem(id) {
        return this.data.items[id] || null;
    }

    getWeapons() {
        return this.data.weapons.filter(w => w !== null);
    }

    getWeapon(id) {
        return this.data.weapons[id] || null;
    }

    getArmors() {
        return this.data.armors.filter(a => a !== null);
    }

    getArmor(id) {
        return this.data.armors[id] || null;
    }

    getEnemies() {
        return this.data.enemies.filter(e => e !== null);
    }

    getEnemy(id) {
        return this.data.enemies[id] || null;
    }

    getTroops() {
        return this.data.troops.filter(t => t !== null);
    }

    getTroop(id) {
        return this.data.troops[id] || null;
    }

    getStates() {
        return this.data.states.filter(s => s !== null);
    }

    getState(id) {
        return this.data.states[id] || null;
    }

    getAnimations() {
        return this.data.animations.filter(a => a !== null);
    }

    getAnimation(id) {
        return this.data.animations[id] || null;
    }

    getTilesets() {
        return this.data.tilesets.filter(t => t !== null);
    }

    getTileset(id) {
        return this.data.tilesets[id] || null;
    }

    getVehicles() {
        return (this.data.vehicles || []).filter(Boolean);
    }

    getVehicle(id) {
        return (this.data.vehicles || [])[id] || null;
    }

    /** Database › Online's settings, or null for a project that has never set them. */
    getOnlineSettings() {
        return this.data.online || null;
    }

    /** Database › Steam's settings (the game's own Steam app), or null for a project that has never set them. */
    getSteamSettings() {
        return this.data.steam || null;
    }

    /** Database › Character Creation's settings, or null likewise. */
    getCharacterCreationSettings() {
        return this.data.characterCreation || null;
    }

    hasVehicles() {
        return (this.data.vehicles || []).some(Boolean);
    }

    getQuests() {
        return (this.data.quests || []).filter(entry => entry !== null);
    }

    getQuest(id) {
        return (this.data.quests || [])[id] || null;
    }

    hasQuests() {
        return (this.data.quests || []).some(Boolean);
    }

    /** Append a quest record, giving it the next id; returns the stored record. */
    addQuest(record) {
        if (!Array.isArray(this.data.quests) || !this.data.quests.length) this.data.quests = [null];
        const id = this.data.quests.length;
        const quest = Object.assign({ id }, record, { id });
        this.data.quests.push(quest);
        this.mutationGeneration++;
        return quest;
    }

    updateQuest(id, data) {
        this.data.quests[id] = data;
        this.mutationGeneration++;
    }

    /**
     * Carry Database > Quests' choice of in-game quest log into the plugin
     * list (QuestImporter.syncQuestLog). Nothing is written before a choice is
     * made, and a failure fails the save instead of passing silently.
     */
    syncQuestLog(projectPath) {
        const importer = typeof QuestImporter !== 'undefined' ? QuestImporter : null;
        const setting = (this.getSystem() || {}).reactorQuests;
        if (!importer || typeof importer.syncQuestLog !== 'function' || !setting || !setting.log) return true;
        try {
            return importer.syncQuestLog(projectPath, this.getQuests(), setting).ok !== false;
        } catch (error) {
            console.error('Could not carry the quest log choice into the plugin list:', error);
            return false;
        }
    }

    /** The library array on System.json; null before a project is open. */
    musicSequenceList() {
        const system = this.data.system;
        if (!system) return null;
        if (!Array.isArray(system.reactorMusicSequences) || !system.reactorMusicSequences.length) {
            system.reactorMusicSequences = [null];
        }
        return system.reactorMusicSequences;
    }

    getMusicSequences() {
        return (this.musicSequenceList() || []).filter(entry => entry !== null);
    }

    getMusicSequence(id) {
        return (this.musicSequenceList() || [])[id] || null;
    }

    hasMusicSequences() {
        return (this.musicSequenceList() || []).some(Boolean);
    }

    /**
     * What a database file holds on disk. An empty music library stays off
     * System.json, so a project that never authored a sequence saves as before.
     */
    fileContent(filename, data) {
        if (filename !== 'System.json' || !data || typeof data !== 'object') return data;
        const list = data.reactorMusicSequences;
        if (!Array.isArray(list) || list.some(Boolean)) return data;
        const copy = { ...data };
        delete copy.reactorMusicSequences;
        return copy;
    }

    getUserInterfaces() {
        return this.data.userInterfaces.filter(entry => entry !== null);
    }

    getUserInterface(id) {
        return this.data.userInterfaces[id];
    }

    hasUserInterfaces() {
        const list = this.data.userInterfaces;
        return Array.isArray(list) && list.some(entry => entry && typeof entry === 'object');
    }

    /**
     * Whether the game will look for an interface record: one is bound in
     * Use As (System's reactor…InterfaceId fields), or the file was asked for
     * (writeSeededInterfaces): by the interface editor before a playtest, or
     * by a Call User Interface command confirmed in its dialog.
     */
    seededInterfacesInUse() {
        if (this.writeSeededInterfaces) return true;
        const system = this.data.system;
        if (!system || typeof system !== 'object') return false;
        return Object.keys(system).some(field => /^reactor[A-Za-z]+InterfaceId$/.test(field) && Number(system[field]) > 0);
    }

    getCommonEvents() {
        return this.data.commonEvents.filter(c => c !== null);
    }

    getCommonEvent(id) {
        return this.data.commonEvents[id] || null;
    }

    getSystem() {
        return this.data.system;
    }

    getMapInfos() {
        return this.data.mapInfos;
    }

    // Update methods
    updateActor(id, data) {
        this.data.actors[id] = data;
        this.mutationGeneration++;
    }

    updateClass(id, data) {
        this.data.classes[id] = data;
        this.mutationGeneration++;
    }

    updateSkill(id, data) {
        this.data.skills[id] = data;
        this.mutationGeneration++;
    }

    updateItem(id, data) {
        this.data.items[id] = data;
        this.mutationGeneration++;
    }

    updateWeapon(id, data) {
        this.data.weapons[id] = data;
        this.mutationGeneration++;
    }

    updateArmor(id, data) {
        this.data.armors[id] = data;
        this.mutationGeneration++;
    }

    updateEnemy(id, data) {
        this.data.enemies[id] = data;
        this.mutationGeneration++;
    }

    updateState(id, data) {
        this.data.states[id] = data;
        this.mutationGeneration++;
    }

    updateAnimation(id, data) {
        this.data.animations[id] = data;
        this.mutationGeneration++;
    }

    updateTroop(id, data) {
        this.data.troops[id] = data;
        this.mutationGeneration++;
    }

    updateTileset(id, data) {
        this.data.tilesets[id] = data;
        this.mutationGeneration++;
    }

    updateCommonEvent(id, data) {
        this.data.commonEvents[id] = data;
        this.mutationGeneration++;
    }

    addEntry(dataKey, template) {
        if (!this.data[dataKey]) return null;
        const maximum = this.getMaximumEntries(dataKey);
        if (!maximum || this.getMaxEntries(dataKey) >= maximum) return null;
        template.id = this.data[dataKey].length;
        this.data[dataKey].push(template);
        this.mutationGeneration++;
        return template;
    }

    deleteEntry(dataKey, id) {
        if (!this.data[dataKey]) return;
        this.data[dataKey][id] = null;
        const names = this.editorNamesModule();
        if (names) this.data.editorNames = names.prune(this.data.editorNames, dataKey, this.data[dataKey]);
        const folders = this.editorFoldersModule();
        if (folders) this.data.editorFolders = folders.prune(this.data.editorFolders, dataKey, this.data[dataKey]);
        this.mutationGeneration++;
    }

    /**
     * Get the current maximum count for a database type
     * (array length - 1, since index 0 is null)
     */
    getMaxEntries(dataKey) {
        if (!this.data[dataKey]) return 0;
        return Math.max(0, this.data[dataKey].length - 1);
    }

    getMaximumEntries(dataKey) {
        return DatabaseManager.maximumEntries(dataKey);
    }

    /**
     * Change the maximum number of entries for a database type.
     * If increasing, adds new default entries. If decreasing, truncates.
     * @param {string} dataKey - The database key (e.g. 'actors')
     * @param {number} newMax - The new maximum count
     * @param {object} template - Default template for new entries
     * @returns {boolean} Whether the operation succeeded
     */
    changeMaximum(dataKey, newMax, template) {
        if (!this.data[dataKey] || !Number.isInteger(newMax) || newMax < 1) return false;

        const currentMax = this.getMaxEntries(dataKey);
        const maximum = this.getMaximumEntries(dataKey);
        // Preserve imported projects that already exceed a stock limit, but
        // never let the editor grow them farther beyond it.
        if (!maximum || (newMax > maximum && newMax > currentMax)) return false;

        if (newMax > currentMax) {
            // Add new entries
            const serializedTemplate = JSON.stringify(template);
            for (let i = currentMax + 1; i <= newMax; i++) {
                const newEntry = JSON.parse(serializedTemplate);
                newEntry.id = i;
                newEntry.name = '';
                this.data[dataKey][i] = newEntry;
            }
        } else if (newMax < currentMax) {
            if(dataKey==='actionSequences'){const B=typeof ReactorBattleData!=='undefined'?ReactorBattleData:require('../../runtime/reactor_battle_data.js');for(let id=newMax+1;id<=currentMax;id++)if(B.references(this.data.battlePresentation,id,this.data.actionSequences).length)return false;}
            const presentation=this.data.battlePresentation?.[dataKey];if(presentation)for(const id of Object.keys(presentation))if(Number(id)>newMax)delete presentation[id];
            // Truncate array
            this.data[dataKey].length = newMax + 1;
            const names = this.editorNamesModule();
            if (names) this.data.editorNames = names.prune(this.data.editorNames, dataKey, newMax);
            const folders = this.editorFoldersModule();
            if (folders) this.data.editorFolders = folders.prune(this.data.editorFolders, dataKey, newMax);
            // A record grown back later must not inherit the removed one's model.
            const bindings = this.bindingsModule();
            if (bindings && this.data.modelBindings) bindings.prune(this.data.modelBindings, dataKey, newMax);
            // Nor a tileset its 3D classes, objects, roofs and stand-ins.
            if (dataKey === 'tilesets' && this.data.tileset3d && typeof this.data.tileset3d === 'object') {
                for (const section of ['tilesets', 'standIns', 'objects', 'materials']) {
                    const held = this.data.tileset3d[section];
                    if (!held || typeof held !== 'object') continue;
                    for (const id of Object.keys(held)) if (Number(id) > newMax) delete held[id];
                }
            }
        }

        if (newMax !== currentMax) this.mutationGeneration++;

        return true;
    }

    recoverBattlePresentation(projectPath) {
        const dir=this.path.join(projectPath,'data'),journal=this.path.join(dir,'.BattlePresentation.pending.json');
        if(!this.fs.existsSync(journal))return;
        const saved=RRJson.parse(this.fs.readFileSync(journal));
        if(saved.version!==1||!Array.isArray(saved.files)||saved.files.length!==2)throw Error('Unsupported battle data recovery file.');
        for(const entry of saved.files){
            if(!['ActionSequences.json','BattlePresentation.json'].includes(entry.file)||entry.previous!==null&&typeof entry.previous!=='string')throw Error('Invalid battle data recovery file.');
            const dest=this.path.join(dir,entry.file);
            if(entry.previous===null)this.fs.rmSync(dest,{force:true});else this._writeFileAtomic(this.fs,dest,entry.previous);
        }
        this.fs.rmSync(journal,{force:true});
    }

    saveBattlePresentation(projectPath) {
        const B=typeof ReactorBattleData!=='undefined'?ReactorBattleData:require('../../runtime/reactor_battle_data.js');
        const sequences=this.data.actionSequences||[null],settings=this.data.battlePresentation||B.empty();
        const dir=this.path.join(projectPath,'data'),journal=this.path.join(dir,'.BattlePresentation.pending.json');
        try {
            this.recoverBattlePresentation(projectPath);B.validateStore(sequences,settings);
            const records=[['ActionSequences.json',sequences],['BattlePresentation.json',settings]].map(([file,value])=>{
                const dest=this.path.join(dir,file),previous=this.fs.existsSync(dest)?this.fs.readFileSync(dest,'utf8'):null;
                const empty=Array.isArray(value)?!value.some(Boolean):JSON.stringify(value)===JSON.stringify(B.empty());
                return {file,dest,previous,next:empty&&previous===null?null:JSON.stringify(value,null,2)};
            });
            if(records.some(r=>r.next!==r.previous)){
                // Removing this journal commits the pair. Recovery can be retried
                // after an interrupted write, without losing the previous pair.
                this._writeFileAtomic(this.fs,journal,JSON.stringify({version:1,files:records.map(({file,previous})=>({file,previous}))}));
                // Only the file that changed: the journal holds both as they were, so recovery is the same.
                for(const r of records)if(r.next!==null&&r.next!==r.previous)this._writeFileAtomic(this.fs,r.dest,r.next);
                this.fs.rmSync(journal,{force:true});
            }
            this.captureSavedState('actionSequences');this.captureSavedState('battlePresentation');return true;
        }catch(error){
            try{this.recoverBattlePresentation(projectPath);}catch(recovery){console.error('Battle data recovery remains pending:',recovery);}
            console.error('Could not save battle presentation:',error);return false;
        }
    }

    async saveAllData(projectPath) {
        if (!this.fs || !this.path) return false;

        const failed = [];
        // Reject an unreadable sidecar before touching RPG Maker files, but do
        // not persist editor names until every normal database write succeeds.
        if (!this.canSaveEditorNames(projectPath)) return false;
        if (!this.canSaveEditorFolders(projectPath)) return false;
        if (!this.saveBattlePresentation(projectPath)) return false;
        if (this.equipSlots()) this.equipTypeBaseline = this.equipSlots().settle(this.data, this.equipTypesKnown());
        // Only what changed since the last save (or load) is written. Every
        // write is an fsync'd temp file renamed into place, and a sync client
        // or scanner holding the file can stall each rename, so rewriting the
        // whole database on every Apply made a one-field edit wait on dozens
        // of untouched files (Tilesets.json alone is megabytes). A file with
        // no baseline, or missing on disk, is always written.
        const dirty = new Set(this.getDirtyKeys());
        // A file the project did not have yet has no baseline: having data now is the change.
        const made = key => dirty.has(key) || (this.savedState[key] === undefined && !!this.data[key]);
        const earned = [['QUEST_MADE', made('quests') && this.hasQuests()], ['VEHICLE_TYPE', made('vehicles') && this.hasVehicles()],
            ['DESIGN_UI', dirty.has('userInterfaces') && this.hasUserInterfaces()], ['ONLINE_GAME', made('online') && this.data.online?.enabled === true]];
        const missing = this.missingAtLoad || new Set();
        const unchanged = (key, filePath) => !dirty.has(key)
            && this.savedState[key] !== undefined
            && (!filePath || this.fs.existsSync(filePath) || missing.has(key));
        let wroteData = false;
        for (const [key, filename] of this.dataFiles) {
            if (key === 'actionSequences' || key === 'battlePresentation') continue;
            // System.json carries the versionId the runtime compares against
            // save files, so it is rewritten whenever any other file was.
            if (key !== 'system' || !wroteData || (missing.has(key) && !dirty.has(key))) {
                if (unchanged(key, this.path.join(projectPath, 'data', filename))) continue;
            }
            // A project that never authored an interface gains no file.
            if (key === 'userInterfaces' && !this.hasUserInterfaces()
                && !this.fs.existsSync(this.path.join(projectPath, 'data', filename))) {
                continue;
            }
            // Nor one whose stock interfaces, seeded on load, are still as they
            // were seeded, unless something now points at one of them: the
            // game finds a bound or playtested record only in this file.
            if (key === 'userInterfaces' && !dirty.has(key) && this.savedState[key] !== undefined
                && !this.seededInterfacesInUse()
                && !this.fs.existsSync(this.path.join(projectPath, 'data', filename))) {
                continue;
            }
            // Likewise a project that never authored a quest.
            if (key === 'quests' && !this.hasQuests()
                && !this.fs.existsSync(this.path.join(projectPath, 'data', filename))) {
                continue;
            }
            // Optional Reactor data leaves imported RPG Maker projects unchanged.
            if (key === 'vehicles' && !this.hasVehicles()
                && !this.fs.existsSync(this.path.join(projectPath, 'data', filename))) continue;
            // A project that never set these up has no such file; one that did keeps its choices.
            if ((key === 'online' || key === 'characterCreation' || key === 'steam') && !this.data[key]) continue;
            // System.json is part of dataFiles and gets its own fresh
            // versionId when its turn comes — skip the companion rewrite
            // that would otherwise re-save it after every other file.
            if (!await this.saveJSON(projectPath, filename, this.data[key], { skipVersionBump: true, wholeSave: true })) {
                failed.push(filename);
            }
            wroteData = true;
        }
        if (!unchanged('tileset3d') && !await this.saveTileset3D(projectPath)) {
            failed.push(this.tileset3DClasses()?.FILENAME || 'Tilesets.r3d.json');
        }
        if (!unchanged('structures') && !await this.saveStructures(projectPath)) failed.push('3d/Structures');
        if (!unchanged('modelBindings') && !this.saveModelBindings(projectPath)) failed.push('Database.r3d.json');
        if (failed.length === 0 && !unchanged('editorNames') && !await this.saveEditorNames(projectPath)) {
            failed.push(this.editorNamesModule()?.FILENAME || 'Database.names.json');
        }
        if (failed.length === 0 && !unchanged('editorFolders') && !await this.saveEditorFolders(projectPath)) {
            failed.push(this.editorFoldersModule()?.FILENAME || 'Database.folders.json');
        }
        if (failed.length === 0 && !this.syncQuestLog(projectPath)) {
            failed.push('js/reactor_plugins.js');
        }
        if (failed.length) console.error(`Failed to save database files: ${failed.join(', ')}`);
        else if (typeof window !== 'undefined') for (const [id, done] of earned) if (done) window.RRAchievements?.earn(id);
        return failed.length === 0;
    }
}
