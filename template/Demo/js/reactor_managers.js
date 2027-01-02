//=============================================================================
// reactor_managers.js v1.7.0
//=============================================================================

//-----------------------------------------------------------------------------
// DataManager
//
// The static class that manages the database and game objects.

function DataManager() {
    throw new Error("This is a static class");
}

$dataActors = null;
$dataClasses = null;
$dataSkills = null;
$dataItems = null;
$dataWeapons = null;
$dataArmors = null;
$dataEnemies = null;
$dataTroops = null;
$dataStates = null;
$dataAnimations = null;
$dataTilesets = null;
$dataCommonEvents = null;
$dataSystem = null;
$dataMapInfos = null;
$dataMap = null;
$gameTemp = null;
$gameSystem = null;
$gameScreen = null;
$gameTimer = null;
$gameMessage = null;
$gameSwitches = null;
$gameVariables = null;
$gameSelfSwitches = null;
$gameActors = null;
$gameParty = null;
$gameTroop = null;
$gameMap = null;
$gamePlayer = null;
$testEvent = null;

DataManager._globalInfo = null;
DataManager._errors = [];

DataManager._databaseFiles = [
    { name: "$dataActors", src: "Actors.json" },
    { name: "$dataClasses", src: "Classes.json" },
    { name: "$dataSkills", src: "Skills.json" },
    { name: "$dataItems", src: "Items.json" },
    { name: "$dataWeapons", src: "Weapons.json" },
    { name: "$dataArmors", src: "Armors.json" },
    { name: "$dataEnemies", src: "Enemies.json" },
    { name: "$dataTroops", src: "Troops.json" },
    { name: "$dataStates", src: "States.json" },
    { name: "$dataAnimations", src: "Animations.json" },
    { name: "$dataTilesets", src: "Tilesets.json" },
    { name: "$dataCommonEvents", src: "CommonEvents.json" },
    { name: "$dataSystem", src: "System.json" },
    { name: "$dataMapInfos", src: "MapInfos.json" }
];

DataManager.loadGlobalInfo = function() {
    // MV compatibility: MV's loadGlobalInfo returns the info array
    // synchronously and MV plugins (YEP_X_Autosave.latestSavefileId among
    // others) call it that way. Once loaded, return the cached array; the
    // boot-time call still takes the async path below.
    if (this._globalInfo) {
        return this._globalInfo;
    }
    StorageManager.loadObject("global")
        .then(globalInfo => (Array.isArray(globalInfo) ? globalInfo : []), () => [])
        .then(globalInfo => this.recoverGlobalInfo(globalInfo).then(() => globalInfo, () => globalInfo))
        .then(globalInfo => {
            this._globalInfo = globalInfo;
            this.removeInvalidGlobalInfo();
            if (globalInfo.__recovered) {
                delete globalInfo.__recovered;
                this.saveGlobalInfo(globalInfo);
            }
            return 0;
        })
        .catch(() => {
            this._globalInfo = [];
        });
};

/**
 * A desktop save file with no entry in the save list (the list lost or damaged, or out of step with the files
 * after a copy) is listed again, its entry made from the save itself: before, every such save stayed hidden from
 * Load and Continue, and the next save wrote a list with only its own slot. Party pictures come back with its
 * next save.
 */
DataManager.recoverGlobalInfo = function(globalInfo) {
    if (!StorageManager.isLocalMode()) return Promise.resolve();
    const found = [];
    for (let id = 0; id <= this.maxSavefiles(); id++) {
        if (globalInfo[id] || !this.savefileExists(id)) continue;
        found.push(StorageManager.loadObject(this.makeSavename(id)).then(contents => {
            const info = this.savefileInfoFromContents(contents, id);
            if (!info) return;
            globalInfo[id] = info;
            Object.defineProperty(globalInfo, "__recovered", { value: true, configurable: true, enumerable: false });
        }, () => null));
    }
    return Promise.all(found);
};

DataManager.savefileInfoFromContents = function(contents, savefileId) {
    if (!contents || typeof contents !== "object" || !contents.system) return null;
    const frames = Number(contents.system._framesOnSave) || 0, seconds = Math.floor(frames / 60);
    const pad = n => String(n).padStart(2, "0");
    let timestamp = Date.now();
    try {
        timestamp = require("fs").statSync(StorageManager.filePath(this.makeSavename(savefileId))).mtimeMs;
    } catch (e) {
        //
    }
    return {
        title: (typeof $dataSystem !== "undefined" && $dataSystem && $dataSystem.gameTitle) || "",
        characters: [],
        faces: [],
        playtime: `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`,
        timestamp: Math.round(timestamp)
    };
};

DataManager.removeInvalidGlobalInfo = function() {
    const globalInfo = this._globalInfo;
    for (const info of globalInfo) {
        const savefileId = globalInfo.indexOf(info);
        if (!this.savefileExists(savefileId)) {
            delete globalInfo[savefileId];
        }
    }
    this.removeHiddenGlobalInfo();
};

// The playtest checkpoint is not a save the player made. Its file is written,
// its entry never stays in the save list, so no list, newest-save lookup or
// Continue (the engine's or a plugin's) can land on it.
DataManager.removeHiddenGlobalInfo = function() {
    const globalInfo = this._globalInfo;
    if (!globalInfo) return;
    // Its own name is no slot of the list; the entry saveGame leaves under it goes.
    if (this.PLAYTEST_CHECKPOINT_ID in globalInfo) delete globalInfo[this.PLAYTEST_CHECKPOINT_ID];
    // A save index written while the checkpoint lived in slot 99: cleaned, unless the game's own list reaches that slot.
    const old = this.LEGACY_PLAYTEST_CHECKPOINT_ID;
    if (!(old > this.maxSavefiles() + 1) || !(old in globalInfo)) return;
    delete globalInfo[old];
    while (globalInfo.length > 0 && !globalInfo[globalInfo.length - 1]) globalInfo.length--;
};

DataManager.saveGlobalInfo = function(info) {
    // MV compatibility: MV passes the global-info array as an argument
    // and MV plugin wrappers (CustomTranslationEngine) iterate it. MZ
    // callers pass nothing — keep using this._globalInfo then.
    if (info !== undefined) {
        this._globalInfo = info;
    }
    this.removeHiddenGlobalInfo();
    return StorageManager.saveObject("global", this._globalInfo);
};

DataManager.isGlobalInfoLoaded = function() {
    return !!this._globalInfo;
};

DataManager.loadDatabase = function() {
    const test = this.isBattleTest() || this.isEventTest();
    const prefix = test ? "Test_" : "";
    for (const databaseFile of this._databaseFiles) {
        this.loadDataFile(databaseFile.name, prefix + databaseFile.src);
    }
    if (this.isEventTest()) {
        this.loadDataFile("$testEvent", prefix + "Event.json");
    }
};

DataManager.loadDataFile = function(name, src) {
    const xhr = new XMLHttpRequest();
    const url = "data/" + src;
    window[name] = null;
    // Generation guard: a watchdog retry supersedes the previous request
    // for this name. A late arrival (or late error) from a superseded XHR
    // is dropped so it can't double-apply data or surface a stale error
    // after the retry already succeeded.
    this._loadGenerations = this._loadGenerations || {};
    const gen = (this._loadGenerations[name] || 0) + 1;
    this._loadGenerations[name] = gen;
    xhr.open("GET", url);
    xhr.overrideMimeType("application/json");
    xhr.onload = () => {
        if (this._loadGenerations[name] === gen) this.onXhrLoad(xhr, name, src, url);
    };
    xhr.onerror = () => {
        if (this._loadGenerations[name] === gen) this.onXhrError(name, src, url);
    };
    // Bytes flowing means the request is alive, not stalled — push the
    // watchdog deadline forward so a slow (but live) download is never
    // double-fired.
    xhr.onprogress = () => {
        const watch = this._loadWatch && this._loadWatch[name];
        if (watch) watch.time = performance.now();
    };
    xhr.send();
};

// A data XHR can die without firing onload OR onerror, leaving
// isDatabaseLoaded()/isMapLoaded() false forever — a hung boot or map
// transfer with zero errors. Driven by those polled gates, and fully
// self-sufficient (no hooks in loadDataFile — plugins like
// YEP_X_CoreUpdatesOpt replace that method wholesale): derive what is
// missing from _databaseFiles/$dataMap, time it, and re-fire whatever
// loadDataFile implementation is live. 10s of no arrival -> retry, for
// as long as it takes (see below: a missing file takes the error path
// by itself).
DataManager._checkStalledDataFiles = function() {
    const now = performance.now();
    this._loadWatch = this._loadWatch || {};
    const track = (name, src) => {
        if (!src) return;
        let entry = this._loadWatch[name];
        if (!entry) {
            entry = this._loadWatch[name] = { attempts: 0, time: now, src: src };
        }
        entry.src = src;
        if (now - entry.time >= 10000) {
            entry.time = now;
            entry.attempts++;
            // Retry indefinitely: a genuinely missing file fires onerror
            // immediately and takes the real error path; a silent stall is
            // always a transient environment condition (throttled or
            // dropped request), so giving up can only produce spurious
            // fatal errors for a resource that would have arrived.
            console.warn("DataManager: stalled load, retrying " + src + " (attempt " + entry.attempts + ")");
            this.loadDataFile(name, src);
        }
    };
    // The file loadDatabase asked for: a Battle Test's or an Event Test's own copy, not the saved project's.
    const prefix = this.isBattleTest() || this.isEventTest() ? "Test_" : "";
    for (const databaseFile of this._databaseFiles) {
        if (!window[databaseFile.name]) track(databaseFile.name, prefix + databaseFile.src);
    }
    if (!window.$dataMap && this._lastMapSrc) track("$dataMap", this._lastMapSrc);
    for (const name of Object.keys(this._loadWatch)) {
        if (window[name]) delete this._loadWatch[name];
    }
};

DataManager.onXhrLoad = function(xhr, name, src, url) {
    if (xhr.status < 400) {
        window[name] = RRJson.parse(xhr.responseText);
        this.onLoad(window[name]);
    } else {
        this.onXhrError(name, src, url);
    }
};

DataManager.onXhrError = function(name, src, url) {
    const error = { name: name, src: src, url: url };
    this._errors.push(error);
};

DataManager.isDatabaseLoaded = function() {
    this.checkError();
    for (const databaseFile of this._databaseFiles) {
        if (!window[databaseFile.name]) {
            this._checkStalledDataFiles();
            return false;
        }
    }
    this.bridgeEnemyLevels();
    return true;
};

DataManager.loadMapData = function(mapId) {
    this._mapSidecarPending = false;
    if (mapId > 0) {
        const filename = "Map%1.json".format(mapId.padZero(3));
        this._lastMapSrc = filename;
        // Crossed into over a border: the map was read as the player came near (Reactor3D.Neighbors), sidecar and all.
        const read = typeof Reactor3D !== "undefined" && Reactor3D.Neighbors ? Reactor3D.Neighbors.take(mapId) : null;
        if (read) {
            $dataMap = read;
            return;
        }
        this.loadDataFile("$dataMap", filename);
    } else {
        this.makeEmptyMap();
    }
};

/**
 * Fetch a map's sidecar, if it has one.
 *
 * Every map is asked for its own, 2D or 3D (why is below): the <3d> note
 * decides how the map is drawn, not whether its sidecar is read. A missing
 * or unreadable sidecar is not an error — the map renders flat at elevation
 * 0, which is exactly the state an existing 2D map is in before any
 * elevation has been painted.
 */
DataManager.loadMapSidecar = function(mapData) {
    this._mapSidecarPending = false;
    if (!mapData || !this._lastMapSrc || typeof Reactor3D === "undefined") return;

    const filename = this._lastMapSrc.replace(/\.json$/, Reactor3D.SIDECAR_SUFFIX);
    const url = "data/" + filename;
    // The sidecar carries lights, event models and previews that any map —
    // 2D or 3D — may use, so every map asks for its own. Automatic beats a
    // designation: placing a light on a map is the whole opt-in. On disk the
    // answer is free; on the web a map without one costs a single 404 line
    // in the network log, the same accepted probe the extensionless BGM
    // lookup makes.
    if (Utils.isNwjs()) {
        const fs = require("fs");
        const path = require("path");
        const base = path.dirname(process.mainModule.filename);
        if (!fs.existsSync(path.join(base, url))) return;
    }
    const xhr = new XMLHttpRequest();
    this._mapSidecarPending = true;
    xhr.open("GET", url);
    xhr.overrideMimeType("application/json");
    xhr.onload = () => {
        if (xhr.status < 400) {
            try {
                mapData.reactor3d = RRJson.parse(xhr.responseText);
                // Props become model-bound events before the map counts as loaded.
                if (Reactor3D.installProps) Reactor3D.installProps(mapData);
            } catch (e) {
                console.error(`Reactor3D: ${filename} is not valid JSON.`, e);
            }
        }
        this._mapSidecarPending = false;
    };
    xhr.onerror = () => {
        this._mapSidecarPending = false;
    };
    xhr.send();
};

DataManager.makeEmptyMap = function() {
    $dataMap = {};
    $dataMap.data = [];
    $dataMap.events = [];
    $dataMap.width = 100;
    $dataMap.height = 100;
    $dataMap.scrollType = 3;
};

DataManager.isMapLoaded = function() {
    this.checkError();
    if (!$dataMap) this._checkStalledDataFiles();
    // The sidecar decides which renderer the scene builds, so it has to be in
    // hand before the map counts as loaded.
    return !!$dataMap && !this._mapSidecarPending;
};

DataManager.onLoad = function(object) {
    if (this.isMapObject(object)) {
        this.extractMetadata(object);
        this.extractArrayMetadata(object.events);
        this.loadMapSidecar(object);
    } else {
        this.extractArrayMetadata(object);
        if (object === window.$dataStates) this.bridgeStateDescriptions(object);
    }
};

// A state's description field is Reactor's own; RPG Maker states never had
// one. Plugins that show a state description read it from the note as a
// <Help Description> block instead, so the loaded state carries its field as
// that block when the author wrote neither it nor a <State Tooltip
// Description>. An explicit block keeps precedence, and the note on disk is
// untouched: this runs on the in-memory data every load. <In-Battle Status
// Description> is deliberately not a reason to skip, since that tag only
// replaces the text in one window and leaves the others reading the field.
DataManager.STATE_DESCRIPTION_TAGS = /<(?:HELP|HELP DESCRIPTION|DESCRIPTION|(?:STATE )?TOOLTIP DESCRIPTION)>/i;

DataManager.bridgeStateDescriptions = function(states) {
    if (!Array.isArray(states)) return;
    for (const state of states) {
        if (!state || typeof state.description !== "string" || !state.description.trim()) continue;
        const note = typeof state.note === "string" ? state.note : "";
        if (this.STATE_DESCRIPTION_TAGS.test(note)) continue;
        const block = "<Help Description>\n" + state.description + "\n</Help Description>";
        state.note = note ? note + "\n" + block : block;
    }
};

// Database > Reactor Features > Enemy Levels: an enemy's Level box (rrLevel).
// VisuStella's plugins read an enemy's level from <Level: x> in the note, so
// the loaded enemy carries its box as that tag. It goes in front, because the
// first match is the one they take: a filled box wins over a level written in
// the note, an empty one leaves the enemy as it was. This runs once per loaded
// list, when System.json is in too and before any plugin reads the notes; the
// file on disk is untouched.
DataManager.bridgeEnemyLevels = function() {
    const enemies = window.$dataEnemies;
    if (this._leveledEnemies === enemies) return;
    this._leveledEnemies = enemies;
    if (typeof ReactorFeatures === "undefined" || !ReactorFeatures.on("enemyLevels") || !Array.isArray(enemies)) return;
    for (const enemy of enemies) {
        const level = Math.floor(Number(enemy && enemy.rrLevel));
        if (!(level > 0)) continue;
        enemy.level = level;
        enemy.note = "<Level: " + level + ">" + (enemy.note ? "\n" + enemy.note : "");
        if (enemy.meta) enemy.meta.Level = " " + level;
    }
    Game_Enemy.installLevel();
};

DataManager.isMapObject = function(object) {
    return !!(object.data && object.events);
};

DataManager.extractArrayMetadata = function(array) {
    if (Array.isArray(array)) {
        for (const data of array) {
            if (data && "note" in data) {
                this.extractMetadata(data);
            }
        }
    }
};

DataManager.extractMetadata = function(data) {
    const regExp = /<([^<>:]+)(:?)([^>]*)>/g;
    data.meta = {};
    for (;;) {
        const match = regExp.exec(data.note);
        if (match) {
            if (match[2] === ":") {
                data.meta[match[1]] = match[3];
            } else {
                data.meta[match[1]] = true;
            }
        } else {
            break;
        }
    }
};

DataManager.checkError = function() {
    if (this._errors.length > 0) {
        const error = this._errors.shift();
        const retry = () => {
            this.loadDataFile(error.name, error.src);
        };
        throw ["LoadError", error.url, retry];
    }
};

DataManager.isBattleTest = function() {
    return Utils.isOptionValid("btest");
};

DataManager.isEventTest = function() {
    return Utils.isOptionValid("etest");
};

DataManager.isTitleSkip = function() {
    return Utils.isOptionValid("tskip");
};

DataManager.isSkill = function(item) {
    return item && $dataSkills.includes(item);
};

DataManager.isItem = function(item) {
    return item && $dataItems.includes(item);
};

DataManager.isWeapon = function(item) {
    return item && $dataWeapons.includes(item);
};

DataManager.isArmor = function(item) {
    return item && $dataArmors.includes(item);
};

DataManager.createGameObjects = function() {
    $gameTemp = new Game_Temp();
    $gameSystem = new Game_System();
    $gameScreen = new Game_Screen();
    $gameTimer = new Game_Timer();
    $gameMessage = new Game_Message();
    $gameSwitches = new Game_Switches();
    $gameVariables = new Game_Variables();
    $gameSelfSwitches = new Game_SelfSwitches();
    $gameActors = new Game_Actors();
    $gameParty = new Game_Party();
    $gameTroop = new Game_Troop();
    $gameMap = new Game_Map();
    $gamePlayer = new Game_Player();
};

DataManager.setupNewGame = function() {
    this.createGameObjects();
    this.selectSavefileForNewGame();
    $gameParty.setupStartingMembers();
    $gamePlayer.setupForNewGame();
    Graphics.frameCount = 0;
};

DataManager.setupBattleTest = function() {
    this.createGameObjects();
    $gameParty.setupBattleTest();
    BattleManager.setup($dataSystem.testTroopId, true, false);
    BattleManager.setBattleTest(true);
    BattleManager.playBattleBgm();
};

DataManager.setupEventTest = function() {
    this.createGameObjects();
    this.selectSavefileForNewGame();
    $gameParty.setupStartingMembers();
    $gamePlayer.reserveTransfer(-1, 8, 6);
    $gamePlayer.setTransparent(false);
};

DataManager.isAnySavefileExists = function() {
    return this._globalInfo.some(x => x);
};

DataManager.latestSavefileId = function() {
    const globalInfo = this._globalInfo;
    const validInfo = globalInfo.slice(1).filter(x => x);
    const latest = Math.max(...validInfo.map(x => x.timestamp));
    const index = globalInfo.findIndex(x => x && x.timestamp === latest);
    return index > 0 ? index : 0;
};

DataManager.earliestSavefileId = function() {
    const globalInfo = this._globalInfo;
    const validInfo = globalInfo.slice(1).filter(x => x);
    const earliest = Math.min(...validInfo.map(x => x.timestamp));
    const index = globalInfo.findIndex(x => x && x.timestamp === earliest);
    return index > 0 ? index : 0;
};

DataManager.emptySavefileId = function() {
    const globalInfo = this._globalInfo;
    const maxSavefiles = this.maxSavefiles();
    if (globalInfo.length < maxSavefiles) {
        return Math.max(1, globalInfo.length);
    } else {
        const index = globalInfo.slice(1).findIndex(x => !x);
        return index >= 0 ? index + 1 : -1;
    }
};

DataManager.loadAllSavefileImages = function() {
    for (const info of this._globalInfo.filter(x => x)) {
        this.loadSavefileImages(info);
    }
};

DataManager.loadSavefileImages = function(info) {
    if (info.characters && Symbol.iterator in info.characters) {
        for (const character of info.characters) {
            ImageManager.loadCharacter(character[0]);
        }
    }
    if (info.faces && Symbol.iterator in info.faces) {
        for (const face of info.faces) {
            ImageManager.loadFace(face[0]);
        }
    }
};

DataManager.maxSavefiles = function() {
    return 20;
};

DataManager.savefileInfo = function(savefileId) {
    const globalInfo = this._globalInfo;
    return globalInfo[savefileId] ? globalInfo[savefileId] : null;
};

//-----------------------------------------------------------------------------
// Playtest checkpoints
//
// A playtest saves itself after every battle and every map transfer into a
// hidden slot, and F9 on the title screen resumes it, so a crash forty
// minutes into an intro costs the walk from the last checkpoint, not from
// the start. Playtests only (Utils.isOptionValid("test")); a deployed game
// never writes it. It is a file of its own name ("filecheckpoint"), not a
// numbered slot, so no save list can reach it however long a plugin makes one.
// Until this build it was slot 99: a checkpoint left there by a session still
// running is read once, where the game's own list does not reach that slot.

DataManager.PLAYTEST_CHECKPOINT_ID = "checkpoint";
DataManager.LEGACY_PLAYTEST_CHECKPOINT_ID = 99;

DataManager.isPlaytestCheckpointEnabled = function() {
    return typeof Utils !== "undefined" && Utils.isOptionValid && Utils.isOptionValid("test");
};

/** The checkpoint to resume: the named file, else one left in slot 99 by an earlier build; null with neither. */
DataManager.playtestCheckpointId = function() {
    if (!this.isPlaytestCheckpointEnabled()) return null;
    if (this.savefileExists(this.PLAYTEST_CHECKPOINT_ID)) return this.PLAYTEST_CHECKPOINT_ID;
    const old = this.LEGACY_PLAYTEST_CHECKPOINT_ID;
    const listed = typeof this.maxSavefiles === "function" && !(old > this.maxSavefiles() + 1);
    return !listed && this.savefileExists(old) ? old : null;
};

DataManager.hasPlaytestCheckpoint = function() {
    return this.playtestCheckpointId() !== null;
};

/** Saves the checkpoint, unless one is being written or the party is dead. */
DataManager.savePlaytestCheckpoint = function(reason) {
    if (!this.isPlaytestCheckpointEnabled() || this._playtestCheckpointBusy) return Promise.resolve(false);
    if (typeof $gameParty === "undefined" || !$gameParty || $gameParty.isAllDead()) return Promise.resolve(false);
    if (typeof $gameMap === "undefined" || !$gameMap || !$gameMap.mapId()) return Promise.resolve(false);
    this._playtestCheckpointBusy = true;
    // What a save records, short of counting one: a game that shows or tests its save count must read the same in a playtest as when shipped.
    const count = $gameSystem._saveCount;
    $gameSystem.onBeforeSave();
    $gameSystem._saveCount = count;
    return this.saveGame(this.PLAYTEST_CHECKPOINT_ID)
        .then(() => {
            this._playtestCheckpointBusy = false;
            console.info("RPG Reactor playtest checkpoint saved (" + reason + "); F9 on the title screen resumes it.");
            return true;
        })
        .catch(error => {
            this._playtestCheckpointBusy = false;
            console.warn("RPG Reactor playtest checkpoint could not be saved", error);
            return false;
        });
};

DataManager.savefileExists = function(savefileId) {
    const saveName = this.makeSavename(savefileId);
    return StorageManager.exists(saveName);
};

DataManager.saveGame = function(savefileId) {
    const contents = this.makeSaveContents();
    const saveName = this.makeSavename(savefileId);
    // The list entry describes the moment being saved, so it is read here
    // rather than after the write resolves. The write is asynchronous and can
    // land frames later, by which time the game has moved on: a save taken as
    // a battle ends resolves while the map that follows is loading, and
    // `loadDataFile` holds `$dataMap` at null for the length of that request.
    // A plugin that names the map in its savefile info -- VisuStella SaveCore
    // reads `$dataMap.displayName` -- then threw inside the promise, which
    // left the file written but absent from the save list.
    const info = this.makeSavefileInfo();
    this.leaveOutEventCopies(contents);
    return StorageManager.saveObject(saveName, contents).then(() => {
        this._globalInfo[savefileId] = info;
        // pass the array: MV plugin wrappers of saveGlobalInfo expect it. The save is done once the list is
        // written too (on the web that write is not at once); a list that fails is rebuilt from the files on
        // desktop (recoverGlobalInfo), so it is warned about, not taken for a failed save.
        return Promise.resolve(this.saveGlobalInfo(this._globalInfo))
            .catch(error => console.warn("The save list could not be written.", error))
            .then(() => 0);
    });
};

/**
 * VisuStella's Events and Movement Core keeps the list `$gameMap.events()` answers with on the map itself, and a save
 * writes an object once for every place it is found in: each event of the map was collected, compressed and stored
 * twice (997 KB of text for a map of 40 events, 530 KB without). The plugin throws the list away when a save is loaded
 * and makes it again from the map's events whenever it is missing, so it is emptied, with the plugin's own method, as
 * the save is collected. Called last, since a plugin's save info may ask for the events and fill it again.
 *
 * `DataManager.SAVE_EVENTS_ONCE = false` stores the copy as before.
 */
DataManager.SAVE_EVENTS_ONCE = true;

DataManager.leaveOutEventCopies = function(contents) {
    const map = contents && contents.map;
    if (!this.SAVE_EVENTS_ONCE || !map || !Array.isArray(map._eventCache)) return;
    if (typeof map.clearEventCache === "function") map.clearEventCache();
};

DataManager.loadGame = function(savefileId) {
    const saveName = this.makeSavename(savefileId);
    return StorageManager.loadObject(saveName).then(contents => {
        this.createGameObjects();
        this.extractSaveContents(contents);
        this.correctDataErrors();
        return 0;
    });
};

DataManager.makeSavename = function(savefileId) {
    return "file%1".format(savefileId);
};

DataManager.selectSavefileForNewGame = function() {
    const emptySavefileId = this.emptySavefileId();
    const earliestSavefileId = this.earliestSavefileId();
    if (emptySavefileId > 0) {
        $gameSystem.setSavefileId(emptySavefileId);
    } else {
        $gameSystem.setSavefileId(earliestSavefileId);
    }
};

DataManager.makeSavefileInfo = function() {
    const info = {};
    info.title = $dataSystem.gameTitle;
    info.characters = $gameParty.charactersForSavefile();
    info.faces = $gameParty.facesForSavefile();
    info.playtime = $gameSystem.playtimeText();
    info.timestamp = Date.now();
    return info;
};

DataManager.makeSaveContents = function() {
    // A save data does not contain $gameTemp, $gameMessage, and $gameTroop.
    const contents = {};
    contents.system = $gameSystem;
    contents.screen = $gameScreen;
    contents.timer = $gameTimer;
    contents.switches = $gameSwitches;
    contents.variables = $gameVariables;
    contents.selfSwitches = $gameSelfSwitches;
    contents.actors = $gameActors;
    contents.party = $gameParty;
    contents.map = $gameMap;
    contents.player = $gamePlayer;
    return contents;
};

DataManager.extractSaveContents = function(contents) {
    $gameSystem = contents.system;
    $gameScreen = contents.screen;
    $gameTimer = contents.timer;
    $gameSwitches = contents.switches;
    $gameVariables = contents.variables;
    $gameSelfSwitches = contents.selfSwitches;
    $gameActors = contents.actors;
    $gameParty = contents.party;
    $gameMap = contents.map;
    $gamePlayer = contents.player;
    this.evenCharacterShapes(contents);
};

/**
 * The restored characters rebuilt in one shape per kind
 * (Game_CharacterBase.evenOut), and every reference to one anywhere in the
 * loaded game (`contents`, or the game objects when not given) moved to its
 * rebuilt self: a save that keeps shared references (an interpreter waiting
 * on an event, a plugin's list of characters) plays on the same objects.
 */
