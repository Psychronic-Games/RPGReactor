/**
 * ResourcePools - the project's switches for the default resource pools and
 * the trait picker's list, both kept in System.json.
 *
 *   rrPoolsOff:     ["mp"], ["tp"] or ["mp", "tp"]. A pool that is off is
 *                   hidden on every runtime window and HUD, costs nothing and
 *                   (TP) gains nothing; the editor hides its fields. HP is
 *                   never off. Absent (the default) is today's behaviour.
 *   rrHiddenTraits: trait codes the trait picker leaves out, so a project's
 *                   list holds only the traits it uses. A trait already on a
 *                   record keeps its row when edited. Absent shows them all.
 *
 * The runtime reads the same keys (Game_BattlerBase.isPoolOn,
 * Window_Base.isPoolHidden, ReactorUI.isPoolHidden, ReactorFightHud.poolOff).
 */
class ResourcePools {
    /** The pools a project may turn off, with their place in System.json terms.basic (full name, abbreviation). */
    static POOLS = [
        { key: 'mp', label: 'Use MP', basic: [4, 5], fallback: 'MP' },
        { key: 'tp', label: 'Use TP', basic: [6, 7], fallback: 'TP' }
    ];

    /** The trait picker's tabs and every trait on them, by stored code, in picker order. */
    static TRAIT_TABS = [
        { id: 'rates', label: 'Rates', traits: [[11, 'Element Rate'], [12, 'Debuff Rate'], [15, 'Buff Rate'], [13, 'State Rate'], [14, 'State Resist']] },
        { id: 'param', label: 'Param', traits: [[21, 'Parameter'], [22, 'Ex-Parameter'], [23, 'Sp-Parameter']] },
        { id: 'attack', label: 'Attack', traits: [[31, 'Attack Element'], [32, 'Attack State'], [33, 'Attack Speed'], [34, 'Attack Times+'], [35, 'Attack Skill']] },
        { id: 'skill', label: 'Skill', traits: [[41, 'Add Skill Type'], [42, 'Seal Skill Type'], [43, 'Add Skill'], [44, 'Seal Skill']] },
        { id: 'equip', label: 'Equip', traits: [[51, 'Equip Weapon'], [52, 'Equip Armor'], [53, 'Lock Equip'], [54, 'Seal Equip'], [55, 'Slot Type']] },
        { id: 'other', label: 'Other', traits: [[61, 'Action Times+'], [62, 'Special Flag'], [63, 'Collapse Effect'], [64, 'Party Ability']] }
    ];

    /** Whether `key` (mp or tp) is turned off for the project. HP never is. */
    static isOff(system, key) {
        return !!system && Array.isArray(system.rrPoolsOff) && key !== 'hp' && system.rrPoolsOff.includes(key);
    }

    /** Turns a pool on or off; a project with every pool on keeps no key at all. */
    static setOff(system, key, off) {
        if (!system || key === 'hp') return;
        const list = new Set(Array.isArray(system.rrPoolsOff) ? system.rrPoolsOff : []);
        if (off) list.add(key); else list.delete(key);
        const kept = ResourcePools.POOLS.map(pool => pool.key).filter(k => list.has(k));
        if (kept.length) system.rrPoolsOff = kept; else delete system.rrPoolsOff;
    }

    /** The project's own name for a pool (Terms > Basic Status, abbreviation first), so a renamed MP reads as the project calls it. */
    static term(system, key) {
        const basic = system && system.terms && Array.isArray(system.terms.basic) ? system.terms.basic : [];
        const pool = key === 'hp' ? { basic: [2, 3], fallback: 'HP' } : ResourcePools.POOLS.find(p => p.key === key);
        if (!pool) return String(key || '').toUpperCase();
        return String(basic[pool.basic[1]] || basic[pool.basic[0]] || pool.fallback);
    }

    /**
     * A field label naming a pool by the project's term: "MP Cost" for a renamed MP reads "Mana Cost".
     * `translated` is the editor-language label; the pool's English abbreviation in it is swapped for the term.
     */
    static label(system, key, translated) {
        const fallback = key === 'hp' ? 'HP' : (ResourcePools.POOLS.find(p => p.key === key) || {}).fallback;
        const term = ResourcePools.term(system, key);
        if (!fallback || term === fallback) return translated;
        return translated.includes(fallback) ? translated.split(fallback).join(term) : `${translated} (${term})`;
    }

    /** The trait codes the picker leaves out. */
    static hiddenTraits(system) {
        return new Set(system && Array.isArray(system.rrHiddenTraits) ? system.rrHiddenTraits.map(Number).filter(Number.isFinite) : []);
    }

