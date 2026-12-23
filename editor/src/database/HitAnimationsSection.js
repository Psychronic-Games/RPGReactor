/**
 * HitAnimationsSection - the Hit Animations section of a skill, an item, a weapon or an enemy, and the project's own
 * on System 1 (Database › Reactor Features › Hit Animations, off by default).
 *
 * Which animation plays on the target when a hit lands, by what came of it, and which attack animation a critical
 * attack shows (runtime/reactor_hit_animations.js). Stored on the record, and on System.json, as
 *
 *   rrHitAnimations: { hit?, critical?, drain?, absorb?, barrier?, attackCritical? }
 *
 * animation ids, only those that are set; with none set the record has no such key. An unset one falls to the next in
 * line: the skill or item, the enemy, the weapon, the element (Database › Elements), the project's. A skill or an item
 * has no `attackCritical`: it is the attack animation of whoever attacks. An element has only `absorb`.
 *
 * The pure half (keys, read, write, references) has no DOM and is what the tests drive; createSection builds the section.
 */
(function(root) {
    'use strict';

    const FIELD = 'rrHitAnimations';
    const LABELS = Object.freeze({
        hit: 'Normal Hit', critical: 'Critical Hit', drain: 'Draining Hit', absorb: 'Absorbed Hit', barrier: 'Blocked by a Barrier',
        attackCritical: 'Critical Attack'
    });
    const KEYS = Object.freeze(Object.keys(LABELS));
    const UPDATE = Object.freeze({ skill: 'updateSkill', item: 'updateItem', weapon: 'updateWeapon', enemy: 'updateEnemy' });

    /** The keys a kind of record offers ('skill', 'item', 'weapon', 'enemy', 'element' or 'system'). */
    function keys(kind) {
        if (kind === 'element') return ['absorb'];
        return ['skill', 'item'].includes(kind) ? KEYS.filter(key => key !== 'attackCritical') : KEYS.slice();
    }

    /** The animations a record sets, by key. */
    function read(record) {
        const own = record && record[FIELD], out = {};
        for (const key of KEYS) { const id = Math.floor(Number(own && own[key])); if (id > 0) out[key] = id; }
        return out;
    }

    /** Sets one animation (0 takes it off); the record keeps the key only while it sets one. */
    function write(record, key, id) {
        if (!record || !KEYS.includes(key)) return;
        const next = read({ [FIELD]: Object.assign({}, record[FIELD], { [key]: id }) });
        if (Object.keys(next).length) record[FIELD] = next; else delete record[FIELD];
    }

    function on(databaseManager) {
        const features = root.ReactorFeatures;
        return !!features && features.on('hitAnimations', (databaseManager && databaseManager.getSystem && databaseManager.getSystem()) || {});
    }

    const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    /** The section: `{ kind, record, databaseManager, projectManager }`, or null while the feature is off. */
    function createSection(options) {
        if (typeof document === 'undefined' || !options || !options.record || !on(options.databaseManager)) return null;
        const tt = text => (root.I18n ? root.I18n.tText(text) : text);
        const { kind, record, databaseManager: manager, projectManager } = options;
        const animations = () => (manager.getAnimations ? manager.getAnimations() : []).filter(Boolean);
        const label = id => (id ? root.AnimationPickerModal.label(animations(), id) : tt(kind === 'system' ? 'None' : 'Default'));
        const help = kind === 'system'
            ? 'Plays on the target when a hit lands. Used when the skill, item, enemy, weapon and element set none.'
            : 'Plays on the target when a hit lands. Default: the first set of skill or item, enemy, weapon, element and System 1.';
        const section = document.createElement('div');
        section.className = 'database-section rr-hit-animations-section';
        section.innerHTML = `
            <div class="database-section-header" data-section-key="hitAnimations">${esc(tt('Hit Animations'))}</div>
            <div class="database-section-content">
                <div class="rr-controls-form">
                    <span class="rr-controls-span" style="color: var(--color-text-muted); font-size: 11px;">${esc(tt(help))}</span>
                    ${keys(kind).map(key => `<label${key === 'attackCritical' ? ` title="${esc(tt('Shown in place of the attack animation when the attack is going to be critical.'))}"` : ''}>${esc(tt(LABELS[key]))}</label><div class="rr-controls-inline"><button type="button" class="database-field-value rr-hit-animation" data-hit="${key}" data-rr-i18n-skip></button></div>`).join('')}
                </div>
            </div>`;
        const buttons = Array.from(section.querySelectorAll('.rr-hit-animation'));
        const show = () => { const set = read(record); for (const button of buttons) button.textContent = label(set[button.dataset.hit] || 0); };
        for (const button of buttons) button.addEventListener('click', () => {
            const key = button.dataset.hit;
            root.AnimationPickerModal.open({
                databaseManager: manager,
                projectManager,
                currentId: read(record)[key] || 0,
                title: tt(LABELS[key]),
                onPick: id => {
                    write(record, key, id);
                    if (kind === 'system') manager.mutationGeneration = (manager.mutationGeneration || 0) + 1;
                    else manager[UPDATE[kind]](record.id, record);
                    show();
                }
            });
        });
        show();
        return section;
    }

    const api = { FIELD, KEYS, LABELS, keys, read, write, on, createSection };
    root.RRHitAnimations = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