DataManager.evenCharacterShapes = function(contents) {
    if (typeof Game_CharacterBase === "undefined" || !Game_CharacterBase.evenShapes || !Game_CharacterBase.evenOut) return;
    try {
        const followers = $gamePlayer && $gamePlayer._followers && Array.isArray($gamePlayer._followers._data) ? $gamePlayer._followers._data : [];
        const events = $gameMap && Array.isArray($gameMap._events) ? $gameMap._events : [];
        const vehicles = $gameMap && Array.isArray($gameMap._vehicles) ? $gameMap._vehicles : [];
        const all = [$gamePlayer, ...followers, ...vehicles];
        for (const event of events) if (event) all.push(event);
        const rebuilt = Game_CharacterBase.evenOut(all);
        if (rebuilt.size === 0) return;
        $gamePlayer = rebuilt.get($gamePlayer) || $gamePlayer;
        const roots = contents && typeof contents === "object" ? [contents, $gamePlayer]
            : [$gameSystem, $gameScreen, $gameTimer, $gameSwitches, $gameVariables, $gameSelfSwitches, $gameActors, $gameParty, $gameMap, $gamePlayer];
        this.swapReferences(roots, rebuilt);
    } catch (error) {
        console.warn("DataManager: the characters could not be given one shape; they play as loaded.", error);
    }
};

/** Every writable reference reachable from `roots` to a key of `swaps` replaced by its value (data fields only; accessors are not read). */
DataManager.swapReferences = function(roots, swaps) {
    const visited = new Set(), stack = roots.slice();
    while (stack.length > 0) {
        const value = stack.pop();
        if (!value || typeof value !== "object" || visited.has(value) || ArrayBuffer.isView(value)) continue;
        visited.add(value);
        if (Array.isArray(value)) {
            for (let i = 0; i < value.length; i++) {
                const child = value[i];
                if (!child || typeof child !== "object") continue;
                const swap = swaps.get(child);
                if (swap) value[i] = swap;
                stack.push(swap || child);
            }
            continue;
        }
        for (const key of Object.keys(value)) {
            const d = Object.getOwnPropertyDescriptor(value, key);
            if (!d || !("value" in d) || !d.value || typeof d.value !== "object") continue;
            const swap = swaps.get(d.value);
            if (swap && d.writable) value[key] = swap;
            stack.push(swap || d.value);
        }
    }
};

DataManager.correctDataErrors = function() {
    $gameParty.removeInvalidMembers();
    // A save made before a class's slot list changed: each actor holds one place per slot again.
    const actors = $gameActors && $gameActors._data;
    if (actors) {
        for (const actor of actors) {
            if (actor && actor.fitEquipSlots) {
                actor.fitEquipSlots(false);
            }
        }
    }
};

//-----------------------------------------------------------------------------
// ConfigManager
//
// The static class that manages the configuration data.

function ConfigManager() {
    throw new Error("This is a static class");
}

ConfigManager.alwaysDash = false;
ConfigManager.commandRemember = false;
ConfigManager.touchUI = true;
// "auto" keeps the frame rate by itself (reactor_3d.js, `Reactor3D.Quality`); "high", "medium" and "low" hold a level.
ConfigManager.graphicsQuality = "auto";
// Frames held to the refresh of the monitor the window is on (Graphics.FrameLimit); false draws every frame the machine can.
ConfigManager.frameLimit = true;
// How near the player likes the third person view, times the project's own distance (the mouse wheel changes it).
ConfigManager.viewZoom = 1;
ConfigManager.graphicsAuto = null;
ConfigManager.reactor3dSeen = false;
ConfigManager._isLoaded = false;

Object.defineProperty(ConfigManager, "bgmVolume", {
    get: function() {
        return AudioManager._bgmVolume;
    },
    set: function(value) {
        AudioManager.bgmVolume = value;
    },
    configurable: true
});

Object.defineProperty(ConfigManager, "bgsVolume", {
    get: function() {
        return AudioManager.bgsVolume;
    },
    set: function(value) {
        AudioManager.bgsVolume = value;
    },
    configurable: true
});

Object.defineProperty(ConfigManager, "meVolume", {
    get: function() {
        return AudioManager.meVolume;
    },
    set: function(value) {
        AudioManager.meVolume = value;
    },
    configurable: true
});

Object.defineProperty(ConfigManager, "seVolume", {
    get: function() {
        return AudioManager.seVolume;
    },
    set: function(value) {
        AudioManager.seVolume = value;
    },
    configurable: true
});

ConfigManager.load = function() {
    StorageManager.loadObject("config")
        .then(config => this.applyData(config || {}))
        .catch(() => 0)
        .then(() => {
            this._isLoaded = true;
            return 0;
        })
        .catch(() => 0);
};

ConfigManager.save = function() {
    StorageManager.saveObject("config", this.makeData());
};

ConfigManager.isLoaded = function() {
    return this._isLoaded;
};

ConfigManager.makeData = function() {
    const config = {};
    config.alwaysDash = this.alwaysDash;
    config.commandRemember = this.commandRemember;
    config.touchUI = this.touchUI;
    config.bgmVolume = this.bgmVolume;
    config.bgsVolume = this.bgsVolume;
    config.meVolume = this.meVolume;
    config.seVolume = this.seVolume;
    // The player's graphics setting, the levels this machine settled at under "auto", and whether it has drawn a 3D map.
    config.graphicsQuality = this.graphicsQuality;
    config.graphicsAuto = this.graphicsAuto;
    config.reactor3dSeen = this.reactor3dSeen;
    // Whether frames are held to the monitor's refresh (Graphics.FrameLimit).
    config.frameLimit = this.frameLimit;
    // How near the player likes the third person view (Reactor3D.Camera zoomView).
    config.viewZoom = this.viewZoom;
    return config;
};

ConfigManager.applyData = function(config) {
    this.alwaysDash = this.readFlag(config, "alwaysDash", false);
    this.commandRemember = this.readFlag(config, "commandRemember", false);
    this.touchUI = this.readFlag(config, "touchUI", true);
    this.bgmVolume = this.readVolume(config, "bgmVolume");
    this.bgsVolume = this.readVolume(config, "bgsVolume");
    this.meVolume = this.readVolume(config, "meVolume");
    this.seVolume = this.readVolume(config, "seVolume");
    this.graphicsQuality = ["auto", "high", "medium", "low"].includes(config.graphicsQuality) ? config.graphicsQuality : "auto";
    this.frameLimit = this.readFlag(config, "frameLimit", true);
    this.viewZoom = Number(config.viewZoom) > 0 ? Number(config.viewZoom) : 1;
    this.graphicsAuto = config.graphicsAuto && typeof config.graphicsAuto === "object" ? config.graphicsAuto : null;
    this.reactor3dSeen = config.reactor3dSeen === true;
};

ConfigManager.readFlag = function(config, name, defaultValue) {
    if (name in config) {
        return !!config[name];
    } else {
        return defaultValue;
    }
};

ConfigManager.readVolume = function(config, name) {
    if (name in config) {
        return Number(config[name]).clamp(0, 100);
    } else {
        return 100;
    }
};

//-----------------------------------------------------------------------------
// StorageManager
//
// The static class that manages storage for saving game data.

function StorageManager() {
    throw new Error("This is a static class");
}

StorageManager._forageKeys = [];
StorageManager._forageKeysUpdated = false;

StorageManager.isLocalMode = function() {
    return Utils.isNwjs();
};

StorageManager.saveObject = function(saveName, object) {
    if (this.objectToJson === this._ownObjectToJson && this.savesInBackground() === true) {
        // Collected and on the list of open saves before this returns: a game closed, reloaded or loaded in the
        // same instant has the save too.
        try {
            return this.saveJsonInBackground(saveName, JsonEx.stringify(object));
        } catch (error) {
            return Promise.reject(error);
        }
    }
    return this.objectToJson(object).then(json =>
        Promise.resolve(this.savesInBackground()).then(background =>
            background
                ? this.saveJsonInBackground(saveName, json)
                : this.jsonToZip(json).then(zip => this.saveZip(saveName, zip))));
};

/**
 * Desktop saves are compressed and written on Node's own threads, so the game keeps drawing meanwhile. Only the
 * collecting of the data (objectToJson) and the last step, putting the finished file in place of the old one, run
 * between frames. What a save promises is unchanged: it is done when its promise resolves, a write that fails or is
 * cut short leaves the last save as it was, and saves land in the order they were asked for. Whatever cannot wait (a
 * load, a delete, the game closing) finishes the open saves first, on the spot (finishSaves).
 *
 * False compresses and writes in one go, as before. A game whose plugin replaces one of the steps below, or an MV
 * game with its own format, is saved that way too, through the replaced step. A plugin that only writes jsonToZip
 * out again (VisuStella's Core Engine does) is recognised by what it gives (compressesAsEngine).
 */
StorageManager.BACKGROUND_SAVES = true;
// A background save not done after this long is finished on the spot.
StorageManager.BACKGROUND_SAVE_PATIENCE_MS = 5000;
StorageManager._pendingSaves = [];
StorageManager._backgroundTemps = new Set();
StorageManager._closingSaves = false;

StorageManager.savesInBackground = function() {
    if (!this.BACKGROUND_SAVES || this._closingSaves || !this.isLocalMode()) return false;
    const steps = this._ownSaveSteps;
    if (!steps || !Object.keys(steps).every(name => this[name] === steps[name])) return false;
    return this.jsonToZip === this._ownJsonToZip || this.compressesAsEngine(this.jsonToZip);
};

/**
 * Whether a plugin's jsonToZip does the engine's work and nothing else: it calls pako.deflate itself (one that wraps
 * another function may be there to copy, count or encrypt saves), reaches for nothing outside, and gives the same
 * text for a sample. A promise the first time, then the answer.
 */
StorageManager.compressesAsEngine = function(step) {
    const known = this._compressSteps || (this._compressSteps = new Map());
    if (known.has(step)) return known.get(step);
    let answer = false;
    try {
        const source = Function.prototype.toString.call(step);
        if (/\bpako\b/.test(source) && /\bdeflate\b/.test(source) && source.length < 1500
            && !/require|fetch|XMLHttp|localforage|localStorage|StorageManager|\bthis\b|\bcall\b|\bapply\b/.test(source)) {
            const sample = JSON.stringify({ sample: ["a", 1, null, "é漢😀"], text: "save ".repeat(40) });
            answer = Promise.resolve(step.call(this, sample))
                .then(zip => zip === pako.deflate(sample, { to: "string", level: 1 }), () => false)
                .then(same => {
                    known.set(step, same);
                    return same;
                });
        }
    } catch (error) {
        answer = false;
    }
    known.set(step, answer);
    return answer;
};

StorageManager.saveJsonInBackground = function(saveName, json) {
    this._watchForClose();
    return new Promise((resolve, reject) => {
        this._pendingSaves.push({ saveName, json, resolve, reject, done: false, timer: null });
        if (this._pendingSaves.length === 1) this._startPendingSave();
    });
};

StorageManager._startPendingSave = function() {
    const save = this._pendingSaves[0];
    if (!save) return;
    // Anything that goes wrong off the main thread is tried once more the plain way, whose own error is the answer.
    const plainly = error => {
        if (save.done) return;
        console.warn(`${save.saveName} could not be saved in the background; saving it directly.`, error);
        this._finishSaveNow(save);
        this._startPendingSave();
    };
    try {
        const fs = require("fs");
        const { Buffer } = require("buffer");
        this.fsMkdir(this.fileDirectoryPath());
        const base = this.localSavePaths(save.saveName).filePath;
        if (typeof setTimeout === "function") {
            save.timer = setTimeout(() => plainly(new Error("no answer")), this.BACKGROUND_SAVE_PATIENCE_MS);
        }
        // The format pako.deflate(json, { to: "string", level: 1 }) gives: each compressed byte a character.
        require("zlib").deflate(Buffer.from(save.json, "utf8"), { level: 1 }, (error, bytes) => {
            if (save.done) return;
            if (error) return plainly(error);
            // A name no write still under way is using: one overtaken by finishSaves may not have ended yet.
            let number = 1;
            while (this._backgroundTemps.has(`${base}.${number}.tmp`)) number++;
            const tempPath = `${base}.${number}.tmp`;
            this._backgroundTemps.add(tempPath);
            const drop = () => fs.unlink(tempPath, () => this._backgroundTemps.delete(tempPath));
            fs.open(tempPath, "w", (openError, fd) => {
                if (openError) {
                    this._backgroundTemps.delete(tempPath);
                    return plainly(openError);
                }
                const close = writeError => fs.close(fd, closeError => {
                    if (save.done) return drop();
                    if (writeError || closeError) {
                        drop();
                        return plainly(writeError || closeError);
                    }
                    try {
                        this.placeLocalSave(this.localSavePaths(save.saveName), tempPath);
                    } catch (placeError) {
                        this._backgroundTemps.delete(tempPath);
                        return plainly(placeError);
                    }
                    this._backgroundTemps.delete(tempPath);
                    this._settleSave(save);
                    save.resolve();
                    this._startPendingSave();
                });
                fs.writeFile(fd, bytes.toString("latin1"), "utf8", writeError =>
                    writeError ? close(writeError) : fs.fsync(fd, close));
            });
        });
    } catch (error) {
        plainly(error);
    }
};

StorageManager._settleSave = function(save) {
    save.done = true;
    if (save.timer !== null) clearTimeout(save.timer);
    const at = this._pendingSaves.indexOf(save);
    if (at >= 0) this._pendingSaves.splice(at, 1);
};

/** Compresses and writes a pending save here and now; what its background work still does is thrown away. */
StorageManager._finishSaveNow = function(save) {
    this._settleSave(save);
    try {
        save.resolve(this.saveToLocalFile(save.saveName, pako.deflate(save.json, { to: "string", level: 1 })));
    } catch (error) {
        save.reject(error);
    }
};

/** Every save still under way is on the disk (or has failed) when this returns. */
StorageManager.finishSaves = function() {
    while (this._pendingSaves.length > 0) this._finishSaveNow(this._pendingSaves[0]);
};

/** The game is closing: open saves are finished, and any that follow are written on the spot. True if any was open. */
StorageManager.closeSaves = function() {
    const open = this._pendingSaves.length > 0;
    this._closingSaves = true;
    this.finishSaves();
    return open;
};

StorageManager.isSavePending = function(saveName) {
    return this._pendingSaves.some(save => save.saveName === saveName);
};

/** From the first background save on: a reload, a closed window and a quit from anywhere wait for the open saves. */
StorageManager._watchForClose = function() {
    if (this._watchesClose) return;
    this._watchesClose = true;
    if (typeof window !== "undefined" && window.addEventListener) {
        window.addEventListener("pagehide", () => this.closeSaves());
    }
    try {
        // A plugin's own Exit command calls nw.App.quit itself, which tells the page nothing.
        if (typeof nw === "object" && nw.App && nw.App.quit) {
            const quit = nw.App.quit;
            nw.App.quit = function() {
                StorageManager.closeSaves();
                return quit.apply(this, arguments);
            };
        }
    } catch (error) {
        // Not replaceable here: the game's own ways out (SceneManager.terminate, the window's close) still wait.
    }
    try {
        // Reloading the app fires no pagehide, beforeunload or unload.
        if (typeof chrome === "object" && chrome.runtime && chrome.runtime.reload) {
            const reload = chrome.runtime.reload;
            chrome.runtime.reload = function() {
                StorageManager.closeSaves();
                return reload.apply(this, arguments);
            };
        }
    } catch (error) {
        // SceneManager.reloadGame still waits.
    }
};

StorageManager.loadObject = function(saveName) {
    this.finishSaves();
    // The game reads its settings and save list as it starts: whether a plugin's jsonToZip is the engine's
    // (compressesAsEngine) is known well before the first save.
    this.savesInBackground();
    return this.loadZip(saveName)
        .then(zip => this.zipToJson(zip))
        .then(json => this.jsonToObject(json))
        .then(object => {
            if (object === null && this.localBackupExists(saveName)) throw new Error("Savefile is empty");
            return object;
        })
        .catch(error => {
            // A save that cannot be read (cut short by a crash, a power cut or a full disk) gives way to the one
            // it replaced, kept beside it as <name>_ (saveToLocalFile). Without one, the error stands.
            if (!this.localBackupExists(saveName)) throw error;
            console.warn(`${saveName} could not be read; its previous copy is loaded instead.`, error);
            return this.loadFromLocalBackup(saveName)
                .then(zip => this.zipToJson(zip))
                .then(json => this.jsonToObject(json));
        });
};

/** The copy of a desktop save kept from before its last write (`<file>_`). */
StorageManager.localBackupPath = function(saveName) {
    return this.filePath(saveName) + "_";
};

StorageManager.localBackupExists = function(saveName) {
    if (!this.isLocalMode()) return false;
    try {
        return require("fs").existsSync(this.localBackupPath(saveName));
    } catch (e) {
        return false;
    }
};

StorageManager.loadFromLocalBackup = function(saveName) {
    return new Promise((resolve, reject) => {
        const data = this.fsReadFile(this.localBackupPath(saveName));
        if (data) resolve(data);
        else reject(new Error("Savefile not found"));
    });
};

StorageManager.objectToJson = function(object) {
    return new Promise((resolve, reject) => {
        try {
            const json = JsonEx.stringify(object);
            resolve(json);
        } catch (e) {
            reject(e);
        }
    });
};

StorageManager.jsonToObject = function(json) {
    return new Promise((resolve, reject) => {
        try {
            const object = JsonEx.parse(json);
            resolve(object);
        } catch (e) {
            reject(e);
        }
    });
};

StorageManager.jsonToZip = function(json) {
    return new Promise((resolve, reject) => {
        try {
            const zip = pako.deflate(json, { to: "string", level: 1 });
            // The 50KB guideline only matters for browser web storage;
            // desktop file saves have no such limit.
            if (zip.length >= 50000 && !Utils.isNwjs()) {
                console.warn("Save data is too big.");
            }
            resolve(zip);
        } catch (e) {
            reject(e);
        }
    });
};

StorageManager.zipToJson = function(zip) {
    return new Promise((resolve, reject) => {
        try {
            if (zip) {
                const json = pako.inflate(zip, { to: "string" });
                resolve(json);
            } else {
                resolve("null");
            }
        } catch (e) {
            reject(e);
        }
    });
};

StorageManager.saveZip = function(saveName, zip) {
    if (this.isLocalMode()) {
        return this.saveToLocalFile(saveName, zip);
    } else {
        return this.saveToForage(saveName, zip);
    }
};

StorageManager.loadZip = function(saveName) {
    if (this.isLocalMode()) {
        return this.loadFromLocalFile(saveName);
    } else {
        return this.loadFromForage(saveName);
    }
};

StorageManager.exists = function(saveName) {
    if (this.isLocalMode()) {
        return this.localFileExists(saveName);
    } else {
        return this.forageExists(saveName);
    }
};

StorageManager.remove = function(saveName) {
    if (this.isLocalMode()) {
        return this.removeLocalFile(saveName);
    } else {
        return this.removeForage(saveName);
    }
};

/** Where a save is written, and the older file it replaces, if that is still under RPG Maker MZ's name. */
StorageManager.localSavePaths = function(saveName) {
    // A save still under RPG Maker MZ's name (filePath reads it while it is the only copy) is written under
    // RPG Reactor's name, and the old file goes once the new one is written.
    const readPath = this.filePath(saveName);
    // Only when the runtime chose that name: a plugin's own filePath may keep MZ's names on purpose.
    const legacyPath = this.filePath.__reactorSaveNames && this.isLegacySavePath(readPath) ? readPath : "";
    const filePath = legacyPath ? readPath.slice(0, -this.LEGACY_SAVE_EXTENSION.length) + this.SAVE_EXTENSION : readPath;
    return { filePath, legacyPath, backupFilePath: filePath + "_" };
};

/** Puts a save written whole at `tempFilePath` in its place; on an error the last save is back where it was. */
StorageManager.placeLocalSave = function(paths, tempFilePath) {
    const { filePath, legacyPath, backupFilePath } = paths;
    try {
        const fs = require("fs");
        if (fs.existsSync(filePath)) {
            this.fsUnlink(backupFilePath);
            try {
                // The last save gets its second name first, and the new one then takes over the first in one step:
                // a game killed at any point leaves a whole save under its own name.
                fs.linkSync(filePath, backupFilePath);
            } catch (e) {
                // A disk without hard links (a memory stick): moved aside, as before.
                this.fsRename(filePath, backupFilePath);
            }
        }
        this.fsRename(tempFilePath, filePath);
        if (legacyPath) this.fsUnlink(legacyPath);
    } catch (e) {
        this.undoLocalSave(paths, tempFilePath);
        throw e;
    }
};

StorageManager.undoLocalSave = function(paths, tempFilePath) {
    try {
        this.fsUnlink(tempFilePath);
    } catch (e) {
        //
    }
    try {
        const fs = require("fs");
        if (!fs.existsSync(paths.filePath) && fs.existsSync(paths.backupFilePath)) this.fsRename(paths.backupFilePath, paths.filePath);
    } catch (e) {
        //
    }
};

StorageManager.saveToLocalFile = function(saveName, zip) {
    const dirPath = this.fileDirectoryPath();
    const paths = this.localSavePaths(saveName);
    const tempFilePath = paths.filePath + ".tmp";
    // The new save is written whole beside the old one and flushed to the disk, then put in its place: a crash,
    // a power cut or a full disk mid-write leaves the last save as it was (MZ wrote over it unflushed and an
    // emptied file came back after a power cut). The save it replaces stays as <name>_ until the next save of
    // that name, and loadObject reads it when the newer one cannot be read.
    return new Promise((resolve, reject) => {
        try {
            this.fsMkdir(dirPath);
            this.fsWriteFile(tempFilePath, zip);
            this.fsFlush(tempFilePath);
            this.placeLocalSave(paths, tempFilePath);
            resolve();
        } catch (e) {
            this.undoLocalSave(paths, tempFilePath);
            reject(e);
        }
    });
};

/** A written file's bytes on the disk itself, not only in the system's cache. */
StorageManager.fsFlush = function(path) {
    const fs = require("fs");
    let fd = null;
    try {
        fd = fs.openSync(path, "r+");
        fs.fsyncSync(fd);
    } finally {
        if (fd !== null) fs.closeSync(fd);
    }
};

StorageManager.loadFromLocalFile = function(saveName) {
    const filePath = this.filePath(saveName);
    return new Promise((resolve, reject) => {
        const data = this.fsReadFile(filePath);
        if (data) {
            resolve(data);
        } else {
            reject(new Error("Savefile not found"));
        }
    });
};

StorageManager.localFileExists = function(saveName) {
    const fs = require("fs");
    if (fs.existsSync(this.filePath(saveName))) return true;
    if (!this.isSavePending(saveName)) return false;
    this.finishSaves();
    return fs.existsSync(this.filePath(saveName));
};

StorageManager.removeLocalFile = function(saveName) {
    this.finishSaves();
    this.fsUnlink(this.filePath(saveName));
    // An old copy under RPG Maker MZ's name, which would otherwise come back as the save.
    this.fsUnlink(this.fileDirectoryPath() + saveName + this.LEGACY_SAVE_EXTENSION);
};

StorageManager.saveToForage = function(saveName, zip) {
    const key = this.forageKey(saveName);
    const testKey = this.forageTestKey();
    setTimeout(() => localforage.removeItem(testKey));
    return localforage
        .setItem(testKey, zip)
        .then(() => localforage.setItem(key, zip))
        .then(() => {
            // The copy under RPG Maker MZ's key is replaced by this one.
            const legacyKey = this.legacyForageKey(saveName);
            return legacyKey !== key && this._forageKeys.includes(legacyKey) ? localforage.removeItem(legacyKey) : 0;
        })
        .then(() => this.updateForageKeys());
};

StorageManager.loadFromForage = function(saveName) {
    const key = this.forageKey(saveName);
    const legacyKey = this.legacyForageKey(saveName);
    return localforage.getItem(key).then(zip => (zip === null || zip === undefined) && legacyKey !== key ? localforage.getItem(legacyKey) : zip);
};

StorageManager.forageExists = function(saveName) {
    return this._forageKeys.includes(this.forageKey(saveName)) || this._forageKeys.includes(this.legacyForageKey(saveName));
};

StorageManager.removeForage = function(saveName) {
    const key = this.forageKey(saveName);
    const legacyKey = this.legacyForageKey(saveName);
    return localforage.removeItem(key)
        .then(() => legacyKey !== key ? localforage.removeItem(legacyKey) : 0)
        .then(() => this.updateForageKeys());
};

StorageManager.updateForageKeys = function() {
    this._forageKeysUpdated = false;
    return localforage.keys().then(keys => {
        this._forageKeys = keys;
        this._forageKeysUpdated = true;
        return 0;
    });
};

StorageManager.forageKeysUpdated = function() {
    return this._forageKeysUpdated;
};

StorageManager.fsMkdir = function(path) {
    const fs = require("fs");
    if (!fs.existsSync(path)) {
        fs.mkdirSync(path);
    }
};

StorageManager.fsRename = function(oldPath, newPath) {
    const fs = require("fs");
    if (fs.existsSync(oldPath)) {
        fs.renameSync(oldPath, newPath);
    }
};

StorageManager.fsUnlink = function(path) {
    const fs = require("fs");
    if (fs.existsSync(path)) {
        fs.unlinkSync(path);
    }
};

StorageManager.fsReadFile = function(path) {
    // A plugin that reads a file straight after saving it gets what was saved.
    this.finishSaves();
    const fs = require("fs");
    if (fs.existsSync(path)) {
        return fs.readFileSync(path, { encoding: "utf8" });
    } else {
        return null;
    }
};

StorageManager.fsWriteFile = function(path, data) {
    const fs = require("fs");
    fs.writeFileSync(path, data);
};

// The engine's own save steps: a plugin's replacement of any of them is found by comparing (savesInBackground).
StorageManager._ownObjectToJson = StorageManager.objectToJson;
StorageManager._ownJsonToZip = StorageManager.jsonToZip;
StorageManager._ownSaveSteps = {
    saveZip: StorageManager.saveZip,
    saveToLocalFile: StorageManager.saveToLocalFile,
    fsMkdir: StorageManager.fsMkdir,
    fsWriteFile: StorageManager.fsWriteFile,
    fsFlush: StorageManager.fsFlush,
    fsRename: StorageManager.fsRename,
    fsUnlink: StorageManager.fsUnlink
};

StorageManager.fileDirectoryPath = function() {
    const path = require("path");
    const base = path.dirname(process.mainModule.filename);
    return path.join(base, "save/");
};

// RPG Reactor's saves are <name>.rrsave (on the web, the key rrsave.<gameId>.<name>). A save still under RPG Maker
// MZ's name (.rmmzsave, rmmzsave.<gameId>.<name>), from an MZ game or an older RPG Reactor, is read while it is the
// only copy, and the next save of that name replaces it. MV-authored games keep .rpgsave (reactor_mv_compat.js).
StorageManager.SAVE_EXTENSION = ".rrsave";
StorageManager.LEGACY_SAVE_EXTENSION = ".rmmzsave";

StorageManager.isLegacySavePath = function(filePath) {
    return String(filePath).toLowerCase().endsWith(this.LEGACY_SAVE_EXTENSION);
};

StorageManager.filePath = function(saveName) {
    const dir = this.fileDirectoryPath();
    const ownPath = dir + saveName + this.SAVE_EXTENSION;
    try {
        const fs = require("fs");
        const legacyPath = dir + saveName + this.LEGACY_SAVE_EXTENSION;
        if (!fs.existsSync(ownPath) && fs.existsSync(legacyPath)) return legacyPath;
    } catch (e) {
        // No file system (a browser): the name alone.
    }
    return ownPath;
};
StorageManager.filePath.__reactorSaveNames = true;

StorageManager.forageKey = function(saveName) {
    const gameId = $dataSystem.advanced.gameId;
    return "rrsave." + gameId + "." + saveName;
};

StorageManager.legacyForageKey = function(saveName) {
    const gameId = $dataSystem.advanced.gameId;
    return "rmmzsave." + gameId + "." + saveName;
};

StorageManager.forageTestKey = function() {
    return "rrsave.test";
};

//-----------------------------------------------------------------------------
// FontManager
//
// The static class that loads font files.

function FontManager() {
    throw new Error("This is a static class");
}

FontManager._urls = {};
FontManager._states = {};

FontManager.load = function(family, filename) {
    if (this._states[family] !== "loaded") {
        if (filename) {
            const url = this.makeUrl(filename);
            this.startLoading(family, url);
        } else {
            this._urls[family] = "";
            this._states[family] = "loaded";
        }
    }
};

FontManager.isReady = function() {
    for (const family in this._states) {
        const state = this._states[family];
        if (state === "loading") {
            return false;
        }
        if (state === "error") {
            this.throwLoadError(family);
        }
    }
    return true;
};

