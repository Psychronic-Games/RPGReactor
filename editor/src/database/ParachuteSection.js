/**
 * ParachuteSection - an armor's Parachute section (Database › Armors).
 *
 * A parachute is what a pilot who ejects comes down under (runtime/reactor_vehicles_combat.js, `putOnChute`). Worn, it
 * is used, and opens by itself on a long fall. Not worn, one of the party's is put on as the pilot leaves the aircraft,
 * or the first armor marked here when they have none, and what was in its slot goes back on once they are down. Stored
 * on the record as `rrParachute: true`; a record without it has none.
 */
(function(root) {
    'use strict';

    const read = record => !!(record && record.rrParachute);
    function write(record, on) {
        if (!record) return false;
        if (on) record.rrParachute = true; else delete record.rrParachute;
        return read(record);
    }
    const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    /** The section for an armor: `{ record, databaseManager }`. */
    function createSection(options) {
        if (typeof document === 'undefined' || !options || !options.record) return null;
        const tt = t => (root.I18n ? root.I18n.tText(t) : t), manager = options.databaseManager, record = options.record;
        const target = () => (manager && manager.getArmor ? manager.getArmor(record.id) : null) || record;
        const section = document.createElement('div');
        section.className = 'database-section rr-parachute-section';
        section.innerHTML = `
            <div class="database-section-header" data-section-key="parachute">${esc(tt('Parachute'))}</div>
            <div class="database-section-content">
                <div class="rr-controls-form">
                    <label class="rr-controls-check"><input type="checkbox" data-parachute="on"> ${esc(tt('Opens when the wearer ejects from an aircraft or falls a long way'))}</label>
                </div>
            </div>`;
        const on = section.querySelector('[data-parachute="on"]');
        on.checked = read(target());
        section.classList.toggle('rr-section-disabled', !on.checked);
        on.addEventListener('change', () => {
            const live = target();
            write(live, on.checked);
            if (live !== record) write(record, on.checked);
            section.classList.toggle('rr-section-disabled', !on.checked);
            if (manager && manager.updateArmor) manager.updateArmor(live.id, live);
        });
        return section;
    }

    const api = { read, write, createSection };
    root.RRParachute = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
