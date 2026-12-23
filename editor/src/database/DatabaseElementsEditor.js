/**
 * DatabaseElementsEditor - Database › Elements: what each element brings to an action that carries it.
 *
 * For now its Hit Animations (Database › Reactor Features › Hit Animations; the page shows while that is on): one row
 * an element, one column a result. Used when the skill or item, the enemy and the weapon set none, before System 1's
 * (runtime/reactor_hit_animations.js). Kept in System.json beside the list of names, only for what is set:
 *
 *   rrElements: { "2": { rrHitAnimations: { absorb: 58 } } }
 *
 * `elements` itself stays the list of names it is in MZ, because plugins read it as one. Names, and how many there are,
 * are edited on Database › Types.
 *
 * The pure half (read, write, trim) has no DOM and is what the tests drive.
 */
class DatabaseElementsEditor {
    static FIELD = 'rrElements';

    constructor(databaseManager, projectController, commonUI) {
        this.databaseManager = databaseManager;
        this.projectController = projectController;
        this.commonUI = commonUI;
    }

    static get hitAnimations() {
        return typeof RRHitAnimations !== 'undefined' ? RRHitAnimations : require('./HitAnimationsSection.js');
    }

    /** The animations an element sets, by result. */
    static read(system, elementId) {
        return DatabaseElementsEditor.hitAnimations.read(system?.[DatabaseElementsEditor.FIELD]?.[elementId]);
    }

    /** Sets one of an element's animations (0 takes it off); nothing is kept for an element that sets none. */
    static write(system, elementId, key, animationId) {
        const { hitAnimations, FIELD } = DatabaseElementsEditor;
        if (!system || !(elementId > 0) || !hitAnimations.keys('element').includes(key)) return;
        const all = Object.assign({}, system[FIELD]), record = Object.assign({}, all[elementId]);
        hitAnimations.write(record, key, animationId);
        if (Object.keys(record).length) all[elementId] = record; else delete all[elementId];
        if (Object.keys(all).length) system[FIELD] = all; else delete system[FIELD];
    }

    /** Drops the settings of elements past the last one, so a later element with that number starts clean. */
    static trim(system) {
        const all = system?.[DatabaseElementsEditor.FIELD];
        if (!all) return;
        for (const id of Object.keys(all)) if (!(Number(id) < (system.elements || []).length)) delete all[id];
        if (!Object.keys(all).length) delete system[DatabaseElementsEditor.FIELD];
    }

    show(container, { select } = {}) {
        const tt = text => (window.I18n ? window.I18n.tText(text) : text);
        const { hitAnimations } = DatabaseElementsEditor;
        const system = this.databaseManager.getSystem() || {};
        const names = Array.isArray(system.elements) ? system.elements : [];
        const keys = hitAnimations.keys('element');
        container.innerHTML = `
            <div class="rr-elements-page">
                <div class="database-section">
                    <div class="database-section-header" data-section-key="elementHitAnimations">${rrEscapeHtml(tt('Hit Animations'))}</div>
                    <div class="database-section-content">
                        <div class="rr-elements-note">${rrEscapeHtml(tt('Plays on the target when a hit of this element lands, unless the skill, item, enemy or weapon sets its own. Empty: System 1.'))}</div>
                        ${names.length > 1 ? `<div class="rr-elements-scroll"><table class="rr-elements-table">
                            <thead><tr><th scope="col">${rrEscapeHtml(tt('Elements'))}</th>${keys.map(key => `<th scope="col">${rrEscapeHtml(tt(hitAnimations.LABELS[key]))}</th>`).join('')}</tr></thead>
                            <tbody data-rr-i18n-skip>${names.slice(1).map((name, offset) => `
                                <tr data-element="${offset + 1}">
                                    <th scope="row"><span class="rr-elements-id">${String(offset + 1).padStart(2, '0')}</span>${this.commonUI.nameHtml(name || '', { size: 16 })}</th>
                                    ${keys.map(key => `<td><button type="button" class="database-field-value rr-element-animation" data-hit="${key}"></button></td>`).join('')}
                                </tr>`).join('')}</tbody>
                        </table></div>` : `<div class="rr-elements-note">${rrEscapeHtml(tt('No elements are named in Database › Types.'))}</div>`}
                    </div>
                </div>
            </div>`;
        const animations = (this.databaseManager.getAnimations?.() || []).filter(Boolean);
        container.querySelectorAll('.rr-elements-table tbody tr').forEach(row => {
            const id = Number(row.dataset.element);
            row.querySelectorAll('.rr-element-animation').forEach(button => {
                const key = button.dataset.hit;
                const show = () => {
                    const set = DatabaseElementsEditor.read(system, id)[key] || 0;
                    button.textContent = set ? AnimationPickerModal.label(animations, set) : '–';
                    button.title = set ? button.textContent : '';
                    button.setAttribute('aria-label', `${window.RRIconCodes?.strip(names[id]) || id}, ${tt(hitAnimations.LABELS[key])}: ${set ? button.textContent : tt('None')}`);
                    button.classList.toggle('rr-element-unset', !set);
                };
                button.addEventListener('click', () => AnimationPickerModal.open({
                    databaseManager: this.databaseManager,
                    projectManager: this.projectController,
                    currentId: DatabaseElementsEditor.read(system, id)[key] || 0,
                    title: tt(hitAnimations.LABELS[key]),
                    onPick: animationId => {
                        DatabaseElementsEditor.write(system, id, key, animationId);
                        this.databaseManager.mutationGeneration = (this.databaseManager.mutationGeneration || 0) + 1;
                        show();
                    }
                }));
                show();
            });
        });
        if (select) container.querySelector(`tr[data-element="${Number(select)}"]`)?.scrollIntoView({ block: 'center' });
    }
}

if (typeof window !== 'undefined') window.DatabaseElementsEditor = DatabaseElementsEditor;
if (typeof module !== 'undefined' && module.exports) module.exports = DatabaseElementsEditor;