FontManager.startLoading = function(family, url) {
    const source = "url(" + url + ")";
    const font = new FontFace(family, source);
    this._urls[family] = url;
    this._states[family] = "loading";
    font.load()
        .then(() => {
            document.fonts.add(font);
            this._states[family] = "loaded";
            return 0;
        })
        .catch(() => {
            this._states[family] = "error";
        });
};

FontManager.throwLoadError = function(family) {
    const url = this._urls[family];
    const retry = () => this.startLoading(family, url);
    throw ["LoadError", url, retry];
};

FontManager.makeUrl = function(filename) {
    return "fonts/" + Utils.encodeURI(filename);
};

//-----------------------------------------------------------------------------
// ImageManager
//
// The static class that loads images, creates bitmap objects and retains them.

function ImageManager() {
    throw new Error("This is a static class");
}

ImageManager.iconWidth = 32;
ImageManager.iconHeight = 32;
ImageManager.faceWidth = 144;
ImageManager.faceHeight = 144;

ImageManager._cache = {};
ImageManager._system = {};
ImageManager._emptyBitmap = new Bitmap(1, 1);
ImageManager._imageExtensions = [".png", ".jpg", ".jpeg", ".webp", ".jxl", ".svg", ".gif", ".apng"];

ImageManager.loadAnimation = function(filename) {
    return this.loadBitmap("img/animations/", filename);
};

ImageManager.loadBattleback1 = function(filename) {
    return this.loadBitmap("img/battlebacks1/", filename);
};

ImageManager.loadBattleback2 = function(filename) {
    return this.loadBitmap("img/battlebacks2/", filename);
};

// Atlas-style bitmaps (IconSet, character sheets, face sheets, tilesets,
// sideview battlers) contain many cells in one image. v8's default LINEAR
// texture filtering interpolates across cell boundaries when a sprite samples
// a sub-region with non-integer position/scale (e.g. MOG_TrPopUpBattle's
// falling icons at scaled positions), producing a 1-px bleed strip from the
// neighboring cell. Setting scaleMode=NEAREST on these bitmaps disables
// interpolation -- correct for pixel-art icons/sprites anyway -- and
// eliminates the bleed at the root rather than masking it with frame insets.
//
// Skipped on full-image bitmaps (parallaxes, pictures, enemies, battlebacks,
// titles) which benefit from smooth LINEAR scaling when displayed at sizes
// that don't match their native resolution.
const _setBitmapNearest = function(bitmap) {
    if (!bitmap || bitmap.__nearestApplied) return bitmap;
    bitmap.__nearestApplied = true;
    bitmap.addLoadListener(b => {
        const bt = b && b._baseTexture;
        if (!bt) return;
        try { bt.scaleMode = "nearest"; } catch (e) {}
        const src = bt.source || bt._textureSource;
        if (src) { try { src.scaleMode = "nearest"; } catch (e) {} }
    });
    return bitmap;
};

// A sheet of cells keeps the marking for good. The bitmap's own flag decides
// the mode of every texture it makes later (Bitmap._updateScaleMode), and it
// makes a new one as soon as something reads a pixel of it or draws on it: a
// sheet marked only on its first texture went back to LINEAR there.
// In img/system only the sheets of cells are marked, by name (`SYSTEM_SHEETS`):
// the rest of that folder is whole pictures (the window skin, whose back is
// stretched to the window's size, Game Over, an interface's art), drawn smooth.
const _setSheetNearest = function(bitmap) {
    if (bitmap && bitmap !== ImageManager._emptyBitmap) bitmap.smooth = false;
    return _setBitmapNearest(bitmap);
};

ImageManager.loadEnemy = function(filename) {
    return this.loadBitmap("img/enemies/", filename);
};

ImageManager.loadCharacter = function(filename) {
    return _setSheetNearest(this.loadBitmap("img/characters/", filename));
};

/**
 * A face set with frames says how many in its name: "Name[4F]" (or "Name[F4]") has each of its eight faces four
 * frames wide, so the sheet is 16 faces across and 2 down, frame k of face i at column (i % 4) * 4 + k, the way a
 * character sheet's [NF] is laid. What the frames hold is the artist's (a mouth opening for speech, a sweep from
 * the neutral face to an expression); how they are played is the message's (`FACE_PLAYS`, a Show Text command's
 * `reactorFacePlay`). Every other window shows the first frame. 0 for a plain face set, and with System's
 * rrMultiFrames switched off.
 */
ImageManager.faceFrames = function(filename) {
    if (typeof $dataSystem !== "undefined" && $dataSystem && $dataSystem.rrMultiFrames != null && !$dataSystem.rrMultiFrames) return 0;
    const m = /\[(?:(\d+)F|F(\d+))\]/i.exec(String(filename || ""));
    const n = m ? Number(m[1] || m[2]) : 0;
    return n > 1 ? Math.min(n, 64) : 0;
};

/**
 * How a message plays a face set's frames:
 *   talk   the mouth follows the letters while the text appears and rests on the first frame (the usual);
 *   once   the frames are played through once when the face appears, and the last is held: a sweep;
 *   loop   the frames go round for as long as the face is shown;
 *   still  the first frame.
 */
ImageManager.FACE_PLAYS = ["talk", "once", "loop", "still"];

ImageManager.loadFace = function(filename) {
    return _setSheetNearest(this.loadBitmap("img/faces/", filename));
};

ImageManager.loadParallax = function(filename) {
    return this.loadBitmap("img/parallaxes/", filename);
};

ImageManager.loadPicture = function(filename) {
    return this.loadBitmap("img/pictures/", filename);
};

ImageManager.loadSvActor = function(filename) {
    return _setSheetNearest(this.loadBitmap("img/sv_actors/", filename));
};

ImageManager.loadSvEnemy = function(filename) {
    return _setSheetNearest(this.loadBitmap("img/sv_enemies/", filename));
};

// The sheets of img/system: icons, balloons, state marks, weapon swings, the touch buttons, the damage digits and
// the shadows. Until 2026-11-12 the whole folder was marked on its first texture only, so a whole picture there was
// enlarged in hard pixels, and every file went smooth as soon as a pixel of it was read (the window skin always was).
ImageManager.SYSTEM_SHEETS = ["iconset", "balloon", "states", "weapons1", "weapons2", "weapons3", "buttonset", "damage", "shadow1", "shadow2"];

ImageManager.isSystemSheet = function(filename) {
    const name = String(filename || "").split("/").pop().replace(/\.[A-Za-z0-9]+$/, "").toLowerCase();
    return this.SYSTEM_SHEETS.includes(name);
};

ImageManager.loadSystem = function(filename) {
    const bitmap = this.loadBitmap("img/system/", filename);
    return this.isSystemSheet(filename) ? _setSheetNearest(bitmap) : bitmap;
};

ImageManager.loadTileset = function(filename) {
    return _setSheetNearest(this.loadBitmap("img/tilesets/", filename));
};

ImageManager.loadTitle1 = function(filename) {
    return this.loadBitmap("img/titles1/", filename);
};

ImageManager.loadTitle2 = function(filename) {
    return this.loadBitmap("img/titles2/", filename);
};

ImageManager.loadBitmap = function(folder, filename) {
    if (filename) {
        const encoded = folder + Utils.encodeURI(filename);
        const explicit = this._imageExtensions.some(extension =>
            encoded.toLowerCase().endsWith(extension));
        const url = explicit ? encoded : encoded + ".png";
        // Stock MZ stored the physical "Portrait.jpg.png" as "Portrait.jpg".
        // Retry that legacy interpretation only if an explicit modern path fails.
        return this.loadBitmapFromUrl(url, explicit ? [url + ".png"] : []);
    } else {
        return this._emptyBitmap;
    }
};

ImageManager.loadBitmapFromUrl = function(url, fallbackUrls) {
    const cache = url.includes("/system/") ? this._system : this._cache;
    if (!cache[url]) {
        cache[url] = Bitmap.load(url, fallbackUrls);
    }
    return cache[url];
};

ImageManager.clear = function() {
    const cache = this._cache;
    for (const url in cache) {
        cache[url].destroy();
    }
    this._cache = {};
};

ImageManager.isReady = function() {
    // Sweep every bitmap before answering: an early return on the first
    // not-ready bitmap would serialize stall recovery to one file per
    // watchdog period.
    let ready = true;
    for (const cache of [this._cache, this._system]) {
        for (const url in cache) {
            const bitmap = cache[url];
            if (bitmap.isError()) {
                this.throwLoadError(bitmap);
            }
            if (!bitmap.isReady()) {
                this._checkStalledBitmap(bitmap);
                ready = false;
            }
        }
    }
    return ready;
};

// An image load can silently die without firing onload OR onerror,
// leaving its bitmap "loading" forever and isReady() false — a hung boot
// or scene with zero errors. Polled from isReady() by exactly the code
// that is blocked waiting. Zero progress for 10s -> retry, for as long as
// it takes; a file that is really missing fires onerror by itself and
// takes the load error path (the standard Retry screen).
ImageManager._checkStalledBitmap = function(bitmap) {
    if (bitmap._loadingState !== "loading" || !bitmap._loadStartTime) return;
    if (performance.now() - bitmap._loadStartTime < 10000) return;
    console.warn("ImageManager: stalled load, retrying " + bitmap.url + " (attempt " + (bitmap._loadAttempts || 0) + ")");
    bitmap.retry();
};

/**
 * System.json rrSkipMissingImages (2000/2003 imports): a picture, charset or other image the game
 * names but never shipped draws nothing, as the old players do, instead of stopping the game on a
 * load error. The bitmap becomes blank once its case-corrected retry has failed.
 */
ImageManager.skipsMissingImages = function() {
    return !!(typeof $dataSystem !== "undefined" && $dataSystem && $dataSystem.rrSkipMissingImages);
};

ImageManager.throwLoadError = function(bitmap) {
    if (this.skipsMissingImages()) {
        console.warn("Missing image skipped:", decodeURIComponent(bitmap.url || ""));
        bitmap._degradedToBlank = true;
        bitmap._loadingState = "none";
        bitmap._createCanvas(1, 1);
        bitmap._callLoadListeners();
        return;
    }
    const retry = bitmap.retry.bind(bitmap);
    throw ["LoadError", bitmap.url, retry];
};

ImageManager.isObjectCharacter = function(filename) {
    const sign = Utils.extractFileName(filename).match(/^[!$]+/);
    return sign && sign[0].includes("!");
};

// A sheet tagged [8D] is cut as eight blocks of 3 x 4 frames whatever its "$" says (reactor_sprites.js).
ImageManager.isEightDirCharacter = function(filename) {
    return /\[8D\]/i.test(Utils.extractFileName(filename || ""));
};

// A sheet tagged [1D] has one row per character, shown whichever way it faces (reactor_sprites.js).
ImageManager.isOneDirCharacter = function(filename) {
    return /\[1D\]/i.test(Utils.extractFileName(filename || ""));
};

ImageManager.isBigCharacter = function(filename) {
    if (ImageManager.isEightDirCharacter(filename)) return false;
    const sign = Utils.extractFileName(filename).match(/^[!$]+/);
    return sign && sign[0].includes("$");
};

ImageManager.isZeroParallax = function(filename) {
    return Utils.extractFileName(filename).charAt(0) === "!";
};

//-----------------------------------------------------------------------------
// EffectManager
//
// The static class that loads Effekseer effects.

function EffectManager() {
    throw new Error("This is a static class");
}

EffectManager._cache = {};
EffectManager._errorUrls = [];
EffectManager._softLoadErrors = new Map();
// Effects whose HDR sidecar has been followed this map, and the sidecars still being read (name -> deadline).
EffectManager._hdrFollowed = new Set();
EffectManager._hdrReads = new Map();

EffectManager.load = function(filename, onError) {
    if (filename) {
        globalThis.ReactorHdrOverlay?.request(filename);
        const url = this.makeUrl(filename);
        const cache = this._cache;
        if (typeof onError === "function" && !cache[url]?.isLoaded) {
            if (!this._softLoadErrors.has(url)) this._softLoadErrors.set(url, new Set());
            this._softLoadErrors.get(url).add(onError);
        }
        if (!cache[url] && Graphics.effekseer) {
            this.startLoading(url);
        }
        return cache[url];
    } else {
        return null;
    }
};

EffectManager.startLoading = function(url) {
    const onLoad = () => { this._softLoadErrors.delete(url); this.onLoad(url); };
    const onError = (message, resourceUrl) => {
        const handlers = this._softLoadErrors.get(url);
        if (handlers) {
            this._softLoadErrors.delete(url);
            delete this._cache[url];
            for (const failed of handlers) failed(message, resourceUrl || url);
        } else this.onError(resourceUrl || url);
    };
    const effect = Graphics.effekseer.loadEffect(url, 1, onLoad, onError);
    this._cache[url] = effect;
    return effect;
};

EffectManager.clear = function() {
    for (const url in this._cache) {
        const effect = this._cache[url];
        Graphics.effekseer.releaseEffect(effect);
    }
    this._cache = {};
    this._softLoadErrors.clear();
    // The HDR extras are followed again for the next map: its effects are loaded anew.
    this._hdrFollowed.clear();
    this._hdrReads.clear();
    // The in-scene layer's effects go once the next map has named its own
    // (preloadMap): what both maps play stays loaded.
    this._sceneEffectsStale = true;
};

EffectManager.onLoad = function(/*url*/) {
    //
};

EffectManager.onError = function(url) {
    this._errorUrls.push(url);
};

/** The in-scene layer when screen animations play there (Sprite_Animation.SceneLayer), else null. */
EffectManager.sceneLayer = function() {
    const layer = typeof Sprite_Animation !== "undefined" ? Sprite_Animation.SceneLayer : null;
    return layer && layer.active() ? layer : null;
};

EffectManager.makeUrl = function(filename) {
    return "effects/" + Utils.encodeURI(filename) + ".efkefc";
};

EffectManager.checkErrors = function() {
    const url = this._errorUrls.shift();
    if (url) {
        this.throwLoadError(url);
    }
};

EffectManager.throwLoadError = function(url) {
    const retry = () => this.startLoading(url);
    throw ["LoadError", url, retry];
};

EffectManager.isReady = function() {
    this.checkErrors();
    const layer = this.sceneLayer();
    if (layer && !layer.isReady()) return false;
    // An HDR sidecar still being read names effects not loading yet (preloadHdrExtras): up to PRELOAD_WAIT_MS.
    if (this._hdrReads.size) {
        const now = performance.now();
        for (const deadline of this._hdrReads.values()) if (now < deadline) return false;
    }
    for (const url in this._cache) {
        const effect = this._cache[url];
        if (!effect.isLoaded) {
            return false;
        }
    }
    return true;
};

/**
 * The effects a map can play, loaded with the map: the scene waits for them
 * (`isReady`) behind the loading fade, so the first time one plays mid-game
 * it uploads and loads nothing (an effect's first play was 25 MB of textures
 * in one frame). What is read: the map's Show Animation and Show Battle
 * Animation commands, the party's attack and skills, and the attacks and
 * skills of the enemies its events stand for and of the troops it can start.
 * A file that is missing or does not load in `PRELOAD_WAIT_MS` is let go,
 * never held against the map (it loads, or fails, when it is played).
 * `preloadWithMap = false` loads each effect when it is first played.
 */
EffectManager.preloadWithMap = true;
EffectManager.PRELOAD_WAIT_MS = 8000;
EffectManager.PRELOAD_SKILLS = 12;
EffectManager.preloadMap = function(mapData) {
    const names = new Set();
    if (this.preloadWithMap && mapData && Graphics.effekseer) {
        for (const id of this.mapAnimationIds(mapData)) {
            const animation = typeof $dataAnimations !== "undefined" && $dataAnimations ? $dataAnimations[id] : null;
            if (animation && animation.effectName) names.add(animation.effectName);
        }
    }
    // After a transfer (`clear`), the in-scene layer lets go of the effects this map does not name:
    // it kept every effect the session had played, textures and models, until the game closed.
    if (this._sceneEffectsStale) {
        this._sceneEffectsStale = false;
        (typeof Sprite_Animation !== "undefined" ? Sprite_Animation.SceneLayer : null)?.clear?.(names);
    }
    // Time-slice large map effect preloads in the live browser (>4 effects) so Scene_Map.onMapLoaded
    // never stalls the main thread synchronously when starting a New Game or transferring!
    const list = Array.from(names);
    let started = 0;
    if (typeof window !== "undefined" && list.length > 4) {
        const tok = (this._preloadMapToken = (this._preloadMapToken || 0) + 1);
        const batch = (from) => {
            if (this._preloadMapToken !== tok) return;
            const end = Math.min(list.length, from + 2);
            for (let i = from; i < end; i++) if (this.preload(list[i])) started++;
            if (end < list.length) setTimeout(() => batch(end), 0);
        };
        batch(0);
    } else {
        for (const name of list) if (this.preload(name)) started++;
    }
    return started;
};

/** The animations a map can show: see `preloadMap`. */
EffectManager.mapAnimationIds = function(mapData) {
    const ids = new Set(), troops = new Set(), enemies = new Set();
    const skillsOf = list => { for (const skillId of list.slice(0, this.PRELOAD_SKILLS)) { const skill = $dataSkills[skillId]; if (skill) ids.add(skill.animationId); } };
    const scan = list => {
        for (const command of list || []) {
            if (!command) continue;
            if (command.code === 212 || command.code === 337) ids.add(command.parameters[1]);
            else if (command.code === 301 && command.parameters[0] === 0) troops.add(command.parameters[1]);
            else if (command.code === 357) {
                const args = command.parameters[3];
                if (args && typeof args === "object") for (const key of ["troopId", "troop"]) if (Number(args[key]) > 0) troops.add(Number(args[key]));
                if (args && args.record === "enemy" && Number(args.id) > 0) enemies.add(Number(args.id));
            }
        }
    };
    for (const event of mapData.events || []) if (event) for (const page of event.pages || []) if (page) scan(page.list);
    for (const encounter of mapData.encounterList || []) if (encounter && encounter.troopId > 0) troops.add(encounter.troopId);
    if (typeof $dataSkills === "undefined" || !$dataSkills) return ids;
    if (typeof $gameParty !== "undefined" && $gameParty && $gameParty.battleMembers) {
        for (const actor of $gameParty.battleMembers()) {
            if (!actor) continue;
            if (actor.attackAnimationId1) ids.add(actor.attackAnimationId1());
            skillsOf((actor.skills ? actor.skills() : []).map(skill => skill.id));
        }
    }
    for (const troopId of troops) {
        const troop = typeof $dataTroops !== "undefined" && $dataTroops ? $dataTroops[troopId] : null;
        if (troop) for (const member of troop.members || []) if (member) enemies.add(member.enemyId);
    }
    if (typeof ReactorFight !== "undefined" && ReactorFight && ReactorFight.Stage && ReactorFight.Stage.mapRecords) {
        try { for (const spec of ReactorFight.Stage.mapRecords(mapData)) if (spec.record === "enemy") enemies.add(spec.id); } catch (error) { /* the records are a courtesy */ }
    }
    for (const enemyId of enemies) {
        const enemy = typeof $dataEnemies !== "undefined" && $dataEnemies ? $dataEnemies[enemyId] : null;
        if (enemy) skillsOf([1, ...(enemy.actions || []).map(action => action.skillId)]);
    }
    ids.delete(0); ids.delete(-1);
    return ids;
};

/**
 * The effects a battle can play, loaded while its scene opens: the scene
 * waits for them (`isReady`) behind the battle's start, as a map's scene waits
 * for `preloadMap`. Unlike the map's guess, the battle is known: each battle
 * member's attack, guard and every skill, the items the party can use in
 * battle, the attacks and actions of every enemy in the troop (those that
 * appear halfway included), and the Show Animation and Show Battle Animation
 * commands of the troop's battle events. What the map loaded already is not
 * loaded again. `preloadWithBattle = false` loads each effect when it is
 * first played.
 */
EffectManager.preloadWithBattle = true;
EffectManager.preloadBattle = function() {
    if (!this.preloadWithBattle || !Graphics.effekseer) return 0;
    const names = new Set();
    for (const id of this.battleAnimationIds()) {
        const animation = typeof $dataAnimations !== "undefined" && $dataAnimations ? $dataAnimations[id] : null;
        if (animation && animation.effectName) names.add(animation.effectName);
    }
    // Time-slice large battle effect preloads in the live browser (>4 effects) so battle start never stalls synchronously!
    const list = Array.from(names);
    let started = 0;
    if (typeof window !== "undefined" && list.length > 4) {
        const tok = (this._preloadBattleToken = (this._preloadBattleToken || 0) + 1);
        const batch = (from) => {
            if (this._preloadBattleToken !== tok) return;
            const end = Math.min(list.length, from + 2);
            for (let i = from; i < end; i++) if (this.preload(list[i])) started++;
            if (end < list.length) setTimeout(() => batch(end), 0);
        };
        batch(0);
    } else {
        for (const name of list) if (this.preload(name)) started++;
    }
    return started;
};

/** The animations the battle about to start can show: see `preloadBattle`. */
EffectManager.battleAnimationIds = function() {
    const ids = new Set();
    if (typeof $dataSkills === "undefined" || !$dataSkills) return ids;
    // An action's animation; -1 is the subject's normal attack: an actor's weapons, an enemy's weapon.
    const add = (item, subject) => {
        if (!item) return;
        if (item.animationId > 0) ids.add(item.animationId);
        else if (item.animationId < 0 && subject) {
            if (subject.attackAnimationId1) ids.add(subject.attackAnimationId1());
            if (subject.attackAnimationId2) ids.add(subject.attackAnimationId2());
            if (subject.rrWeaponAnimationId) ids.add(subject.rrWeaponAnimationId());
        }
    };
    const party = typeof $gameParty !== "undefined" ? $gameParty : null;
    if (party && party.battleMembers) {
        for (const actor of party.battleMembers()) {
            if (!actor) continue;
            add($dataSkills[actor.attackSkillId()], actor);
            add($dataSkills[actor.guardSkillId()], actor);
            for (const skill of actor.skills ? actor.skills() : []) add(skill, actor);
        }
        const leader = party.leader ? party.leader() : null;
        for (const item of party.items ? party.items() : []) {
            if (item && (item.occasion === 0 || item.occasion === 1)) add(item, leader);
        }
    }
    const troop = typeof $gameTroop !== "undefined" ? $gameTroop : null;
    if (troop && troop.members) {
        for (const enemy of troop.members()) {
            const data = enemy && enemy.enemy ? enemy.enemy() : null;
            if (!data) continue;
            add($dataSkills[enemy.attackSkillId()], enemy);
            for (const action of data.actions || []) add($dataSkills[action.skillId], enemy);
        }
        const record = troop.troop ? troop.troop() : null;
        for (const page of (record && record.pages) || []) {
            for (const command of (page && page.list) || []) {
                if (command && (command.code === 212 || command.code === 337)) ids.add(command.parameters[1]);
            }
        }
    }
    if (typeof ReactorHitAnimations !== "undefined") for (const id of ReactorHitAnimations.battleAnimationIds()) ids.add(id);
    ids.delete(0); ids.delete(-1);
    return ids;
};

/**
 * One effect loaded ahead of its first play; false when it is loaded or
 * loading already. One let go that loads after all is released, unless it
 * is the cached one by then. An HDR effect brings the effects its sidecar
 * names (`preloadHdrExtras`).
 */
EffectManager.preload = function(filename) {
    const started = this.preloadFile(filename);
    this.preloadHdrExtras(filename);
    return started;
};

/**
 * An HDR effect plays with two effects its animation does not name: the
 * companion it draws with and the fallback twin that plays where HDR cannot
 * run (ReactorHdrOverlay). The overlay reads the sidecar and loads them when
 * the effect is first cast, and the cast waits for them: an effect preloaded
 * without them still stopped the game for the companion's load. The sidecar
 * is read now, through the overlay's own cache (the cast does not read it
 * again), and both are preloaded; the scene waits for the read up to
 * PRELOAD_WAIT_MS. An effect already loaded is still followed once a map:
 * its extras may not be.
 */
EffectManager.preloadHdrExtras = function(filename) {
    const hdr = globalThis.ReactorHdrOverlay;
    if (!filename || !Graphics.effekseer || !hdr || typeof hdr.request !== "function") return;
    if (this._hdrFollowed.has(filename)) return;
    this._hdrFollowed.add(filename);
    let entry = null;
    try { entry = hdr.request(filename); } catch (error) { return; }
    if (!entry) return;
    const follow = () => {
        const sidecar = entry.sidecar;
        if (!sidecar) return;
        const folder = filename.slice(0, filename.lastIndexOf("/") + 1);
        for (const other of [sidecar.companion, sidecar.fallback]) {
            // As the overlay resolves them: a bare name is beside the effect, one with "/" is under effects/.
            if (typeof other === "string" && other) this.preload(other.includes("/") ? other : folder + other);
        }
    };
    if (entry.ready) { follow(); return; }
    if (!entry.promise || typeof entry.promise.then !== "function") return;
    this._hdrReads.set(filename, performance.now() + this.PRELOAD_WAIT_MS);
    entry.promise.then(follow).catch(() => {}).then(() => { this._hdrReads.delete(filename); });
};

EffectManager.preloadFile = function(filename) {
    // Screen animations play inside PIXI's scene: load there, not into the overlay's context.
    const layer = this.sceneLayer();
    if (layer) return layer.preload(filename);
    if (!filename || !Graphics.effekseer) return false;
    const url = this.makeUrl(filename), cache = this._cache;
    if (cache[url]) return false;
    let effect = null, failed = false;
    const forget = () => { if (effect && cache[url] === effect && !effect.isLoaded) delete cache[url]; };
    const loaded = () => { if (effect && cache[url] !== effect) Graphics.effekseer.releaseEffect(effect); };
    const fail = () => { failed = true; forget(); };
    try { effect = Graphics.effekseer.loadEffect(url, 1, loaded, fail); } catch (error) { return false; }
    if (!effect || failed) return false;
    cache[url] = effect;
    setTimeout(forget, this.PRELOAD_WAIT_MS);
    return true;
};

//-----------------------------------------------------------------------------
// AudioManager
//
// The static class that handles BGM, BGS, ME and SE.

function AudioManager() {
    throw new Error("This is a static class");
}

AudioManager._bgmVolume = 100;
AudioManager._bgsVolume = 100;
AudioManager._meVolume = 100;
AudioManager._seVolume = 100;
AudioManager._currentBgm = null;
AudioManager._currentBgs = null;
AudioManager._bgmBuffer = null;
AudioManager._bgsBuffer = null;
AudioManager._meBuffer = null;
AudioManager._seBuffers = [];
AudioManager._staticBuffers = [];
AudioManager._replayFadeTime = 0.5;
AudioManager._path = "audio/";

Object.defineProperty(AudioManager, "bgmVolume", {
    get: function() {
        return this._bgmVolume;
    },
    set: function(value) {
        this._bgmVolume = value;
        this.updateBgmParameters(this._currentBgm);
    },
    configurable: true
});

Object.defineProperty(AudioManager, "bgsVolume", {
    get: function() {
        return this._bgsVolume;
    },
    set: function(value) {
        this._bgsVolume = value;
        this.updateBgsParameters(this._currentBgs);
    },
    configurable: true
});

Object.defineProperty(AudioManager, "meVolume", {
    get: function() {
        return this._meVolume;
    },
    set: function(value) {
        this._meVolume = value;
        this.updateMeParameters(this._currentMe);
    },
    configurable: true
});

Object.defineProperty(AudioManager, "seVolume", {
    get: function() {
        return this._seVolume;
    },
    set: function(value) {
        this._seVolume = value;
    },
    configurable: true
});

AudioManager.playBgm = function(bgm, pos) {
    if (bgm && bgm.plan) {
        this.playBgmPlan(bgm.plan, { volume: bgm.volume });
        return;
    }
    if (bgm && bgm.sequence) {
        this.playBgmSequence(bgm);
        return;
    }
    if (this.isCurrentBgm(bgm)) {
        this.updateBgmParameters(bgm);
    } else {
        this.stopBgm();
        if (bgm.name) {
            this._bgmBuffer = this.createBuffer("bgm/", bgm.name);
            this.updateBgmParameters(bgm);
            if (!this._meBuffer) {
                this._bgmBuffer.play(true, pos || 0);
            }
        }
    }
    this.updateCurrentBgm(bgm, pos);
};

