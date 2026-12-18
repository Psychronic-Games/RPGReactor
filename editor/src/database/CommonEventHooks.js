/**
 * CommonEventHooks - Project-wide lifecycle moments that trigger Common Events.
 *
 * Stored in System.json under `rrCommonEventHooks` as `{ [hookKey]: commonEventId }`,
 * keeping only non-zero assignments and deleting the object when empty so untouched
 * projects keep a clean System.json.
 *
 * Gated by the `commonEventHooks` feature in Database › Reactor Features.
 */
(function(root) {
    'use strict';

    const GROUPS = [
        {
            id: 'battle',
            label: 'Battle',
            hooks: [
                { key: 'preBattle', label: 'Before Battle' },
                { key: 'postBattle', label: 'After Battle' },
                { key: 'preAction', label: 'Before Action' },
                { key: 'postAction', label: 'After Action' },
                { key: 'preVictory', label: 'Before Victory' },
                { key: 'postVictory', label: 'After Victory' },
                { key: 'preDefeat', label: 'Before Defeat' }
            ]
        },
        {
            id: 'combat',
            label: 'Combat & Death',
            hooks: [
                { key: 'onCritical', label: 'On Critical Hit' },
                { key: 'onEvade', label: 'On Evade' },
                { key: 'onMiss', label: 'On Miss' },
                { key: 'preDeath', label: 'Before Death' },
                { key: 'postDeath', label: 'After Death' }
            ]
        },
        {
            id: 'menus',
            label: 'Menus & Shop',
            hooks: [
                { key: 'openMainMenu', label: 'Opening Main Menu' },
                { key: 'openSaveMenu', label: 'Opening Save Menu' },
                { key: 'onSave', label: 'After Saving' },
                { key: 'openShop', label: 'Opening Shop' }
            ]
        }
    ];

    const HOOKS = GROUPS.flatMap(group => group.hooks);
    const VALID_KEYS = new Set(HOOKS.map(h => h.key));

    function get(system, key) {
        if (!system || typeof system !== 'object' || !VALID_KEYS.has(key)) return 0;
        const map = system.rrCommonEventHooks;
        const id = map && typeof map === 'object' ? Number(map[key]) : 0;
        return Number.isInteger(id) && id > 0 ? id : 0;
    }

    function set(system, key, commonEventId) {
        if (!system || typeof system !== 'object' || !VALID_KEYS.has(key)) return false;
        const id = Number.isInteger(Number(commonEventId)) && Number(commonEventId) > 0
            ? Number(commonEventId) : 0;
        const current = get(system, key);
        if (current === id) return false;
        if (id > 0) {
            if (!system.rrCommonEventHooks || typeof system.rrCommonEventHooks !== 'object') {
                system.rrCommonEventHooks = {};
            }
            system.rrCommonEventHooks[key] = id;
        } else if (system.rrCommonEventHooks && typeof system.rrCommonEventHooks === 'object') {
            delete system.rrCommonEventHooks[key];
            if (Object.keys(system.rrCommonEventHooks).length === 0) {
                delete system.rrCommonEventHooks;
            }
        }
        return true;
    }

    function all(system) {
        const result = {};
        for (const hook of HOOKS) {
            const id = get(system, hook.key);
            if (id > 0) result[hook.key] = id;
        }
        return result;
    }

    const api = { GROUPS, HOOKS, VALID_KEYS, get, set, all };
    if (root) root.RRCommonEventHooks = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