    static isTraitHidden(system, code) {
        return ResourcePools.hiddenTraits(system).has(Number(code));
    }

    /** Shows or hides traits in the picker; nothing hidden keeps no key. */
    static setTraitsHidden(system, codes, hidden) {
        if (!system) return;
        const set = ResourcePools.hiddenTraits(system);
        for (const code of codes) { if (hidden) set.add(Number(code)); else set.delete(Number(code)); }
        const order = ResourcePools.TRAIT_TABS.flatMap(tab => tab.traits.map(([code]) => code));
        const kept = order.filter(code => set.has(code)).concat([...set].filter(code => !order.includes(code)).sort((a, b) => a - b));
        if (kept.length) system.rrHiddenTraits = kept; else delete system.rrHiddenTraits;
    }

    /**
     * The picker's tabs as the project shows them: a tab whose every trait is hidden is left out,
     * unless `keepCode` (the trait being edited) is on it. Each tab carries `codes`, its shown codes.
     */
    static visibleTraitTabs(system, keepCode = null) {
        const hidden = ResourcePools.hiddenTraits(system);
        const tabs = ResourcePools.TRAIT_TABS.map(tab => ({
            id: tab.id, label: tab.label,
            codes: tab.traits.map(([code]) => code).filter(code => !hidden.has(code) || code === Number(keepCode))
        })).filter(tab => tab.codes.length > 0);
        // Everything hidden: the picker still opens on something rather than nothing.
        return tabs.length ? tabs : ResourcePools.TRAIT_TABS.map(tab => ({ id: tab.id, label: tab.label, codes: tab.traits.map(([code]) => code) }));
    }

    /** The first trait code a new trait starts on: the first one the project shows. */
    static firstShownCode(system) {
        return ResourcePools.visibleTraitTabs(system)[0].codes[0];
    }

    static RESERVED_POOL_IDS = new Set(['hp', 'mp', 'tp', 'time']);

