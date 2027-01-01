//=============================================================================
// reactor_features.js - which of Reactor's own additions a game uses
//
// Database > Reactor Features switches off an addition a plugin already
// provides; the game asks here before doing it:
//
//   ReactorFeatures.on("quests")       true unless the project turned it off
//
// The flag each feature reads from System.json and its default (what a
// project that never touched it gets; multi-frame sheets default on).
// The editor's registry (editor/src/ReactorFeatures.js) has the labels and
// the plugins known to do the same job; a test keeps the two in step. An id
// not listed here is on. docs/REACTOR-FEATURES.md says how one is added.
//=============================================================================

(function(root) {
    "use strict";

    const FLAGS = {
        classEquipSlots: ["rrFeatures.classEquipSlots", true],
        quests: ["rrFeatures.quests", true],
        mapLighting2D: ["rrFeatures.mapLighting2D", true],
        unsellableItems: ["rrFeatures.unsellableItems", true],
        enemyRanges: ["rrFeatures.enemyRanges", true],
        spriteTransforms: ["rrFeatures.spriteTransforms", true],
        animationFit: ["rrFeatures.animationFit", false],
        commonEventHooks: ["rrFeatures.commonEventHooks", true],
        customResourcePools: ["rrFeatures.customResourcePools", true],
        subgridTiles: ["rrFeatures.subgridTiles", true],
        mobileTouchControls: ["rrFeatures.mobileTouchControls", true],
        mapBattles: ["rrFeatures.mapBattles", true],
        equipSlotLayouts: ["rrFeatures.equipSlotLayouts", true],
        enemyEquipment: ["rrFeatures.enemyEquipment", false],
        enemyItems: ["rrFeatures.enemyItems", false],
        enemyLevels: ["rrFeatures.enemyLevels", false],
        enemyForesight: ["rrFeatures.enemyForesight", false],
        hitAnimations: ["rrFeatures.hitAnimations", false],
        hitFrames: ["rrFeatures.hitFrames", false],
        damageBreakdown: ["rrFeatures.damageBreakdown", false],
        higherLimits: ["rrHigherLimits", false],
        multiFrames: ["rrMultiFrames", true],
        skipTitle: ["rrSkipTitle", false]
    };

    const RF = root.ReactorFeatures = root.ReactorFeatures || {};
    RF.FLAGS = FLAGS;

    // Each flag's path, split on first use and kept: battlers ask on every
    // trait and parameter read.
    const PATHS = {};

    /** Whether a feature is on: its System.json flag, else its default. `system` defaults to $dataSystem. */
    RF.on = function(id, system) {
        const entry = FLAGS[id];
        if (!entry) return true;
        let value = system !== undefined ? system : (typeof $dataSystem !== "undefined" ? $dataSystem : null);
        for (const key of PATHS[id] || (PATHS[id] = entry[0].split("."))) {
            value = value && typeof value === "object" ? value[key] : undefined;
        }
        return value === undefined || value === null ? entry[1] : !!value;
    };
})(typeof globalThis !== "undefined" ? globalThis : window);