AudioManager.replayBgm = function(bgm) {
    if (this.isCurrentBgm(bgm)) {
        this.updateBgmParameters(bgm);
    } else {
        const plan = this._bgmPlan;
        this.playBgm(bgm, bgm.pos);
        if (this._bgmBuffer) {
            this._bgmBuffer.fadeIn(this._replayFadeTime);
        } else if (this._bgmPlan) {
            // Only a plan that starts afresh: one left playing must not dip.
            if (this._bgmPlan !== plan) this._fadeInBgmPlan(this._replayFadeTime);
        } else if (this._bgmSequence) {
            this.fadeInBgm(this._replayFadeTime);
        }
    }
};

AudioManager.isCurrentBgm = function(bgm) {
    return (
        this._currentBgm &&
        this._bgmBuffer &&
        this._currentBgm.name === bgm.name
    );
};

AudioManager.updateBgmParameters = function(bgm) {
    this.updateBufferParameters(this._bgmBuffer, this._bgmVolume, bgm);
    if (this._bgmSequence) this._refreshBgmSequenceVolumes();
    if (this._bgmPlan) this._refreshBgmPlanVolume();
};

AudioManager.updateCurrentBgm = function(bgm, pos) {
    this._currentBgm = {
        name: bgm.name,
        volume: bgm.volume,
        pitch: bgm.pitch,
        pan: bgm.pan,
        pos: pos
    };
};

AudioManager.stopBgm = function() {
    this.stopBgmPlan();
    this.stopBgmSequence();
    if (this._bgmBuffer) {
        this._bgmBuffer.destroy();
        this._bgmBuffer = null;
        this._currentBgm = null;
    }
};

AudioManager.fadeOutBgm = function(duration) {
    if (this._bgmPlan) this._fadeOutBgmPlan(duration);
    if (this._bgmSequence) {
        this._fadeOutBgmSequence(duration);
    }
    if (this._bgmBuffer && this._currentBgm) {
        this._bgmBuffer.fadeOut(duration);
        this._currentBgm = null;
    }
};

AudioManager.fadeInBgm = function(duration) {
    if (this._bgmPlan) this._fadeInBgmPlan(duration);
    if (this._bgmSequence) this._fadeInBgmSequence(duration);
    if (this._bgmBuffer && this._currentBgm) {
        this._bgmBuffer.fadeIn(duration);
    }
};

AudioManager.playBgs = function(bgs, pos) {
    if (this.isCurrentBgs(bgs)) {
        this.updateBgsParameters(bgs);
    } else {
        this.stopBgs();
        if (bgs.name) {
            this._bgsBuffer = this.createBuffer("bgs/", bgs.name);
            this.updateBgsParameters(bgs);
            this._bgsBuffer.play(true, pos || 0);
        }
    }
    this.updateCurrentBgs(bgs, pos);
};

AudioManager.replayBgs = function(bgs) {
    if (this.isCurrentBgs(bgs)) {
        this.updateBgsParameters(bgs);
    } else {
        this.playBgs(bgs, bgs.pos);
        if (this._bgsBuffer) {
            this._bgsBuffer.fadeIn(this._replayFadeTime);
        }
    }
};

AudioManager.isCurrentBgs = function(bgs) {
    return (
        this._currentBgs &&
        this._bgsBuffer &&
        this._currentBgs.name === bgs.name
    );
};

AudioManager.updateBgsParameters = function(bgs) {
    this.updateBufferParameters(this._bgsBuffer, this._bgsVolume, bgs);
};

AudioManager.updateCurrentBgs = function(bgs, pos) {
    this._currentBgs = {
        name: bgs.name,
        volume: bgs.volume,
        pitch: bgs.pitch,
        pan: bgs.pan,
        pos: pos
    };
};

AudioManager.stopBgs = function() {
    if (this._bgsBuffer) {
        this._bgsBuffer.destroy();
        this._bgsBuffer = null;
        this._currentBgs = null;
    }
};

AudioManager.fadeOutBgs = function(duration) {
    if (this._bgsBuffer && this._currentBgs) {
        this._bgsBuffer.fadeOut(duration);
        this._currentBgs = null;
    }
};

AudioManager.fadeInBgs = function(duration) {
    if (this._bgsBuffer && this._currentBgs) {
        this._bgsBuffer.fadeIn(duration);
    }
};

AudioManager.playMe = function(me) {
    this.stopMe();
    if (me.name) {
        if (this._bgmBuffer && this._currentBgm) {
            this._currentBgm.pos = this._bgmBuffer.seek();
            this._bgmBuffer.stop();
        }
        if (this._bgmSequence) this._duckBgmSequence(this.BGM_SEQUENCE_ME_DUCK);
        if (this._bgmPlan) this._duckBgmPlan(this.BGM_SEQUENCE_ME_DUCK);
        this._meBuffer = this.createBuffer("me/", me.name);
        this.updateMeParameters(me);
        this._meBuffer.play(false);
        this._meBuffer.addStopListener(this.stopMe.bind(this));
    }
};

AudioManager.updateMeParameters = function(me) {
    this.updateBufferParameters(this._meBuffer, this._meVolume, me);
};

AudioManager.fadeOutMe = function(duration) {
    if (this._meBuffer) {
        this._meBuffer.fadeOut(duration);
    }
};

AudioManager.stopMe = function() {
    if (this._meBuffer) {
        this._meBuffer.destroy();
        this._meBuffer = null;
        if (this._bgmSequence) this._duckBgmSequence(1);
        if (this._bgmPlan) this._duckBgmPlan(1);
        if (
            this._bgmBuffer &&
            this._currentBgm &&
            !this._bgmBuffer.isPlaying()
        ) {
            this._bgmBuffer.play(true, this._currentBgm.pos);
            this._bgmBuffer.fadeIn(this._replayFadeTime);
        }
    }
};

// Every take a slot or timing can play: the SE itself, then its variants,
// with anything unnamed dropped.
AudioManager.seVariantPool = function(se) {
    const variants = se && Array.isArray(se.variants) ? se.variants : [];
    return [se].concat(variants).filter(entry => entry && entry.name);
};

// A pitch inside `range`, or null when the range is absent or unusable. The
// editor writes '' for a cleared control, which is not a zero -- Number('') is
// 0 and would clamp to a silent-sounding 50 rather than meaning "no range".
// Clamped to 50-150 because pitch is playback rate downstream.
AudioManager.rollSePitch = function(range) {
    if (!range || range.min == null || range.max == null) {
        return null;
    }
    if (String(range.min).trim() === '' || String(range.max).trim() === '') {
        return null;
    }
    let min = Math.round(Number(range.min));
    let max = Math.round(Number(range.max));
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
        return null;
    }
    min = Math.max(50, Math.min(150, min));
    max = Math.max(50, Math.min(150, max));
    if (min > max) {
        return null;
    }
    return min + Math.floor(Math.random() * (max - min + 1));
};

// The SE to actually play. Resolution sits here rather than in SoundManager so
// that every SE the engine plays gets it -- animation sound timings, the Play SE
// event command, UI and 3D effect sounds -- and not only the system sound slots,
// which are the only thing SoundManager is reached by.
//
// Returns `se` itself when neither key is set, so the common path allocates
// nothing. Otherwise it returns a *fresh* object: the pool entries are live
// $dataSystem/$dataAnimations objects, and writing a rolled pitch back into one
// would persist it on the editor's next save.
// How a slot with more than one sound plays them (`variantPlay`, owner 2026-12-13: two sounds wanted at once for
// Battle Start): "random" (absent: one of them at random each time, as before), "turns" (each in turn, from the
// first: the count is kept per slot object while the game runs), "together" (all of them at once, layered).
AudioManager.seVariantPlay = function(se) {
    return se && (se.variantPlay === "turns" || se.variantPlay === "together") ? se.variantPlay : "random";
};

AudioManager.resolveSeVariant = function(se) {
    if (!se || (!se.variants && !se.pitchRandom)) {
        return se;
    }
    const pool = this.seVariantPool(se);
    if (pool.length === 0) {
        return se;
    }
    let picked;
    if (pool.length === 1) {
        picked = pool[0];
    } else if (this.seVariantPlay(se) === "turns") {
        this._seTurns = this._seTurns || new WeakMap();
        const turn = this._seTurns.get(se) || 0;
        picked = pool[turn % pool.length];
        this._seTurns.set(se, turn + 1);
    } else {
        picked = pool[Math.floor(Math.random() * pool.length)];
    }
    const pitch = this.rollSePitch(se.pitchRandom);
    // Nothing to vary: one take and no usable range. Returning the SE itself
    // keeps a cleared pitch control indistinguishable from never having set
    // one, and allocates nothing on what is much the commonest path.
    if (pool.length === 1 && pitch === null) {
        return se;
    }
    return {
        name: picked.name,
        volume: picked.volume,
        pitch: pitch === null ? picked.pitch : pitch,
        pan: picked.pan
    };
};

// The sounds to play for `se`: every take of a slot set to play together (each its own pitch from the range), else
// the one resolveSeVariant picks.
AudioManager.resolveSeTakes = function(se) {
    if (se && this.seVariantPlay(se) === "together") {
        const pool = this.seVariantPool(se);
        if (pool.length > 1) {
            return pool.map(take => {
                const pitch = this.rollSePitch(se.pitchRandom);
                return { name: take.name, volume: take.volume, pitch: pitch === null ? take.pitch : pitch, pan: take.pan };
            });
        }
    }
    return [this.resolveSeVariant(se)];
};

AudioManager.playSe = function(se) {
    for (const take of this.resolveSeTakes(se)) this.playOneSe(take);
};

AudioManager.playOneSe = function(se) {
    if (se && se.name) {
        if (this.isMissingLocalSe(se.name)) return;
        // [Note] Do not play the same sound in the same frame.
        const latestBuffers = this._seBuffers.filter(
            buffer => buffer.frameCount === Graphics.frameCount
        );
        if (latestBuffers.find(buffer => buffer.name === se.name)) {
            return;
        }
        const buffer = this.createBuffer("se/", se.name);
        this.updateSeParameters(buffer, se);
        buffer.play(false);
        this._seBuffers.push(buffer);
        this.cleanupSe();
    }
};

// A missing one-shot sound must not stop the battle or start a new failed
// request for every hit. Web/remote audio retains the normal loading path.
AudioManager.isMissingLocalSe = function(name) {
    if (typeof Utils === "undefined" || !Utils.isNwjs?.()) return false;
    try {
        const fs = require("fs"), path = require("path");
        const suffix = Utils.hasEncryptedAudio() ? "_" : "";
        const url = this._path + "se/" + Utils.encodeURI(name) + this.audioFileExt();
        const resolved = Utils.resolveFileCase(Utils.resolveAudioExtension(url, suffix), suffix);
        const local = decodeURIComponent(resolved.split("?")[0]) + suffix;
        if (/^([a-z][a-z0-9+.-]*:|\/)/i.test(local) || local.split("/").includes("..")) return false;
        const file = path.join(path.dirname(process.mainModule.filename), local);
        const missing = !(Utils.existsOnDisk ? Utils.existsOnDisk(file) : fs.existsSync(file));
        this._missingSeWarnings ||= new Set();
        if (missing && !this._missingSeWarnings.has(url)) {
            this._missingSeWarnings.add(url);
            console.warn("AudioManager: missing sound effect " + url + "; skipping playback. Check the animation or sound setting that references it.");
        }
        if (!missing) this._missingSeWarnings.delete(url);
        return missing;
    } catch (error) {
        return false;
    }
};

AudioManager.updateSeParameters = function(buffer, se) {
    this.updateBufferParameters(buffer, this._seVolume, se);
};

AudioManager.cleanupSe = function() {
    for (const buffer of this._seBuffers) {
        if (!buffer.isPlaying()) {
            buffer.destroy();
        }
    }
    this._seBuffers = this._seBuffers.filter(buffer => buffer.isPlaying());
};

AudioManager.stopSe = function() {
    for (const buffer of this._seBuffers) {
        buffer.destroy();
    }
    this._seBuffers = [];
};

AudioManager.playStaticSe = function(se) {
    for (const take of this.resolveSeTakes(se)) this.playOneStaticSe(take);
};

AudioManager.playOneStaticSe = function(se) {
    if (se && se.name) {
        this.loadStaticSe(se);
        for (const buffer of this._staticBuffers) {
            if (buffer.name === se.name) {
                buffer.stop();
                this.updateSeParameters(buffer, se);
                buffer.play(false);
                break;
            }
        }
    }
};

AudioManager.loadStaticSe = function(se) {
    if (se.name && !this.isStaticSe(se)) {
        const buffer = this.createBuffer("se/", se.name);
        this._staticBuffers.push(buffer);
    }
};

AudioManager.isStaticSe = function(se) {
    for (const buffer of this._staticBuffers) {
        if (buffer.name === se.name) {
            return true;
        }
    }
    return false;
};

AudioManager.stopAll = function() {
    this.stopMe();
    this.stopBgm();
    this.stopBgs();
    this.stopSe();
};

AudioManager.saveBgm = function() {
    // A plan saves as itself and plays again from its first frame.
    if (this._bgmPlan && !this._bgmPlan.stopping) {
        return { name: "", volume: this._bgmPlan.volume, pitch: 100, pan: 0, pos: 0, plan: this._bgmPlan.key };
    }
    // A sequence that is fading out is music that was stopped, as a fading track is (fadeOutBgm clears _currentBgm at once).
    const live = this._bgmSequence && !this._bgmSequence.stopping ? this._bgmSequence : null;
    const sequence = live || this._pendingBgmSequence;
    if (sequence) {
        const fallback = sequence.fallback || {};
        const saved = {
            name: fallback.name || "",
            volume: fallback.volume || 0,
            pitch: fallback.pitch || 0,
            pan: fallback.pan || 0,
            pos: 0,
            sequence: sequence.key
        };
        // Only when it has, so a sequence that never looped saves as it always did.
        if (sequence.looped) saved.looped = true;
        return saved;
    }
    if (this._currentBgm) {
        const bgm = this._currentBgm;
        return {
            name: bgm.name,
            volume: bgm.volume,
            pitch: bgm.pitch,
            pan: bgm.pan,
            pos: this._bgmBuffer ? this._bgmBuffer.seek() : 0
        };
    } else {
        return this.makeEmptyAudioObject();
    }
};

AudioManager.saveBgs = function() {
    if (this._currentBgs) {
        const bgs = this._currentBgs;
        return {
            name: bgs.name,
            volume: bgs.volume,
            pitch: bgs.pitch,
            pan: bgs.pan,
            pos: this._bgsBuffer ? this._bgsBuffer.seek() : 0
        };
    } else {
        return this.makeEmptyAudioObject();
    }
};

AudioManager.makeEmptyAudioObject = function() {
    return { name: "", volume: 0, pitch: 0 };
};

AudioManager.createBuffer = function(folder, name) {
    const ext = this.audioFileExt();
    const url = this._path + folder + Utils.encodeURI(name) + ext;
    const buffer = new WebAudio(url);
    buffer.name = name;
    buffer.frameCount = Graphics.frameCount;
    return buffer;
};

AudioManager.updateBufferParameters = function(buffer, configVolume, audio) {
    if (buffer && audio) {
        buffer.volume = (configVolume * (audio.volume || 0)) / 10000;
        buffer.pitch = (audio.pitch || 0) / 100;
        buffer.pan = (audio.pan || 0) / 100;
    }
};

AudioManager.audioFileExt = function() {
    return ".ogg";
};

AudioManager.checkErrors = function() {
    const buffers = [this._bgmBuffer, this._bgsBuffer, this._meBuffer];
    buffers.push(...this._seBuffers);
    buffers.push(...this._staticBuffers);
    if (this._bgmSequence) buffers.push(...this._bgmSequenceBuffers());
    if (this._bgmPlan) buffers.push(...this._bgmPlanLoadSources());
    for (const buffer of buffers) {
        if (buffer && buffer.isError() && !buffer._rrSkipped) {
            this.throwLoadError(buffer);
        }
    }
};

/**
 * System.json rrSkipMissingAudio (2000/2003 imports): a sound or track the game names but never shipped
 * (often a standard RTP file such as Save2) stays silent, as the old players do, instead of stopping the
 * game on a load error.
 */
AudioManager.skipsMissingAudio = function() {
    return !!(typeof $dataSystem !== "undefined" && $dataSystem && $dataSystem.rrSkipMissingAudio);
};

AudioManager.throwLoadError = function(webAudio) {
    if (this.skipsMissingAudio()) {
        webAudio._rrSkipped = true;
        console.warn("Missing audio skipped:", webAudio.url);
        return;
    }
    const retry = webAudio.retry.bind(webAudio);
    throw ["LoadError", webAudio.url, retry];
};


//-----------------------------------------------------------------------------
// BGM sequences
//
// A map's music can be a sequence instead of one looping track
// ($dataMap.bgmSequence = { enabled, entries }). Entries play in order and
// the sequence loops:
//   { type: "track", name, volume, pitch, pan, fadeIn, fadeOut } plays once to
//       its end; with `fadeOut` it hands over that many seconds early, fading
//       away under whatever follows
//   { type: "silence", duration }                 seconds of quiet
//   { type: "palette", duration, fadeIn, fadeOut, layers } layers sound
//       together; each layer draws from its own pool of tracks and silences --
//       at random, never the same entry twice running, or in pool order when
//       the layer sets `order: "sequential"`. The palette runs `duration`
//       seconds (0 = until something else stops it) and fades over `fadeOut`
//       before the next entry. A layer whose track reaches its end first hands
//       over to its next draw the same way, so with `duration: 0` a pool plays
//       through in full, crossfading track to track.
//       A pool item may carry `weight` (default 1), its share of a random
//       draw against the rest of the pool; and a track may carry `tail`, the
//       seconds of it that ring on under the next draw, which overrides the
//       palette's `fadeOut` for that hand-over (0 plays it to its end). A layer
//       with `repeats: true` lets a random draw pick the entry it just played.
// Any entry may set `once: true` to play only on the sequence's first pass;
// later passes skip it, which is how an opening statement plays once over a
// bed that then repeats without it.
// A track inside a sequence or a palette plays with looping off, so its
// LOOPSTART/LOOPLENGTH tags are inert; a sequence that is one plain track
// is the ordinary BGM path, tags honoured.
//
// A palette plays on the audio context's clock. Its layers' first draws are
// decoded before any of them sounds, and then all start on one frame. Each
// draw is decoded while the one before it plays, and is started on the frame
// that draw hands over (its end, less its tail or the palette's fade-out); the
// outgoing fade, and the palette's own end after `duration`, are written on
// the clock too. Nothing about where a join falls depends on the frame loop,
// which only keeps the books (and starts what follows the palette). A WebAudio
// without the scheduled API (a plugin's replacement, or no audio context)
// keeps the older timing: each draw starts when its file has loaded, and
// hands over at the first frame past its point.
//
// The sequence lives beside the BGM slot, not in it: _bgmBuffer and
// _currentBgm stay null while one plays, and every BGM entry point above
// checks _bgmSequence. It reports into the saved-BGM shape as the map's
// fallback track plus `sequence: mapId`, so battles, vehicles, Save BGM /
// Replay BGM and save files all restart it (with a fresh random draw)
// through playBgm. Restarting needs the map's data: when the map is not
// the current one yet (a save being loaded), the request waits as
// _pendingBgmSequence until the map's autoplay repeats it, or until the map
// scene starts on that map (resumePendingBgmSequence).
//
// A sequence can also live in the project's library,
// $dataSystem.reactorMusicSequences = [null, { id, name, sequence }], and
// travel under the key "library:<id>" instead of a map id. A map points at
// one with `bgmSequenceId` (which wins over a sequence of its own), and a
// troop, a map or Change Battle BGM keep battle music as an audio object whose
// track plays, or whose `sequence` names an entry. The library is always
// loaded, so a library key never waits. Two maps naming the same entry share
// its key, so moving between them leaves the music playing.

AudioManager._bgmSequence = null;
AudioManager._pendingBgmSequence = null;
AudioManager.BGM_SEQUENCE_ME_DUCK = 0.25;
/** Seconds between a palette's last first draw decoding and all its layers starting together. */
AudioManager.BGM_SEQUENCE_START_LEAD = 0.05;

/** The BGM object a map plays: its fallback track, marked with the sequence when it has one. */
AudioManager.mapBgmObject = function(map, mapId) {
    const bgm = Object.assign({}, (map && map.bgm) || this.makeEmptyAudioObject());
    delete bgm.sequence;
    delete bgm.looped;
    let key = null;
    if (map && this.librarySequenceData(map.bgmSequenceId)) {
        key = this.librarySequenceKey(map.bgmSequenceId);
    } else if (this.mapHasBgmSequence(map) && mapId > 0) {
        key = mapId;
    }
    if (key !== null) {
        bgm.sequence = key;
        // Carry whether this sequence has already come round, so boarding
        // a vehicle does not hand back an object that replays a heard intro.
        const live = this._bgmSequence && !this._bgmSequence.stopping ? this._bgmSequence : null;
        const running = live || this._pendingBgmSequence;
        if (running && running.key === key && running.looped) bgm.looped = true;
    }
    return bgm;
};

AudioManager.mapHasBgmSequence = function(map) {
    const sequence = map && map.bgmSequence;
    return !!(sequence && sequence.enabled !== false && Array.isArray(sequence.entries) && sequence.entries.length > 0);
};

/** The key a library entry travels under in a BGM object. */
AudioManager.librarySequenceKey = function(id) {
    return "library:" + id;
};

/** The library id a key names, or 0 when the key is a map id. */
AudioManager.librarySequenceId = function(key) {
    const match = typeof key === "string" ? /^library:(\d+)$/.exec(key) : null;
    return match ? Number(match[1]) : 0;
};

/** A library entry's sequence, or null when `id` names nothing playable. */
AudioManager.librarySequenceData = function(id) {
    if (!(id > 0) || typeof $dataSystem === "undefined" || !$dataSystem) return null;
    const list = $dataSystem.reactorMusicSequences;
    const record = Array.isArray(list) ? list[id] : null;
    return record && this.mapHasBgmSequence({ bgmSequence: record.sequence }) ? record.sequence : null;
};

/**
 * The battle music a troop or a map keeps in `battleBgm`, the same audio object
 * Change Battle BGM stores. Its track plays; a `sequence` naming a playable
 * library entry plays that entry instead, with the track -- or the System
 * track, when none is set -- as the fallback. Null when it names neither.
 */
AudioManager.battleMusicBgm = function(audio) {
    if (!audio || typeof audio !== "object") return null;
    const bgm = {
        name: typeof audio.name === "string" ? audio.name : "",
        volume: Number.isFinite(audio.volume) ? audio.volume : 90,
        pitch: Number.isFinite(audio.pitch) ? audio.pitch : 100,
        pan: Number.isFinite(audio.pan) ? audio.pan : 0
    };
    const libraryId = this.librarySequenceId(audio.sequence);
    if (libraryId > 0 && this.librarySequenceData(libraryId)) {
        if (!bgm.name && $dataSystem.battleBgm) Object.assign(bgm, $dataSystem.battleBgm);
        delete bgm.looped;
        bgm.sequence = this.librarySequenceKey(libraryId);
        return bgm;
    }
    return bgm.name ? bgm : null;
};

/** The battle music the troop about to fight names, or null. */
AudioManager.troopBattleBgm = function() {
    if (typeof $gameTroop === "undefined" || !$gameTroop || typeof $gameTroop.troop !== "function") return null;
    const troop = $gameTroop.troop();
    return troop ? this.battleMusicBgm(troop.battleBgm) : null;
};

/** The battle music the current map names, or null; a battle test has no map. */
AudioManager.mapBattleBgm = function() {
    if (typeof $gameMap === "undefined" || !$gameMap || !($gameMap.mapId() > 0)) return null;
    if (typeof $dataMap === "undefined" || !$dataMap) return null;
    return this.battleMusicBgm($dataMap.battleBgm);
};

/** The sequence a key names: a library entry, or the current map's for its id (null while that map is not loaded). */
AudioManager._bgmSequenceDataFor = function(key) {
    const libraryId = this.librarySequenceId(key);
    if (libraryId > 0) return this.librarySequenceData(libraryId);
    if (typeof $gameMap === "undefined" || !$gameMap || $gameMap.mapId() !== key) return null;
    if (typeof $dataMap === "undefined" || !this.mapHasBgmSequence($dataMap)) return null;
    // A save being loaded: $gameMap is already the saved game's while $dataMap is still the map played before it.
    if (typeof DataManager !== "undefined" && DataManager._lastMapSrc) {
        if (DataManager._lastMapSrc !== "Map%1.json".format(Number(key).padZero(3))) return null;
    }
    return $dataMap.bgmSequence;
};

/**
 * Plays the sequence that was waiting for its map, once that map is the one
 * loaded. A save being loaded asks for its music before the map is read and
 * makes no transfer, so the map's autoplay never repeats the request.
 */
AudioManager.resumePendingBgmSequence = function() {
    const pending = this._pendingBgmSequence;
    if (!pending || typeof $gameMap === "undefined" || !$gameMap || pending.mapId !== $gameMap.mapId()) return;
    const fallback = pending.fallback || {};
    const bgm = { name: fallback.name, volume: fallback.volume, pitch: fallback.pitch, pan: fallback.pan };
    if (this._bgmSequenceDataFor(pending.key)) {
        bgm.sequence = pending.key;
        if (pending.looped) bgm.looped = true;
    }
    // The map no longer has a sequence: play the track it stood in for.
    if (bgm.sequence || bgm.name) this.playBgm(bgm);
};

AudioManager.playBgmSequence = function(bgm) {
    const key = bgm.sequence;
    const mapId = this.librarySequenceId(key) > 0 ? 0 : key;
    if (this._bgmSequence && this._bgmSequence.key === key && !this._bgmSequence.stopping) return;
    const fallback = { name: bgm.name, volume: bgm.volume, pitch: bgm.pitch, pan: bgm.pan };
    // A battle stops the sequence outright and coming back starts a new one, so
    // without this an intro entry would be heard again after every encounter.
    // Arriving on the map afresh carries no flag, which is what keeps an intro
    // an intro on each visit rather than only ever once.
    const looped = bgm.looped === true;
    const data = this._bgmSequenceDataFor(key);
    if (!data) {
        this.stopBgmSequence();
        if (mapId) {
            this.stopBgm();
            this._pendingBgmSequence = { key: key, mapId: mapId, fallback: fallback, looped: looped };
        } else if (fallback.name) {
            // A library entry that is gone: play the track it stood in for.
            this.playBgm(fallback);
        } else {
            this.stopBgm();
        }
        return;
    }
    const entries = data.entries.filter(entry => entry && typeof entry === "object");
    if (entries.length === 1 && entries[0].type === "track") {
        // One plain track: the ordinary looping BGM, loop tags and all -- and,
        // like any BGM, left playing when it is already the current track.
        this.stopBgmSequence();
        this.playBgm(this._bgmSequenceTrackAudio(entries[0]));
        return;
    }
    this.stopBgm();
    this._bgmSequence = {
        key: key,
        fallback: fallback,
        entries: entries,
        index: -1,
        buffers: [],
        duck: this._meBuffer ? this.BGM_SEQUENCE_ME_DUCK : 1,
        due: 0,
        palette: null,
        retiring: [],
        looped: looped,
        stopping: false
    };
    this._advanceBgmSequence();
};

AudioManager.stopBgmSequence = function() {
    this._pendingBgmSequence = null;
    const state = this._bgmSequence;
    if (!state) return;
    this._bgmSequence = null;
    for (const buffer of state.buffers) this._destroyBgmSequenceBuffer(buffer);
    for (const item of state.retiring || []) item.buffer.destroy();
    state.buffers = [];
    state.retiring = [];
};

AudioManager._bgmSequenceTrackAudio = function(entry) {
    return {
        name: entry.name || "",
        volume: Number.isFinite(entry.volume) ? entry.volume : 100,
        pitch: Number.isFinite(entry.pitch) ? entry.pitch : 100,
        pan: Number.isFinite(entry.pan) ? entry.pan : 0
    };
};

AudioManager._bgmSequenceBuffers = function() {
    return this._bgmSequence ? this._bgmSequence.buffers.filter(buffer => buffer && !buffer._rrRetired) : [];
};

/** Makes, without playing, one track for the sequence; `onEnd` runs when it plays out. */
AudioManager._createBgmSequenceTrack = function(state, audio, onEnd) {
    const buffer = this.createBuffer("bgm/", audio.name);
    this.updateBufferParameters(buffer, this._bgmVolume, audio);
    buffer._rrBaseVolume = buffer.volume;
    buffer.volume = buffer._rrBaseVolume * state.duck;
    buffer.addStopListener(() => {
        // stop() also runs from destroy(); only a track that played out advances.
        if (buffer._rrRetired || this._bgmSequence !== state) return;
        buffer._rrRetired = true;
        onEnd();
    });
    return buffer;
};

