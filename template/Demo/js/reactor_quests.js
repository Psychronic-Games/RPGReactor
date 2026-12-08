//=============================================================================
// reactor_quests.js - RPG Reactor quests
//
// A quest is a record in data/ReactorQuests.json, authored in Database >
// Quests (its own file and global: plugins own data/Quests.json and
// $dataReactorQuests - YEP_QuestJournal, GS_QuestSystem - and must keep them): a
// name, a category, who gives it and where, a description, objectives and
// rewards (each can start hidden, and each can give gold, an item, EXP or
// a common event), and the rule that makes it appear - an event command, a
// switch, a variable, or the start of the game. The player's progress lives
// on $gameSystem, so it saves with the game. The tracked quest shows on the
// map in Window_QuestTracker.
//
//   $gameSystem.quests()            the progress record (Game_Quests)
//     .discover(id) .complete(id) .fail(id) .reset(id) .status(id)
//     .setObjective(id, index, "show" | "hide" | "complete" | "fail" | "reset")
//     .setReward(id, index, visible) .giveRewards(id, index)
//     .setTracked(id) .tracked()
//     .known() .completed() .failed()
//   ReactorQuests.find(idOrKey)     the data record by id or key
//   Scene_Quest                     the quest log; "Quests" in the main menu
//
// Plugin commands (plugin "RPGReactor"): QuestSet, QuestObjective,
// QuestReward, OpenQuestLog - the event editor offers them under
// Reactor > Game Flow. A stock MZ runtime ignores all of it.
//=============================================================================

