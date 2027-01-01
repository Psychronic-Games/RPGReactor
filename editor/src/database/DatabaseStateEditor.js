/**
 * DatabaseStateEditor - Editor for managing state database entries
 * Handles display and editing of state properties including duration, restrictions, traits, and messages
 */

class DatabaseStateEditor {
    constructor(databaseManager, projectManager, commonUI, parentEditor) {
        this.databaseManager = databaseManager;
        this.projectManager = projectManager;
        this.commonUI = commonUI;
        this.parentEditor = parentEditor;
        this.currentState = null;
        this.traitEditor = new DatabaseTraitEditor(databaseManager, commonUI);
        this.traitsClipboard = null;
    }

    showStateDetail(container, state) {
        const isCurrentDetail = this.parentEditor?.captureDetailContext?.() || (() => true);
        this.currentState = state;
        const wrapper = document.createElement('div');
        wrapper.style.display = 'flex';
        wrapper.style.flexDirection = 'column';
        wrapper.style.height = '100%';
        wrapper.style.padding = '16px';
        wrapper.style.overflowY = 'auto';

        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const restrictionNames = ['None', 'Attack Enemy', 'Attack Anyone', 'Attack Ally', 'Cannot Move'].map(tt);
        const removalNames = ['None', 'End of Action', 'End of Turn'].map(tt);
        // The elements the state's damage over time carries (its Regeneration
        // Rate traits and a plugin's stored slip), rated like a skill's.
        const elementNames = this.databaseManager.getSystem()?.elements || [];
        const slipElementField = ActionElements.fieldHtml('state', state.id, elementNames, ActionElements.stateDamage(state), '',
            tt('The elements this state’s damage over time carries, rated against the afflicted battler the way a skill’s elements are. Healing over time is not affected.'));
        // With VisuMZ_1_ElementStatusCore enabled, how two or more slip
        // elements combine: the plugin's own <Multi-Element Rule> tag, kept
        // in the Note, which it reads from the state as it does from a skill.
        const elementPlugin = this.elementStatusCorePlugin();
        let slipRuleRow = '';
        if (elementPlugin) {
            const current = ActionElements.ruleFromNote(state.note);
            const projectRule = ActionElements.MULTI_RULES.find(entry => entry.key === ActionElements.projectRule(elementPlugin));
            const options = [`<option value="" ${current ? '' : 'selected'}>${this.escapeHTML(`${tt('Default')} (${tt(projectRule.label)})`)}</option>`]
                .concat(ActionElements.MULTI_RULES.map(entry => `<option value="${entry.key}" ${current === entry.key ? 'selected' : ''}>${this.escapeHTML(tt(entry.label))}</option>`));
            slipRuleRow = `
                    <div class="db-row-cols">
                        <span class="db-col" aria-hidden="true"></span>
                        <span class="db-col">
                            <label>${tt('Multi-Element Rule')}</label>
                            <select class="database-field-value" data-slip-rule-state-id="${state.id}" title="${this.escapeHTML(tt('How two or more slip elements combine, as Element Status Core rules them. Stored in the Note as a <Multi-Element Rule> tag; Default uses the plugin’s setting.'))}">
                                ${options.join('')}
                            </select>
                        </span>
                    </div>`;
        }

        // General Settings with icon
        const generalSection = document.createElement('div');
        generalSection.className = 'database-section state-general-section';
        generalSection.innerHTML = `
            <div class="database-section-header" data-section-key="general">${tt('General')}</div>
            <div class="database-section-content"><div class="db-general-grid">
                <div style="display: flex; flex-direction: column; align-items: center; gap: 6px;">
                    <label style="font-size: 11px; color: var(--color-text-muted); font-weight: 600;">${tt('Icon')}</label>
                    <div id="state-icon-container-${state.id}"></div>
                </div>
                <div class="db-form">
                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('Name')}</label>
                            <input type="text" class="database-field-value" value="${this.escapeHTML(state.name || '')}" data-field="name" data-state-id="${state.id}">
                        </span>
                    </div>
                    <div class="db-row-cols db-row-grow">
                        <span class="db-col">
                            <label>${tt('Description')}</label>
                            <textarea class="database-field-value" rows="2" data-field="description" data-state-id="${state.id}" data-rr-textcodes="help">${this.escapeHTML(state.description || '')}</textarea>
                            <div data-rr-textcodes-panel="help" style="margin-top: 4px;"></div>
                        </span>
                    </div>
                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('Priority')}</label>
                            <input type="number" class="database-field-value" value="${this.escapeHTML(state.priority != null ? state.priority : 50)}" min="0" max="100" data-field="priority" data-state-id="${state.id}">
                        </span>
                        <span class="db-col">
                            <label>${tt('Restriction')}</label>
                            <select class="database-field-value" data-field="restriction" data-state-id="${state.id}">
                                ${restrictionNames.map((name, idx) => `<option value="${idx}" ${state.restriction === idx ? 'selected' : ''}>${name}</option>`).join('')}
                            </select>
                        </span>
                    </div>
                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('[SV] Overlay')}</label>
                            <select class="database-field-value" data-field="overlay" data-state-id="${state.id}">
                                ${['None', 'Poison', 'Blind', 'Silence¦status', 'Rage', 'Confusion', 'Fascination', 'Sleep', 'Paralyze', 'Curse', 'Fear'].map((name, idx) => `<option value="${idx}" ${(state.overlay || 0) === idx ? 'selected' : ''}>${tt(name)}</option>`).join('')}
                            </select>
                        </span>
                        <!-- The state's motion is set in its Motion section; this column holds its slip elements. -->
                        <span class="db-col">
                            <label>${tt('Slip Damage Elements')}</label>
                            ${slipElementField}
                        </span>
                    </div>${slipRuleRow}
                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('Flash While Active')}</label>
                            <span class="state-flash-host"></span>
                        </span>
                        <span class="db-col" aria-hidden="true"></span>
                    </div>
                </div></div>
            </div>
        `;
        // The colours a battler keeps while it has the state.
        if (window.TargetFlashDialog) generalSection.querySelector?.('.state-flash-host')?.append(window.TargetFlashDialog.button({
            title: 'Flash While Active', none: 'None', preset: 'frozen', prefix: 'state-flash', lasting: true,
            help: 'The battler keeps these colors for as long as it has the state, on the battle screen. Other flashes show over them. With several such states, the one with the highest priority shows.',
            get: () => state.rrFlash || null,
            set: record => {
                if (record) state.rrFlash = record;
                else delete state.rrFlash;
                this.databaseManager.updateState(state.id, state);
            }
        }));
        // General flows into the two-column grid with the other sections

        // Add icon to the designated container after DOM ready
        setTimeout(() => {
            if (!isCurrentDetail()) return;
            const iconContainer = document.getElementById(`state-icon-container-${state.id}`);
            if (iconContainer) {
                // 'states', not 'skills': the preview's own wrapper carries the
                // click handler, and the type it is given decides which table
                // selectIcon writes back to.
                this.parentEditor.addDatabasePreview(iconContainer, state, 'states');
            }
        }, 0);

        const gridWrapper = document.createElement('div');
        gridWrapper.className = 'database-sections-grid database-state-grid';

        // Duration Settings
        const durationSection = document.createElement('div');
        durationSection.className = 'database-section state-duration-section';
        const showTurns = (state.autoRemovalTiming || 0) > 0;
        durationSection.innerHTML = `
            <div class="database-section-header" data-section-key="duration">${tt('Duration')}</div>
            <div class="database-section-content">
                <div class="state-duration-form">
                    <label class="state-duration-row">
                        <span>${tt('Auto-Remove:')}</span>
                        <select class="database-field-value" data-field="autoRemovalTiming" data-state-id="${state.id}" id="state-auto-remove-${state.id}">
                            ${removalNames.map((name, idx) => `<option value="${idx}" ${state.autoRemovalTiming === idx ? 'selected' : ''}>${name}</option>`).join('')}
                        </select>
                    </label>
                    <div id="state-turns-row-${state.id}" class="state-duration-dependent" style="${showTurns ? '' : 'display: none;'}">
                        <label class="state-duration-row">
                            <span>${tt('Min Turns:')}</span>
                            <input type="number" class="database-field-value database-field-value-small" value="${this.escapeHTML(state.minTurns || 1)}" min="1" data-field="minTurns" data-state-id="${state.id}">
                        </label>
                        <label class="state-duration-row">
                            <span>${tt('Max Turns:')}</span>
                            <input type="number" class="database-field-value database-field-value-small" value="${this.escapeHTML(state.maxTurns || 1)}" min="1" data-field="maxTurns" data-state-id="${state.id}">
                        </label>
                    </div>
                    <label class="state-duration-row state-duration-check-row">
                        <input type="checkbox" class="system-checkbox" ${state.removeByDamage ? 'checked' : ''} data-field="removeByDamage" data-state-id="${state.id}" id="state-rbd-${state.id}">
                        <span>${tt('Remove by Damage:')}</span>
                    </label>
                    <div id="state-chance-row-${state.id}" class="state-duration-dependent" style="${state.removeByDamage ? '' : 'display: none;'}">
                        <label class="state-duration-row">
                            <span>${tt('Chance by Damage:')}</span>
                            <span class="state-duration-number">
                            <input type="number" class="database-field-value database-field-value-small" value="${this.escapeHTML(state.chanceByDamage != null ? state.chanceByDamage : 100)}" min="0" max="100" data-field="chanceByDamage" data-state-id="${state.id}">
                                <span>%</span>
                            </span>
                        </label>
                    </div>
                    <label class="state-duration-row state-duration-check-row">
                        <input type="checkbox" class="system-checkbox" ${state.removeAtBattleEnd ? 'checked' : ''} data-field="removeAtBattleEnd" data-state-id="${state.id}">
                        <span>${tt('Remove at Battle End:')}</span>
                    </label>
                    <label class="state-duration-row state-duration-check-row">
                        <input type="checkbox" class="system-checkbox" ${state.removeByWalking ? 'checked' : ''} data-field="removeByWalking" data-state-id="${state.id}" id="state-rbw-${state.id}">
                        <span>${tt('Remove by Walking:')}</span>
                    </label>
                    <div id="state-steps-row-${state.id}" class="state-duration-dependent" style="${state.removeByWalking ? '' : 'display: none;'}">
                        <label class="state-duration-row">
                            <span>${tt('Steps to Remove:')}</span>
                            <input type="number" class="database-field-value database-field-value-small" value="${this.escapeHTML(state.stepsToRemove != null ? state.stepsToRemove : 100)}" min="0" data-field="stepsToRemove" data-state-id="${state.id}">
                        </label>
                    </div>
                    <label class="state-duration-row state-duration-check-row">
                        <input type="checkbox" class="system-checkbox" ${state.removeByRestriction ? 'checked' : ''} data-field="removeByRestriction" data-state-id="${state.id}">
                        <span>${tt('Remove by Restriction:')}</span>
                    </label>
                </div>
            </div>
        `;

        // Messages Section
        const messagesSection = document.createElement('div');
        messagesSection.className = 'database-section state-messages-section';
        messagesSection.innerHTML = `
            <div class="database-section-header" data-section-key="messages">${tt('Messages')}</div>
            <div class="database-section-content">
                <div class="state-message-help"><code>%1</code><span>= ${tt('Actor')} / ${tt('Enemy')} ${tt('Name')}</span></div>
                <div class="state-message-row">
                    <label for="state-message1-${state.id}" class="database-field-label">${tt('Actor Afflicted:')}</label>
                    <input id="state-message1-${state.id}" type="text" class="database-field-value" value="${this.escapeHTML(state.message1 || '')}" data-field="message1" data-state-id="${state.id}" data-rr-textcodes="battlelog:stateMessage">
                </div>
                <div class="state-message-row">
                    <label for="state-message2-${state.id}" class="database-field-label">${tt('Enemy Afflicted:')}</label>
                    <input id="state-message2-${state.id}" type="text" class="database-field-value" value="${this.escapeHTML(state.message2 || '')}" data-field="message2" data-state-id="${state.id}" data-rr-textcodes="battlelog:stateMessage">
                </div>
                <div class="state-message-row">
                    <label for="state-message3-${state.id}" class="database-field-label">${tt('State Persists:')}</label>
                    <input id="state-message3-${state.id}" type="text" class="database-field-value" value="${this.escapeHTML(state.message3 || '')}" data-field="message3" data-state-id="${state.id}" data-rr-textcodes="battlelog:stateMessage">
                </div>
                <div class="state-message-row">
                    <label for="state-message4-${state.id}" class="database-field-label">${tt('State Removed:')}</label>
                    <input id="state-message4-${state.id}" type="text" class="database-field-value" value="${this.escapeHTML(state.message4 || '')}" data-field="message4" data-state-id="${state.id}" data-rr-textcodes="battlelog:stateMessage">
                </div>
                <div style="font-size: 11px; color: var(--color-text-muted); margin-top: 6px;">${tt('%1 = name of the affected battler. %2 is not replaced here.')}</div>
                <div data-rr-textcodes-panel="battlelog:stateMessage"></div>
            </div>
        `;

        // Traits Section
        const traitsSection = document.createElement('div');
        traitsSection.className = 'database-section state-traits-section';
        traitsSection.setAttribute('tabindex', '0');
        traitsSection.style.outline = 'none';
        traitsSection.innerHTML = `
            <div class="database-section-header" data-section-key="traits">${tt('Traits')}</div>
            <div class="database-section-content">
                ${this.buildTraitsTable(state)}
            </div>
        `;

        // Note Section
        const noteSection = document.createElement('div');
        noteSection.className = 'database-section state-note-section';
        noteSection.innerHTML = `
            <div class="database-section-header" data-section-key="note">${tt('Note')}</div>
            <div class="database-section-content">
                <textarea class="database-field-value" rows="4" style="width: 100%;" data-field="note" data-state-id="${state.id}">${rrEscapeHtml(state.note)}</textarea>
            </div>
        `;

        const durationNotes = document.createElement('div');
        durationNotes.className = 'state-duration-notes';
        // Combat settings grouped by shared rules, Tactical movement and Action attacks.
        const tacticsSection = window.RRTactics?.createSection({ kind: 'state', record: state, databaseManager: this.databaseManager });
        durationNotes.append(...[durationSection, tacticsSection, noteSection].filter(Boolean));
        // Match keyboard/reading order to the two visual rows. The lower-right
        // cards wrap independently before the whole page becomes one column.
        gridWrapper.append(generalSection, traitsSection, messagesSection, durationNotes);
        wrapper.appendChild(gridWrapper);
        container.appendChild(wrapper);

        // Add event listeners
        setTimeout(() => {
            if (!isCurrentDetail()) return;
            this.attachFieldListeners(container, state);
            this.attachTraitListeners(container, state);
            ActionElements.bindTriggers(container, {
                names: elementNames,
                listOnly: true,
                record: id => { const record = this.databaseManager.getState(parseInt(id)); return record ? { damage: ActionElements.stateDamage(record), note: '' } : {}; },
                onChange: (id, ids) => this.updateSlipElements(parseInt(id), ids)
            });
            this.attachSlipRuleListeners(container, state);
        }, 0);
    }