/** Starts one non-looping track for the sequence; `onEnd` runs when it plays out. */
AudioManager._startBgmSequenceTrack = function(state, audio, onEnd, fadeIn) {
    const buffer = this._createBgmSequenceTrack(state, audio, onEnd);
    buffer.play(false, 0);
    // After play: the fade stage does not exist until the nodes do. A buffer
    // still loading defers both, and in the order they were asked for.
    if (fadeIn > 0) buffer.fadeIn(fadeIn);
    state.buffers.push(buffer);
    return buffer;
};

AudioManager._destroyBgmSequenceBuffer = function(buffer) {
    if (!buffer) return;
    buffer._rrRetired = true;
    buffer.destroy();
};

/**
 * Releases a buffer the sequence has finished with. Given a fade it keeps
 * playing, ramping down, until the sweep in updateBgmSequence destroys it --
 * which is what lets the next entry start over the top of this one.
 */
AudioManager._retireBgmSequenceBuffer = function(state, buffer, fade, at) {
    if (!buffer) return;
    if (!(fade > 0)) {
        this._destroyBgmSequenceBuffer(buffer);
        return;
    }
    // Already ramping down under the sequential path, which destroys it when the
    // fade is done. Leaving that ramp alone is the point; restarting it here
    // would stretch a tail that is halfway through.
    if (buffer._rrRetired) return;
    buffer._rrRetired = true;
    if (buffer._rrClock) {
        // On the clock: from `at` (the frame the hand-over was due), not from
        // whichever frame noticed. Usually it is already written that way.
        // A release already written for that time or earlier stands: a tail
        // that began before this point keeps its own ramp.
        const from = Number.isFinite(at) ? at : WebAudio._currentTime();
        if (!(buffer._rrStartAt < from)) {
            // Never heard by then: there is nothing to fade.
            buffer.destroy();
            return;
        }
        if (!(buffer._rrReleaseAt <= from)) this._releaseBgmSequenceBuffer(buffer, from, fade);
        state.retiring.push({ buffer: buffer, doneAt: buffer._rrReleaseEnd });
        return;
    }
    buffer.fadeOut(fade);
    state.retiring.push({ buffer: buffer, doneAt: WebAudio._currentTime() + fade });
};

/**
 * Writes a clock track's release: from context time `at` it fades to silence
 * over `fade` seconds and is then cut, or is cut at `at` with no fade. A track
 * whose file ends first simply ends.
 */
AudioManager._releaseBgmSequenceBuffer = function(buffer, at, fade) {
    const span = Math.max(0, fade || 0);
    const natural = buffer._rrStartAt + (buffer._totalTime || 0) / (buffer._pitch || 1);
    if (span > 0 && at < natural) buffer.fadeOutAt(at, span);
    const cut = at + span;
    // A release written before (the palette's end) is replaced, whichever stops later: the last stop written wins.
    if (cut < natural || buffer._rrReleaseAt !== undefined) buffer.stopAt(Math.min(cut, natural));
    buffer._rrReleaseAt = at;
    buffer._rrReleaseFade = span;
    buffer._rrReleaseEnd = Math.min(cut, natural);
};

AudioManager._sweepBgmSequenceRetiring = function(state, now) {
    if (!state.retiring || !state.retiring.length) return;
    state.retiring = state.retiring.filter(item => {
        if (now < item.doneAt) return true;
        item.buffer.destroy();
        return false;
    });
};

/**
 * The entry that would play next, skipping any the sequence has used up -- the
 * same walk the advance makes, without moving. Asking the raw next entry would
 * read an intro's fade to decide a hand-over the intro is not going to take.
 */
AudioManager._nextBgmSequenceEntry = function(state) {
    const total = state.entries.length;
    let index = state.index;
    for (let step = 0; step < total; step++) {
        index = (index + 1) % total;
        const candidate = state.entries[index];
        const spent = (state.looped || index === 0) && candidate && candidate.once;
        if (!spent) return candidate;
    }
    return state.entries[index];
};

/** Seconds the entry wants to swell in over; 0 for one that names none. */
AudioManager._bgmSequenceFadeIn = function(entry) {
    return entry ? Math.max(0, Number(entry.fadeIn) || 0) : 0;
};

AudioManager._pruneBgmSequenceBuffers = function(state) {
    state.buffers = state.buffers.filter(buffer => buffer && !buffer._rrRetired);
};

AudioManager._advanceBgmSequence = function(fadeOut, at) {
    const state = this._bgmSequence;
    if (!state || state.stopping) return;
    this._endBgmSequencePalette(state, fadeOut, at);
    this._pruneBgmSequenceBuffers(state);
    const total = state.entries.length;
    // Walk forward past anything the sequence has already used up. Bounded by
    // the entry count, so a sequence made entirely of once-entries replays one
    // rather than falling silent looking for a survivor. `from` starts at -1, so
    // arriving at the first entry is the sequence beginning, not a lap.
    const from = state.index;
    for (let step = 0; step < total; step++) {
        state.index = (state.index + 1) % total;
        if (state.index === 0 && from >= 0) state.looped = true;
        const candidate = state.entries[state.index];
        if (!state.looped || !candidate || !candidate.once) break;
    }
    this._startBgmSequenceEntry(state, state.entries[state.index]);
};

AudioManager._startBgmSequenceEntry = function(state, entry) {
    const now = WebAudio._currentTime();
    switch (entry.type) {
        case "silence":
            state.due = now + Math.max(0, Number(entry.duration) || 0);
            break;
        case "palette":
            this._startBgmSequencePalette(state, entry, now);
            break;
        default: {
            const audio = this._bgmSequenceTrackAudio(entry);
            if (!audio.name) {
                state.due = now;
                break;
            }
            state.due = 0;
            const buffer = this._startBgmSequenceTrack(state, audio, () => {
                this._destroyBgmSequenceBuffer(buffer);
                this._advanceBgmSequence();
            }, Math.max(0, Number(entry.fadeIn) || 0));
        }
    }
};

AudioManager._startBgmSequencePalette = function(state, entry, now) {
    const layers = (Array.isArray(entry.layers) ? entry.layers : []).map(layer => ({
        volume: Number.isFinite(layer.volume) ? layer.volume : 100,
        pitch: Number.isFinite(layer.pitch) ? layer.pitch : 100,
        pan: Number.isFinite(layer.pan) ? layer.pan : 0,
        pool: (Array.isArray(layer.pool) ? layer.pool : []).filter(item => item && typeof item === "object"),
        trim: 100,
        order: layer.order === "sequential" || layer.order === "shuffle" ? layer.order : "random",
        repeats: layer.repeats === true,
        bag: null,
        buffer: null,
        tail: null,
        silentUntil: 0,
        last: -1
    })).filter(layer => layer.pool.length > 0);
    // Seeded by position in the filtered list, which the same entry reproduces.
    const carried = state.lastPicks && state.lastPicks.index === state.index ? state.lastPicks.picks : null;
    if (carried) layers.forEach((layer, i) => {
        const held = carried[i];
        if (!held) return;
        if (Number.isFinite(held.last)) layer.last = held.last;
        // The bag rides across a hand-over too, or a cycling palette would deal
        // a fresh bag every time and never finish the one it was dealing.
        if (Array.isArray(held.bag)) layer.bag = held.bag.slice();
    });
    const duration = Math.max(0, Number(entry.duration) || 0);
    state.palette = {
        layers: layers,
        startTime: now,
        duration: duration,
        fadeOut: Math.max(0, Number(entry.fadeOut) || 0),
        fadeIn: Math.max(0, Number(entry.fadeIn) || 0),
        single: !!entry.single,
        fading: false,
        fadeDoneAt: 0
    };
    state.due = 0;
    if (!layers.length) {
        state.due = now + duration;
        return;
    }
    if (this._bgmSequenceUsesClock()) {
        this._startBgmSequenceClockPalette(state, state.palette);
        return;
    }
    for (const layer of layers) this._startBgmSequenceLayer(state, layer);
};

//-----------------------------------------------------------------------------
// Palettes on the clock
//
// Each layer keeps a short queue of draws ahead of the one sounding: the next
// track (loading, then committed to the clock once decoded), and any silences
// before it, which commit at once since their length is known. A draw's
// `frame` is the context frame it starts on and `endFrame` the frame it hands
// over on; both are whole frames of the context's own rate, so a join lands
// on its frame however the frame loop runs. The loop moves a draw from the
// queue to `layer.buffer` once its frame has come, which is when the draw
// after it is chosen and starts loading.

/** Whether palettes play on the clock: an audio context, and a WebAudio with the scheduled API. */
AudioManager._bgmSequenceUsesClock = function() {
    if (typeof WebAudio === "undefined" || !WebAudio._context || !WebAudio.prototype) return false;
    const proto = WebAudio.prototype;
    return ["playAt", "stopAt", "fadeInAt", "fadeOutAt", "isDecoded", "addDecodeListener"].every(name => typeof proto[name] === "function");
};

/** The context's frames per second. */
AudioManager._bgmSequenceRate = function() {
    return WebAudio._context.sampleRate;
};

/** The context time frame `frame` sounds at. */
AudioManager._bgmSequenceFrameTime = function(frame) {
    return WebAudio.frameTime(frame, this._bgmSequenceRate());
};

/** Chooses every layer's first draw and starts loading it; they sound together once all are decoded. */
AudioManager._startBgmSequenceClockPalette = function(state, palette) {
    palette.clock = true;
    palette.started = false;
    palette.startFrame = 0;
    palette.endFrame = Infinity;
    palette.openFade = null;
    for (const layer of palette.layers) {
        layer.queue = [];
        layer.endFrame = 0;
        layer.releaseFade = 0;
        layer.spent = false;
    }
    // Every queue exists before any draw does: a file already decoded calls
    // back at once, and the start must still see the layers yet to draw.
    for (const layer of palette.layers) this._drawBgmSequenceLayer(state, palette, layer, null);
    this._tryStartBgmSequenceClockPalette(state, palette);
};

/**
 * Picks a layer's next draw, to start on context frame `frame` (null for a
 * first draw, whose frame is set when the palette starts), and queues it. A
 * track starts loading and commits itself to the clock once decoded.
 */
AudioManager._drawBgmSequenceLayer = function(state, palette, layer, frame) {
    const index = this._pickBgmSequencePoolEntry(layer);
    const previous = layer.last;
    layer.last = index;
    const item = layer.pool[index];
    const draw = {
        index: index,
        previous: previous,
        frame: frame,
        endFrame: null,
        silence: null,
        buffer: null,
        committed: false,
        tail: null,
        trim: 100,
        releaseFade: 0,
        fadeIn: palette.fadeIn
    };
    layer.queue.push(draw);
    if (item.type === "silence" || !item.name) {
        draw.silence = Math.max(0, Number(item.duration) || 0);
        if (frame !== null) this._commitBgmSequenceSilence(draw, frame);
        return draw;
    }
    // As _startBgmSequenceLayer: the item's own volume trims it against the
    // rest of the pool, and its own tail decides how early it hands over.
    draw.trim = Number.isFinite(item.volume) ? item.volume : 100;
    draw.tail = this._bgmSequencePoolTail(item);
    const audio = {
        name: item.name,
        volume: layer.volume * draw.trim / 100,
        pitch: layer.pitch,
        pan: layer.pan
    };
    const buffer = this._createBgmSequenceTrack(state, audio, () => {
        this._destroyBgmSequenceBuffer(buffer);
        if (layer.buffer === buffer) layer.buffer = null;
        this._pruneBgmSequenceBuffers(state);
    });
    buffer._rrClock = true;
    buffer._rrAudio = audio;
    draw.buffer = buffer;
    state.buffers.push(buffer);
    buffer.addDecodeListener(() => this._onBgmSequenceDrawDecoded(state, palette, layer, draw));
    return draw;
};

AudioManager._commitBgmSequenceSilence = function(draw, frame) {
    draw.frame = frame;
    draw.endFrame = frame + Math.round(draw.silence * this._bgmSequenceRate());
    draw.committed = true;
};

AudioManager._onBgmSequenceDrawDecoded = function(state, palette, layer, draw) {
    if (this._bgmSequence !== state || state.palette !== palette || state.stopping) return;
    if (draw.committed || !draw.buffer || draw.buffer._rrRetired || layer.queue.indexOf(draw) < 0) return;
    if (!palette.started) {
        this._tryStartBgmSequenceClockPalette(state, palette);
    } else {
        this._commitBgmSequenceDraw(state, palette, layer, draw);
    }
};

/**
 * Starts the palette once every layer's first draw is decoded: all of them on
 * one frame, BGM_SEQUENCE_START_LEAD from now. A draw whose file failed to load
 * does not hold the others back; its layer stays quiet, as it would have.
 */
AudioManager._tryStartBgmSequenceClockPalette = function(state, palette) {
    if (this._bgmSequence !== state || state.palette !== palette || palette.started || state.stopping) return;
    for (const layer of palette.layers) {
        const draw = layer.queue[0];
        if (!draw || (draw.buffer && !draw.buffer.isDecoded() && !draw.buffer.isError())) return;
    }
    const rate = this._bgmSequenceRate();
    const start = Math.ceil((WebAudio._currentTime() + this.BGM_SEQUENCE_START_LEAD) * rate);
    const duration = palette.duration;
    palette.started = true;
    palette.startFrame = start;
    palette.startTime = this._bgmSequenceFrameTime(start);
    palette.endFrame = duration > 0 ? start + Math.round(duration * rate) : Infinity;
    // A fade-in asked of the whole sequence while it loaded (a replay after a
    // battle) is the one the first draws open with, as it always has been.
    const fadeIn = palette.openFade !== null ? palette.openFade : palette.fadeIn;
    for (const layer of palette.layers) {
        layer.endFrame = start;
        const draw = layer.queue[0];
        if (!draw) continue;
        draw.fadeIn = fadeIn;
        if (draw.silence !== null) {
            this._commitBgmSequenceSilence(draw, start);
        } else {
            draw.frame = start;
            if (draw.buffer.isDecoded()) this._commitBgmSequenceDraw(state, palette, layer, draw);
        }
    }
    for (const layer of palette.layers) this._planBgmSequenceLayer(state, palette, layer);
};

/**
 * Starts a decoded draw on its frame, and writes its hand-over: from `endFrame`
 * (the end of the file, less its tail or the palette's fade-out) it fades over
 * that much and is cut. A palette ending first ends it instead, over the
 * palette's fade-out. A draw decoded after its frame enters as far in as the
 * time gone, so it is late in nothing but the part that was missed.
 */
AudioManager._commitBgmSequenceDraw = function(state, palette, layer, draw) {
    const buffer = draw.buffer;
    const rate = this._bgmSequenceRate();
    const when = this._bgmSequenceFrameTime(draw.frame);
    buffer.playAt(when, 0);
    buffer._rrStartAt = when;
    draw.committed = true;
    if (draw.fadeIn > 0) buffer.fadeInAt(when, draw.fadeIn);
    const pitch = buffer._pitch || 1;
    const total = buffer._totalTime || 0;
    const fade = this._bgmSequenceLayerFade({ tail: draw.tail }, palette);
    let handOver = draw.frame + Math.round((total * rate) / pitch);
    draw.releaseFade = 0;
    // A track shorter than its own crossfade plays out, as on the frame path.
    if (fade > 0 && total > fade) {
        handOver = draw.frame + Math.round(((total - fade) * rate) / pitch);
        draw.releaseFade = fade;
    }
    draw.endFrame = handOver;
    if (palette.endFrame <= handOver) {
        this._releaseBgmSequenceBuffer(buffer, this._bgmSequenceFrameTime(palette.endFrame), palette.fadeOut);
    } else {
        this._releaseBgmSequenceBuffer(buffer, this._bgmSequenceFrameTime(handOver), draw.releaseFade);
    }
};

/**
 * Queues the draws that follow the last one, for as long as they are silences
 * (whose length is known) and the palette has not ended by then: a track is
 * the last thing queued, since its length is only known once it is decoded.
 */
AudioManager._planBgmSequenceLayer = function(state, palette, layer) {
    if (palette.single) return;
    for (let guard = 0; guard < 4; guard++) {
        const last = layer.queue[layer.queue.length - 1];
        if (last && !(last.silence !== null && last.committed)) return;
        const frame = last ? last.endFrame : layer.endFrame;
        if (!Number.isFinite(frame) || !(frame < palette.endFrame)) return;
        this._drawBgmSequenceLayer(state, palette, layer, frame);
    }
};

/** Moves a layer on to each queued draw whose frame has come: the outgoing one keeps its tail. */
AudioManager._updateBgmSequenceClockLayer = function(state, palette, layer, now) {
    for (let guard = 0; guard < 16; guard++) {
        const draw = layer.queue[0];
        if (!draw || !draw.committed || now < this._bgmSequenceFrameTime(draw.frame)) return;
        layer.queue.shift();
        const outgoing = layer.buffer;
        if (outgoing && !outgoing._rrRetired) {
            // Its release is already on the clock; this is only the books.
            outgoing._rrRetired = true;
            state.retiring.push({ buffer: outgoing, doneAt: outgoing._rrReleaseEnd });
        }
        layer.buffer = draw.buffer;
        layer.tail = draw.tail;
        layer.trim = draw.trim;
        layer.endFrame = draw.endFrame;
        layer.releaseFade = draw.buffer ? draw.releaseFade : 0;
        layer.silentUntil = draw.silence !== null ? this._bgmSequenceFrameTime(draw.endFrame) : 0;
        this._pruneBgmSequenceBuffers(state);
        this._planBgmSequenceLayer(state, palette, layer);
    }
};

/** The frame-loop step for a palette on the clock: the books, a single-shot's end, and the palette's own. */
AudioManager._updateBgmSequenceClockPalette = function(state, palette, now) {
    if (!palette.started) {
        // Also how a first draw that failed to load stops holding the rest back.
        this._tryStartBgmSequenceClockPalette(state, palette);
        if (!palette.started) return;
    }
    if (palette.fading) {
        if (now >= palette.fadeDoneAt) this._advanceBgmSequence();
        return;
    }
    for (const layer of palette.layers) {
        this._updateBgmSequenceClockLayer(state, palette, layer, now);
        if (!palette.single || layer.spent || layer.queue.length) continue;
        const end = this._bgmSequenceFrameTime(layer.endFrame);
        if (now < end) continue;
        // Single-shot: the end of the one draw is the end of the entry, so it
        // crossfades into what follows, from its own hand-over frame.
        layer.spent = true;
        if (layer.buffer && layer.releaseFade > 0) {
            this._advanceBgmSequence(layer.releaseFade, end);
            return;
        }
        layer.buffer = null;
        layer.silentUntil = 0;
        if (palette.layers.every(item => item.spent)) {
            this._advanceBgmSequence(palette.fadeOut);
            return;
        }
    }
    if (palette.endFrame < Infinity && now >= this._bgmSequenceFrameTime(palette.endFrame)) {
        const at = this._bgmSequenceFrameTime(palette.endFrame);
        // The layers' fades from `at` are already on the clock (see
        // _commitBgmSequenceDraw); what is left is when the next entry begins.
        const next = this._nextBgmSequenceEntry(state);
        if (this._bgmSequenceFadeIn(next) > 0) {
            this._advanceBgmSequence(palette.fadeOut, at);
            return;
        }
        palette.fading = true;
        palette.fadeDoneAt = at + palette.fadeOut;
        for (const layer of palette.layers) {
            if (layer.buffer) layer.buffer._rrRetired = true;
        }
    }
};

/**
 * Lets go of a layer's queued draws as its palette ends at context time `at`.
 * One already sounding (the frame loop had not reached it yet) ends with the
 * layer; the rest were never heard, so their picks are given back.
 */
AudioManager._dropBgmSequenceQueue = function(state, layer, fadeOut, at) {
    const queue = layer.queue || [];
    layer.queue = [];
    for (let i = queue.length - 1; i >= 0; i--) {
        const draw = queue[i];
        const sounding = draw.buffer && draw.committed && draw.buffer._rrStartAt < at;
        if (sounding) {
            this._retireBgmSequenceBuffer(state, draw.buffer, fadeOut, at);
            continue;
        }
        if (draw.buffer) this._destroyBgmSequenceBuffer(draw.buffer);
        if (draw.frame === null || this._bgmSequenceFrameTime(draw.frame) >= at) {
            if (layer.order === "shuffle" && Array.isArray(layer.bag)) layer.bag.push(draw.index);
            layer.last = draw.previous;
        }
    }
};

/** The next pool entry: in order, dealt from a shuffled bag, or drawn at random. */
AudioManager._pickBgmSequencePoolEntry = function(layer) {
    const pool = layer.pool;
    if (pool.length === 1) return 0;
    if (layer.order === "sequential") return (layer.last + 1) % pool.length;
    if (layer.order === "shuffle") {
        // Deal from a bag so every track is heard before any repeats, rather
        // than drawing independently and leaving one waiting for its turn.
        if (!layer.bag || !layer.bag.length) {
            layer.bag = pool.map((item, index) => index);
            for (let i = layer.bag.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                const swap = layer.bag[i];
                layer.bag[i] = layer.bag[j];
                layer.bag[j] = swap;
            }
            // A fresh bag may still deal the track that just finished; the one
            // boundary a shuffle cannot fix by itself.
            const end = layer.bag.length - 1;
            if (layer.bag[end] === layer.last) {
                layer.bag[end] = layer.bag[end - 1];
                layer.bag[end - 1] = layer.last;
            }
        }
        return layer.bag.pop();
    }
    // Random: each entry's weight is its share of the draw. The entry just
    // played sits out unless the layer allows repeats. With every weight left
    // at 1 this is the even draw among the others that it has always been.
    const sitsOut = index => index === layer.last && !layer.repeats;
    const weights = pool.map((item, index) => (sitsOut(index) ? 0 : this._bgmSequencePoolWeight(item)));
    let total = weights.reduce((sum, weight) => sum + weight, 0);
    if (!(total > 0)) {
        // Every candidate weighs nothing: draw evenly among them rather than
        // falling silent, still keeping the no-repeat rule.
        for (let i = 0; i < weights.length; i++) weights[i] = sitsOut(i) ? 0 : 1;
        total = weights.reduce((sum, weight) => sum + weight, 0);
    }
    let roll = Math.random() * total;
    for (let i = 0; i < weights.length; i++) {
        if (!(weights[i] > 0)) continue;
        if (roll < weights[i]) return i;
        roll -= weights[i];
    }
    // Rounding left the roll past the end: the last entry that could be drawn.
    for (let i = weights.length - 1; i >= 0; i--) if (weights[i] > 0) return i;
    return 0;
};

/** A pool item's share of a random draw: its `weight`, or 1. */
AudioManager._bgmSequencePoolWeight = function(item) {
    const weight = item ? Number(item.weight) : NaN;
    return Number.isFinite(weight) && weight >= 0 ? weight : 1;
};

/** The tail a pool track names for itself, or null to use the palette's fade-out. */
AudioManager._bgmSequencePoolTail = function(item) {
    if (!item || item.tail === null || item.tail === undefined || item.tail === "") return null;
    const tail = Number(item.tail);
    return Number.isFinite(tail) && tail >= 0 ? tail : null;
};

/** How early a layer's current track hands over: its own tail, else the palette's fade-out. */
AudioManager._bgmSequenceLayerFade = function(layer, palette) {
    return layer && Number.isFinite(layer.tail) ? layer.tail : palette.fadeOut;
};

AudioManager._startBgmSequenceLayer = function(state, layer) {
    const palette = state.palette;
    if (!palette || palette.fading || this._bgmSequence !== state) return;
    const index = this._pickBgmSequencePoolEntry(layer);
    layer.last = index;
    const item = layer.pool[index];
    layer.buffer = null;
    layer.tail = null;
    if (item.type === "silence" || !item.name) {
        layer.silentUntil = WebAudio._currentTime() + Math.max(0, Number(item.duration) || 0);
        return;
    }
    layer.silentUntil = 0;
    // A pool draws from wherever its tracks came from, and two sources rarely
    // agree on level. The item's own volume trims it against the rest.
    layer.trim = Number.isFinite(item.volume) ? item.volume : 100;
    // A track that names its own tail hands over that early, whatever the
    // palette's fade-out: segments written to overlap by different amounts,
    // and one-shots that must ring to their end, can share a layer's pool.
    layer.tail = this._bgmSequencePoolTail(item);
    const audio = {
        name: item.name,
        volume: layer.volume * layer.trim / 100,
        pitch: layer.pitch,
        pan: layer.pan
    };
    const buffer = this._startBgmSequenceTrack(state, audio, () => {
        this._destroyBgmSequenceBuffer(buffer);
        if (layer.buffer === buffer) layer.buffer = null;
        this._pruneBgmSequenceBuffers(state);
        if (state.palette && state.palette.single) this._advanceIfPaletteSpent(state);
        else this._startBgmSequenceLayer(state, layer);
    }, palette.fadeIn);
    layer.buffer = buffer;
};

/**
 * Whether a layer's track is close enough to its end to hand over now. Measured
 * from the buffer's own clock rather than from when playback was asked for, so a
 * slow decode delays the hand-over with the track instead of cutting it short.
 */
AudioManager._bgmSequenceLayerIsEnding = function(layer, palette) {
    const buffer = layer.buffer;
    const fade = this._bgmSequenceLayerFade(layer, palette);
    if (!buffer || buffer._rrRetired || !(fade > 0)) return false;
    if (!buffer.isPlaying || !buffer.isPlaying()) return false;
    const total = buffer._totalTime;
    // A track shorter than its own crossfade would hand over before it is heard.
    if (!(total > fade)) return false;
    // play() marks a buffer playing while it is still decoding, and _startTime
    // is only set once playback really begins; reading it before that would
    // hand over a track nobody has heard.
    if (!(buffer._startTime > 0)) return false;
    // Not seek(): that wraps at the file's loop points whether or not the source
    // is looping, and a sequence plays every track with looping off, so a file
    // whose loop region is shorter than itself would wrap before reaching its
    // end and never hand over at all.
    const played = (WebAudio._currentTime() - buffer._startTime) * (buffer._pitch || 1);
    return played >= total - fade;
};

/** Moves a single-shot palette on once every layer has had its one turn. */
AudioManager._advanceIfPaletteSpent = function(state) {
    const palette = state.palette;
    if (!palette || !palette.single || palette.fading) return;
    const busy = palette.layers.some(layer => layer.buffer || layer.silentUntil);
    if (!busy) this._advanceBgmSequence(palette.fadeOut);
};

AudioManager._endBgmSequencePalette = function(state, fadeOut, at) {
    const palette = state.palette;
    if (!palette) return;
    if (palette.clock) {
        const end = Number.isFinite(at) ? at : WebAudio._currentTime();
        for (const layer of palette.layers) this._dropBgmSequenceQueue(state, layer, fadeOut, end);
    }
    // Carried into the next draw of this same entry: without it the no-repeat
    // guard resets every cycle and a layer can hand over to the track it is
    // already playing -- inaudible when the palette faded to silence first,
    // but an overlap makes it a track phasing against a copy of itself.
    state.lastPicks = { index: state.index, picks: palette.layers.map(layer => ({ last: layer.last, bag: layer.bag })) };
    state.palette = null;
    for (const layer of palette.layers) {
        if (layer.buffer) this._retireBgmSequenceBuffer(state, layer.buffer, fadeOut, at);
        layer.buffer = null;
    }
    this._pruneBgmSequenceBuffers(state);
};