(function() {
    "use strict";

    /** RPG Reactor's stock words in the game's language (reactor_text.js); as written where that file is not loaded. */
    const stockWord = text => (typeof ReactorText !== "undefined" && ReactorText && typeof ReactorText.word === "function" ? ReactorText.word(text) : text);

    const ReactorQuests = {};
    window.ReactorQuests = ReactorQuests;
    ReactorQuests.DATA_URL = "data/ReactorQuests.json";
    ReactorQuests.STATUS = { HIDDEN: "hidden", KNOWN: "known", COMPLETED: "completed", FAILED: "failed" };
    ReactorQuests.OBJECTIVE = { HIDDEN: "hidden", OPEN: "open", DONE: "done", FAILED: "failed" };

    //-------------------------------------------------------------------------
    // Data

    /** Loads the quests file once; missing or malformed means none. */
    ReactorQuests.load = function() {
        if (this._state) return;
        this._state = "loading";
        const finish = parsed => {
            window.$dataReactorQuests = Array.isArray(parsed) ? parsed : [];
            this._state = "done";
        };
        try {
            if (typeof Utils !== "undefined" && Utils.isNwjs()) {
                const fs = require("fs");
                const path = require("path");
                const full = path.join(path.dirname(process.mainModule.filename), this.DATA_URL);
                if (!fs.existsSync(full)) return finish(null);
                return finish(JSON.parse(fs.readFileSync(full, "utf8")));
            }
        } catch (error) {
            console.warn("ReactorQuests: could not read " + this.DATA_URL, error);
            return finish(null);
        }
        try {
            const xhr = new XMLHttpRequest();
            xhr.open("GET", this.DATA_URL);
            xhr.overrideMimeType("application/json");
            xhr.onload = () => {
                let parsed = null;
                if (xhr.status < 400) {
                    try { parsed = JSON.parse(xhr.responseText); } catch (error) { parsed = null; }
                }
                finish(parsed);
            };
            xhr.onerror = () => finish(null);
            xhr.send();
        } catch (error) {
            finish(null);
        }
    };

    ReactorQuests.isReady = function() {
        this.load();
        return this._state === "done";
    };

    /** Every authored quest, in id order. */
    /** Whether the game uses Reactor's quests (Database > Reactor Features; a quest plugin may do the job instead). */
    ReactorQuests.featureOn = function() {
        return typeof ReactorFeatures === "undefined" || ReactorFeatures.on("quests");
    };

    ReactorQuests.quests = function() {
        if (!ReactorQuests.featureOn()) return [];
        return (window.$dataReactorQuests || []).filter(quest => quest && quest.id > 0);
    };

    /** A quest by numeric id or by its key. */
    ReactorQuests.find = function(idOrKey) {
        if (!ReactorQuests.featureOn()) return null;
        const list = window.$dataReactorQuests || [];
        const id = Number(idOrKey);
        if (id > 0 && list[id]) return list[id];
        const key = String(idOrKey == null ? "" : idOrKey).trim();
        if (!key) return null;
        return list.find(quest => quest && quest.key === key) || null;
    };

    /** The project's quest log settings from System.json, with defaults. */
    ReactorQuests.settings = function() {
        const stored = (typeof $dataSystem !== "undefined" && $dataSystem && $dataSystem.reactorQuests) || {};
        return {
            menuCommand: stored.menuCommand !== false,
            commandName: stockWord(stored.commandName || "Quests"),
            allLabel: stockWord(stored.allLabel || "All"),
            tracker: this.trackerSettings(stored.tracker)
        };
    };

    ReactorQuests.TRACKER_POSITIONS = ["topRight", "topLeft", "bottomRight", "bottomLeft"];

    /** The on-map tracker's settings (System.json reactorQuests.tracker), with defaults. */
    ReactorQuests.trackerSettings = function(raw) {
        // The tracker asks every frame; the stored object does not change in a running game.
        // A project that never set one has none stored; that is cached too.
        if (this._tracker && raw === this._trackerRaw) return this._tracker;
        this._trackerRaw = raw;
        this._tracker = this.normalizeTracker(raw);
        return this._tracker;
    };

    ReactorQuests.normalizeTracker = function(raw) {
        const stored = raw && typeof raw === "object" ? raw : {};
        const width = Math.round(Number(stored.width));
        const lines = Math.round(Number(stored.maxObjectives));
        return {
            enabled: stored.enabled !== false,
            autoTrack: stored.autoTrack !== false,
            position: this.TRACKER_POSITIONS.includes(stored.position) ? stored.position : "topRight",
            width: width >= 160 ? Math.min(width, 1280) : 330,
            maxObjectives: lines >= 1 ? Math.min(lines, 12) : 4,
            background: ["dim", "window", "none"].includes(stored.background) ? stored.background : "dim",
            hideSwitchId: Math.max(0, Math.floor(Number(stored.hideSwitchId)) || 0)
        };
    };

    /**
     * Whether the main menu offers Reactor's quest log: it is the game's log,
     * the command is on, and there is something to show.
     */
    ReactorQuests.menuEnabled = function() {
        return this.logMode() === "reactor" && this.settings().menuCommand && this.quests().length > 0;
    };

    //-------------------------------------------------------------------------
    // Which quest log the game uses
    //
    // Database > Quests chooses between Reactor's own log and VisuStella's
    // Quest System (System.json reactorQuests.log). With VisuStella's, the
    // editor writes these quests into that plugin's parameters, and every
    // change of progress made here - by event command, by a rule, by script -
    // is passed on to it by key, so the log the player opens moves with the
    // events that were authored against Reactor's quests.

    /** The game's log: "visustella" only when it was chosen and the plugin is running. */
    ReactorQuests.logMode = function() {
        const stored = (typeof $dataSystem !== "undefined" && $dataSystem && $dataSystem.reactorQuests) || {};
        return stored.log === "visustella" && this.visustellaRunning() ? "visustella" : "reactor";
    };

    ReactorQuests.visustellaRunning = function() {
        return !!(window.Imported && window.Imported.VisuMZ_2_QuestSystem)
            && typeof Game_System.prototype.setQuestStatus === "function";
    };

    /** A quest's key in VisuStella's list: its own, or one made from its id (the editor writes the same). */
    ReactorQuests.keyOf = function(quest) {
        const key = String((quest && quest.key) || "").trim();
        return key || "ReactorQuest" + (quest ? quest.id : 0);
    };

    /** Run apply(key, $gameSystem) against VisuStella's log when it is the game's. */
    ReactorQuests.mirror = function(quest, apply) {
        if (!quest || this.logMode() !== "visustella" || typeof $gameSystem === "undefined" || !$gameSystem) return;
        apply(this.keyOf(quest), $gameSystem);
        const scene = typeof SceneManager !== "undefined" ? SceneManager._scene : null;
        if (scene && typeof scene.refreshQuestTrackerWindow === "function") scene.refreshQuestTrackerWindow();
    };

    /** Reactor's objective states as the ones VisuStella's setQuestObjectives takes. */
    ReactorQuests.OBJECTIVE_TO_VISUSTELLA = { open: "show", hidden: "remove", done: "complete", failed: "fail" };

    /** The category names in the order they first appear among the given quests. */
    ReactorQuests.categoriesOf = function(quests) {
        const seen = [];
        for (const quest of quests) {
            const name = String(quest.category || "").trim();
            if (!seen.includes(name)) seen.push(name);
        }
        return seen;
    };

    //-------------------------------------------------------------------------
    // What a reward gives

    ReactorQuests.REWARD_KINDS = ["none", "gold", "item", "weapon", "armor", "exp", "commonEvent"];

    /** The database record an item, weapon or armor reward names. */
    ReactorQuests.rewardItem = function(reward) {
        const table = { item: "$dataItems", weapon: "$dataWeapons", armor: "$dataArmors" }[reward && reward.give];
        const list = table ? window[table] : null;
        return list ? list[Number(reward.giveId)] || null : null;
    };

    /** Whether a reward gives something when it is given, not only text. */
    ReactorQuests.rewardGives = function(reward) {
        if (!reward) return false;
        const amount = Number(reward.amount);
        switch (reward.give) {
            case "gold": case "exp": return amount > 0;
            case "item": case "weapon": case "armor": return !!this.rewardItem(reward) && amount !== 0;
            case "commonEvent": return Number(reward.giveId) > 0;
            default: return false;
        }
    };

    ReactorQuests.rewardAmount = function(reward) {
        const amount = Math.floor(Number(reward && reward.amount));
        return Number.isFinite(amount) && amount !== 0 ? amount : 1;
    };

    ReactorQuests.applyReward = function(reward) {
        const amount = this.rewardAmount(reward);
        switch (reward.give) {
            case "gold":
                $gameParty.gainGold(amount);
                break;
            case "item": case "weapon": case "armor":
                $gameParty.gainItem(this.rewardItem(reward), amount);
                break;
            case "exp":
                for (const actor of $gameParty.members()) actor.changeExp(actor.currentExp() + amount, false);
                break;
            case "commonEvent":
                $gameTemp.reserveCommonEvent(Number(reward.giveId));
                break;
        }
    };

    /** A reward's line in the log: its own text, or what it gives when it has none. */
    ReactorQuests.rewardText = function(reward) {
        const own = String((reward && reward.text) || "");
        if (own.trim() || !reward) return own;
        const amount = this.rewardAmount(reward);
        const system = typeof $dataSystem !== "undefined" && $dataSystem ? $dataSystem : {};
        switch (reward.give) {
            case "gold": return amount + " " + (system.currencyUnit || "G");
            case "exp": return amount + " " + ((system.terms && system.terms.basic && system.terms.basic[8]) || "EXP");
            case "item": case "weapon": case "armor": {
                const item = this.rewardItem(reward);
                if (!item) return "";
                return (item.iconIndex > 0 ? "\\I[" + item.iconIndex + "]" : "") + item.name + (amount !== 1 ? " \u00d7" + amount : "");
            }
            case "commonEvent": {
                const events = typeof $dataCommonEvents !== "undefined" && $dataCommonEvents ? $dataCommonEvents : [];
                const event = events[Number(reward.giveId)];
                return event && event.name ? String(event.name) : "";
            }
            default: return "";
        }
    };

    //-------------------------------------------------------------------------
    // Game_Quests - the player's progress, kept on $gameSystem

    function Game_Quests() {
        this.initialize(...arguments);
    }
    window.Game_Quests = Game_Quests;
    ReactorQuests.Game_Quests = Game_Quests;

    Game_Quests.prototype.initialize = function() {
        this._status = {};
        this._objectives = {};
        this._rewards = {};
        this._given = {};
        this._order = [];
        this._tracked = 0;
        this._started = false;
        this._revision = 0;
    };

    /** Counts every change the player could see, so the tracker redraws only when one happens. */
    Game_Quests.prototype.touch = function() {
        this._revision = (this._revision || 0) + 1;
    };

    Game_Quests.prototype.revision = function() {
        return this._revision || 0;
    };

    Game_Quests.prototype.status = function(id) {
        return this._status[id] || ReactorQuests.STATUS.HIDDEN;
    };

    Game_Quests.prototype.isKnown = function(id) {
        return this.status(id) !== ReactorQuests.STATUS.HIDDEN;
    };

    Game_Quests.prototype.isActive = function(id) {
        return this.status(id) === ReactorQuests.STATUS.KNOWN;
    };

    Game_Quests.prototype.isCompleted = function(id) {
        return this.status(id) === ReactorQuests.STATUS.COMPLETED;
    };

    Game_Quests.prototype.isFailed = function(id) {
        return this.status(id) === ReactorQuests.STATUS.FAILED;
    };

    /** The quest appears in the log, its objectives and rewards at their authored visibility. */
    Game_Quests.prototype.discover = function(id) {
        const quest = ReactorQuests.find(id);
        if (!quest) return false;
        id = quest.id;
        if (this.isKnown(id)) return false;
        this._status[id] = ReactorQuests.STATUS.KNOWN;
        this.touch();
        if (!this._order.includes(id)) this._order.push(id);
        if (!this._objectives[id]) {
            this._objectives[id] = (quest.objectives || []).map(objective =>
                objective && objective.hidden ? ReactorQuests.OBJECTIVE.HIDDEN : ReactorQuests.OBJECTIVE.OPEN);
        }
        if (!this._rewards[id]) {
            this._rewards[id] = (quest.rewards || []).map(reward => !(reward && reward.hidden));
        }
        ReactorQuests.mirror(quest, (key, system) => system.setQuestStatus(key, "known"));
        if (!this.tracked()) this._autoTrack(id);
        return true;
    };

    /** With auto-track on, the tracker follows a new quest when it follows none. */
    Game_Quests.prototype._autoTrack = function(id) {
        if (ReactorQuests.logMode() !== "reactor" || !ReactorQuests.settings().tracker.autoTrack) return;
        const next = id || (this.active()[0] || {}).id || 0;
        if (next && this.isActive(next)) {
            this._tracked = next;
            this.touch();
        }
    };

    Game_Quests.prototype.complete = function(id) {
        const quest = ReactorQuests.find(id);
        if (!quest) return false;
        this.discover(quest.id);
        if (this.isCompleted(quest.id)) return false;
        this._status[quest.id] = ReactorQuests.STATUS.COMPLETED;
        this.touch();
        if (this._tracked === quest.id) {
            this._tracked = 0;
            this._autoTrack(0);
        }
        ReactorQuests.mirror(quest, (key, system) => system.setQuestStatus(key, "completed"));
        if (quest.rewardOnComplete !== false) this.giveRewards(quest.id, "all");
        return true;
    };

    Game_Quests.prototype.fail = function(id) {
        const quest = ReactorQuests.find(id);
        if (!quest) return false;
        this.discover(quest.id);
        this._status[quest.id] = ReactorQuests.STATUS.FAILED;
        this.touch();
        if (this._tracked === quest.id) {
            this._tracked = 0;
            this._autoTrack(0);
        }
        ReactorQuests.mirror(quest, (key, system) => system.setQuestStatus(key, "failed"));
        return true;
    };

    /** Back to never heard of: the log forgets it and its objectives start over. */
    Game_Quests.prototype.reset = function(id) {
        const quest = ReactorQuests.find(id);
        if (!quest) return false;
        this.touch();
        delete this._status[quest.id];
        delete this._objectives[quest.id];
        delete this._rewards[quest.id];
        delete this.givenRecord()[quest.id];
        this._order = this._order.filter(other => other !== quest.id);
        if (this._tracked === quest.id) this._tracked = 0;
        ReactorQuests.mirror(quest, (key, system) => {
            system.setQuestStatus(key, "remove");
            // Its objectives and rewards start over too: the plugin keeps them by upper-case key.
            const data = system.questData();
            const upper = key.toUpperCase();
            for (const field of ["objectives", "objectivesCompleted", "objectivesFailed", "rewards", "rewardsClaimed", "rewardsDenied"]) {
                if (data[field]) delete data[field][upper];
            }
        });
        return true;
    };

    /** Objective states for a quest, one per authored objective. */
    Game_Quests.prototype.objectiveStates = function(id) {
        const quest = ReactorQuests.find(id);
        if (!quest) return [];
        const states = this._objectives[quest.id] || [];
        return (quest.objectives || []).map((objective, index) =>
            states[index] || (objective && objective.hidden ? ReactorQuests.OBJECTIVE.HIDDEN : ReactorQuests.OBJECTIVE.OPEN));
    };

    /**
     * Change one objective (0-based index) or every objective ("all"):
     * "show", "hide", "complete", "fail" or "reset" (open again). Discovers
     * the quest first if it has to, and completes a quest whose rule is
     * "every shown objective complete" when that becomes true.
     */
    Game_Quests.prototype.setObjective = function(id, index, state) {
        const quest = ReactorQuests.find(id);
        if (!quest) return false;
        // An objective the quest does not have changes nothing, and does not bring a hidden quest into the log.
        if (index !== "all" && !(Number.isInteger(index) && index >= 0 && index < (quest.objectives || []).length)) return false;
        this.discover(quest.id);
        const states = this.objectiveStates(quest.id);
        const apply = (value, at) => {
            switch (state) {
                case "show": return value === ReactorQuests.OBJECTIVE.HIDDEN ? ReactorQuests.OBJECTIVE.OPEN : value;
                case "hide": return ReactorQuests.OBJECTIVE.HIDDEN;
                case "complete": return ReactorQuests.OBJECTIVE.DONE;
                case "fail": return ReactorQuests.OBJECTIVE.FAILED;
                case "reset": return ReactorQuests.OBJECTIVE.OPEN;
                default: return value;
            }
        };
        let changed;
        if (index === "all") {
            this._objectives[quest.id] = states.map(apply);
            changed = states.map((value, at) => at);
        } else {
            const at = Number(index);
            if (!(at >= 0 && at < states.length)) return false;
            states[at] = apply(states[at], at);
            this._objectives[quest.id] = states;
            changed = [at];
        }
        this.touch();
        this._mirrorObjectives(quest, changed);
        this._checkCompletion(quest);
        return true;
    };

    /** Pass some objectives' current states (0-based indices) on to VisuStella's log. */
    Game_Quests.prototype._mirrorObjectives = function(quest, indices) {
        const states = this.objectiveStates(quest.id);
        ReactorQuests.mirror(quest, (key, system) => {
            const groups = {};
            for (const at of indices) {
                const target = ReactorQuests.OBJECTIVE_TO_VISUSTELLA[states[at]];
                if (target) (groups[target] = groups[target] || []).push(at + 1);
            }
            for (const target of Object.keys(groups)) system.setQuestObjectives(key, groups[target], target);
        });
    };

    /** Whether every objective the player can see is complete (and there is at least one). */
    Game_Quests.prototype.allShownObjectivesDone = function(id) {
        const shown = this.objectiveStates(id).filter(state => state !== ReactorQuests.OBJECTIVE.HIDDEN);
        return shown.length > 0 && shown.every(state => state === ReactorQuests.OBJECTIVE.DONE);
    };

    Game_Quests.prototype._checkCompletion = function(quest) {
        if (!this.isActive(quest.id)) return;
        const rule = quest.completion && quest.completion.type;
        if (rule === "objectives" && this.allShownObjectivesDone(quest.id)) this.complete(quest.id);
    };

    /** Reward visibility for a quest, one flag per authored reward. */
    Game_Quests.prototype.rewardsShown = function(id) {
        const quest = ReactorQuests.find(id);
        if (!quest) return [];
        const shown = this._rewards[quest.id] || [];
        return (quest.rewards || []).map((reward, index) =>
            shown[index] !== undefined ? !!shown[index] : !(reward && reward.hidden));
    };

    Game_Quests.prototype.setReward = function(id, index, visible) {
        const quest = ReactorQuests.find(id);
        if (!quest) return false;
        // A reward the quest does not have changes nothing, and does not bring a hidden quest into the log.
        if (index !== "all" && !(Number.isInteger(Number(index)) && Number(index) >= 0 && Number(index) < (quest.rewards || []).length)) return false;
        this.discover(quest.id);
        const shown = this.rewardsShown(quest.id);
        let ids;
        if (index === "all") {
            this._rewards[quest.id] = shown.map(() => !!visible);
            ids = shown.map((value, at) => at + 1);
        } else {
            const at = Number(index);
            if (!(at >= 0 && at < shown.length)) return false;
            shown[at] = !!visible;
            this._rewards[quest.id] = shown;
            ids = [at + 1];
        }
        this.touch();
        ReactorQuests.mirror(quest, (key, system) => system.setQuestRewards(key, ids, visible ? "show" : "remove"));
        return true;
    };

    /** Which rewards were given, per quest; a save from before rewards gave anything has none. */
    Game_Quests.prototype.givenRecord = function() {
        if (!this._given || typeof this._given !== "object") this._given = {};
        return this._given;
    };

    Game_Quests.prototype.isRewardGiven = function(id, index) {
        const quest = ReactorQuests.find(id);
        return !!(quest && (this.givenRecord()[quest.id] || [])[index]);
    };

    /**
     * Give one reward (0-based index) or every reward ("all") that gives
     * something and has not been given: gold, an item, a weapon, an armor,
     * EXP to the party, or a common event. A reward is given once; a reset
     * quest can give it again. Giving shows the reward in the log.
     */
    Game_Quests.prototype.giveRewards = function(id, index) {
        const quest = ReactorQuests.find(id);
        if (!quest) return 0;
        const rewards = quest.rewards || [];
        const indices = index === "all" ? rewards.map((reward, at) => at) : [Number(index)];
        const given = this.givenRecord()[quest.id] || [];
        let count = 0;
        for (const at of indices) {
            const reward = rewards[at];
            if (!reward || given[at] || !ReactorQuests.rewardGives(reward)) continue;
            given[at] = true;
            this.givenRecord()[quest.id] = given;
            if (!this.rewardsShown(quest.id)[at]) this.setReward(quest.id, at, true);
            ReactorQuests.applyReward(reward);
            count++;
        }
        return count;
    };

    Game_Quests.prototype.setTracked = function(id) {
        const quest = id ? ReactorQuests.find(id) : null;
        this._tracked = quest && this.isActive(quest.id) ? quest.id : 0;
        this.touch();
        if (ReactorQuests.logMode() === "visustella" && typeof $gameSystem !== "undefined" && $gameSystem) {
            $gameSystem.setTrackedQuest(this._tracked ? ReactorQuests.keyOf(quest) : "");
        }
    };

    Game_Quests.prototype.tracked = function() {
        return this._tracked && this.isActive(this._tracked) ? this._tracked : 0;
    };

    /** Known quests as data records, in the order they were discovered. */
    Game_Quests.prototype.known = function() {
        return this._order.map(id => ReactorQuests.find(id)).filter(quest => quest && this.isKnown(quest.id));
    };

    Game_Quests.prototype.active = function() {
        return this.known().filter(quest => this.isActive(quest.id));
    };

    Game_Quests.prototype.completed = function() {
        return this.known().filter(quest => this.isCompleted(quest.id));
    };

    Game_Quests.prototype.failed = function() {
        return this.known().filter(quest => this.isFailed(quest.id));
    };

    /**
     * The rules that run on their own, once a frame on the map: a quest
     * that appears at the start of the game, when a switch is on or a
     * variable reaches a value; an objective that completes with a switch;
     * a quest that completes with a switch. Switches read through
     * $gameSwitches, so anything that sets one - an event, a plugin, a
     * script - moves the quest along without knowing it exists.
     */
    Game_Quests.prototype.update = function() {
        if (typeof $gameSwitches === "undefined" || !$gameSwitches) return;
        const quests = ReactorQuests.quests();
        if (!quests.length) return;
        this._started = true;
        for (const quest of quests) {
            const id = quest.id;
            // A quest that appears at the start does so once in a game, whenever it came into the Database: one
            // added after a save was made still appears in that save, and one taken back by Reset Quest stays
            // forgotten (it came back a frame later, and its rewards could be given twice).
            const begun = this._begun || (this._begun = {});
            if (!this.isKnown(id)) {
                const rule = quest.activation || {};
                let appear = false;
                switch (rule.type) {
                    case "start": appear = !begun[id]; begun[id] = true; break;
                    case "switch": appear = rule.switchId > 0 && $gameSwitches.value(rule.switchId); break;
                    case "variable": appear = rule.variableId > 0 && ReactorQuests.compare($gameVariables.value(rule.variableId), rule.operator, rule.value); break;
                    default: appear = false;
                }
                if (appear) this.discover(id);
                continue;
            }
            // A save from before this record was kept: what it already knows has begun.
            if (!begun[id] && quest.activation && quest.activation.type === "start") begun[id] = true;
            if (!this.isActive(id)) continue;
            const states = this.objectiveStates(id);
            let changed = false;
            (quest.objectives || []).forEach((objective, index) => {
                if (!objective || !(objective.switchId > 0)) return;
                if (states[index] === ReactorQuests.OBJECTIVE.OPEN && $gameSwitches.value(objective.switchId)) {
                    states[index] = ReactorQuests.OBJECTIVE.DONE;
                    changed = true;
                }
            });
            if (changed) {
                this._objectives[id] = states;
                this.touch();
                this._mirrorObjectives(quest, states.map((value, at) => at));
            }
            const done = quest.completion || {};
            if (done.type === "switch" && done.switchId > 0 && $gameSwitches.value(done.switchId)) {
                this.complete(id);
            } else if (changed || done.type === "objectives") {
                this._checkCompletion(quest);
            }
        }
    };

    ReactorQuests.compare = function(actual, operator, wanted) {
        const a = Number(actual) || 0;
        const b = Number(wanted) || 0;
        switch (operator) {
            case "==": return a === b;
            case "<=": return a <= b;
            case "<": return a < b;
            case ">": return a > b;
            case "!=": return a !== b;
            default: return a >= b;
        }
    };

    //-------------------------------------------------------------------------
    // Game_System carries the record so it saves with everything else.

    Game_System.prototype.quests = function() {
        if (!(this._reactorQuests instanceof Game_Quests)) {
            const previous = this._reactorQuests;
            this._reactorQuests = new Game_Quests();
            // A save written by a build that stored a plain object.
            if (previous && typeof previous === "object") Object.assign(this._reactorQuests, previous);
        }
        return this._reactorQuests;
    };

    const _Game_Map_update = Game_Map.prototype.update;
    Game_Map.prototype.update = function(sceneActive) {
        _Game_Map_update.apply(this, arguments);
        if (sceneActive && typeof $gameSystem !== "undefined" && $gameSystem && ReactorQuests.quests().length) {
            $gameSystem.quests().update();
        }
    };

    //-------------------------------------------------------------------------
    // Plugin commands

    const questIdOf = args => {
        const raw = args && (args.questId !== undefined ? args.questId : args.quest);
        const quest = ReactorQuests.find(raw);
        return quest ? quest.id : 0;
    };
    const indexOf = raw => {
        const text = String(raw == null ? "" : raw).trim().toLowerCase();
        if (!text || text === "all") return "all";
        // (Only the word, or nothing, means all: "0", a negative or a typo is no objective, not every one of them.)
        const n = Number(text);
        return Number.isInteger(n) && n >= 1 ? n - 1 : -1;
    };

    PluginManager.registerCommand("RPGReactor", "QuestSet", function(args) {
        const id = questIdOf(args);
        if (!id) return;
        const record = $gameSystem.quests();
        switch (String(args.action || "discover")) {
            case "discover": record.discover(id); break;
            case "complete": record.complete(id); break;
            case "fail": record.fail(id); break;
            case "reset": record.reset(id); break;
            case "track": record.discover(id); record.setTracked(id); break;
            case "untrack": if (record.tracked() === id) record.setTracked(0); break;
        }
    });

    PluginManager.registerCommand("RPGReactor", "QuestObjective", function(args) {
        const id = questIdOf(args);
        if (!id) return;
        $gameSystem.quests().setObjective(id, indexOf(args.objective), String(args.state || "complete"));
    });

    PluginManager.registerCommand("RPGReactor", "QuestReward", function(args) {
        const id = questIdOf(args);
        if (!id) return;
        const state = String(args.state || "show");
        if (state === "give") $gameSystem.quests().giveRewards(id, indexOf(args.reward));
        else $gameSystem.quests().setReward(id, indexOf(args.reward), state !== "hide");
    });

    /**
     * The quest log's scene for a caller outside this file (a User Interface button's Open scene),
     * by the Open Quest Log command's rules: VisuStella's log when it is the game's, Reactor's own
     * while its quests are on, else none.
     */
    ReactorQuests.logScene = function() {
        if (this.logMode() === "visustella") return window.Scene_Quest;
        return this.featureOn() ? Scene_Quest : null;
    };

    PluginManager.registerCommand("RPGReactor", "OpenQuestLog", function(args) {
        // Not from a troop page: leaving a battle's scene and coming back starts the battle over.
        if (typeof $gameParty !== "undefined" && $gameParty && $gameParty.inBattle()) return;
        // Once VisuStella's Quest System loads, the global Scene_Quest is its own.
        if (ReactorQuests.logMode() === "visustella") {
            SceneManager.push(window.Scene_Quest);
            return;
        }
        // With Reactor's quests off the log has nothing to show.
        if (!ReactorQuests.featureOn()) return;
        if (args && args.questId) {
            const id = questIdOf(args);
            if (id) ReactorQuests.openOn = id;
        }
        SceneManager.push(Scene_Quest);
    });

    //-------------------------------------------------------------------------
    // The main menu

    /**
     * The command goes in as the menu finishes building its list, where
     * addOriginalCommands would have put it (after Formation), and brings its
     * own handler. It used to ride addOriginalCommands and
     * Scene_Menu.createCommandWindow, but VisuStella's MainMenuCore replaces
     * both outright, so neither the command nor its handler reached the menu.
     * A MainMenuCore submenu keeps its own list.
     */
    ReactorQuests.addMenuCommand = function(commandWindow) {
        if (!this.menuEnabled()) return;
        if (typeof commandWindow.currentSubcategory === "function" && commandWindow.currentSubcategory()) return;
        if (commandWindow.findSymbol("reactorQuest") >= 0) return;
        commandWindow.addCommand(this.settings().commandName, "reactorQuest", true);
        const list = commandWindow._list;
        const command = list.pop();
        const formation = list.findIndex(entry => entry.symbol === "formation");
        const options = list.findIndex(entry => entry.symbol === "options");
        list.splice(formation >= 0 ? formation + 1 : options >= 0 ? options : list.length, 0, command);
        commandWindow.setHandler("reactorQuest", () => SceneManager.push(Scene_Quest));
    };

    // Wrapped at boot, once every plugin has loaded, so the wrap sits outside
    // whatever a plugin did to the menu's list.
    const _Scene_Boot_start = Scene_Boot.prototype.start;
    Scene_Boot.prototype.start = function() {
        const proto = Window_MenuCommand.prototype;
        if (typeof proto.makeCommandList === "function" && !proto.makeCommandList._reactorQuests) {
            const makeCommandList = proto.makeCommandList;
            proto.makeCommandList = function() {
                makeCommandList.apply(this, arguments);
                ReactorQuests.addMenuCommand(this);
            };
            proto.makeCommandList._reactorQuests = true;
        }
        _Scene_Boot_start.apply(this, arguments);
    };

    //-------------------------------------------------------------------------
    // Scene_Quest - the quest log

    function Scene_Quest() {
        this.initialize(...arguments);
    }
    window.Scene_Quest = Scene_Quest;
    ReactorQuests.Scene_Quest = Scene_Quest;
    Scene_Quest.prototype = Object.create(Scene_MenuBase.prototype);
    Scene_Quest.prototype.constructor = Scene_Quest;
    /**
     * A quest id to land on when the scene opens (set by OpenQuestLog). It
     * lives on ReactorQuests: pixi_compat wraps every scene class in a new
     * function, so a property set on the global Scene_Quest never reached
     * the class that reads it. Scene_Quest.openOn is still honoured.
     */
    ReactorQuests.openOn = 0;
    ReactorQuests.takeOpenOn = function() {
        const global = window.Scene_Quest;
        const id = Number(this.openOn || (global && global.openOn) || Scene_Quest.openOn) || 0;
        this.openOn = 0;
        Scene_Quest.openOn = 0;
        if (global) global.openOn = 0;
        return id;
    };

    Scene_Quest.prototype.create = function() {
        Scene_MenuBase.prototype.create.call(this);
        this.createCategoryWindow();
        this.createListWindow();
        this.createDetailWindow();
        this._categoryWindow.setListWindow(this._listWindow);
        this._listWindow.setDetailWindow(this._detailWindow);
        this._categoryWindow.refresh();
        this._listWindow.refresh();
        const wanted = ReactorQuests.takeOpenOn();
        if (wanted) this._listWindow.selectQuest(wanted);
        this._categoryWindow.activate();
    };

    // No help window: the list and the detail reach the bottom of the screen.
    Scene_Quest.prototype.helpAreaHeight = function() {
        return 0;
    };

    Scene_Quest.prototype.categoryWindowRect = function() {
        const wx = 0;
        const wy = this.mainAreaTop();
        const ww = Graphics.boxWidth;
        const wh = this.calcWindowHeight(1, true);
        return new Rectangle(wx, wy, ww, wh);
    };

    Scene_Quest.prototype.listWindowRect = function() {
        const top = this.categoryWindowRect();
        const wx = 0;
        const wy = top.y + top.height;
        const ww = Math.floor(Graphics.boxWidth * 0.38);
        const wh = this.mainAreaHeight() - top.height;
        return new Rectangle(wx, wy, ww, wh);
    };

    Scene_Quest.prototype.detailWindowRect = function() {
        const list = this.listWindowRect();
        return new Rectangle(list.x + list.width, list.y, Graphics.boxWidth - list.width, list.height);
    };

    Scene_Quest.prototype.createCategoryWindow = function() {
        this._categoryWindow = new Window_QuestCategory(this.categoryWindowRect());
        this._categoryWindow.setHandler("ok", this.onCategoryOk.bind(this));
        this._categoryWindow.setHandler("cancel", this.popScene.bind(this));
        this.addWindow(this._categoryWindow);
    };

    Scene_Quest.prototype.createListWindow = function() {
        this._listWindow = new Window_QuestList(this.listWindowRect());
        this._listWindow.setHandler("ok", this.onListOk.bind(this));
        this._listWindow.setHandler("cancel", this.onListCancel.bind(this));
        this.addWindow(this._listWindow);
    };

    Scene_Quest.prototype.createDetailWindow = function() {
        this._detailWindow = new Window_QuestDetail(this.detailWindowRect());
        this.addWindow(this._detailWindow);
    };

    Scene_Quest.prototype.onCategoryOk = function() {
        if (this._listWindow.maxItems() > 0) {
            this._listWindow.activate();
            if (this._listWindow.index() < 0) this._listWindow.select(0);
        } else {
            this._categoryWindow.activate();
        }
    };

    Scene_Quest.prototype.onListOk = function() {
        // OK on a quest pins it as the tracked quest, or unpins it again;
        // reading the detail never needs a mode of its own.
        const quest = this._listWindow.quest();
        const record = $gameSystem.quests();
        if (quest && record.isActive(quest.id)) {
            record.setTracked(record.tracked() === quest.id ? 0 : quest.id);
            this._listWindow.refresh();
            this._detailWindow.refresh();
        }
        this._listWindow.activate();
    };

    Scene_Quest.prototype.onListCancel = function() {
        this._listWindow.deselect();
        this._categoryWindow.activate();
    };

    Scene_Quest.prototype.update = function() {
        Scene_MenuBase.prototype.update.call(this);
        // The detail scrolls with the shoulder buttons or the right stick
        // while the list is active, so a long description never traps the
        // cursor.
        if (this._listWindow.active || this._categoryWindow.active) {
            if (Input.isRepeated("pagedown")) this._detailWindow.scrollBy(this._detailWindow.lineHeight() * 3);
            if (Input.isRepeated("pageup")) this._detailWindow.scrollBy(-this._detailWindow.lineHeight() * 3);
        }
    };

    //-------------------------------------------------------------------------
    // Window_QuestCategory - "All" and every category a known quest carries

    function Window_QuestCategory() {
        this.initialize(...arguments);
    }
    window.Window_QuestCategory = Window_QuestCategory;
    Window_QuestCategory.prototype = Object.create(Window_HorzCommand.prototype);
    Window_QuestCategory.prototype.constructor = Window_QuestCategory;

    Window_QuestCategory.prototype.initialize = function(rect) {
        Window_HorzCommand.prototype.initialize.call(this, rect);
        this._listWindow = null;
    };

    Window_QuestCategory.prototype.maxCols = function() {
        return Math.max(1, this._list ? this._list.length : 1);
    };

    Window_QuestCategory.prototype.makeCommandList = function() {
        this.addCommand(ReactorQuests.settings().allLabel, "all", true, "");
        const known = $gameSystem.quests().known();
        for (const category of ReactorQuests.categoriesOf(known)) {
            if (category) this.addCommand(category, "category", true, category);
        }
    };

    // A category name takes text codes - an imported one usually carries a
    // colour - and Window_Command draws with drawText, which prints them.
    Window_QuestCategory.prototype.drawItem = function(index) {
        const rect = this.itemLineRect(index);
        const name = this.commandName(index);
        const width = this.textSizeEx(name).width;
        this.resetTextColor();
        this.changePaintOpacity(this.isCommandEnabled(index));
        this.drawTextEx(name, rect.x + Math.max(0, (rect.width - width) / 2), rect.y, rect.width);
    };

    Window_QuestCategory.prototype.setListWindow = function(listWindow) {
        this._listWindow = listWindow;
    };

    Window_QuestCategory.prototype.update = function() {
        Window_HorzCommand.prototype.update.call(this);
        if (this._listWindow && this._lastIndex !== this.index()) {
            this._lastIndex = this.index();
            this._listWindow.setCategory(this.currentSymbol() === "all" ? null : this.currentExt());
        }
    };

    //-------------------------------------------------------------------------
    // Window_QuestList - the known quests of the chosen category

    function Window_QuestList() {
        this.initialize(...arguments);
    }
    window.Window_QuestList = Window_QuestList;
    Window_QuestList.prototype = Object.create(Window_Selectable.prototype);
    Window_QuestList.prototype.constructor = Window_QuestList;

    Window_QuestList.prototype.initialize = function(rect) {
        Window_Selectable.prototype.initialize.call(this, rect);
        this._category = null;
        this._data = [];
        this._detailWindow = null;
    };

    Window_QuestList.prototype.setCategory = function(category) {
        if (this._category === category) return;
        this._category = category;
        this.refresh();
        this.scrollTo(0, 0);
        // A quest selected in the old category (one the log opened on) is not a row of this one.
        if (this.index() >= 0) this.deselect();
    };

    Window_QuestList.prototype.setDetailWindow = function(detailWindow) {
        this._detailWindow = detailWindow;
        this.callUpdateHelp();
    };

    Window_QuestList.prototype.maxItems = function() {
        return this._data.length;
    };

    Window_QuestList.prototype.quest = function() {
        return this._data[this.index()] || null;
    };

    Window_QuestList.prototype.makeItemList = function() {
        const record = $gameSystem.quests();
        // Active first, then completed, then failed: what the player can
        // still do is what they opened the log for.
        const rank = quest => (record.isActive(quest.id) ? 0 : record.isCompleted(quest.id) ? 1 : 2);
        this._data = record.known()
            .filter(quest => this._category === null || String(quest.category || "").trim() === this._category)
            .sort((a, b) => rank(a) - rank(b));
    };

    Window_QuestList.prototype.selectQuest = function(id) {
        const index = this._data.findIndex(quest => quest.id === id);
        if (index >= 0) this.select(index);
    };

    Window_QuestList.prototype.drawItem = function(index) {
        const quest = this._data[index];
        if (!quest) return;
        const rect = this.itemLineRect(index);
        const record = $gameSystem.quests();
        let mark = "";
        if (record.isCompleted(quest.id)) mark = "\\C[24]" + ReactorQuests.MARK_DONE + "\\C[0] ";
        else if (record.isFailed(quest.id)) mark = "\\C[2]" + ReactorQuests.MARK_FAILED + "\\C[0] ";
        else if (record.tracked() === quest.id) mark = "\\C[17]" + ReactorQuests.MARK_TRACKED + "\\C[0] ";
        const icon = quest.iconIndex > 0 ? "\\I[" + quest.iconIndex + "]" : "";
        this.changePaintOpacity(record.isActive(quest.id));
        this.drawTextEx(mark + icon + String(quest.name || ""), rect.x, rect.y, rect.width);
        this.changePaintOpacity(true);
    };

    Window_QuestList.prototype.refresh = function() {
        this.makeItemList();
        Window_Selectable.prototype.refresh.call(this);
    };

    Window_QuestList.prototype.select = function(index) {
        Window_Selectable.prototype.select.call(this, index);
        if (this._detailWindow) this._detailWindow.setQuest(this.quest());
    };

    ReactorQuests.MARK_DONE = "●";
    // The game font draws a hollow circle as a narrow zero; a grey dot reads as "still to do" beside the green one.
    ReactorQuests.MARK_OPEN = "•";
    ReactorQuests.MARK_FAILED = "×";
    ReactorQuests.MARK_TRACKED = "▶";

    //-------------------------------------------------------------------------
    // Window_QuestDetail - the chosen quest, scrolling when it runs long

    function Window_QuestDetail() {
        this.initialize(...arguments);
    }
    window.Window_QuestDetail = Window_QuestDetail;
    Window_QuestDetail.prototype = Object.create(Window_Selectable.prototype);
    Window_QuestDetail.prototype.constructor = Window_QuestDetail;

    Window_QuestDetail.prototype.initialize = function(rect) {
        Window_Selectable.prototype.initialize.call(this, rect);
        this._quest = null;
        this._contentHeight = 0;
        this.refresh();
    };

    Window_QuestDetail.prototype.setQuest = function(quest) {
        if (this._quest === quest) return;
        this._quest = quest;
        this.scrollTo(0, 0);
        this.refresh();
    };

    Window_QuestDetail.prototype.maxItems = function() { return 0; };
    Window_QuestDetail.prototype.overallHeight = function() { return Math.max(this._contentHeight, this.innerHeight); };

    Window_QuestDetail.prototype.scrollBy = function(amount) {
        const max = Math.max(0, this.overallHeight() - this.innerHeight);
        this.scrollTo(0, Math.max(0, Math.min(max, this.scrollY() + amount)));
    };

    /** Text in the window's width, wrapped at spaces; codes ride through untouched. */
    Window_QuestDetail.prototype.wrap = function(text, width) {
        const lines = [];
        for (const paragraph of String(text == null ? "" : text).split("\n")) {
            const words = paragraph.split(" ");
            let line = "";
            for (const word of words) {
                const candidate = line ? line + " " + word : word;
                if (line && this.textSizeEx(candidate).width > width) {
                    lines.push(line);
                    line = word;
                } else {
                    line = candidate;
                }
            }
            lines.push(line);
        }
        return lines;
    };

    Window_QuestDetail.prototype.refresh = function() {
        const quest = this._quest;
        // Measure first, then size the contents to what will be drawn: the
        // window scrolls its contents, so a long quest is never cut off.
        const width = this.innerWidth - this.itemPadding() * 2;
        const lineHeight = this.lineHeight();
        const blocks = quest ? this.blocksFor(quest, width) : [];
        const lines = blocks.reduce((sum, block) => sum + block.lines.length, 0) + Math.max(0, blocks.length - 1);
        this._contentHeight = Math.max(this.innerHeight, lines * lineHeight + this.itemPadding());
        this.contents.destroy();
        this.contents = new Bitmap(this.innerWidth, this._contentHeight);
        this.contentsBack.destroy();
        this.contentsBack = new Bitmap(this.innerWidth, this._contentHeight);
        this.resetFontSettings();
        let y = 0;
        const x = this.itemPadding();
        for (const block of blocks) {
            for (const line of block.lines) {
                this.drawTextEx(line, x, y, width);
                y += lineHeight;
            }
            y += lineHeight;
        }
        if (this._quest === null) {
            this.changePaintOpacity(false);
            this.drawText(ReactorQuests.settings().commandName, 0, 0, this.innerWidth, "center");
            this.changePaintOpacity(true);
        }
    };

    /** The quest as titled blocks of already-wrapped lines. */
    Window_QuestDetail.prototype.blocksFor = function(quest, width) {
        const record = $gameSystem.quests();
        const blocks = [];
        const icon = quest.iconIndex > 0 ? "\\I[" + quest.iconIndex + "]" : "";
        const head = [icon + String(quest.name || "")];
        const meta = [];
        if (quest.difficulty) meta.push(String(quest.difficulty));
        if (quest.from) meta.push(String(quest.from));
        if (quest.location) meta.push(String(quest.location));
        if (meta.length) head.push("\\C[8]" + meta.join("  •  ") + "\\C[0]");
        if (record.isCompleted(quest.id)) head.push("\\C[24]" + ReactorQuests.MARK_DONE + " " + ReactorQuests.text("complete") + "\\C[0]");
        else if (record.isFailed(quest.id)) head.push("\\C[2]" + ReactorQuests.MARK_FAILED + " " + ReactorQuests.text("failed") + "\\C[0]");
        else if (record.tracked() === quest.id) head.push("\\C[17]" + ReactorQuests.MARK_TRACKED + " " + ReactorQuests.text("tracked") + "\\C[0]");
        blocks.push({ lines: head });
        if (quest.description) blocks.push({ lines: this.wrap(quest.description, width) });
        const states = record.objectiveStates(quest.id);
        const objectives = [];
        (quest.objectives || []).forEach((objective, index) => {
            const state = states[index];
            if (!objective || state === ReactorQuests.OBJECTIVE.HIDDEN) return;
            const mark = state === ReactorQuests.OBJECTIVE.DONE ? "\\C[24]" + ReactorQuests.MARK_DONE + "\\C[0] "
                : state === ReactorQuests.OBJECTIVE.FAILED ? "\\C[2]" + ReactorQuests.MARK_FAILED + "\\C[0] "
                : "\\C[8]" + ReactorQuests.MARK_OPEN + "\\C[0] ";
            const wrapped = this.wrap(objective.text, width - this.textWidth("●  "));
            objectives.push(mark + wrapped[0]);
            for (const rest of wrapped.slice(1)) objectives.push("    " + rest);
        });
        if (objectives.length) blocks.push({ lines: ["\\C[16]" + ReactorQuests.text("objectives") + "\\C[0]"].concat(objectives) });
        const shown = record.rewardsShown(quest.id);
        const rewards = [];
        (quest.rewards || []).forEach((reward, index) => {
            if (!reward || !shown[index]) return;
            const line = ReactorQuests.rewardText(reward);
            if (line.trim()) rewards.push(...this.wrap(line, width));
        });
        if (rewards.length) blocks.push({ lines: ["\\C[16]" + ReactorQuests.text("rewards") + "\\C[0]"].concat(rewards) });
        if (quest.subtext) blocks.push({ lines: this.wrap(quest.subtext, width) });
        if (quest.quotes) blocks.push({ lines: this.wrap(quest.quotes, width).map(line => "\\C[8]" + line + "\\C[0]") });
        return blocks;
    };

    ReactorQuests.LABELS = { objectives: "Objectives", rewards: "Rewards", complete: "Complete", failed: "Failed", tracked: "Tracked" };

    /** The log's own labels, replaceable per project from System.json. */
    ReactorQuests.text = function(key) {
        const settings = (typeof $dataSystem !== "undefined" && $dataSystem && $dataSystem.reactorQuests) || {};
        const labels = settings.labels || {};
        const fallback = ReactorQuests.LABELS;
        return labels[key] || stockWord(fallback[key] || key);
    };

    //-------------------------------------------------------------------------
    // Window_QuestTracker - the tracked quest and its open objectives, on the map
    //
    // It redraws only when what it shows changes (a signature of the quest,
    // its objective states and the window's size), fades out while a message
    // is up or the project's hide switch is on, and is absent while
    // VisuStella's log is the game's (that plugin brings its own tracker).

    function Window_QuestTracker() {
        this.initialize(...arguments);
    }
    window.Window_QuestTracker = Window_QuestTracker;
    Window_QuestTracker.prototype = Object.create(Window_Base.prototype);
    Window_QuestTracker.prototype.constructor = Window_QuestTracker;

    Window_QuestTracker.prototype.initialize = function(rect) {
        Window_Base.prototype.initialize.call(this, rect);
        this._signature = "";
        this._shown = false;
        this._style = "";
        this.contentsOpacity = 0;
        this.applyStyle();
        this.opacity = 0;
        this.refresh();
    };

    Window_QuestTracker.prototype.settings = function() {
        return ReactorQuests.trackerSettings(($dataSystem.reactorQuests || {}).tracker);
    };

    Window_QuestTracker.prototype.lineHeight = function() {
        return this.contents.fontSize + 10;
    };

    Window_QuestTracker.prototype.resetFontSettings = function() {
        Window_Base.prototype.resetFontSettings.call(this);
        this.contents.fontSize = Math.max(14, $gameSystem.mainFontSize() - 6);
        this.contents.fontBold = !!this._heading;
    };

    Window_QuestTracker.prototype.wrap = function(text, width) {
        return Window_QuestDetail.prototype.wrap.call(this, text, width);
    };

    Window_QuestTracker.prototype.applyStyle = function() {
        const background = this.settings().background;
        if (background === this._style) return;
        this._style = background;
        this.setBackgroundType(background === "window" ? 0 : background === "dim" ? 1 : 2);
    };

    /** The quest the tracker follows, or null when there is nothing to show. */
    Window_QuestTracker.prototype.quest = function() {
        if (ReactorQuests.logMode() !== "reactor" || !this.settings().enabled) return null;
        const id = $gameSystem.quests().tracked();
        return id ? ReactorQuests.find(id) : null;
    };

    Window_QuestTracker.prototype.wantsShown = function() {
        const settings = this.settings();
        if (!this.quest()) return false;
        if (settings.hideSwitchId > 0 && $gameSwitches.value(settings.hideSwitchId)) return false;
        if ($gameMessage.isBusy()) return false;
        return true;
    };

    /** What the drawing depends on; compared every frame, so it stays a few numbers. */
    Window_QuestTracker.prototype.signature = function() {
        const quest = this.quest();
        if (!quest) return "";
        if (this._settingsSeen !== this.settings()) return "settings";
        const base = quest.id + "|" + $gameSystem.quests().revision() + "|" + Graphics.boxWidth + "x" + Graphics.boxHeight;
        const codes = this.textCodes(quest);
        if (!codes.length) return base;
        let values = base;
        for (const code of codes) {
            const actor = code.actor && $gameActors.actor(code.id);
            values += "|" + (code.actor ? (actor ? actor.name() : "") : $gameVariables.value(code.id));
        }
        return values;
    };

    /**
     * The variables (\V[n]) and actor names (\N[n]) the quest's name and
     * objectives show: their values are part of what the tracker draws, and
     * no quest change happens when only they change.
     */
    Window_QuestTracker.prototype.textCodes = function(quest) {
        if (!this._textCodes) this._textCodes = new WeakMap();
        let codes = this._textCodes.get(quest);
        if (!codes) {
            const text = [quest.name].concat((quest.objectives || []).map(objective => objective && objective.text)).join("\n");
            codes = [];
            const seen = new Set();
            for (const match of String(text).matchAll(/\\([VN])\[(\d+)\]/gi)) {
                const key = match[1].toUpperCase() + match[2];
                if (seen.has(key)) continue;
                seen.add(key);
                codes.push({ actor: key[0] === "N", id: Number(match[2]) });
            }
            this._textCodes.set(quest, codes);
        }
        return codes;
    };

    /**
     * The lines to draw: the quest's name, then its open objectives before
     * the finished ones, up to the project's limit, each wrapped to the width.
     */
    Window_QuestTracker.prototype.lines = function(quest, width) {
        const record = $gameSystem.quests();
        const states = record.objectiveStates(quest.id);
        const icon = quest.iconIndex > 0 ? "\\I[" + quest.iconIndex + "]" : "";
        const lines = [{ text: icon + String(quest.name || ""), heading: true }];
        const entries = (quest.objectives || [])
            .map((objective, index) => ({ objective, state: states[index] }))
            .filter(entry => entry.objective && entry.state !== ReactorQuests.OBJECTIVE.HIDDEN);
        const open = entries.filter(entry => entry.state === ReactorQuests.OBJECTIVE.OPEN);
        const closed = entries.filter(entry => entry.state !== ReactorQuests.OBJECTIVE.OPEN);
        const indent = this.textWidth(ReactorQuests.MARK_DONE + "  ");
        for (const entry of open.concat(closed).slice(0, this.settings().maxObjectives)) {
            const mark = entry.state === ReactorQuests.OBJECTIVE.DONE ? "\\C[24]" + ReactorQuests.MARK_DONE + "\\C[0]"
                : entry.state === ReactorQuests.OBJECTIVE.FAILED ? "\\C[2]" + ReactorQuests.MARK_FAILED + "\\C[0]"
                : "\\C[8]" + ReactorQuests.MARK_OPEN + "\\C[0]";
            const wrapped = this.wrap(entry.objective.text, width - indent);
            wrapped.forEach((text, at) => lines.push({ mark: at === 0 ? mark : "", text, indent, faded: entry.state !== ReactorQuests.OBJECTIVE.OPEN }));
        }
        return lines;
    };

    /** Where the window sits for a height: its corner of the screen, clear of the edges. */
    Window_QuestTracker.prototype.placeFor = function(height) {
        const settings = this.settings();
        const width = Math.min(settings.width, Graphics.boxWidth);
        const margin = 8;
        const right = settings.position.endsWith("Right");
        const bottom = settings.position.startsWith("bottom");
        const x = right ? Graphics.boxWidth - width - margin : margin;
        const y = bottom ? Graphics.boxHeight - height - margin : margin;
        return new Rectangle(Math.max(0, x), Math.max(0, y), width, height);
    };

    Window_QuestTracker.prototype.refresh = function() {
        this._settingsSeen = this.settings();
        this._signature = this.signature();
        const quest = this.quest();
        this.resetFontSettings();
        if (!quest) {
            this.contents.clear();
            return;
        }
        const padding = this.padding;
        const settings = this.settings();
        const innerWidth = Math.min(settings.width, Graphics.boxWidth) - padding * 2 - this.itemPadding() * 2;
        const lines = this.lines(quest, innerWidth);
        const lineHeight = this.lineHeight();
        const rect = this.placeFor(lines.length * lineHeight + padding * 2);
        if (rect.width !== this.width || rect.height !== this.height) {
            this.move(rect.x, rect.y, rect.width, rect.height);
            this.createContents();
            if (this._dimmerSprite && this.refreshDimmerBitmap) this.refreshDimmerBitmap();
            this.resetFontSettings();
        } else {
            this.x = rect.x;
            this.y = rect.y;
            this.contents.clear();
        }
        const x = this.itemPadding();
        lines.forEach((line, row) => {
            const y = row * lineHeight;
            this._heading = !!line.heading;
            this.resetFontSettings();
            if (line.heading) {
                this.drawTextEx("\\C[16]" + line.text + "\\C[0]", x, y, innerWidth);
                this._heading = false;
                return;
            }
            if (line.mark) this.drawTextEx(line.mark, x, y, line.indent);
            this.changePaintOpacity(!line.faded);
            this.drawTextEx(line.text, x + line.indent, y, innerWidth - line.indent);
            this.changePaintOpacity(true);
        });
    };

    Window_QuestTracker.prototype.update = function() {
        Window_Base.prototype.update.call(this);
        this.applyStyle();
        if (this._signature !== this.signature()) this.refresh();
        const shown = this.wantsShown();
        const step = 16;
        this.contentsOpacity = shown ? Math.min(255, this.contentsOpacity + step) : Math.max(0, this.contentsOpacity - step);
        const alpha = this.contentsOpacity / 255;
        if (this._style === "window") this.opacity = this.contentsOpacity;
        if (this._dimmerSprite) this._dimmerSprite.alpha = alpha;
        this.visible = this.contentsOpacity > 0;
    };

    /**
     * The tracker goes in beneath every other window once the map scene has
     * built its display, so a plugin that replaces createAllWindows keeps it
     * and a message never draws under it.
     */
    const _Scene_Map_createDisplayObjects = Scene_Map.prototype.createDisplayObjects;
    Scene_Map.prototype.createDisplayObjects = function() {
        _Scene_Map_createDisplayObjects.apply(this, arguments);
        this.createQuestTrackerWindow();
    };

    Scene_Map.prototype.createQuestTrackerWindow = function() {
        if (!ReactorQuests.quests().length || !this._windowLayer) return;
        this._questTrackerWindow = new Window_QuestTracker(new Rectangle(0, 0, 330, 80));
        this._windowLayer.addChildAt(this._questTrackerWindow, 0);
    };

    //-------------------------------------------------------------------------
    // Boot: the file loads with the database, and the scene waits for it.

    const _Scene_Boot_create = Scene_Boot.prototype.create;
    Scene_Boot.prototype.create = function() {
        _Scene_Boot_create.apply(this, arguments);
        ReactorQuests.load();
    };

    const _Scene_Boot_isReady = Scene_Boot.prototype.isReady;
    Scene_Boot.prototype.isReady = function() {
        return _Scene_Boot_isReady.apply(this, arguments) && ReactorQuests.isReady();
    };
})();