    /** VisuMZ_1_ElementStatusCore's entry when the project enables it, else null. */
    elementStatusCorePlugin() {
        const project = this.projectManager?.getCurrentProject?.();
        const reader = window.RRTextCodes?.readManifest;
        if (!project?.path || typeof reader !== 'function') return null;
        const plugins = reader(project.path);
        return Array.isArray(plugins)
            ? plugins.find(plugin => plugin && plugin.name === 'VisuMZ_1_ElementStatusCore' && plugin.status === true) || null
            : null;
    }

    /**
     * The Multi-Element Rule dropdown edits the Note: a choice rewrites the
     * tag in the textarea and fires its `change`, so the note is saved by
     * the listener that saves a typed one; typing a tag moves the dropdown.
     */
    attachSlipRuleListeners(container, state) {
        const select = container.querySelector(`[data-slip-rule-state-id="${state.id}"]`);
        const note = container.querySelector(`textarea[data-field="note"][data-state-id="${state.id}"]`);
        if (!select || !note) return;
        select.addEventListener('change', () => {
            const next = ActionElements.writeRuleToNote(note.value, select.value);
            // An unchanged note is not saved again, so it does not mark the database modified.
            if (next === note.value) return;
            note.value = next;
            note.dispatchEvent(new Event('change', { bubbles: true }));
        });
        note.addEventListener('input', () => {
            const key = ActionElements.ruleFromNote(note.value);
            // The select shim repaints its trigger on a value write.
            if (select.value !== key) select.value = key;
        });
    }