/** The per-frame step: silences end, palette layers restart, palettes fade and move on. */
AudioManager.updateBgmSequence = function() {
    const state = this._bgmSequence;
    if (!state) return;
    const now = WebAudio._currentTime();
    this._sweepBgmSequenceRetiring(state, now);
    if (state.stopping) {
        if (now >= state.due) this.stopBgmSequence();
        return;
    }
    const palette = state.palette;
    if (palette && palette.clock) {
        this._updateBgmSequenceClockPalette(state, palette, now);
        return;
    }
    if (palette) {
        if (palette.fading) {
            if (now >= palette.fadeDoneAt) this._advanceBgmSequence();
            return;
        }
        for (const layer of palette.layers) {
            if (!layer.buffer && layer.silentUntil && now >= layer.silentUntil) {
                layer.silentUntil = 0;
                if (palette.single) { this._advanceIfPaletteSpent(state); return; }
                this._startBgmSequenceLayer(state, layer);
            } else if (layer.buffer && this._bgmSequenceLayerIsEnding(layer, palette)) {
                // Single-shot: the end of the one track is the end of the entry,
                // so it crossfades into what follows rather than drawing again.
                const fade = this._bgmSequenceLayerFade(layer, palette);
                if (palette.single) { this._advanceBgmSequence(fade); return; }
                // Retiring first matters twice: the stop listener bails on a
                // retired buffer, so the track playing itself out cannot start a
                // second draw on top of the one starting here.
                this._retireBgmSequenceBuffer(state, layer.buffer, fade);
                layer.buffer = null;
                this._startBgmSequenceLayer(state, layer);
            }
        }
        if (palette.duration > 0 && now - palette.startTime >= palette.duration) {
            // When the entry that follows names a fade-in, the two overlap: this
            // palette starts its tail and the next entry begins over the top of
            // it, rather than the advance waiting for silence first. An entry
            // naming no fade-in -- every sequence authored before there was one,
            // and every silence -- keeps the sequential timing it has always had.
            const next = this._nextBgmSequenceEntry(state);
            if (this._bgmSequenceFadeIn(next) > 0) {
                this._advanceBgmSequence(palette.fadeOut);
                return;
            }
            palette.fading = true;
            palette.fadeDoneAt = now + palette.fadeOut;
            for (const layer of palette.layers) {
                // Retire first: a track ending mid-fade must not start another.
                if (layer.buffer) {
                    layer.buffer._rrRetired = true;
                    layer.buffer.fadeOut(palette.fadeOut);
                }
            }
            if (!palette.layers.length) this._advanceBgmSequence();
        }
        return;
    }
    // A track entry naming a fade-out hands over before its end, the way a
    // palette layer does: what follows starts under its last seconds while it
    // fades away. Without one it plays out and its stop listener moves on.
    const entry = state.entries[state.index];
    const fadeOut = entry && entry.type !== "palette" && entry.type !== "silence" ? Math.max(0, Number(entry.fadeOut) || 0) : 0;
    if (fadeOut > 0) {
        const buffer = this._bgmSequenceBuffers()[0];
        if (buffer && this._bgmSequenceLayerIsEnding({ buffer: buffer }, { fadeOut: fadeOut })) {
            this._retireBgmSequenceBuffer(state, buffer, fadeOut);
            this._advanceBgmSequence(fadeOut);
            return;
        }
    }
    if (state.due && now >= state.due) {
        state.due = 0;
        this._advanceBgmSequence();
    }
};

AudioManager._fadeOutBgmSequence = function(duration) {
    const state = this._bgmSequence;
    if (!state || state.stopping) return;
    state.stopping = true;
    state.due = WebAudio._currentTime() + Math.max(0, duration || 0);
    const now = WebAudio._currentTime();
    for (const buffer of state.buffers) {
        if (!buffer || buffer._rrRetired) continue;
        buffer._rrRetired = true;
        if (!buffer._rrClock) {
            buffer.fadeOut(duration);
        } else if (buffer._rrStartAt <= now) {
            // Rewritten rather than ramped over: the hand-over it was due to
            // make would otherwise cut it mid-fade.
            this._releaseBgmSequenceBuffer(buffer, now, duration);
        } else {
            // Loading, or waiting for its frame: it was never going to be heard.
            buffer.destroy();
        }
    }
};

/** Fade In BGM over a sequence: what is sounding swells in, keeping any hand-over it has to make. */
AudioManager._fadeInBgmSequence = function(duration) {
    const state = this._bgmSequence;
    if (!state) return;
    const palette = state.palette;
    if (palette && palette.clock && !palette.started) {
        // Asked while the first draws load: they open with this fade instead.
        palette.openFade = duration;
        return;
    }
    const now = WebAudio._currentTime();
    for (const buffer of this._bgmSequenceBuffers()) {
        if (!buffer._rrClock) {
            buffer.fadeIn(duration);
        } else if (buffer._rrStartAt <= now) {
            buffer.fadeInAt(now, duration);
            if (buffer._rrReleaseAt > now) buffer.fadeOutAt(buffer._rrReleaseAt, buffer._rrReleaseFade);
        }
    }
};

AudioManager._duckBgmSequence = function(factor) {
    const state = this._bgmSequence;
    if (!state) return;
    state.duck = factor;
    for (const buffer of this._bgmSequenceBuffers()) {
        if (typeof buffer._rrBaseVolume === "number") buffer.volume = buffer._rrBaseVolume * factor;
    }
};

/** Re-derives every live layer's volume after the BGM volume option changes. */
AudioManager._refreshBgmSequenceVolumes = function() {
    const state = this._bgmSequence;
    if (!state) return;
    const entry = state.entries[state.index];
    for (const buffer of this._bgmSequenceBuffers()) {
        let audio = null;
        if (buffer._rrAudio) {
            // A palette draw on the clock carries its own level, queued ones included.
            audio = buffer._rrAudio;
        } else if (state.palette) {
            const layer = state.palette.layers.find(item => item.buffer === buffer);
            if (layer) {
                const trim = Number.isFinite(layer.trim) ? layer.trim : 100;
                audio = { volume: layer.volume * trim / 100, pitch: layer.pitch, pan: layer.pan };
            }
        } else if (entry) {
            audio = this._bgmSequenceTrackAudio(entry);
        }
        if (!audio) continue;
        this.updateBufferParameters(buffer, this._bgmVolume, audio);
        buffer._rrBaseVolume = buffer.volume;
        buffer.volume = buffer._rrBaseVolume * state.duck;
    }
};

//-----------------------------------------------------------------------------
// BGM plans
//
// A plan is music assembled from many short files and played on the audio
// context's clock: a list of clips, each a stretch of one file with a start,
// an offset, a length, a release tail and gains, written by a music tool
// together with the files it names. It plays exactly as written: every clip
// lands on the frame the plan gives it, whatever the frame rate is doing.
//
//   AudioManager.playBgmPlan("plans/forest", { volume: 90, fadeIn: 1 });
//
// reads audio/plans/forest/plan.json and plays it. Version 1, every position
// in frames at `rate`:
//   { format: "reactor/music-plan", version: 1, rate: 48000, length,
//     loop: null | { start, end },
//     files: { <name>: { path, frames, channels, rate, loop: null | [start, end] } },
//     clips: [{ file, start, offset, logical, tail, tail_full, fade_in,
//               gains, volume, fade_shape, gain_points }] }
// A clip sounds from `start` to start + logical + tail and fades out from
// `logical` over `tail_full` frames, cut short rather than squeezed when
// `tail` is less; WebAudio.prototype.scheduleClip has the whole envelope.
// `path` is relative to the plan's folder. Other keys are ignored, and a plan
// whose `format` names something else is read by its shape.
//
// Loop: the plan plays from frame 0 to loop.end, everything cut there. Then it
// replays its window [loop.start, loop.end) forever: every clip sounding
// anywhere in it, one that started before loop.start entering part-way,
// everything cut at loop.end. Without a loop the plan ends at `length`, and
// with it the music.
//
// Every file is decoded before the first clip sounds. From then on each
// update commits the clips that start within BGM_PLAN_LOOKAHEAD seconds to the
// audio clock, and the graph does the rest. The update runs from
// Scene_Base.update, like a sequence's, and from a timer of its own, because
// scenes stop updating while the game window is not focused and the music
// must not run out then.
//
// Like a sequence the plan lives beside the BGM slot: _bgmBuffer and
// _currentBgm stay null while it plays, and every BGM entry point checks
// _bgmPlan. It saves as { name: "", plan: <folder>, volume } and starts again
// from its first frame wherever a saved BGM is replayed (after a battle,
// Replay BGM, a save file). An ME ducks it as it ducks a sequence, and the BGM
// volume option reaches it. A clip list is all the scheduler reads, so code
// that chooses the next clips as the game goes can feed it the same way.

AudioManager._bgmPlan = null;
AudioManager.BGM_PLAN_FORMAT = "reactor/music-plan";
AudioManager.BGM_PLAN_LOOKAHEAD = 2;
AudioManager.BGM_PLAN_START_LEAD = 0.1;
AudioManager.BGM_PLAN_TICK_MS = 250;

/**
 * Plays the plan in audio/<folder>/plan.json.
 *
 * @param {string} folder - The plan's folder under audio/.
 * @param {object} [options]
 * @param {number} [options.volume=100] - 0 to 100, under the BGM volume option.
 * @param {number} [options.fadeIn=0] - Seconds to fade in over.
 * @param {object} [options.data] - The plan itself, when it is already in
 *     memory; the files are still read from the folder.
 */
