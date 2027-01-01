//=============================================================================
// reactor_damage_breakdown.js - how each hit came to its number
//
// Database > Reactor Features > Damage Breakdown, off by default, and only ever
// in a playtest. Each time an action is applied to a battler, a panel at the
// side of the game lists the steps its damage or healing went through: the
// formula's result, the element, the target's rates, a critical, the variance,
// guarding, what plugins made of it, and what HP or MP it really took. Steps
// that changed nothing are left out.
//
//   Ctrl+F10                             shows and hides the panel (remembered)
//   ReactorDamageBreakdown.records       the last 50, newest last, as plain data
//   ReactorDamageBreakdown.print(5)      writes the last 5 to the console
//
// It only watches. The damage methods are looked at from outside, over whatever
// the plugins left, and run as they did with the same arguments and answers; no
// die is rolled and no formula worked out a second time. A change between two
// steps it knows is shown as one ("Changed in the calculation"), with the plugins
// that replaced or wrapped that method, which PluginManager notes as each one
// loads; without a name it is the engine's, such as a timed hit's rate. With the
// feature off nothing is installed.
//=============================================================================

(function(root) {
    "use strict";

    const B = root.ReactorDamageBreakdown = root.ReactorDamageBreakdown || {};

    /** The last applications, oldest first. */
    B.records = [];
    B.KEPT = 50;
    /** How many older ones the panel names under the newest. */
    B.OLDER = 5;
    /** How many plugins the panel names for one step; `records` has them all. */
    B.NAMED = 4;
    /** Where the browser keeps that the panel was hidden. */
    B.HIDDEN_KEY = "ReactorDamageBreakdown.hidden";

    B.isPlaytest = function() {
        return typeof Utils !== "undefined" && (Utils.isOptionValid("test") || Utils.isOptionValid("btest"));
    };

    //-------------------------------------------------------------------------
    // Which plugins changed a method

    const watched = () => ({
        makeDamageValue: Game_Action.prototype,
        evalDamageFormula: Game_Action.prototype,
        calcElementRate: Game_Action.prototype,
        applyCritical: Game_Action.prototype,
        applyVariance: Game_Action.prototype,
        applyGuard: Game_Action.prototype,
        executeDamage: Game_Action.prototype,
        executeHpDamage: Game_Action.prototype,
        executeMpDamage: Game_Action.prototype,
        gainHp: Game_Battler.prototype,
        gainMp: Game_Battler.prototype
    });
    let seen = null;
    B.touched = {};

    /** Called by PluginManager before the first plugin (no name) and after each one. */
    B.note = function(script) {
        if (!B.isPlaytest() || typeof Game_Action === "undefined") return;
        const now = {}, owners = watched();
        for (const name of Object.keys(owners)) {
            now[name] = owners[name][name];
            if (script && seen && seen[name] !== now[name]) (B.touched[name] ||= []).push(script);
        }
        seen = now;
    };

    /** In place of a plugin's name, for what changed after they had all loaded. */
    const AT_START = "the engine or a plugin, as the game started";

    /** A value cut to all nines was most likely cut by a damage limit. */
    const limited = (label, before, after) => Math.abs(after) < Math.abs(before) && /^-?9{3,}$/.test(String(after)) ? label + " (damage limit?)" : label;

    const by = (...names) => [...new Set(names.flatMap(name => B.touched[name] || []))];

    //-------------------------------------------------------------------------
    // The steps of one calculation

    const near = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));

    function step(list, label, before, after, more) {
        if (before !== null && near(before, after)) return after;
        list.push(Object.assign({ label, before, after }, more));
        return after;
    }

    /**
     * From the formula's result to the first value the calculation passes on. The engine multiplies the element
     * and the target's rates; a plugin's own calculation may leave some out, so the rates that explain the value are
     * looked for, and only what no rate explains is called a plugin's.
     */
    function rates(list, part, to) {
        const from = part.formula;
        const known = part.rates.filter(rate => !near(rate.factor, 1));
        for (let skip = 0; skip < 1 << known.length; skip++) {
            const used = known.filter((_, index) => !(skip & (1 << index)));
            if (!near(used.reduce((value, rate) => value * rate.factor, from), to)) continue;
            return used.reduce((value, rate) => step(list, rate.label, value, value * rate.factor, { factor: rate.factor }), from);
        }
        const value = known.reduce((sum, rate) => step(list, rate.label, sum, sum * rate.factor, { factor: rate.factor }), from);
        return step(list, "Changed in the calculation", value, to, { by: by("makeDamageValue") });
    }

    /** The steps of one makeDamageValue, from what was watched while it ran and its answer. */
    function steps(part, answer) {
        const list = [];
        let value = null;
        if (part.formula !== null) {
            value = step(list, "Formula", null, part.formula, { note: part.text });
        }
        for (const [index, call] of part.calls.entries()) {
            if (value === null) value = step(list, "Start", null, call.from);
            else if (index === 0) value = rates(list, part, call.from);
            else value = step(list, "Changed in the calculation", value, call.from, { by: by("makeDamageValue") });
            value = step(list, call.label, value, call.to, Object.assign(near(call.from, 0) || call.plain ? {} : { factor: call.to / call.from }, call.by && { by: call.by }));
        }
        if (value !== null && !part.calls.length && !near(Math.round(value), answer)) value = rates(list, part, answer);
        if (value === null) return step(list, "Changed in the calculation", null, answer, { by: by("makeDamageValue") }), list;
        if (near(Math.round(value), answer)) step(list, "Rounded", value, answer);
        else step(list, "Changed in the calculation", value, answer, { by: by("makeDamageValue") });
        return list;
    }

    //-------------------------------------------------------------------------
    // Watching

    /** The application being watched, innermost last: a counter or an echo may happen inside another. */
    const open = [];
    const now = () => open[open.length - 1] || null;

    function newPart(action) {
        const item = action.item();
        return { text: (item && item.damage && item.damage.formula) || "", formula: null, rates: [], calls: [], steps: [], landed: false };
    }

    /** What a value-to-value method made of the value, while a calculation is being watched. */
    const passes = (label, names) => original => function(value, target) {
        const answer = original.apply(this, arguments);
        const record = now(), part = record && record.action === this && record.counting;
        if (part) {
            const call = { label, from: Number(value) || 0, to: Number(answer) || 0 };
            part.calls.push(Object.assign(call, names && names(call, target)));
        }
        return answer;
    };

    /**
     * Battle plugins put their last multipliers where guarding is worked out (VisuMZ_3_BoostAction its boost), so the
     * step is called Guard only when the target guards, and the plugins are named when guarding doesn't explain it.
     */
    function guardStep(call, target) {
        const guards = call.from > 0 && !!target && target.isGuard(), expected = guards ? call.from / (2 * target.grd) : call.from;
        // Plugins round before or after guarding, or both times.
        const halved = guards ? Math.round(call.from) / (2 * target.grd) : expected;
        const explained = [expected, Math.round(expected), halved, Math.round(halved)].some(value => near(call.to, value));
        if (explained) return guards ? null : { label: "Rounded", plain: true };
        return { label: guards ? "Guard, and plugins after it" : "Changed after the variance", by: by("applyGuard") };
    }

    const chance = key => original => function() {
        const answer = original.apply(this, arguments);
        const record = now();
        if (record && record.action === this && record.out[key] === null) record.out[key] = Number(answer) || 0;
        return answer;
    };

    function over(owner, name, make) {
        if (typeof owner[name] === "function") owner[name] = make(owner[name]);
    }

    function watchActions() {
        const P = Game_Action.prototype;
        over(P, "apply", original => function(target) {
            const item = this.item(), subject = this.subject();
            if (!target || !item) return original.apply(this, arguments);
            const record = {
                action: this, target, counting: null, parts: [],
                out: {
                    turn: $gameParty.inBattle() ? $gameTroop.turnCount() : null,
                    subject: subject ? subject.name() : "", target: target.name(), item: item.name,
                    hitChance: null, evadeChance: null, criticalChance: null, outcome: "", parts: [], others: []
                }
            };
            open.push(record);
            try {
                return original.apply(this, arguments);
            } finally {
                open.pop();
                try {
                    finish(record);
                } catch (e) {
                    console.error("[ReactorDamageBreakdown]", e);
                }
            }
        });
        over(P, "itemHit", chance("hitChance"));
        over(P, "itemEva", chance("evadeChance"));
        over(P, "itemCri", chance("criticalChance"));

        over(P, "makeDamageValue", original => function(target) {
            const record = now();
            // Only the calculation for this hit: not an enemy trying moves out, nor one asked for inside another.
            if (!record || record.action !== this || record.target !== target || record.counting) return original.apply(this, arguments);
            const part = record.counting = newPart(this);
            try {
                const answer = original.apply(this, arguments);
                // The engine's own rates, as the target has them.
                if (this.isPhysical()) part.rates.push({ label: "Physical damage rate", factor: target.pdr });
                if (this.isMagical()) part.rates.push({ label: "Magical damage rate", factor: target.mdr });
                if (part.formula < 0) part.rates.push({ label: "Recovery rate", factor: target.rec });
                part.value = Number(answer) || 0;
                part.steps = steps(part, part.value);
                record.parts.push(part);
                return answer;
            } finally {
                record.counting = null;
            }
        });
        over(P, "evalDamageFormula", original => function() {
            const answer = original.apply(this, arguments);
            const record = now(), part = record && record.action === this && record.counting;
            if (part) {
                // A plugin that starts over: the last calculation is the one that counts.
                part.formula = Number(answer) || 0;
                part.rates = [];
                part.calls = [];
            }
            return answer;
        });
        over(P, "calcElementRate", original => function() {
            const answer = original.apply(this, arguments);
            const record = now(), part = record && record.action === this && record.counting;
            if (part && !part.calls.length && part.formula !== null) part.rates = [{ label: "Element", factor: Number(answer) || 0 }];
            return answer;
        });
        over(P, "applyCritical", passes("Critical"));
        over(P, "applyVariance", passes("Variance"));
        over(P, "applyGuard", passes("Guard", guardStep));

        over(P, "executeDamage", original => function(target, value) {
            const record = now();
            if (!record || record.action !== this || record.target !== target || record.landing) return original.apply(this, arguments);
            let part = record.parts.find(each => !each.landed && each === record.parts[record.parts.length - 1]);
            if (!part) {
                // A second effect worth a rate of the first has no calculation of its own.
                part = newPart(this);
                part.value = Number(value) || 0;
                step(part.steps, "Share of the first effect", null, part.value);
                record.parts.push(part);
            }
            part.landed = true;
            part.value = step(part.steps, limited("Changed before it landed", part.value, value), part.value, Number(value) || 0, { by: by("makeDamageValue", "executeDamage") });
            record.landing = part;
            try {
                return original.apply(this, arguments);
            } finally {
                record.landing = null;
            }
        });
        for (const [name, resource] of [["executeHpDamage", "HP"], ["executeMpDamage", "MP"]]) {
            over(P, name, original => function(target, value) {
                const record = now(), part = record && record.action === this && record.landing;
                if (part && !part.resource) {
                    part.resource = resource;
                    part.value = step(part.steps, limited("Changed as it landed", part.value, value), part.value, Number(value) || 0, { by: by("executeDamage", name) });
                }
                return original.apply(this, arguments);
            });
        }
    }

    function watchChanges() {
        const change = resource => ({ battler, delta, before, after }) => {
            const record = now();
            if (!record) return;
            const part = record.landing;
            if (part && part.resource === resource && !part.change && battler === record.target) {
                part.change = { before, after };
                const asked = -delta, drained = record.action.isDrain() && near(asked, before) && part.value > before;
                part.value = step(part.steps, drained ? "No more than is left" : limited("Changed as it was taken", part.value, asked), part.value, asked,
                    drained ? null : { by: by(resource === "HP" ? "executeHpDamage" : "executeMpDamage", resource === "HP" ? "gainHp" : "gainMp") });
            } else if (before !== after) {
                record.out.others.push({ battler: battler.name(), resource, before, after });
            }
        };
        ReactorEvents.on("hpChanged", change("HP"));
        ReactorEvents.on("mpChanged", change("MP"));
    }

    function finish(record) {
        const result = record.target.result(), out = record.out;
        if (!record.parts.length && !out.others.length && !result.missed && !result.evaded) return;
        out.outcome = result.missed ? "Missed" : result.evaded || result.dodged ? "Evaded" : result.critical ? "Critical" : "Hit";
        const landed = record.parts.filter(part => part.landed);
        out.parts = (landed.length ? landed : record.parts.slice(-1)).map(part => ({
            resource: part.resource || "", steps: part.steps, value: part.value, change: part.change || null
        }));
        B.records.push(out);
        if (B.records.length > B.KEPT) B.records.shift();
        B.changed = true;
    }

    //-------------------------------------------------------------------------
    // In words

    const number = value => String(Math.round(value * 100) / 100);
    const percent = value => number(Math.max(0, Math.min(1, value)) * 100) + "%";

    /** One application's heading. */
    B.title = function(record) {
        return record.subject + " → " + record.target + " · " + record.item;
    };

    /** What it came to: "Critical, HP 300 → 120". */
    B.outcome = function(record) {
        const changes = record.parts.filter(part => part.change).map(part => part.resource + " " + part.change.before + " → " + part.change.after);
        return [record.outcome].concat(changes).join(", ");
    };

    /** One plugin is the one. Of several, which did it can't be told: the last loaded are named, the rest counted. */
    function credit(names) {
        if (names.length === 1) return "by " + names[0];
        names = [...names].sort((a, b) => (b === AT_START) - (a === AT_START));
        const shown = names.slice(-B.NAMED).reverse(), more = names.length - shown.length;
        return "by one or more of: " + shown.join(", ") + (more ? " and " + more + " more" : "");
    }

    /** The steps as rows of [what, value]; a row with an empty value is a remark. */
    B.rows = function(record) {
        const rows = [], odds = [];
        if (record.hitChance !== null) odds.push("hit " + percent(record.hitChance));
        if (record.evadeChance) odds.push("evade " + percent(record.evadeChance));
        if (record.criticalChance) odds.push("critical " + percent(record.criticalChance));
        if (odds.length) rows.push(["Chances: " + odds.join(", "), ""]);
        for (const [index, part] of record.parts.entries()) {
            // A second effect, or a plugin's second hit inside the same one.
            if (index) rows.push(["Then" + (part.resource ? ", " + part.resource : "") + ":", ""]);
            for (const each of part.steps) {
                const factor = each.factor !== undefined && each.factor !== null ? " ×" + number(each.factor) : "";
                rows.push([each.label + factor + (each.note ? ": " + each.note : ""), number(each.after)]);
                if (each.by && each.by.length) rows.push([credit(each.by), ""]);
            }
            if (part.change) {
                const taken = part.change.before - part.change.after;
                if (!near(taken, part.value)) rows.push([taken < 0 || part.value < 0 ? "Only this much was missing" : "Only this much was left", number(taken)]);
            }
        }
        for (const other of record.others) rows.push(["Also " + other.battler + ": " + other.resource + " " + other.before + " → " + other.after, ""]);
        return rows;
    };

    B.print = function(count) {
        for (const record of B.records.slice(-(count || 1))) {
            console.log([B.title(record), B.outcome(record)].concat(B.rows(record).map(([what, value]) => "  " + what + (value === "" ? "" : " = " + value))).join("\n"));
        }
    };

    //-------------------------------------------------------------------------
    // The panel: HTML over the game, which takes no clicks

    const PANEL = "position:fixed;top:13vh;right:8px;z-index:90;box-sizing:border-box;width:min(30em,45vw);max-height:calc(87vh - 8px);" +
        "overflow:hidden;padding:8px 10px;border-radius:6px;background:rgba(12,14,20,.86);color:#e8eaf0;font:max(12px,1.2vh)/1.45 sans-serif;" +
        "pointer-events:none;text-align:left;overflow-wrap:anywhere";

    function line(parent, text, style) {
        const element = document.createElement("div");
        element.textContent = text;
        if (style) element.style.cssText = style;
        parent.appendChild(element);
        return element;
    }

    B.isHidden = function() {
        try {
            return localStorage.getItem(B.HIDDEN_KEY) === "1";
        } catch (e) {
            return false;
        }
    };

    B.toggle = function() {
        const hide = !B.isHidden();
        try {
            localStorage.setItem(B.HIDDEN_KEY, hide ? "1" : "0");
        } catch (e) {
            //
        }
        B.draw();
    };

    /** Draws the newest application and names the ones before it. */
    B.draw = function() {
        B.changed = false;
        if (B.isHidden() || !B.records.length) {
            if (B.panel) B.panel.style.display = "none";
            return;
        }
        if (!B.panel) {
            B.panel = document.createElement("div");
            B.panel.id = "reactorDamageBreakdown";
            B.panel.style.cssText = PANEL;
            document.body.appendChild(B.panel);
        }
        const panel = B.panel, latest = B.records[B.records.length - 1];
        panel.style.display = "";
        panel.textContent = "";
        line(panel, "Damage Breakdown · Ctrl+F10 hides", "opacity:.6;font-size:.92em");
        line(panel, B.title(latest), "font-weight:bold;margin-top:2px");
        line(panel, B.outcome(latest), "color:#ffd479;margin-bottom:4px");
        for (const [what, value] of B.rows(latest)) {
            const row = line(panel, "", "display:flex;gap:10px;justify-content:space-between" + (value === "" ? ";opacity:.7" : ""));
            line(row, what, "min-width:0");
            if (value !== "") line(row, value, "flex:none;font-variant-numeric:tabular-nums");
        }
        const older = B.records.slice(-1 - B.OLDER, -1).reverse();
        if (older.length) line(panel, "Before that", "opacity:.6;font-size:.92em;margin-top:6px");
        for (const record of older) line(panel, B.title(record) + ": " + B.outcome(record), "opacity:.75");
    };

    //-------------------------------------------------------------------------
    // Installed when the game starts, over every plugin, in a playtest with the feature on

    B.install = function() {
        if (B._installed || !B.isPlaytest() || typeof ReactorFeatures === "undefined" || !ReactorFeatures.on("damageBreakdown")) return;
        B._installed = true;
        // Some plugins change methods only once the database is there, and so do map battles and vehicles.
        B.note(AT_START);
        watchActions();
        watchChanges();
        // Drawn at most once a frame, however many targets one frame hits.
        over(SceneManager, "updateMain", original => function() {
            const answer = original.apply(this, arguments);
            if (B.changed) B.draw();
            return answer;
        });
        document.addEventListener("keydown", event => {
            if (event.ctrlKey && !event.altKey && event.keyCode === 121) {
                event.preventDefault();
                B.toggle();
            }
        });
    };
})(typeof globalThis !== "undefined" ? globalThis : window);