    // ==========================================
    // TRAIT TABLE BUILDER
    // ==========================================

    buildTraitsTable(state) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        return `
            <table class="traits-table" id="state-traits-table-${state.id}">
                <thead>
                    <tr>
                        <th class="trait-indicator-heading" aria-hidden="true"></th><th scope="col">${tt('Type')}</th>
                        <th>${tt('Content')}</th>
                    </tr>
                </thead>
                <tbody>
                    ${state.traits && state.traits.length > 0 ?
                        state.traits.map((trait, idx) => `
                            <tr class="trait-row" data-trait-index="${idx}" style="cursor: pointer;">
                                <td class="trait-indicator" style="width: 3px; padding: 0; border: none; background: transparent; transition: background-color 0.1s;"></td>
                                <td>${rrEscapeHtml(this.commonUI.getTraitName(trait.code))}</td>
                                <td>${this.commonUI.getTraitValueHtml(trait)}</td>
                            </tr>
                        `).join('') :
                        `<tr><td style="width: 3px; padding: 0; border: none; background: transparent;"></td><td colspan="2" style="text-align: center; color: var(--color-text-muted); font-style: italic; padding: 12px;">${tt('No traits (right-click to add)')}</td></tr>`}
                </tbody>
            </table>
            <div class="trait-action-buttons">
                <button class="trait-btn-add rr-btn-chip">${tt('Add')}</button>
                <button class="trait-btn-edit rr-btn-chip" disabled>${tt('Edit')}</button>
                <button class="trait-btn-copy rr-btn-chip" disabled>${tt('Copy')}</button>
                <button class="trait-btn-paste rr-btn-chip">${tt('Paste')}</button>
                <button class="trait-btn-delete rr-btn-chip" disabled>${tt('Delete')}</button>
            </div>
        `;
    }

    // ==========================================
    // FIELD LISTENERS
    // ==========================================

    attachFieldListeners(container, state) {
        // Text, number, and textarea inputs
        const editableFields = container.querySelectorAll('[data-state-id]');
        editableFields.forEach(field => {
            field.addEventListener('change', (e) => {
                const fieldName = e.target.dataset.field;
                const stateId = parseInt(e.target.dataset.stateId);
                if (!fieldName) return;

                let value;
                if (e.target.type === 'checkbox') {
                    value = e.target.checked;
                } else if (e.target.type === 'number') {
                    value = parseInt(e.target.value) || 0;
                    // A state lasts at least one turn: an emptied box stores the 1 the page shows.
                    if (fieldName === 'minTurns' || fieldName === 'maxTurns') {
                        value = Math.max(1, value);
                        e.target.value = String(value);
                    }
                } else if (e.target.tagName === 'SELECT') {
                    value = parseInt(e.target.value);
                } else {
                    value = e.target.value;
                }

                this.updateStateField(stateId, fieldName, value);

                // Toggle conditional visibility
                if (fieldName === 'autoRemovalTiming') {
                    const turnsRow = document.getElementById(`state-turns-row-${stateId}`);
                    if (turnsRow) turnsRow.style.display = value > 0 ? '' : 'none';
                }
                if (fieldName === 'removeByDamage') {
                    const chanceRow = document.getElementById(`state-chance-row-${stateId}`);
                    if (chanceRow) chanceRow.style.display = value ? '' : 'none';
                }
                if (fieldName === 'removeByWalking') {
                    const stepsRow = document.getElementById(`state-steps-row-${stateId}`);
                    if (stepsRow) stepsRow.style.display = value ? '' : 'none';
                }
            });
        });
    }

    // ==========================================
    // TRAIT INTERACTION & CRUD
    // ==========================================

    attachTraitListeners(container, state) {
        const table = container.querySelector(`#state-traits-table-${state.id}`);
        if (!table) return;

        const section = table.closest('.database-section');
        this.setupTraitInteraction(table, state);
        this.setupTraitsContextMenu(table, state);
        if (section) {
            this.setupTraitActionButtons(section, table, state);
            this.setupTraitKeyboardShortcuts(section, table, state);
        }
    }

    setupTraitInteraction(table, state) {
        const rows = table.querySelectorAll('.trait-row');

        rows.forEach(row => {
            const indicator = row.querySelector('.trait-indicator');
            const contentCells = Array.from(row.querySelectorAll('td:not(.trait-indicator)'));

            row.addEventListener('mouseenter', () => {
                if (indicator) indicator.style.setProperty('background-color', 'var(--color-accent-bright)', 'important');
                contentCells.forEach(cell => cell.style.setProperty('background-color', 'var(--color-bg-selected)', 'important'));
            });

            row.addEventListener('mouseleave', () => {
                if (indicator && !row.classList.contains('selected')) {
                    indicator.style.setProperty('background-color', 'transparent', 'important');
                }
                if (!row.classList.contains('selected')) {
                    contentCells.forEach(cell => cell.style.setProperty('background-color', '', 'important'));
                }
            });

            row.addEventListener('click', () => {
                rows.forEach(r => {
                    r.classList.remove('selected');
                    const ind = r.querySelector('.trait-indicator');
                    if (ind) ind.style.setProperty('background-color', 'transparent', 'important');
                    Array.from(r.querySelectorAll('td:not(.trait-indicator)')).forEach(cell =>
                        cell.style.setProperty('background-color', '', 'important'));
                });
                row.classList.add('selected');
                if (indicator) indicator.style.setProperty('background-color', 'var(--color-accent-bright)', 'important');
                contentCells.forEach(cell => cell.style.setProperty('background-color', 'var(--color-bg-selected)', 'important'));

                const section = table.closest('.database-section');
                if (section) section.focus();
                this.updateTraitButtonStates(section);
            });

            // Double-click to edit
            row.addEventListener('dblclick', () => {
                const traitIndex = parseInt(row.dataset.traitIndex);
                this.editTrait(state, traitIndex);
            });
        });
    }

    setupTraitActionButtons(section, table, entry) {
        const btnAdd = section.querySelector('.trait-btn-add');
        const btnEdit = section.querySelector('.trait-btn-edit');
        const btnCopy = section.querySelector('.trait-btn-copy');
        const btnPaste = section.querySelector('.trait-btn-paste');
        const btnDelete = section.querySelector('.trait-btn-delete');


        btnAdd.addEventListener('click', () => this.addTrait(entry));
        btnEdit.addEventListener('click', () => {
            const idx = this.getSelectedTraitIndex(table);
            if (idx !== null) this.editTrait(entry, idx);
        });
        btnCopy.addEventListener('click', () => {
            const idx = this.getSelectedTraitIndex(table);
            if (idx !== null) {
                this.copyTrait(entry, idx);
                this.updateTraitButtonStates(section);
            }
        });
        btnPaste.addEventListener('click', () => {
            this.pasteTrait(entry, this.getSelectedTraitIndex(table));
        });
        btnDelete.addEventListener('click', () => {
            const idx = this.getSelectedTraitIndex(table);
            if (idx !== null) this.deleteTrait(entry, idx);
        });
    }

    getSelectedTraitIndex(table) {
        const selected = table.querySelector('.trait-row.selected');
        return selected ? parseInt(selected.dataset.traitIndex) : null;
    }

    updateTraitButtonStates(section) {
        if (!section) return;
        const table = section.querySelector('.traits-table');
        const hasSelection = table && table.querySelector('.trait-row.selected');

        const setBtn = (btn, enabled) => {
            if (!btn) return;
            btn.disabled = !enabled;
        };

        setBtn(section.querySelector('.trait-btn-edit'), hasSelection);
        setBtn(section.querySelector('.trait-btn-copy'), hasSelection);
        setBtn(section.querySelector('.trait-btn-paste'), true);
        setBtn(section.querySelector('.trait-btn-delete'), hasSelection);
    }

    setupTraitKeyboardShortcuts(section, table, entry) {
        section.addEventListener('keydown', (e) => {
            const idx = this.getSelectedTraitIndex(table);

            if (e.key === 'Delete' && idx !== null) {
                e.preventDefault();
                e.stopPropagation();
                this.deleteTrait(entry, idx);
                return;
            }

            if (e.key === 'Enter' && idx !== null) {
                e.preventDefault();
                e.stopPropagation();
                this.editTrait(entry, idx);
                return;
            }

            if (!e.ctrlKey && !e.metaKey) return;

            if (e.key === 'c' && idx !== null) {
                e.preventDefault();
                e.stopPropagation();
                this.copyTrait(entry, idx);
                this.updateTraitButtonStates(section);
            } else if (e.key === 'x' && idx !== null) {
                e.preventDefault();
                e.stopPropagation();
                this.cutTrait(entry, idx);
            } else if (e.key === 'v') {
                e.preventDefault();
                e.stopPropagation();
                this.pasteTrait(entry, idx);
            }
        });
    }

    setupTraitsContextMenu(table, state) {
        table.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            const tt = text => window.I18n ? window.I18n.tText(text) : text;

            const row = e.target.closest('.trait-row');
            const traitIndex = row ? parseInt(row.dataset.traitIndex) : null;

            const existingMenu = document.getElementById('traits-context-menu');
            if (existingMenu) existingMenu.remove();

            const menu = document.createElement('div');
            menu.id = 'traits-context-menu';
            menu.style.cssText = `
                position: fixed;
                left: ${e.clientX}px;
                top: ${e.clientY}px;
                background: var(--color-bg-menubar);
                border: 1px solid var(--color-border);
                border-radius: 4px;
                padding: 4px 0;
                z-index: 10000;
                min-width: 150px;
                box-shadow: 0 4px 8px rgba(0, 0, 0, 0.3);
            `;

            const menuItems = [
                { label: 'Add', action: () => this.addTrait(state), enabled: true },
                { label: 'Edit', action: () => this.editTrait(state, traitIndex), enabled: traitIndex !== null },
                { label: 'Cut', action: () => this.cutTrait(state, traitIndex), enabled: traitIndex !== null },
                { label: 'Copy', action: () => this.copyTrait(state, traitIndex), enabled: traitIndex !== null },
                { label: 'Paste', action: () => this.pasteTrait(state, traitIndex), enabled: true },
                { label: 'Delete', action: () => this.deleteTrait(state, traitIndex), enabled: traitIndex !== null },
            ];

            menuItems.forEach(item => {
                const menuItem = document.createElement('div');
                menuItem.textContent = tt(item.label);
                menuItem.style.cssText = `
                    padding: 8px 16px;
                    cursor: ${item.enabled ? 'pointer' : 'not-allowed'};
                    color: ${item.enabled ? 'var(--color-text-strong)' : 'var(--color-text-dim)'};
                    transition: background 0.1s;
                `;

                if (item.enabled) {
                    menuItem.addEventListener('mouseenter', () => { menuItem.style.background = 'var(--color-border)'; });
                    menuItem.addEventListener('mouseleave', () => { menuItem.style.background = 'transparent'; });
                    menuItem.addEventListener('click', () => { item.action(); menu.remove(); });
                }

                menu.appendChild(menuItem);
            });

            document.body.appendChild(menu);

            const closeMenu = () => {
                menu.remove();
                document.removeEventListener('click', closeMenu);
            };
            setTimeout(() => document.addEventListener('click', closeMenu), 0);
        });
    }

    addTrait(state) {
        if (!state.traits) state.traits = [];

        this.traitEditor.showTraitEditorModal(state, -1, (updatedEntry) => {
            this.databaseManager.updateState(updatedEntry.id, updatedEntry);
            this.refreshStateDetail(updatedEntry);
        });
    }

    editTrait(state, traitIndex) {
        if (traitIndex === null) return;

        this.traitEditor.showTraitEditorModal(state, traitIndex, (updatedEntry) => {
            this.databaseManager.updateState(updatedEntry.id, updatedEntry);
            this.refreshStateDetail(updatedEntry);
        });
    }

    async cutTrait(state, traitIndex) {
        if (traitIndex === null || !state.traits) return;
        const target = DatabaseRowClipboard.capturePasteTarget(this.parentEditor, this.projectManager, this.databaseManager, state.traits, traitIndex);
        const payload = this.copyTrait(state, traitIndex);
        if (!await DatabaseRowClipboard.confirmCut(payload)) return;
        if (this.currentState !== state
            || !DatabaseRowClipboard.isPasteTargetCurrent(target, this.parentEditor, this.projectManager, this.databaseManager, state.traits)) return;
        state.traits.splice(traitIndex, 1);
        this.databaseManager.updateState(state.id, state);
        this.refreshStateDetail(state);
    }

    copyTrait(state, traitIndex) {
        if (traitIndex === null || !state.traits) return;
        this.traitsClipboard = DatabaseRowClipboard.write('trait', state.traits[traitIndex], this.databaseManager);
        return this.traitsClipboard;
    }

    /** Paste goes after the selected row, or at the end with none selected: the same on every page with a trait table. */
    async pasteTrait(state, traitIndex = null) {
        const target = DatabaseRowClipboard.capturePasteTarget(this.parentEditor, this.projectManager, this.databaseManager, state.traits, state.traits ? traitIndex : null);
        const result = await DatabaseRowClipboard.read('trait', this.databaseManager, this.traitsClipboard);
        if (this.currentState !== state
            || !DatabaseRowClipboard.isPasteTargetCurrent(target, this.parentEditor, this.projectManager, this.databaseManager, state.traits)) return;
        if (result.error) {
            DatabaseRowClipboard.showError(result);
            return;
        }
        if (!state.traits) state.traits = [];
        DatabaseRowClipboard.insertPasted(state.traits, traitIndex, result.row);
        this.databaseManager.updateState(state.id, state);
        this.refreshStateDetail(state);
    }

    deleteTrait(state, traitIndex) {
        if (traitIndex === null || !state.traits) return;
        state.traits.splice(traitIndex, 1);
        this.databaseManager.updateState(state.id, state);
        this.refreshStateDetail(state);
    }

    // ==========================================
    // FIELD UPDATE
    // ==========================================

    /** Save a state's slip elements; an empty list removes the field. */
    updateSlipElements(stateId, ids) {
        const state = this.databaseManager.getState(stateId);
        if (!state) return;
        ActionElements.writeState(state, ids);
        this.databaseManager.updateState(stateId, state);
    }

    updateStateField(stateId, fieldName, value) {
        const state = this.databaseManager.getState(stateId);
        if (!state) return;

        state[fieldName] = value;
        this.databaseManager.updateState(stateId, state);
    }

    // ==========================================
    // REFRESH
    // ==========================================

    refreshStateDetail(state) {
        if (this.parentEditor?.showDatabaseDetail) {
            return this.parentEditor.showDatabaseDetail(state, 'states');
        }
        const container = document.getElementById('database-detail');
        if (container) {
            container.innerHTML = '';
            this.showStateDetail(container, state);
        }
    }

    // ==========================================
    // UTILITIES
    // ==========================================

    escapeHTML(str) {
        return typeof rrEscapeHtml !== 'undefined'
            ? rrEscapeHtml(str)
            : require('../utils/HtmlEscape.js')(str);
    }
}