    static slugifyPoolId(raw) {
        const clean = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^[^a-z]+/, '');
        const trimmed = clean.slice(0, 32);
        return trimmed && !ResourcePools.RESERVED_POOL_IDS.has(trimmed) ? trimmed : '';
    }

    static normalizePool(raw) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
        const id = ResourcePools.slugifyPoolId(raw.id);
        if (!id) return null;
        const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 40) : id;
        const abbr = typeof raw.abbr === 'string' && raw.abbr.trim() ? raw.abbr.trim().slice(0, 8) : name.slice(0, 2).toUpperCase();
        const maxRaw = raw.max && typeof raw.max === 'object' ? raw.max : {};
        let max;
        if (maxRaw.kind === 'param') {
            const paramId = Math.max(0, Math.min(7, Math.floor(Number(maxRaw.paramId) || 0)));
            const rateNum = Number(maxRaw.rate);
            const rate = Math.max(1, Math.min(10000, Math.floor(Number.isFinite(rateNum) && maxRaw.rate !== '' && maxRaw.rate !== null && maxRaw.rate !== undefined ? rateNum : 100)));
            max = { kind: 'param', paramId, rate };
        } else if (maxRaw.kind === 'formula') {
            const expr = typeof maxRaw.expr === 'string' && maxRaw.expr.trim() ? maxRaw.expr.trim().slice(0, 160) : '100';
            max = { kind: 'formula', expr };
        } else {
            const rawVal = maxRaw.value ?? raw.max;
            const numVal = Number(rawVal);
            const value = Math.max(1, Math.floor(Number.isFinite(numVal) && rawVal !== '' && rawVal !== null && rawVal !== undefined ? numVal : 100));
            max = { kind: 'fixed', value };
        }
        const hex = (v, fallback) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.trim()) ? v.trim() : fallback;
        const color = Array.isArray(raw.color)
            ? [hex(raw.color[0], '#c0392b'), hex(raw.color[1], '#e67e22')]
            : ['#c0392b', '#e67e22'];
        let start = 'empty';
        if (raw.start === 'full' || raw.start === 'empty') {
            start = raw.start;
        } else if (typeof raw.start === 'number' && Number.isFinite(raw.start)) {
            start = Math.max(0, Math.min(100, Math.round(raw.start)));
        }
        const regenRaw = raw.regen && typeof raw.regen === 'object' ? raw.regen : {};
        const regen = {
            perTurn: Number.isFinite(Number(regenRaw.perTurn)) ? Math.round(Number(regenRaw.perTurn)) : 0,
            percent: !!regenRaw.percent
        };
        const onDamage = Number.isFinite(Number(raw.onDamage)) ? Math.round(Number(raw.onDamage)) : 0;
        const keepAfterBattle = !!raw.keepAfterBattle;
        const showRaw = raw.show && typeof raw.show === 'object' ? raw.show : {};
        const show = {
            battle: showRaw.battle !== false,
            menu: !!showRaw.menu
        };
        const classes = Array.isArray(raw.classes)
            ? [...new Set(raw.classes.map(Number).filter(n => Number.isInteger(n) && n > 0))]
            : [];
        return { id, name, abbr, max, color, start, regen, onDamage, keepAfterBattle, show, classes };
    }

    static customPools(system) {
        if (!system || !Array.isArray(system.rrPools)) return [];
        const seen = new Set();
        const out = [];
        for (const raw of system.rrPools) {
            const pool = ResourcePools.normalizePool(raw);
            if (!pool || seen.has(pool.id)) continue;
            seen.add(pool.id);
            out.push(pool);
        }
        return out;
    }

    static saveCustomPools(system, pools) {
        if (!system) return;
        const seen = new Set();
        const clean = [];
        for (const raw of pools || []) {
            const pool = ResourcePools.normalizePool(raw);
            if (!pool || seen.has(pool.id)) continue;
            seen.add(pool.id);
            clean.push(pool);
        }
        if (clean.length) system.rrPools = clean; else delete system.rrPools;
    }

    static nextPoolId(system, base = 'pool') {
        const existing = new Set(ResourcePools.customPools(system).map(p => p.id));
        const root = ResourcePools.slugifyPoolId(base) || 'pool';
        if (!existing.has(root)) return root;
        let n = 2;
        while (existing.has(`${root}_${n}`)) n++;
        return `${root}_${n}`;
    }

    static addCustomPool(system, pool = {}) {
        const list = ResourcePools.customPools(system);
        const slug = ResourcePools.slugifyPoolId(pool.id);
        const id = slug && !list.some(p => p.id === slug)
            ? slug
            : ResourcePools.nextPoolId(system, pool.name || pool.id || 'stamina');
        const created = ResourcePools.normalizePool({
            name: pool.name || id.charAt(0).toUpperCase() + id.slice(1),
            abbr: pool.abbr || id.slice(0, 2).toUpperCase(),
            ...pool,
            id
        });
        list.push(created);
        ResourcePools.saveCustomPools(system, list);
        return created;
    }

    static updateCustomPool(system, index, patch) {
        const list = ResourcePools.customPools(system);
        if (index < 0 || index >= list.length) return null;
        const merged = ResourcePools.normalizePool({ ...list[index], ...patch });
        if (!merged) return null;
        if (list.some((p, i) => i !== index && p.id === merged.id)) return null;
        list[index] = merged;
        ResourcePools.saveCustomPools(system, list);
        return merged;
    }

    static removeCustomPool(system, index) {
        const list = ResourcePools.customPools(system);
        if (index < 0 || index >= list.length) return false;
        list.splice(index, 1);
        ResourcePools.saveCustomPools(system, list);
        return true;
    }

    static skillCosts(skill) {
        if (!skill || !Array.isArray(skill.rrCosts)) return [];
        const out = [];
        const seen = new Set();
        for (const row of skill.rrCosts) {
            const pool = ResourcePools.slugifyPoolId(row?.pool);
            const amount = Math.floor(Number(row?.amount) || 0);
            if (!pool || amount <= 0 || seen.has(pool)) continue;
            seen.add(pool);
            out.push({ pool, amount });
        }
        return out;
    }

    static skillCost(skill, poolId) {
        const id = ResourcePools.slugifyPoolId(poolId);
        const hit = ResourcePools.skillCosts(skill).find(c => c.pool === id);
        return hit ? hit.amount : 0;
    }

    static setSkillCost(skill, poolId, amount) {
        if (!skill) return;
        const id = ResourcePools.slugifyPoolId(poolId);
        if (!id) return;
        const value = Math.max(0, Math.floor(Number(amount) || 0));
        const list = ResourcePools.skillCosts(skill).filter(c => c.pool !== id);
        if (value > 0) list.push({ pool: id, amount: value });
        if (list.length) skill.rrCosts = list; else delete skill.rrCosts;
    }
}

if (typeof globalThis !== 'undefined') {
    globalThis.ResourcePools = ResourcePools;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = ResourcePools;
}