AudioManager.playBgmPlan = function(folder, options) {
    options = options || {};
    const key = String(folder || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (!key) return;
    const current = this._bgmPlan;
    if (current && current.key === key && !current.stopping) {
        if (Number.isFinite(options.volume)) {
            current.volume = options.volume;
            this._refreshBgmPlanVolume();
        }
        return;
    }
    this.stopBgm();
    const state = {
        key: key,
        volume: Number.isFinite(options.volume) ? options.volume : 100,
        fadeIn: Math.max(0, Number(options.fadeIn) || 0),
        plan: null,
        rate: 0,
        buffers: {},
        schedule: null,
        started: false,
        stopping: false,
        due: 0,
        duck: this._meBuffer ? this.BGM_SEQUENCE_ME_DUCK : 1,
        bus: null,
        clock: null,
        epochFrame: 0,
        pass: 0,
        index: 0,
        voices: [],
        timer: null,
        error: null
    };
    this._bgmPlan = state;
    if (typeof setInterval === "function") {
        state.timer = setInterval(() => this.updateBgmPlan(), this.BGM_PLAN_TICK_MS);
    }
    if (options.data) {
        this._onBgmPlanLoad(state, options.data, this._bgmPlanUrl(key, "plan.json"));
    } else {
        this._loadBgmPlanFile(state);
    }
};

/** Whether a plan is playing (or loading to play), not fading out. */
AudioManager.isBgmPlanPlaying = function() {
    return !!(this._bgmPlan && !this._bgmPlan.stopping);
};

AudioManager._bgmPlanUrl = function(key, file) {
    return this._path + Utils.encodeURI(key + "/" + file);
};

AudioManager._loadBgmPlanFile = function(state) {
    const url = this._bgmPlanUrl(state.key, "plan.json");
    state.error = null;
    const xhr = new XMLHttpRequest();
    xhr.open("GET", url);
    xhr.overrideMimeType("application/json");
    xhr.onload = () => {
        if (this._bgmPlan !== state) return;
        let plan = null;
        if (xhr.status < 400) {
            try {
                plan = JSON.parse(xhr.responseText);
            } catch (e) {
                plan = null;
            }
        }
        this._onBgmPlanLoad(state, plan, url);
    };
    xhr.onerror = () => {
        if (this._bgmPlan === state) this._onBgmPlanLoad(state, null, url);
    };
    xhr.send();
};

/**
 * What stops `plan` being one this runtime can play, or "" when nothing does.
 *
 * @param {object} plan - A parsed plan.json.
 * @returns {string} The problem, in a few words.
 */
AudioManager.bgmPlanProblem = function(plan) {
    const count = value => Number.isInteger(value) && value >= 0;
    if (!plan || typeof plan !== "object") return "not a plan";
    if (plan.version !== 1) return "version " + plan.version + "; this runtime plays version 1";
    if (!(plan.rate > 0)) return "no rate";
    if (!(plan.length > 0)) return "no length";
    if (!plan.files || typeof plan.files !== "object") return "no files";
    if (!Array.isArray(plan.clips)) return "no clips";
    if (plan.loop && !(count(plan.loop.start) && plan.loop.end > plan.loop.start)) return "a loop that is not [start, end)";
    for (const name of Object.keys(plan.files)) {
        const info = plan.files[name];
        if (!info || typeof info.path !== "string" || !info.path) return "file " + name + " has no path";
        const path = info.path.replace(/\\/g, "/");
        if (/^([a-z][a-z0-9+.-]*:|\/)/i.test(path) || path.split("/").includes("..")) {
            return "file " + name + " is outside the plan's folder";
        }
        if (!(info.frames > 0)) return "file " + name + " has no length";
        if (info.rate && info.rate !== plan.rate) return "file " + name + " is at " + info.rate + " Hz, the plan at " + plan.rate;
        if (info.loop && !(Array.isArray(info.loop) && count(info.loop[0]) && info.loop[1] > info.loop[0])) {
            return "file " + name + " has a loop that is not [start, end)";
        }
    }
    for (let i = 0; i < plan.clips.length; i++) {
        const clip = plan.clips[i];
        if (!clip || !plan.files[clip.file]) return "clip " + i + " names no file in the plan";
        for (const field of ["start", "offset", "logical", "tail"]) {
            if (!count(clip[field])) return "clip " + i + " has no " + field;
        }
    }
    return "";
};

AudioManager._onBgmPlanLoad = function(state, plan, url) {
    const problem = this.bgmPlanProblem(plan);
    if (problem) {
        console.error("BGM plan " + url + ": " + problem + ".");
        state.error = { url: url, retry: () => this._loadBgmPlanFile(state) };
        return;
    }
    if (plan.format && plan.format !== this.BGM_PLAN_FORMAT) {
        console.warn("BGM plan " + url + ": format \"" + plan.format + "\", read as " + this.BGM_PLAN_FORMAT + " by its shape.");
    }
    state.plan = plan;
    state.rate = plan.rate;
    state.schedule = this._bgmPlanSchedule(plan);
    for (const name of Object.keys(plan.files)) {
        const buffer = new WebAudio(this._bgmPlanUrl(state.key, plan.files[name].path.replace(/\\/g, "/")));
        buffer.name = name;
        state.buffers[name] = buffer;
    }
    const buffers = Object.values(state.buffers);
    for (const buffer of buffers) buffer.addDecodeListener(() => this._startBgmPlanIfReady(state));
    if (!buffers.length) this._startBgmPlanIfReady(state);
};

/**
 * The plan as two lists of what to schedule: the first pass, frame 0 to the
 * loop's end (or the plan's length), and the loop window, replayed after it.
 * Each item is a clip with the clip frames it is heard over and, `origin`,
 * where its frame 0 falls in its pass; `at` is where it is first heard.
 */
AudioManager._bgmPlanSchedule = function(plan) {
    const loop = plan.loop && plan.loop.end > plan.loop.start ? plan.loop : null;
    const span = loop ? loop.end : plan.length;
    const heard = (clip, limit) => {
        const info = plan.files[clip.file];
        if (clip.offset >= info.frames) return 0;
        let length = Math.min(clip.logical + clip.tail, limit - clip.start);
        if (!info.loop) length = Math.min(length, info.frames - clip.offset);
        return Math.max(0, length);
    };
    const byStart = (a, b) => a.at - b.at;
    const first = [];
    for (const clip of plan.clips) {
        const cut = heard(clip, span);
        if (cut > 0) first.push({ clip: clip, origin: clip.start, enter: 0, cut: cut, at: clip.start });
    }
    first.sort(byStart);
    const window = [];
    if (loop) {
        for (const clip of plan.clips) {
            const cut = clip.start < loop.end ? heard(clip, loop.end) : 0;
            if (!(cut > 0) || clip.start + cut <= loop.start) continue;
            const enter = Math.max(0, loop.start - clip.start);
            window.push({ clip: clip, origin: clip.start - loop.start, enter: enter, cut: cut, at: clip.start + enter - loop.start });
        }
        window.sort(byStart);
    }
    return { first: first, window: window, span: span, windowLength: window.length ? loop.end - loop.start : 0 };
};

AudioManager._startBgmPlanIfReady = function(state) {
    const context = WebAudio._context;
    if (this._bgmPlan !== state || state.started || state.stopping || !state.plan || !context) return;
    for (const name of Object.keys(state.buffers)) {
        if (!state.buffers[name].isDecoded()) return;
    }
    state.started = true;
    const fade = context.createGain();
    const gain = context.createGain();
    fade.connect(gain);
    gain.connect(WebAudio._masterGainNode);
    state.bus = { input: fade, fade: fade, gain: gain };
    state.epochFrame = Math.ceil((context.currentTime + this.BGM_PLAN_START_LEAD) * context.sampleRate);
    state.clock = WebAudio.frameClock(state.epochFrame, state.rate);
    this._refreshBgmPlanVolume();
    if (state.fadeIn > 0) {
        const at = state.clock(0);
        fade.gain.setValueAtTime(0, at);
        fade.gain.linearRampToValueAtTime(1, at + state.fadeIn);
    }
    this._scheduleBgmPlan(state);
};

/** The item the plan schedules next, and the output frame its pass begins at; null when it has ended. */
AudioManager._nextBgmPlanItem = function(state) {
    const schedule = state.schedule;
    if (state.pass === 0) {
        if (state.index < schedule.first.length) return { item: schedule.first[state.index], base: 0 };
        if (!schedule.window.length) return null;
        state.pass = 1;
        state.index = 0;
    }
    if (state.index >= schedule.window.length) {
        state.pass++;
        state.index = 0;
    }
    return { item: schedule.window[state.index], base: schedule.span + (state.pass - 1) * schedule.windowLength };
};

/** Commits what starts before the lookahead's end; lets go of what has played; ends a plan that has. */
AudioManager._scheduleBgmPlan = function(state) {
    const now = WebAudio._currentTime();
    const horizon = (now + this.BGM_PLAN_LOOKAHEAD - state.clock(0)) * state.rate;
    const plan = state.plan;
    for (;;) {
        const next = this._nextBgmPlanItem(state);
        if (!next) break;
        const item = next.item;
        const origin = next.base + item.origin;
        if (origin + item.enter > horizon) break;
        const clip = item.clip;
        const info = plan.files[clip.file];
        const handle = state.buffers[clip.file].scheduleClip({
            destination: state.bus.input,
            clock: state.clock,
            rate: state.rate,
            start: origin,
            enter: item.enter,
            cut: item.cut,
            offset: clip.offset,
            loop: info.loop || null,
            frames: info.frames,
            fadeIn: clip.fade_in || 0,
            logical: clip.logical,
            tailFull: clip.tail_full || 0,
            shape: clip.fade_shape || "linear",
            gains: clip.gains,
            volume: Number.isFinite(clip.volume) ? clip.volume : 1,
            gainPoints: clip.gain_points
        });
        if (handle) state.voices.push(handle);
        state.index++;
    }
    state.voices = state.voices.filter(voice => {
        if (voice.end > now - 0.5) return true;
        voice.disconnect();
        return false;
    });
    if (state.pass === 0 && !state.schedule.window.length && state.index >= state.schedule.first.length &&
        now >= state.clock(state.schedule.span)) {
        this.stopBgmPlan();
    }
};

/** The per-frame step (also run from the plan's own timer). */
AudioManager.updateBgmPlan = function() {
    const state = this._bgmPlan;
    if (!state) return;
    if (state.stopping && WebAudio._currentTime() >= state.due) {
        this.stopBgmPlan();
        return;
    }
    if (state.started) this._scheduleBgmPlan(state);
};

AudioManager.stopBgmPlan = function() {
    const state = this._bgmPlan;
    if (!state) return;
    this._bgmPlan = null;
    if (state.timer) clearInterval(state.timer);
    for (const voice of state.voices) voice.disconnect();
    state.voices = [];
    if (state.bus) {
        state.bus.fade.disconnect();
        state.bus.gain.disconnect();
        state.bus = null;
    }
    for (const name of Object.keys(state.buffers)) state.buffers[name].destroy();
    state.buffers = {};
};

AudioManager._fadeOutBgmPlan = function(duration) {
    const state = this._bgmPlan;
    if (!state || state.stopping) return;
    const now = WebAudio._currentTime();
    state.stopping = true;
    state.due = now + Math.max(0, duration || 0);
    if (state.bus) {
        // Held, not restarted: a fade-out arriving during the fade-in goes down from where it is.
        WebAudio._holdGain(state.bus.fade.gain, now);
        state.bus.fade.gain.linearRampToValueAtTime(0, state.due);
    }
};

AudioManager._fadeInBgmPlan = function(duration) {
    const state = this._bgmPlan;
    if (!state || state.stopping) return;
    if (!state.bus) {
        state.fadeIn = Math.max(state.fadeIn, duration || 0);
        return;
    }
    const gain = state.bus.fade.gain;
    const now = WebAudio._currentTime();
    WebAudio._restartGain(gain, 0, now);
    gain.linearRampToValueAtTime(1, now + duration);
};

AudioManager._duckBgmPlan = function(factor) {
    const state = this._bgmPlan;
    if (!state) return;
    state.duck = factor;
    this._refreshBgmPlanVolume();
};

/** Volume stage = BGM volume option x the plan's volume x the ME duck; fades live on their own stage. */
AudioManager._refreshBgmPlanVolume = function() {
    const state = this._bgmPlan;
    if (!state || !state.bus) return;
    const level = ((this._bgmVolume * state.volume) / 10000) * state.duck;
    state.bus.gain.gain.setValueAtTime(level, WebAudio._currentTime());
};

/** For checkErrors: the plan's files, and the plan itself when it would not load. */
AudioManager._bgmPlanLoadSources = function() {
    const state = this._bgmPlan;
    if (!state) return [];
    const sources = Object.keys(state.buffers).map(name => state.buffers[name]);
    const error = state.error;
    if (error) {
        sources.push({
            url: error.url,
            isError: () => state.error === error,
            retry: error.retry,
            get _rrSkipped() { return error.skipped; },
            set _rrSkipped(value) { error.skipped = value; }
        });
    }
    return sources;
};

/**
 * What the playing plan holds, for checking a plan against the engine: the
 * context's rate, every file's decoded length against the plan's, and the
 * decoded audio's size in memory (float32, as Web Audio keeps it).
 *
 * @returns {?object} The report, or null with no plan.
 */
AudioManager.bgmPlanInfo = function() {
    const state = this._bgmPlan;
    if (!state || !state.plan) return null;
    const files = [];
    let bytes = 0;
    for (const name of Object.keys(state.plan.files)) {
        const info = state.plan.files[name];
        const buffer = state.buffers[name];
        const decoded = buffer && buffer.isDecoded() ? buffer._buffers : [];
        const frames = decoded.reduce((sum, chunk) => sum + chunk.length, 0);
        const rate = decoded.length ? decoded[0].sampleRate : 0;
        bytes += decoded.reduce((sum, chunk) => sum + chunk.length * chunk.numberOfChannels * 4, 0);
        files.push({
            name: name,
            frames: info.frames,
            decodedFrames: frames,
            decodedRate: rate,
            channels: decoded.length ? decoded[0].numberOfChannels : 0,
            matches: rate === state.rate ? frames === info.frames : null
        });
    }
    return {
        key: state.key,
        started: state.started,
        rate: state.rate,
        contextRate: WebAudio._context ? WebAudio._context.sampleRate : 0,
        decodedBytes: bytes,
        files: files,
        pass: state.pass,
        voices: state.voices.length
    };
};

//-----------------------------------------------------------------------------
// SoundManager
//
// The static class that plays sound effects defined in the database.

function SoundManager() {
    throw new Error("This is a static class");
}

SoundManager.preloadImportantSounds = function() {
    this.loadSystemSound(0);
    this.loadSystemSound(1);
    this.loadSystemSound(2);
    this.loadSystemSound(3);
};

SoundManager.systemSoundSlot = function(n) {
    return ($dataSystem && $dataSystem.sounds && $dataSystem.sounds[n]) || null;
};

SoundManager.loadSystemSound = function(n) {
    // Every take in the pool, not just the base one: playStaticSe would load a
    // missing variant on demand, but the first play of it would then fire
    // against a buffer that has not started fetching.
    for (const se of AudioManager.seVariantPool(this.systemSoundSlot(n))) {
        AudioManager.loadStaticSe(se);
    }
};

SoundManager.playSystemSound = function(n) {
    // The slot goes to AudioManager whole, pool and pitch range intact, and is
    // resolved there. Nothing is rolled here, so nothing rolls twice.
    const slot = this.systemSoundSlot(n);
    if (slot) {
        AudioManager.playStaticSe(slot);
    }
};

// Kept in its old shape and meaning; it no longer sits in the play path.
SoundManager.systemSoundVariants = function(n) {
    return AudioManager.seVariantPool(this.systemSoundSlot(n));
};

SoundManager.playCursor = function() {
    this.playSystemSound(0);
};

SoundManager.playOk = function() {
    this.playSystemSound(1);
};

SoundManager.playCancel = function() {
    this.playSystemSound(2);
};

SoundManager.playBuzzer = function() {
    this.playSystemSound(3);
};

SoundManager.playEquip = function() {
    this.playSystemSound(4);
};

SoundManager.playSave = function() {
    this.playSystemSound(5);
};

SoundManager.playLoad = function() {
    this.playSystemSound(6);
};

SoundManager.playBattleStart = function() {
    this.playSystemSound(7);
};

SoundManager.playEscape = function() {
    this.playSystemSound(8);
};

SoundManager.playEnemyAttack = function() {
    this.playSystemSound(9);
};

SoundManager.playEnemyDamage = function() {
    this.playSystemSound(10);
};

SoundManager.playEnemyCollapse = function() {
    this.playSystemSound(11);
};

SoundManager.playBossCollapse1 = function() {
    this.playSystemSound(12);
};

SoundManager.playBossCollapse2 = function() {
    this.playSystemSound(13);
};

SoundManager.playActorDamage = function() {
    this.playSystemSound(14);
};

SoundManager.playActorCollapse = function() {
    this.playSystemSound(15);
};

SoundManager.playRecovery = function() {
    this.playSystemSound(16);
};

SoundManager.playMiss = function() {
    this.playSystemSound(17);
};

SoundManager.playEvasion = function() {
    this.playSystemSound(18);
};

SoundManager.playMagicEvasion = function() {
    this.playSystemSound(19);
};

SoundManager.playReflection = function() {
    this.playSystemSound(20);
};

SoundManager.playShop = function() {
    this.playSystemSound(21);
};

SoundManager.playUseItem = function() {
    this.playSystemSound(22);
};

SoundManager.playUseSkill = function() {
    this.playSystemSound(23);
};

// Slots 24-25 postdate the 24-slot MZ sound schema, so a project last saved
// before they existed has no entry at them at all. An absent slot falls back to
// Recovery (16) -- the sound those heals already played -- while a slot that is
// present with a blank name is a deliberate silence, exactly like every other
// sound slot.
SoundManager.playTypedRecovery = function(n) {
    if ($dataSystem && $dataSystem.sounds[n]) {
        this.playSystemSound(n);
    } else {
        this.playRecovery();
    }
};

SoundManager.playMpRecovery = function() {
    this.playTypedRecovery(24);
};

SoundManager.playTpRecovery = function() {
    this.playTypedRecovery(25);
};

//-----------------------------------------------------------------------------
// TextManager
//
// The static class that handles terms and messages.

function TextManager() {
    throw new Error("This is a static class");
}

TextManager.basic = function(basicId) {
    return $dataSystem.terms.basic[basicId] || "";
};

TextManager.param = function(paramId) {
    return $dataSystem.terms.params[paramId] || "";
};

TextManager.command = function(commandId) {
    return $dataSystem.terms.commands[commandId] || "";
};

TextManager.message = function(messageId) {
    return $dataSystem.terms.messages[messageId] || "";
};

TextManager.getter = function(method, param) {
    return {
        get: function() {
            return this[method](param);
        },
        configurable: true
    };
};

Object.defineProperty(TextManager, "currencyUnit", {
    get: function() {
        return $dataSystem.currencyUnit;
    },
    configurable: true
});

Object.defineProperties(TextManager, {
    level: TextManager.getter("basic", 0),
    levelA: TextManager.getter("basic", 1),
    hp: TextManager.getter("basic", 2),
    hpA: TextManager.getter("basic", 3),
    mp: TextManager.getter("basic", 4),
    mpA: TextManager.getter("basic", 5),
    tp: TextManager.getter("basic", 6),
    tpA: TextManager.getter("basic", 7),
    exp: TextManager.getter("basic", 8),
    expA: TextManager.getter("basic", 9),
    fight: TextManager.getter("command", 0),
    escape: TextManager.getter("command", 1),
    attack: TextManager.getter("command", 2),
    guard: TextManager.getter("command", 3),
    item: TextManager.getter("command", 4),
    skill: TextManager.getter("command", 5),
    equip: TextManager.getter("command", 6),
    status: TextManager.getter("command", 7),
    formation: TextManager.getter("command", 8),
    save: TextManager.getter("command", 9),
    gameEnd: TextManager.getter("command", 10),
    options: TextManager.getter("command", 11),
    weapon: TextManager.getter("command", 12),
    armor: TextManager.getter("command", 13),
    keyItem: TextManager.getter("command", 14),
    equip2: TextManager.getter("command", 15),
    optimize: TextManager.getter("command", 16),
    clear: TextManager.getter("command", 17),
    newGame: TextManager.getter("command", 18),
    continue_: TextManager.getter("command", 19),
    toTitle: TextManager.getter("command", 21),
    cancel: TextManager.getter("command", 22),
    buy: TextManager.getter("command", 24),
    sell: TextManager.getter("command", 25),
    alwaysDash: TextManager.getter("message", "alwaysDash"),
    commandRemember: TextManager.getter("message", "commandRemember"),
    touchUI: TextManager.getter("message", "touchUI"),
    bgmVolume: TextManager.getter("message", "bgmVolume"),
    bgsVolume: TextManager.getter("message", "bgsVolume"),
    meVolume: TextManager.getter("message", "meVolume"),
    seVolume: TextManager.getter("message", "seVolume"),
    possession: TextManager.getter("message", "possession"),
    expTotal: TextManager.getter("message", "expTotal"),
    expNext: TextManager.getter("message", "expNext"),
    saveMessage: TextManager.getter("message", "saveMessage"),
    loadMessage: TextManager.getter("message", "loadMessage"),
    file: TextManager.getter("message", "file"),
    autosave: TextManager.getter("message", "autosave"),
    partyName: TextManager.getter("message", "partyName"),
    emerge: TextManager.getter("message", "emerge"),
    preemptive: TextManager.getter("message", "preemptive"),
    surprise: TextManager.getter("message", "surprise"),
    escapeStart: TextManager.getter("message", "escapeStart"),
    escapeFailure: TextManager.getter("message", "escapeFailure"),
    victory: TextManager.getter("message", "victory"),
    defeat: TextManager.getter("message", "defeat"),
    obtainExp: TextManager.getter("message", "obtainExp"),
    obtainGold: TextManager.getter("message", "obtainGold"),
    obtainItem: TextManager.getter("message", "obtainItem"),
    levelUp: TextManager.getter("message", "levelUp"),
    obtainSkill: TextManager.getter("message", "obtainSkill"),
    useItem: TextManager.getter("message", "useItem"),
    criticalToEnemy: TextManager.getter("message", "criticalToEnemy"),
    criticalToActor: TextManager.getter("message", "criticalToActor"),
    actorDamage: TextManager.getter("message", "actorDamage"),
    actorRecovery: TextManager.getter("message", "actorRecovery"),
    actorGain: TextManager.getter("message", "actorGain"),
    actorLoss: TextManager.getter("message", "actorLoss"),
    actorDrain: TextManager.getter("message", "actorDrain"),
    actorNoDamage: TextManager.getter("message", "actorNoDamage"),
    actorNoHit: TextManager.getter("message", "actorNoHit"),
    enemyDamage: TextManager.getter("message", "enemyDamage"),
    enemyRecovery: TextManager.getter("message", "enemyRecovery"),
    enemyGain: TextManager.getter("message", "enemyGain"),
    enemyLoss: TextManager.getter("message", "enemyLoss"),
    enemyDrain: TextManager.getter("message", "enemyDrain"),
    enemyNoDamage: TextManager.getter("message", "enemyNoDamage"),
    enemyNoHit: TextManager.getter("message", "enemyNoHit"),
    evasion: TextManager.getter("message", "evasion"),
    magicEvasion: TextManager.getter("message", "magicEvasion"),
    magicReflection: TextManager.getter("message", "magicReflection"),
    counterAttack: TextManager.getter("message", "counterAttack"),
    substitute: TextManager.getter("message", "substitute"),
    buffAdd: TextManager.getter("message", "buffAdd"),
    debuffAdd: TextManager.getter("message", "debuffAdd"),
    buffRemove: TextManager.getter("message", "buffRemove"),
    actionFailure: TextManager.getter("message", "actionFailure")
});

//-----------------------------------------------------------------------------
// ColorManager
//
// The static class that handles the window colors.

function ColorManager() {
    throw new Error("This is a static class");
}

ColorManager.loadWindowskin = function() {
    const name = typeof $gameSystem !== "undefined" && $gameSystem?.windowSkinName ? $gameSystem.windowSkinName() : "Window";
    this._windowskin = ImageManager.loadSystem(name);
    this.clearTextColorCache();
};

ColorManager.clearTextColorCache = function() {
    this._textColorCache = null;
    this._textColorCacheSkin = null;
    this._legacyTextPaints = null;
    this._legacyTextPaintSkin = null;
};

// Ordinary CSS colours remain the public contract. A window explicitly
// carries its palette index separately so duplicate sampled colours still
// select different gradients, and a plugin's custom CSS stays a flat colour.
ColorManager.legacyTextPaint = function(index) {
    if (typeof $dataSystem === "undefined" || !$dataSystem?.rrLegacyTextPalette
        || !Number.isInteger(index) || index < 0 || index > 20) return null;
    const skin = this._windowskin;
    if (!skin?.isReady()) return null;
    if (this._legacyTextPaintSkin !== skin) {
        this._legacyTextPaintSkin = skin;
        this._legacyTextPaints = new Map();
        this._legacyTextPaintAvailable = skin.getPixel(95, 191) === "#525232";
    }
    if (!this._legacyTextPaintAvailable) return null;
    let paint = this._legacyTextPaints.get(index);
    if (!paint) {
        const x = (index % 6) * 16, y = 128 + Math.floor(index / 6) * 16;
        const pixels = skin._drawingContext().getImageData(x, y, 16, 16).data;
        this._legacyTextPaintSerial = (this._legacyTextPaintSerial || 0) + 1;
        paint = { key: this._legacyTextPaintSerial, index,
            data: pixels, css: skin.getPixel(x, y) };
        this._legacyTextPaints.set(index, paint);
    }
    return paint;
};

ColorManager.readTextColor = function(n) {
    const px = 96 + (n % 8) * 12 + 6;
    const py = 144 + Math.floor(n / 8) * 12 + 6;
    return this._windowskin.getPixel(px, py);
};

// Each read is a getImageData allocation plus string building, and windows
// that redraw every frame ask for many colors per row — the victory gauge
// count-up alone runs about ten per actor per frame, which is enough steady
// allocation to show up as periodic hitching. The palette is fixed once the
// skin has loaded, so cache per skin instance; swapping skins (or reloading
// one) replaces the instance and drops the cache with it.
ColorManager.textColor = function(n) {
    const windowskin = this._windowskin;
    if (!windowskin || !windowskin.isReady()) {
        return this.readTextColor(n);
    }
    if (this._textColorCacheSkin !== windowskin) {
        this._textColorCacheSkin = windowskin;
        this._textColorCache = new Map();
    }
    let color = this._textColorCache.get(n);
    if (color === undefined) {
        color = this.readTextColor(n);
        this._textColorCache.set(n, color);
    }
    return color;
};

ColorManager.normalColor = function() {
    return this.textColor(0);
};

ColorManager.systemColor = function() {
    return this.textColor(16);
};

ColorManager.crisisColor = function() {
    return this.textColor(17);
};

ColorManager.deathColor = function() {
    return this.textColor(18);
};

ColorManager.gaugeBackColor = function() {
    return this.textColor(19);
};

ColorManager.hpGaugeColor1 = function() {
    return this.textColor(20);
};

ColorManager.hpGaugeColor2 = function() {
    return this.textColor(21);
};

ColorManager.mpGaugeColor1 = function() {
    return this.textColor(22);
};

ColorManager.mpGaugeColor2 = function() {
    return this.textColor(23);
};

ColorManager.mpCostColor = function() {
    return this.textColor(23);
};

ColorManager.powerUpColor = function() {
    return this.textColor(24);
};

ColorManager.powerDownColor = function() {
    return this.textColor(25);
};

ColorManager.ctGaugeColor1 = function() {
    return this.textColor(26);
};

ColorManager.ctGaugeColor2 = function() {
    return this.textColor(27);
};

ColorManager.tpGaugeColor1 = function() {
    return this.textColor(28);
};

ColorManager.tpGaugeColor2 = function() {
    return this.textColor(29);
};

ColorManager.tpCostColor = function() {
    return this.textColor(29);
};

ColorManager.pendingColor = function() {
    return this._windowskin.getPixel(120, 120);
};

ColorManager.hpColor = function(actor) {
    if (!actor) {
        return this.normalColor();
    } else if (actor.isDead()) {
        return this.deathColor();
    } else if (actor.isDying()) {
        return this.crisisColor();
    } else {
        return this.normalColor();
    }
};

ColorManager.mpColor = function(/*actor*/) {
    return this.normalColor();
};

ColorManager.tpColor = function(/*actor*/) {
    return this.normalColor();
};

ColorManager.paramchangeTextColor = function(change) {
    if (change > 0) {
        return this.powerUpColor();
    } else if (change < 0) {
        return this.powerDownColor();
    } else {
        return this.normalColor();
    }
};

ColorManager.damageColor = function(colorType) {
    switch (colorType) {
        case 0: // HP damage
            return "#ffffff";
        case 1: // HP recover
            return "#b9ffb5";
        case 2: // MP damage
            return "#ffff90";
        case 3: // MP recover
            return "#80b0ff";
        default:
            return "#808080";
    }
};

ColorManager.outlineColor = function() {
    return this.legacyTextPaint(20)?.css || "rgba(0, 0, 0, 0.6)";
};

ColorManager.dimColor1 = function() {
    return "rgba(0, 0, 0, 0.6)";
};

ColorManager.dimColor2 = function() {
    return "rgba(0, 0, 0, 0)";
};

ColorManager.itemBackColor1 = function() {
    return "rgba(32, 32, 32, 0.5)";
};

ColorManager.itemBackColor2 = function() {
    return "rgba(0, 0, 0, 0.5)";
};

//-----------------------------------------------------------------------------
// SceneManager
//
// The static class that manages scene transitions.

function SceneManager() {
    throw new Error("This is a static class");
}

SceneManager._scene = null;
SceneManager._nextScene = null;
SceneManager._stack = [];
SceneManager._exiting = false;
SceneManager._previousScene = null;
SceneManager._previousClass = null;
SceneManager._backgroundBitmap = null;
SceneManager._smoothDeltaTime = 1;
SceneManager._elapsedTime = 0;

SceneManager.run = async function(sceneClass) {
    try {
        await this.initialize();
        this.goto(sceneClass);
        Graphics.startGameLoop();
    } catch (e) {
        this.catchException(e);
    }
};

SceneManager.initialize = async function() {
    this.checkBrowser();
    this.checkPluginErrors();
    await this.initGraphics();
    this.initAudio();
    this.initVideo();
    this.initInput();
    this.setupEventHandlers();
};

SceneManager.checkBrowser = function() {
    if (!Utils.canUseWebGL()) {
        throw new Error("Your browser does not support WebGL.");
    }
    if (!Utils.canUseWebAudioAPI()) {
        throw new Error("Your browser does not support Web Audio API.");
    }
    if (!Utils.canUseCssFontLoading()) {
        throw new Error("Your browser does not support CSS Font Loading.");
    }
    if (!Utils.canUseIndexedDB()) {
        throw new Error("Your browser does not support IndexedDB.");
    }
};

SceneManager.checkPluginErrors = function() {
    PluginManager.checkErrors();
};

SceneManager.initGraphics = async function() {
    if (!(await Graphics.initialize())) {
        throw new Error("Failed to initialize graphics.");
    }
    Graphics.setTickHandler(this.update.bind(this));
};

SceneManager.initAudio = function() {
    WebAudio.initialize();
};

SceneManager.initVideo = function() {
    Video.initialize(Graphics.width, Graphics.height);
};

SceneManager.initInput = function() {
    Input.initialize();
    TouchInput.initialize();
};

SceneManager.setupEventHandlers = function() {
    window.addEventListener("error", this.onError.bind(this));
    window.addEventListener("unhandledrejection", this.onReject.bind(this));
    // "unload" is deprecated in Chromium; "pagehide" fires in the same
    // teardown situations (including window close) without the deprecation.
    window.addEventListener("pagehide", this.onUnload.bind(this));
    document.addEventListener("keydown", this.onKeyDown.bind(this));
};

/**
 * One refresh: the updates it owes. Returns how many ran, which tells
 * Graphics a refresh with none changed nothing it draws
 * (`Graphics._frameChanged`); undefined when the loop stopped on an error.
 */
SceneManager.update = function(deltaTime) {
    let ran;
    try {
        const n = this.determineRepeatNumber(deltaTime);
        ran = n;
        for (let i = 0; i < n; i++) {
            // Which pass of the catch-up loop this is. Game logic must run
            // every time — that is the whole point of the loop, and what
            // keeps a slow machine's game running at sixty logical ticks —
            // but work that only exists to put pixels on the screen must
            // not, because the screen is only painted once however many
            // times the logic ran. See `Spriteset_Map.updateReactor3D`,
            // which was rendering the entire 3D scene once per tick: a
            // frame slow enough to ask for two ticks paid for two full
            // scene renders, which made it slower, which kept it asking.
            this._finalUpdateOfFrame = i === n - 1;
            this._updateOfFrame = i;
            this.updateMain();
        }
    } catch (e) {
        ran = undefined;
        this.catchException(e);
    } finally {
        this._finalUpdateOfFrame = true;
        this._updateOfFrame = 0;
    }
    return ran;
};

/** Whether an update has already run for the frame about to be drawn (a catch-up update). */
SceneManager.isCatchUpUpdate = function() {
    return this._updateOfFrame > 0;
};

/**
 * Whether this update is the one whose results will actually be displayed.
 * True outside the catch-up loop as well, so anything calling `updateMain`
 * directly (a plugin, a test) still draws.
 */
SceneManager.isFinalUpdateOfFrame = function() {
    return this._finalUpdateOfFrame !== false;
};

/**
 * How many updates this frame owes.
 *
 * Locked to a 60 Hz screen (frames a tick apart, within 3% on average and
 * 10% each): one a frame,
 * with no bookkeeping, so a 59.94 Hz screen never owes a stray second update.
 * Otherwise time is added up and the updates made as they come due: none or
 * one on a faster screen, one or two on a 50 Hz screen or a machine short of
 * its frames, so the game keeps its speed. (This used to round the smoothed
 * interval instead, which made one update a frame all the way from 60 down
 * to 40 frames a second: at 45 the game ran at three quarters of its speed,
 * at 24 at four fifths.) An update is made a tenth of a tick early rather
 * than a frame late, so a frame a hair short of a tick still gets its own.
 * Up to MAX_UPDATES a frame: under 15 frames a second the game slows down
 * rather than chase itself.
 *
 * `trueSpeed = false` rounds as before.
 */
SceneManager.trueSpeed = true;
SceneManager.MAX_UPDATES = 4;
SceneManager.determineRepeatNumber = function(deltaTime) {
    // [Note] We consider environments where the refresh rate is higher than
    //   60Hz, but ignore sudden irregular deltaTime.
    this._smoothDeltaTime *= 0.8;
    this._smoothDeltaTime += Math.min(deltaTime, 2) * 0.2;
    if (this.trueSpeed === false) {
        if (this._smoothDeltaTime >= 0.9) {
            this._elapsedTime = 0;
            return Math.round(this._smoothDeltaTime);
        }
        this._elapsedTime += deltaTime;
        if (this._elapsedTime >= 1) {
            this._elapsedTime -= 1;
            return 1;
        }
        return 0;
    }
    // This frame a tick long too: frames of 1, 2 and 3 refreshes of a 144 Hz
    // screen average a tick, and taking them for a 60 Hz screen gave each
    // one update whatever its length (the game sped up and slowed down with
    // the frames) and threw away the time between.
    if (this._smoothDeltaTime >= 0.97 && this._smoothDeltaTime <= 1.03 && deltaTime >= 0.9 && deltaTime <= 1.1) {
        this._elapsedTime = 0;
        return 1;
    }
    this._elapsedTime += deltaTime;
    const owed = Math.floor(this._elapsedTime + 0.1);
    if (owed <= 0) return 0;
    if (owed > this.MAX_UPDATES) {
        this._elapsedTime = 0;
        return this.MAX_UPDATES;
    }
    this._elapsedTime -= owed;
    return owed;
};

SceneManager.terminate = function() {
    if (Utils.isNwjs()) {
        StorageManager.closeSaves();
        nw.App.quit();
    }
};

SceneManager.onError = function(event) {
    console.error(event.message);
    // A promise rejection routed here has no source location; printing
    // "undefined undefined" under every such error was pure noise.
    if (event.filename !== undefined || event.lineno !== undefined) {
        console.error(event.filename, event.lineno);
    }
    try {
        this.stop();
        Graphics.printError("Error", event.message, event);
        AudioManager.stopAll();
    } catch (e) {
        //
    }
};

SceneManager.onReject = function(event) {
    // Browser media startup is asynchronous. Legacy plugins can leave its
    // promise uncaught when a scene pauses/unloads a video before it starts.
    // This specific cancellation is not a game failure; other AbortErrors
    // (fetch, storage, etc.) and programming errors must still be reported.
    if (event.reason?.name === "AbortError" &&
        /^The play\(\) request was interrupted\b/.test(String(event.reason.message || ""))) {
        event.preventDefault?.();
        return;
    }
    // Three.js WebGPUBackend can leave device.popErrorScope() and
    // module.getCompilationInfo() promises unchained when Dawn drops the GPU
    // process (OOM, driver reset, sleep). Let WebGPU's device-loss recovery
    // handle it instead of halting the game on an error screen.
    if (event.reason?.name === "OperationError" &&
        /Instance dropped|valid external Instance reference no longer exists/i.test(String(event.reason.message || ""))) {
        event.preventDefault?.();
        console.warn("RPG Reactor WebGPU: ignored dropped-device promise rejection (" + String(event.reason.message || "") + ").");
        return;
    }
    // Catch uncaught exception in Promise
    event.message = event.reason;
    this.onError(event);
};

SceneManager.onUnload = function() {
    ImageManager.clear();
    EffectManager.clear();
    AudioManager.stopAll();
};

SceneManager.onKeyDown = function(event) {
    if (!event.ctrlKey && !event.altKey) {
        switch (event.keyCode) {
            case 116: // F5
                this.reloadGame();
                break;
            case 119: // F8
                this.showDevTools();
                break;
        }
    }
};

SceneManager.reloadGame = function() {
    if (Utils.isNwjs()) {
        // After a save finished here, its entry in the save list is written before the reload (saveGame).
        if (StorageManager.closeSaves()) setTimeout(() => chrome.runtime.reload(), 0);
        else chrome.runtime.reload();
    }
};

SceneManager.showDevTools = function() {
    if (Utils.isNwjs() && Utils.isOptionValid("test")) {
        nw.Window.get().showDevTools();
    }
};

SceneManager.catchException = function(e) {
    if (e instanceof Error) {
        this.catchNormalError(e);
    } else if (e instanceof Array && e[0] === "LoadError") {
        this.catchLoadError(e);
    } else {
        this.catchUnknownError(e);
    }
    this.stop();
};

SceneManager.catchNormalError = function(e) {
    Graphics.printError(e.name, e.message, e);
    AudioManager.stopAll();
    console.error(e.stack);
};

SceneManager.catchLoadError = function(e) {
    const url = e[1];
    const retry = e[2];
    Graphics.printError("Failed to load", url);
    if (retry) {
        Graphics.showRetryButton(() => {
            retry();
            SceneManager.resume();
        });
    } else {
        AudioManager.stopAll();
    }
};

SceneManager.catchUnknownError = function(e) {
    Graphics.printError("UnknownError", String(e));
    AudioManager.stopAll();
};

SceneManager.updateMain = function() {
    // Where everything the engine places stands before this update (the paced draw eases from there).
    if (Graphics.FramePacing && Graphics.FramePacing._active) Graphics.FramePacing.beforeUpdate();
    this.updateFrameCount();
    this.updateInputData();
    this.updateEffekseer();
    this.changeScene();
    this.updateScene();
};

SceneManager.updateFrameCount = function() {
    Graphics.frameCount++;
};

SceneManager.updateInputData = function() {
    if (typeof ReactorTouchControls !== "undefined") ReactorTouchControls.refresh();
    Input.update();
    TouchInput.update();
};

SceneManager.updateEffekseer = function() {
    // Frames this update steps the effects by (Sprite_Animation's effect clock); battle slow motion scales it.
    this._effekseerStep = 0;
    if (Graphics.effekseer && this.isGameActive()) {
        this._effekseerStep = 1;
        Graphics.effekseer._makeContextCurrent?.();
        Graphics.effekseer.update();
        // The in-scene context steps with the same update, battle slow motion included.
        if (typeof Sprite_Animation !== "undefined") Sprite_Animation.SceneLayer?.update(Graphics.effekseer.update);
        if (typeof Reactor3D !== "undefined") Reactor3D.GpuEffects?.update(Graphics.effekseer.update);
    }
};

SceneManager.changeScene = function() {
    if (this.isSceneChanging() && !this.isCurrentSceneBusy()) {
        if (this._scene) {
            this._scene.terminate();
            this.onSceneTerminate();
        }
        this._scene = this._nextScene;
        this._nextScene = null;
        if (this._scene) {
            this._scene.create();
            this.onSceneCreate();
        }
        if (this._exiting) {
            this.terminate();
        }
    }
};

SceneManager.updateScene = function() {
    if (this._scene) {
        if (this._scene.isStarted()) {
            if (this.isGameActive()) {
                this._scene.update();
            }
        } else if (this._scene.isReady()) {
            this.onBeforeSceneStart();
            this._scene.start();
            this.onSceneStart();
        }
    }
};

SceneManager.isGameActive = function() {
    // [Note] We use "window.top" to support an iframe.
    try {
        return window.top.document.hasFocus();
    } catch (e) {
        // SecurityError
        return true;
    }
};

SceneManager.onSceneTerminate = function() {
    this._previousScene = this._scene;
    this._previousClass = this._scene.constructor;
    Graphics.setStage(null);
};

SceneManager.onSceneCreate = function() {
    Graphics.startLoading();
};

SceneManager.onBeforeSceneStart = function() {
    if (this._previousScene) {
        const prev = this._previousScene;
        this._previousScene = null;
        // On a seamless 3D border/level crossing, the previous scene is already detached and its 3D scene
        // adopted: deferring its 2D PIXI teardown by one tick keeps the crossing frame smooth.
        if (this._scene && typeof this._scene.isBorderCrossing === "function" && this._scene.isBorderCrossing() && typeof setTimeout === "function") {
            setTimeout(() => { try { prev.destroy(); } catch (e) { /* already destroyed */ } }, 0);
        } else {
            prev.destroy();
        }
    }
    if (Graphics.effekseer) {
        Graphics.effekseer.stopAll();
    }
    if (typeof Sprite_Animation !== "undefined") Sprite_Animation.SceneLayer?.stopAll();
};

SceneManager.onSceneStart = function() {
    Graphics.endLoading();
    Graphics.setStage(this._scene);
};

SceneManager.isSceneChanging = function() {
    return this._exiting || !!this._nextScene;
};

SceneManager.isCurrentSceneBusy = function() {
    return this._scene && this._scene.isBusy();
};

SceneManager.isNextScene = function(sceneClass) {
    return this._nextScene && this._nextScene.constructor === sceneClass;
};

SceneManager.isPreviousScene = function(sceneClass) {
    return this._previousClass === sceneClass;
};

SceneManager.goto = function(sceneClass) {
    if (sceneClass) {
        this._nextScene = new sceneClass();
    }
    if (this._scene) {
        this._scene.stop();
    }
};

SceneManager.push = function(sceneClass) {
    this._stack.push(this._scene.constructor);
    this.goto(sceneClass);
};

SceneManager.pop = function() {
    if (this._stack.length > 0) {
        this.goto(this._stack.pop());
    } else {
        this.exit();
    }
};

SceneManager.exit = function() {
    this.goto(null);
    this._exiting = true;
};

SceneManager.clearStack = function() {
    this._stack = [];
};

SceneManager.stop = function() {
    Graphics.stopGameLoop();
};

SceneManager.prepareNextScene = function() {
    this._nextScene.prepare(...arguments);
};

SceneManager.snap = function() {
    return Bitmap.snap(this._scene);
};

SceneManager.snapForBackground = function() {
    if (this._backgroundBitmap) {
        this._backgroundBitmap.destroy();
    }
    this._backgroundBitmap = this.snap();
};

SceneManager.backgroundBitmap = function() {
    return this._backgroundBitmap;
};

SceneManager.resume = function() {
    TouchInput.update();
    Graphics.startGameLoop();
};

//-----------------------------------------------------------------------------
// BattleManager
//
// The static class that manages battle progress.

function BattleManager() {
    throw new Error("This is a static class");
}

BattleManager.setup = function(troopId, canEscape, canLose) {
    this.dropWaitingNumbers();
    this.initMembers();
    this._canEscape = canEscape;
    this._canLose = canLose;
    $gameTroop.setup(troopId);
    $gameScreen.onBattleStart();
    this.makeEscapeRatio();
};

// A damage number asked for on the map (by a note's code, or in an older save) waits on the actor. The battle screen
// shows waiting numbers while it is still being made; with VisuStella's Battle Core that failed and left it black.
BattleManager.dropWaitingNumbers = function() {
    if (typeof Scene_Battle !== "undefined" && SceneManager._scene instanceof Scene_Battle) return;
    for (const actor of $gameParty.allMembers()) actor.clearDamagePopup();
};

BattleManager.initMembers = function() {
    this._phase = "";
    this._inputting = false;
    this._canEscape = false;
    this._canLose = false;
    this._battleTest = false;
    this._eventCallback = null;
    this._preemptive = false;
    this._surprise = false;
    this._currentActor = null;
    this._actionForcedBattler = null;
    this._mapBgm = null;
    this._mapBgs = null;
    this._actionBattlers = [];
    this._subject = null;
    this._action = null;
    this._targets = [];
    this._logWindow = null;
    this._spriteset = null;
    this._escapeRatio = 0;
    this._escaped = false;
    this._rewards = {};
    this._tpbNeedsPartyCommand = true;
};

BattleManager.isTpb = function() {
    return $dataSystem.battleSystem >= 1;
};

BattleManager.isActiveTpb = function() {
    return $dataSystem.battleSystem === 1;
};

BattleManager.isBattleTest = function() {
    return this._battleTest;
};

BattleManager.setBattleTest = function(battleTest) {
    this._battleTest = battleTest;
};

BattleManager.setEventCallback = function(callback) {
    this._eventCallback = callback;
};

BattleManager.setLogWindow = function(logWindow) {
    this._logWindow = logWindow;
};

BattleManager.setSpriteset = function(spriteset) {
    this._spriteset = spriteset;
};

BattleManager.onEncounter = function() {
    this._preemptive = Math.random() < this.ratePreemptive();
    this._surprise = Math.random() < this.rateSurprise() && !this._preemptive;
};

BattleManager.ratePreemptive = function() {
    return $gameParty.ratePreemptive($gameTroop.agility());
};

BattleManager.rateSurprise = function() {
    return $gameParty.rateSurprise($gameTroop.agility());
};

BattleManager.saveBgmAndBgs = function() {
    this._mapBgm = AudioManager.saveBgm();
    this._mapBgs = AudioManager.saveBgs();
};

BattleManager.playBattleBgm = function() {
    AudioManager.playBgm($gameSystem.battleBgm());
    AudioManager.stopBgs();
};

BattleManager.playVictoryMe = function() {
    AudioManager.playMe($gameSystem.victoryMe());
};

BattleManager.playDefeatMe = function() {
    AudioManager.playMe($gameSystem.defeatMe());
};

BattleManager.replayBgmAndBgs = function() {
    if (this._mapBgm) {
        AudioManager.replayBgm(this._mapBgm);
    } else {
        AudioManager.stopBgm();
    }
    if (this._mapBgs) {
        AudioManager.replayBgs(this._mapBgs);
    }
};

BattleManager.makeEscapeRatio = function() {
    this._escapeRatio = (0.5 * $gameParty.agility()) / $gameTroop.agility();
};

BattleManager.update = function(timeActive) {
    if (!this.isBusy() && !this.updateEvent()) {
        this.updatePhase(timeActive);
    }
    if (this.isTpb()) {
        this.updateTpbInput();
    }
};

BattleManager.updatePhase = function(timeActive) {
    switch (this._phase) {
        case "start":
            this.updateStart();
            break;
        case "turn":
            this.updateTurn(timeActive);
            break;
        case "action":
            this.updateAction();
            break;
        case "turnEnd":
            this.updateTurnEnd();
            break;
        case "battleEnd":
            this.updateBattleEnd();
            break;
    }
};

BattleManager.updateEvent = function() {
    switch (this._phase) {
        case "start":
        case "turn":
        case "turnEnd":
            if (this.isActionForced()) {
                this.processForcedAction();
                return true;
            } else {
                return this.updateEventMain();
            }
    }
    return this.checkAbort();
};

BattleManager.updateEventMain = function() {
    $gameTroop.updateInterpreter();
    $gameParty.requestMotionRefresh();
    if ($gameTroop.isEventRunning() || this.checkBattleEnd()) {
        return true;
    }
    $gameTroop.setupBattleEvent();
    if ($gameTroop.isEventRunning() || SceneManager.isSceneChanging()) {
        return true;
    }
    return false;
};

BattleManager.isBusy = function() {
    return (
        $gameMessage.isBusy() ||
        this._spriteset.isBusy() ||
        this._logWindow.isBusy()
    );
};

BattleManager.updateTpbInput = function() {
    if (this._inputting) {
        this.checkTpbInputClose();
    } else {
        this.checkTpbInputOpen();
    }
};

BattleManager.checkTpbInputClose = function() {
    if (!this.isPartyTpbInputtable() || this.needsActorInputCancel()) {
        this.cancelActorInput();
        this._currentActor = null;
        this._inputting = false;
    }
};

BattleManager.checkTpbInputOpen = function() {
    // Time Progress (Wait): the next actor's commands open once the action under way has played out, its return home
    // included. They opened mid-attack whenever two turns came close on the timeline (owner, 2026-12-13: 4 of 16 in
    // troop 9's battle). Active keeps the engine's way: choosing while others act is what it is for.
    if (!this.isActiveTpb() && this.isTpbActionPlaying()) {
        return;
    }
    if (this.isPartyTpbInputtable()) {
        if (this._tpbNeedsPartyCommand) {
            this._inputting = true;
            this._tpbNeedsPartyCommand = false;
        } else {
            this.selectNextCommand();
        }
    }
};

// Whether a battler's action is still playing: its phase, a battler still acting, or what it shows still busy.
BattleManager.isTpbActionPlaying = function() {
    return this._phase === "action" || !!this._subject || this.isBusy();
};

BattleManager.isPartyTpbInputtable = function() {
    return $gameParty.canInput() && this.isTpbMainPhase();
};

BattleManager.needsActorInputCancel = function() {
    return this._currentActor && !this._currentActor.canInput();
};

BattleManager.isTpbMainPhase = function() {
    return ["turn", "turnEnd", "action"].includes(this._phase);
};

BattleManager.isInputting = function() {
    return this._inputting;
};

BattleManager.isInTurn = function() {
    return this._phase === "turn";
};

BattleManager.isTurnEnd = function() {
    return this._phase === "turnEnd";
};

BattleManager.isAborting = function() {
    return this._phase === "aborting";
};

BattleManager.isBattleEnd = function() {
    return this._phase === "battleEnd";
};

BattleManager.canEscape = function() {
    return this._canEscape;
};

BattleManager.canLose = function() {
    return this._canLose;
};

BattleManager.isEscaped = function() {
    return this._escaped;
};

BattleManager.actor = function() {
    return this._currentActor;
};

BattleManager.startBattle = function() {
    this._phase = "start";
    $gameSystem.onBattleStart();
    $gameParty.onBattleStart(this._preemptive);
    $gameTroop.onBattleStart(this._surprise);
    if (typeof ReactorCommonEventHooks !== "undefined") {
        ReactorCommonEventHooks.run("preBattle", { preemptive: this._preemptive, surprise: this._surprise });
    }
    this.displayStartMessages();
    ReactorEvents.emit("battleStart", { preemptive: this._preemptive, surprise: this._surprise });
};

BattleManager.displayStartMessages = function() {
    for (const name of $gameTroop.enemyNames()) {
        $gameMessage.add(TextManager.emerge.format(name));
    }
    if (this._preemptive) {
        $gameMessage.add(TextManager.preemptive.format($gameParty.name()));
    } else if (this._surprise) {
        $gameMessage.add(TextManager.surprise.format($gameParty.name()));
    }
};

BattleManager.startInput = function() {
    this._phase = "input";
    this._inputting = true;
    $gameParty.makeActions();
    $gameTroop.makeActions();
    this._currentActor = null;
    if (this._surprise || !$gameParty.canInput()) {
        this.startTurn();
    }
};

BattleManager.inputtingAction = function() {
    return this._currentActor ? this._currentActor.inputtingAction() : null;
};

BattleManager.selectNextCommand = function() {
    if (this._currentActor) {
        if (this._currentActor.selectNextCommand()) {
            return;
        }
        this.finishActorInput();
    }
    this.selectNextActor();
};

BattleManager.selectNextActor = function() {
    this.changeCurrentActor(true);
    if (!this._currentActor) {
        if (this.isTpb()) {
            this.changeCurrentActor(true);
        } else {
            this.startTurn();
        }
    }
};

BattleManager.selectPreviousCommand = function() {
    if (this._currentActor) {
        if (this._currentActor.selectPreviousCommand()) {
            return;
        }
        this.cancelActorInput();
    }
    this.selectPreviousActor();
};

BattleManager.selectPreviousActor = function() {
    if (this.isTpb()) {
        this.changeCurrentActor(true);
        if (!this._currentActor) {
            this._inputting = $gameParty.canInput();
        }
    } else {
        this.changeCurrentActor(false);
    }
};

BattleManager.changeCurrentActor = function(forward) {
    const members = $gameParty.battleMembers();
    let actor = this._currentActor;
    for (;;) {
        const currentIndex = members.indexOf(actor);
        actor = members[currentIndex + (forward ? 1 : -1)];
        if (!actor || actor.canInput()) {
            break;
        }
    }
    this._currentActor = actor ? actor : null;
    this.startActorInput();
};

BattleManager.startActorInput = function() {
    if (this._currentActor) {
        this._currentActor.setActionState("inputting");
        this._inputting = true;
    }
};

BattleManager.finishActorInput = function() {
    if (this._currentActor) {
        if (this.isTpb()) {
            this._currentActor.startTpbCasting();
        }
        this._currentActor.setActionState("waiting");
    }
};

BattleManager.cancelActorInput = function() {
    if (this._currentActor) {
        this._currentActor.setActionState("undecided");
    }
};

BattleManager.updateStart = function() {
    if (this.isTpb()) {
        this._phase = "turn";
    } else {
        this.startInput();
    }
};

BattleManager.startTurn = function() {
    this._phase = "turn";
    $gameTroop.increaseTurn();
    $gameParty.requestMotionRefresh();
    if (!this.isTpb()) {
        this.makeActionOrders();
        this._logWindow.startTurn();
        this._inputting = false;
    }
    ReactorEvents.emit("turnStart", { turn: $gameTroop.turnCount() });
};

BattleManager.updateTurn = function(timeActive) {
    $gameParty.requestMotionRefresh();
    if (this.isTpb() && timeActive) {
        this.updateTpb();
    }
    if (!this._subject) {
        this._subject = this.getNextSubject();
    }
    if (this._subject) {
        this.processTurn();
    } else if (!this.isTpb()) {
        this.endTurn();
    }
};

BattleManager.updateTpb = function() {
    $gameParty.updateTpb();
    $gameTroop.updateTpb();
    this.updateAllTpbBattlers();
    this.checkTpbTurnEnd();
};

BattleManager.updateAllTpbBattlers = function() {
    for (const battler of this.allBattleMembers()) {
        this.updateTpbBattler(battler);
    }
};

BattleManager.updateTpbBattler = function(battler) {
    if (battler.isTpbTurnEnd()) {
        battler.onTurnEnd();
        battler.startTpbTurn();
        this.displayBattlerStatus(battler, false);
    } else if (battler.isTpbReady()) {
        battler.startTpbAction();
        this._actionBattlers.push(battler);
    } else if (battler.isTpbTimeout()) {
        battler.onTpbTimeout();
        this.displayBattlerStatus(battler, true);
    }
};

BattleManager.checkTpbTurnEnd = function() {
    if ($gameTroop.isTpbTurnEnd()) {
        this.endTurn();
    }
};

BattleManager.processTurn = function() {
    const subject = this._subject;
    const action = subject.currentAction();
    if (action) {
        action.prepare();
        if (action.isValid()) {
            this.startAction();
        }
        subject.removeCurrentAction();
    } else {
        this.endAction();
        this._subject = null;
    }
};

BattleManager.endBattlerActions = function(battler) {
    battler.setActionState(this.isTpb() ? "undecided" : "done");
    battler.onAllActionsEnd();
    battler.clearTpbChargeTime();
    this.displayBattlerStatus(battler, true);
};

BattleManager.endTurn = function() {
    this._phase = "turnEnd";
    this._preemptive = false;
    this._surprise = false;
    ReactorEvents.emit("turnEnd", { turn: $gameTroop.turnCount() });
};

BattleManager.updateTurnEnd = function() {
    if (this.isTpb()) {
        this.startTurn();
    } else {
        this.endAllBattlersTurn();
        this._phase = "start";
    }
};

BattleManager.endAllBattlersTurn = function() {
    for (const battler of this.allBattleMembers()) {
        battler.onTurnEnd();
        this.displayBattlerStatus(battler, false);
    }
};

BattleManager.displayBattlerStatus = function(battler, current) {
    this._logWindow.displayAutoAffectedStatus(battler);
    if (current) {
        this._logWindow.displayCurrentState(battler);
    }
    this._logWindow.displayRegeneration(battler);
};

BattleManager.getNextSubject = function() {
    for (;;) {
        const battler = this._actionBattlers.shift();
        if (!battler) {
            return null;
        }
        if (battler.isBattleMember() && battler.isAlive()) {
            return battler;
        }
    }
};

BattleManager.allBattleMembers = function() {
    return $gameParty.battleMembers().concat($gameTroop.members());
};

BattleManager.makeActionOrders = function() {
    const battlers = [];
    if (!this._surprise) {
        battlers.push(...$gameParty.battleMembers());
    }
    if (!this._preemptive) {
        battlers.push(...$gameTroop.members());
    }
    for (const battler of battlers) {
        battler.makeSpeed();
    }
    battlers.sort((a, b) => b.speed() - a.speed());
    this._actionBattlers = battlers;
};

BattleManager.startAction = function() {
    const subject = this._subject;
    const action = subject.currentAction();
    const targets = action.takePlannedTargets() || action.makeTargets();
    this._phase = "action";
    this._action = action;
    this._targets = targets;
    if (typeof ReactorCommonEventHooks !== "undefined") {
        ReactorCommonEventHooks.run("preAction", { subject, action, targets: targets.slice() });
    }
    subject.cancelMotionRefresh();
    subject.useItem(action.item());
    this._action.applyGlobal();
    this._logWindow.startAction(subject, action, targets);
    ReactorEvents.emit("actionStart", { subject, action, targets: targets.slice() });
};

BattleManager.updateAction = function() {
    const target = this._targets.shift();
    if (target) {
        this.invokeAction(this._subject, target);
    } else {
        this.endAction();
    }
};

BattleManager.endAction = function() {
    if (typeof ReactorCommonEventHooks !== "undefined") {
        ReactorCommonEventHooks.run("postAction", { subject: this._subject, action: this._action });
    }
    ReactorEvents.emit("actionEnd", { subject: this._subject });
    if (typeof ReactorBattleFeed !== "undefined") ReactorBattleFeed.actionEndSent = true;
    this._logWindow.endAction(this._subject);
    this._phase = "turn";
    if (this._subject.numActions() === 0) {
        this.endBattlerActions(this._subject);
        this._subject = null;
    }
};

BattleManager.invokeAction = function(subject, target) {
    this._logWindow.push("pushBaseLine");
    if (Math.random() < this._action.itemCnt(target)) {
        this.invokeCounterAttack(subject, target);
    } else if (Math.random() < this._action.itemMrf(target)) {
        this.invokeMagicReflection(subject, target);
    } else {
        this.invokeNormalAction(subject, target);
    }
    subject.setLastTarget(target);
    this._logWindow.push("popBaseLine");
};

BattleManager.invokeNormalAction = function(subject, target) {
    const realTarget = this.applySubstitute(target);
    this._action.apply(realTarget);
    // Only this path names the item for the skill outcome lines. A counterattack
    // applies a Game_Action of its own and a reflection reverses subject and
    // target, so neither should print the original skill's Message 3 or 4 - and
    // both reach displayActionResults too. See displaySkillOutcome.
    this._logWindow.setOutcomeItem(this._action.item());
    this._logWindow.displayActionResults(subject, realTarget);
    this._logWindow.setOutcomeItem(null);
};

BattleManager.invokeCounterAttack = function(subject, target) {
    const action = new Game_Action(target);
    action.setAttack();
    action.apply(subject);
    this._logWindow.displayCounter(target);
    this._logWindow.displayActionResults(target, subject);
};

BattleManager.invokeMagicReflection = function(subject, target) {
    this._action._reflectionTarget = target;
    this._logWindow.displayReflection(target);
    this._action.apply(subject);
    this._logWindow.displayActionResults(target, subject);
};

BattleManager.applySubstitute = function(target) {
    if (this.checkSubstitute(target)) {
        const substitute = target.friendsUnit().substituteBattler(target);
        if (substitute && target !== substitute) {
            this._logWindow.displaySubstitute(substitute, target);
            return substitute;
        }
    }
    return target;
};

BattleManager.checkSubstitute = function(target) {
    return target.isDying() && !this._action.isCertainHit();
};

BattleManager.isActionForced = function() {
    return !!this._actionForcedBattler;
};

BattleManager.forceAction = function(battler) {
    if (battler.numActions() > 0) {
        this._actionForcedBattler = battler;
        this._actionBattlers.remove(battler);
    }
};

BattleManager.processForcedAction = function() {
    if (this._actionForcedBattler) {
        if (this._subject) {
            this.endBattlerActions(this._subject);
        }
        this._subject = this._actionForcedBattler;
        this._actionForcedBattler = null;
        this.startAction();
        this._subject.removeCurrentAction();
    }
};

BattleManager.abort = function() {
    this._phase = "aborting";
};

BattleManager.checkBattleEnd = function() {
    if (this._phase) {
        if ($gameParty.isEscaped()) {
            this.processPartyEscape();
            return true;
        } else if ($gameParty.isAllDead()) {
            this.processDefeat();
            return true;
        } else if ($gameTroop.isAllDead()) {
            this.processVictory();
            return true;
        }
    }
    return false;
};

BattleManager.checkAbort = function() {
    if (this.isAborting()) {
        this.processAbort();
        return true;
    }
    return false;
};

BattleManager.processVictory = function() {
    if (typeof ReactorCommonEventHooks !== "undefined") {
        ReactorCommonEventHooks.run("preVictory", {});
    }
    $gameParty.removeBattleStates();
    $gameParty.performVictory();
    this.playVictoryMe();
    this.replayBgmAndBgs();
    this.makeRewards();
    // A Victory interface in use gives the rewards (through gainRewards) and shows them itself.
    if (!this.showVictoryInterface()) {
        this.displayVictoryMessage();
        this.displayRewards();
        this.gainRewards();
    }
    this.endBattle(0);
};

/** Hands the rewards to the project's Victory interface; false where there is none in use (or a plugin words the rewards its own way). */
BattleManager.showVictoryInterface = function() {
    return typeof ReactorVictory !== "undefined" && !!ReactorVictory && ReactorVictory.classic(this);
};

BattleManager.processEscape = function() {
    $gameParty.performEscape();
    SoundManager.playEscape();
    const success = this._preemptive || Math.random() < this._escapeRatio;
    if (success) {
        this.onEscapeSuccess();
    } else {
        this.onEscapeFailure();
    }
    return success;
};

BattleManager.onEscapeSuccess = function() {
    this.displayEscapeSuccessMessage();
    this._escaped = true;
    this.processAbort();
};

BattleManager.onEscapeFailure = function() {
    $gameParty.onEscapeFailure();
    this.displayEscapeFailureMessage();
    this._escapeRatio += 0.1;
    if (!this.isTpb()) {
        this.startTurn();
    }
};

BattleManager.processPartyEscape = function() {
    this._escaped = true;
    this.processAbort();
};

BattleManager.processAbort = function() {
    $gameParty.removeBattleStates();
    this._logWindow.clear();
    this.replayBgmAndBgs();
    this.endBattle(1);
};

BattleManager.processDefeat = function() {
    if (typeof ReactorCommonEventHooks !== "undefined") {
        ReactorCommonEventHooks.run("preDefeat", {});
    }
    this.displayDefeatMessage();
    this.playDefeatMe();
    if (this._canLose) {
        this.replayBgmAndBgs();
    } else {
        AudioManager.stopBgm();
    }
    this.endBattle(2);
};

BattleManager.endBattle = function(result) {
    this._phase = "battleEnd";
    this.cancelActorInput();
    this._inputting = false;
    if (this._eventCallback) {
        this._eventCallback(result);
    }
    if (result === 0) {
        $gameSystem.onBattleWin();
    } else if (this._escaped) {
        $gameSystem.onBattleEscape();
    }
    $gameTemp.clearCommonEventReservation();
    if (typeof ReactorCommonEventHooks !== "undefined") {
        if (result === 0) {
            ReactorCommonEventHooks.reserve("postVictory");
        }
        ReactorCommonEventHooks.reserve("postBattle");
    }
    ReactorEvents.emit("battleEnd", { result, escaped: !!this._escaped });
};

BattleManager.updateBattleEnd = function() {
    if (this.isBattleTest()) {
        AudioManager.stopBgm();
        SceneManager.exit();
    } else if (!this._escaped && $gameParty.isAllDead()) {
        if (this._canLose) {
            $gameParty.reviveBattleMembers();
            SceneManager.pop();
        } else {
            SceneManager.goto(Scene_Gameover);
        }
    } else {
        SceneManager.pop();
    }
    this._phase = "";
};

BattleManager.makeRewards = function() {
    this._rewards = {
        gold: $gameTroop.goldTotal(),
        exp: $gameTroop.expTotal(),
        items: $gameTroop.makeDropItems()
    };
};

BattleManager.displayVictoryMessage = function() {
    $gameMessage.add(TextManager.victory.format($gameParty.name()));
};

BattleManager.displayDefeatMessage = function() {
    $gameMessage.add(TextManager.defeat.format($gameParty.name()));
};

BattleManager.displayEscapeSuccessMessage = function() {
    $gameMessage.add(TextManager.escapeStart.format($gameParty.name()));
};

BattleManager.displayEscapeFailureMessage = function() {
    $gameMessage.add(TextManager.escapeStart.format($gameParty.name()));
    $gameMessage.add("\\." + TextManager.escapeFailure);
};

BattleManager.displayRewards = function() {
    this.displayExp();
    this.displayGold();
    this.displayDropItems();
};

BattleManager.displayExp = function() {
    const exp = this._rewards.exp;
    if (exp > 0) {
        const text = TextManager.obtainExp.format(exp, TextManager.exp);
        $gameMessage.add("\\." + text);
    }
};

BattleManager.displayGold = function() {
    const gold = this._rewards.gold;
    if (gold > 0) {
        $gameMessage.add("\\." + TextManager.obtainGold.format(gold));
    }
};

BattleManager.displayDropItems = function() {
    const items = this._rewards.items;
    if (items.length > 0) {
        $gameMessage.newPage();
        for (const item of items) {
            $gameMessage.add(TextManager.obtainItem.format(item.name));
        }
    }
};

BattleManager.gainRewards = function() {
    this.gainExp();
    this.gainGold();
    this.gainDropItems();
};

BattleManager.gainExp = function() {
    const exp = this._rewards.exp;
    for (const actor of $gameParty.allMembers()) {
        actor.gainExp(exp);
    }
};

BattleManager.gainGold = function() {
    $gameParty.gainGold(this._rewards.gold);
};

BattleManager.gainDropItems = function() {
    const items = this._rewards.items;
    for (const item of items) {
        $gameParty.gainItem(item, 1);
    }
};

//-----------------------------------------------------------------------------
// PluginManager
//
// The static class that manages the plugins.

function PluginManager() {
    throw new Error("This is a static class");
}

PluginManager._scripts = [];
PluginManager._errorUrls = [];
PluginManager._parameters = {};
PluginManager._commands = {};

PluginManager.setup = function(plugins) {
    if (typeof Game_Map !== "undefined" && Game_Map.keepStockEventUpdates) Game_Map.keepStockEventUpdates();
    if (typeof ReactorDamageBreakdown !== "undefined") ReactorDamageBreakdown.note();
    for (const plugin of plugins) {
        const pluginName = Utils.extractFileName(plugin.name);
        // The built-in implementation replaces the former opt-in plugin. Keep
        // its tuning when upgrading, but never run both renderers.
        if (plugin.status && pluginName.toLowerCase() === "reactorhdroverlay" && globalThis.ReactorHdrOverlay?.native) {
            ReactorHdrOverlay.configure(plugin.parameters || {});
            continue;
        }
        if (plugin.status && !this._scripts.includes(pluginName)) {
            this.setParameters(pluginName, plugin.parameters);
            this.loadScript(plugin.name);
            this._scripts.push(pluginName);
        }
    }
};

PluginManager.parameters = function(name) {
    return this._parameters[name.toLowerCase()] || {};
};

PluginManager.setParameters = function(name, parameters) {
    this._parameters[name.toLowerCase()] = parameters;
};

PluginManager.loadScript = function(filename) {
    const url = this.makeUrl(filename);
    const script = document.createElement("script");
    script.type = "text/javascript";
    script.src = this.ownThree.scriptUrl(url) || url;
    script.async = false;
    script.defer = true;
    script.onerror = this.onError.bind(this);
    script._url = url;
    // Run before the next plugin does: the map painting methods this one changed are its own (Tilemap.ChunkPaint.note).
    script.addEventListener("load", () => {
        const paint = typeof Tilemap !== "undefined" && Tilemap.ChunkPaint;
        if (paint && paint.note) paint.note(paint.scriptName(url));
        if (typeof ReactorDamageBreakdown !== "undefined") ReactorDamageBreakdown.note(Utils.extractFileName(filename));
    });
    document.body.appendChild(script);
};

/**
 * A plugin that brings its own three.js, and the engine's, side by side.
 *
 * An MZ plugin may load a three.js of its own into the global THREE: Sang Hendrix's 3D Light and Shadow loads
 * r149 from js/libs/three.min.js. The engine's 3D needs its own r187, and where the plugin's copy came first the
 * engine took it for its own and drew with it: a placed model threw "initRenderTarget is not a function" every
 * frame and the map stayed black (Opti_Prime on itch.io, 2026-12-09). Neither runs on the other's release, so
 * each has its own: the global THREE is only ever the engine's, and a plugin that loads a three.js runs inside a
 * scope where THREE, and window.THREE, are the copy it loaded (the engine's until it has loaded one).
 *
 * Such a plugin is found by its source: it names THREE and a three.js file. It is then run from a copy of its
 * source wrapped in `with`, which keeps it in its place in the plugin order; `let`, `const` and `class` at its
 * top level are its own, and `document.currentScript.src` is the copy's address. Every other plugin is loaded
 * as before, and a project without such a plugin keeps the plain global THREE.
 */
PluginManager.ownThree = {
    LOADS_THREE: /three(?:\.min|\.module)?\.js|three\.min\.|three@\d/i,
    USES_THREE: /\bTHREE\b/,
    engine: undefined,
    plugin: undefined,
    installed: false,
    _scope: null,

    /** The address to load the plugin at `url` from: a wrapped copy, or null to load it as it is. */
    scriptUrl(url) {
        if (typeof XMLHttpRequest === "undefined" || typeof Blob === "undefined" || typeof URL === "undefined") return null;
        const source = this.sourceNaming(url, "THREE");
        if (!source || !this.USES_THREE.test(source) || !this.LOADS_THREE.test(source)) return null;
        this.install();
        const named = new URL(url, document.baseURI).href;
        const text = "with (PluginManager.ownThree.scope()) {\n" + source + "\n}\n//# sourceURL=" + named + "\n";
        return URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
    },

    /** False asks the browser for every plugin's source, as on the web. */
    READ_FROM_DISK: true,

    /**
     * The source of the plugin at `url`, or null where it does not hold `word`.
     *
     * On the desktop the file is read through Node and searched as bytes: a blocking request for each plugin, only
     * to find that it names no THREE, held up the start of a game with many plugins.
     */
    sourceNaming(url, word) {
        if (this.READ_FROM_DISK && typeof Utils !== "undefined" && Utils.isNwjs && Utils.isNwjs()) {
            try {
                const path = require("path");
                const file = path.join(path.dirname(process.mainModule.filename), decodeURIComponent(url));
                const bytes = require("fs").readFileSync(file);
                return bytes.includes(word) ? bytes.toString("utf8") : null;
            } catch (error) {
                // Not a plain file there: asked for as on the web.
            }
        }
        return this.readSource(url);
    },

    readSource(url) {
        try {
            const xhr = new XMLHttpRequest();
            xhr.open("GET", url, false);
            xhr.overrideMimeType("text/plain");
            xhr.send();
            return xhr.status === 200 || (xhr.status === 0 && xhr.responseText) ? xhr.responseText : null;
        } catch (error) {
            return null;
        }
    },

    /** The global THREE from here on: the engine's copy, whatever else a script writes there. */
    install() {
        if (this.installed) return;
        this.installed = true;
        const held = globalThis.THREE;
        if (held) {
            const engine = typeof Reactor3D !== "undefined" && String(held.REVISION) === Reactor3D.THREE_REVISION;
            if (engine) this.engine = held;
            else this.plugin = held;
        }
        Object.defineProperty(globalThis, "THREE", {
            configurable: true,
            enumerable: false,
            get: () => this.engine,
            set: value => {
                // The engine's three.js is loaded by a script Reactor3D.ensureLoaded marks; anything else is a plugin's.
                const script = typeof document !== "undefined" ? document.currentScript : null;
                if (script && script._rrThree) this.engine = value;
                else this.plugin = value;
            }
        });
    },

    /** The THREE a plugin sees: the copy it loaded, or the engine's while it has none. */
    forPlugins() {
        return this.plugin || this.engine;
    },

    /** What a wrapped plugin's own names resolve through first: THREE, and window by the names it is known by. */
    scope() {
        if (this._scope) return this._scope;
        const own = this, bound = new WeakMap();
        const view = new Proxy(window, {
            get(target, key) {
                if (key === "THREE") return own.forPlugins();
                const value = Reflect.get(target, key);
                // A built-in such as window.open or addEventListener needs the window as `this`, not this view.
                if (typeof value !== "function" || value.prototype) return value;
                if (!bound.has(value)) bound.set(value, value.bind(target));
                return bound.get(value);
            },
            set(target, key, value) {
                if (key === "THREE") own.plugin = value;
                else Reflect.set(target, key, value);
                return true;
            },
            has(target, key) {
                return key === "THREE" || Reflect.has(target, key);
            }
        });
        const scope = Object.create(null);
        Object.defineProperty(scope, "THREE", { get: () => own.forPlugins(), set: value => { own.plugin = value; } });
        for (const name of ["window", "self", "globalThis"]) Object.defineProperty(scope, name, { value: view });
        this._scope = scope;
        return scope;
    }
};

PluginManager.onError = function(e) {
    this._errorUrls.push(e.target._url);
};

PluginManager.makeUrl = function(filename) {
    return "js/plugins/" + Utils.encodeURI(filename) + ".js";
};

PluginManager.checkErrors = function() {
    const url = this._errorUrls.shift();
    if (url) {
        this.throwLoadError(url);
    }
};

PluginManager.throwLoadError = function(url) {
    throw new Error("Failed to load: " + url);
};

PluginManager.registerCommand = function(pluginName, commandName, func) {
    const key = pluginName + ":" + commandName;
    this._commands[key] = func;
};

PluginManager.callCommand = function(self, pluginName, commandName, args) {
    const key = pluginName + ":" + commandName;
    const func = this._commands[key];
    if (typeof func === "function") {
        func.bind(self)(args);
    }
};

//-----------------------------------------------------------------------------
