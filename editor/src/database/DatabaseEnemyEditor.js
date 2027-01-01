/**
 * DatabaseEnemyEditor - Editor for managing enemy database entries
 * Handles display and editing of enemy properties including parameters,
 * drop items, action patterns, and traits with full CRUD support.
 */

class DatabaseEnemyEditor {
    constructor(databaseManager, projectManager, commonUI, parentEditor) {
        this.databaseManager = databaseManager;
        this.projectManager = projectManager;
        this.commonUI = commonUI;
        this.parentEditor = parentEditor;
        this.currentEnemy = null;
        this.traitsClipboard = null;
        this.traitEditor = new DatabaseTraitEditor(databaseManager, commonUI);
    }

    // ==========================================
    // MAIN DETAIL VIEW
    // ==========================================

    showEnemyDetail(container, enemy) {
        const isCurrentDetail = this.parentEditor?.captureDetailContext?.() || (() => true);
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        this.currentEnemy = enemy;

        const wrapper = document.createElement('div');
        wrapper.style.display = 'flex';
        wrapper.style.flexDirection = 'column';
        wrapper.style.height = '100%';
        wrapper.style.padding = '16px';
        wrapper.style.position = 'relative';

        // Top row: General + Parameters + Drop Items side by side
        const topRow = document.createElement('div');
        topRow.className = 'database-enemy-top-row';
        topRow.style.cssText = 'display: flex; gap: 16px; margin-bottom: 16px;';

        // General Settings
        const generalSection = document.createElement('div');
        generalSection.className = 'database-section';
        // Parameters carries nine rows of label + value and needs the room;
        // General and Drop Items each give up a little. Below the 900px
        // container breakpoint the stylesheet wraps the sections instead.
        generalSection.style.flex = '0.9 1 0';
        generalSection.style.minWidth = '0';
        generalSection.innerHTML = `
            <div class="database-section-header" data-section-key="general">${tt('General')}</div>
            <div class="database-section-content">
                <div class="db-form" style="margin-bottom: 8px;">
                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('Name')}</label>
                            <input type="text" class="database-field-value" value="${this.escapeHTML(enemy.name || '')}" data-field="name" data-enemy-id="${enemy.id}">
                        </span>
                    </div>
                </div>
                <div class="form-row enemy-image-controls">
                    <div class="form-group-fixed enemy-battler-file-row">
                        <label class="database-field-label">${tt('Battler Image:')}</label>
                        <span class="database-field-value" style="display: inline-block; flex: 1 1 90px; min-width: 0; padding: 4px 6px; background: var(--color-bg-menubar); border: 1px solid var(--color-border-input); border-radius: 3px; color: var(--color-text); font-size: 12px; vertical-align: middle; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${enemy.battlerName ? this.escapeHTML(enemy.battlerName) : tt('(None)')}</span>
                        <button id="enemy-change-battler-${enemy.id}" class="rr-btn-chip" style="vertical-align: middle; flex: 0 0 auto;">${tt('Change...')}</button>
                    </div>
                </div>
                <div id="enemy-battler-preview-${enemy.id}" style="min-height: 100px; background: var(--color-bg-base); border: 1px solid var(--color-border); border-radius: 4px; display: flex; align-items: center; justify-content: center; margin: 4px 0 8px 0; overflow: hidden; padding: 8px;">
                    <span style="color: var(--color-border-input); font-size: 11px;">${tt('(No battler)')}</span>
                </div>
                <div class="form-row enemy-image-controls">
                    <div class="form-group" style="flex: 1;">
                        <label class="database-field-label">${tt('Battler Hue:')}</label>
                        <div style="display: flex; align-items: center; gap: 8px;">
                            <input type="range" id="enemy-hue-slider-${enemy.id}" min="0" max="360" value="${this.escapeHTML(enemy.battlerHue || 0)}" style="flex: 1; accent-color: var(--color-accent-bright);">
                            <input type="number" id="enemy-hue-number-${enemy.id}" class="database-field-value database-field-value-small" value="${this.escapeHTML(enemy.battlerHue || 0)}" min="0" max="360" data-field="battlerHue" data-enemy-id="${enemy.id}" style="width: 55px;">
                        </div>
                    </div>
                </div>
                <div class="db-form" style="margin-top: 8px;">
                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('EXP')}</label>
                            ${this.rewardRangeHTML(enemy, 'exp', 'rrExpMax')}
                        </span>
                        <span class="db-col">
                            <label>${tt('Gold')}</label>
                            ${this.rewardRangeHTML(enemy, 'gold', 'rrGoldMax')}
                        </span>
                    </div>
                    ${this.levelsOn() || this.rangesOn() ? `<div class="db-row-cols">
                        ${this.levelHTML(enemy)}
                        ${this.rangesOn() ? `<span class="db-col">
                            <label>${tt('Stat Variance %')}</label>
                            <input type="number" class="database-field-value enemy-stat-variance" value="${this.escapeHTML(enemy.rrStatVariance || 0)}" min="0" max="50" step="1" data-field="rrStatVariance" data-enemy-id="${enemy.id}" title="${this.escapeHTML(tt('Each enemy in battle rolls its parameters within this percentage of the values here (0 = exact)'))}">
                        </span>` : ''}
                    </div>` : ''}
                </div>
            </div>
        `;
        topRow.appendChild(generalSection);

        if (typeof RRDatabase3DBindings !== 'undefined') {
            const host = generalSection.querySelector('.database-section-content');
            const row = RRDatabase3DBindings.attachRow(host, {
                projectManager: this.projectManager,
                section: 'enemies',
                id: enemy.id,
                onSync: spec => {
                    for (const controls of host.querySelectorAll('.enemy-image-controls')) {
                        controls.style.display = spec ? 'none' : '';
                        for (const input of controls.querySelectorAll('input,button')) input.disabled = !!spec;
                    }
                },
                onChange: () => { this.loadBattlerPreview(enemy); this.parentEditor.refreshListIcon(enemy, 'enemies'); }
            });
            // Choose the active graphic above its preview, as on actor slots.
            if (row) host.insertBefore(row, host.querySelector('.enemy-image-controls'));
        }

        // Parameters Section
        const paramRows = this.parameterRows(enemy);
        const equipment = this.equipmentPreview(enemy);
        const paramsSection = document.createElement('div');
        paramsSection.className = 'database-section';
        paramsSection.style.flex = '1.6 1 0';
        paramsSection.style.minWidth = '0';
        paramsSection.innerHTML = `
            <div class="database-section-header" data-section-key="parameters">${tt('Parameters')}</div>
            <div class="database-section-content">
                <!-- The Parameter column is pinned to its own longest label:
                     a 1px width with the labels held on one line collapses it
                     to exactly that, and the Value column takes everything
                     left over. Two things follow. The values sit beside the
                     labels rather than the pair being stretched to the ends of
                     a panel that can be a thousand pixels wide, and a box has
                     its own column's slack to grow into -- so the width it
                     takes to fit another digit no longer comes out of the
                     Parameter column, which is what slid every box left
                     towards its own label as the number was typed. -->
                <table class="traits-table">
                    <thead>
                        <tr>
                            <th style="width: 1px; white-space: nowrap;">${tt('Parameter')}</th>
                            <th>${equipment ? tt('Base') : tt('Value')}</th>
                            ${equipment ? `<th>${tt('Equipment Bonus')}</th><th>${tt('Equipped Total')}</th>` : ''}
                        </tr>
                    </thead>
                    <tbody>
                        ${paramRows.map(row => `
                            <tr>
                                <td style="white-space: nowrap;">${rrEscapeHtml(row.label)}</td>
                                <td>
                                    <input type="number"
                                           class="database-field-value database-field-value-small enemy-param-input"
                                           value="${this.escapeHTML(row.value)}"
                                           min="0"
                                           data-field="${row.field}"
                                           ${row.index === null ? '' : `data-param-index="${row.index}"`}
                                           data-enemy-id="${enemy.id}"
                                           style="width: ${equipment ? this.equippedParamInputWidth() : this.paramInputWidth()}; background: var(--color-bg-panel);">
                                </td>
                                ${equipment ? this.equipmentCellsHTML(equipment, row) : ''}
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
                ${equipment ? `
                    <div class="enemy-equipment-actions">
                        <button type="button" class="rr-btn-chip enemy-equipment-open">${tt('Equipment...')}</button>
                        <span class="enemy-equipment-note">${tt('Totals leave out plugin processing, JavaScript, battle states and random variance.')}</span>
                    </div>` : ''}
            </div>
        `;
        topRow.appendChild(paramsSection);
        if (equipment) this.setupEquipmentControls(paramsSection, enemy, equipment);

        // Drop Items Section: RPG Maker MZ's three slots, and more when added
        const dropItemsSection = document.createElement('div');
        dropItemsSection.className = 'database-section';
        dropItemsSection.style.flex = '0.9 1 0';
        dropItemsSection.style.minWidth = '0';
        dropItemsSection.innerHTML = `
            <div class="database-section-header" data-section-key="drop-items">${tt('Drop Items')}</div>
            <div class="database-section-content">
                ${this.buildDropItemsHTML(enemy)}
                <div class="enemy-drop-tools">
                    <button type="button" class="rr-btn-chip enemy-drop-add">${tt('Add Drop Slot')}</button>
                </div>
            </div>
        `;
        topRow.appendChild(dropItemsSection);
        this.setupDropSlotButtons(dropItemsSection, enemy);

        wrapper.appendChild(topRow);

        // Battler change button listener + preview + hue slider
        setTimeout(() => {
            if (!isCurrentDetail()) return;
            if (!wrapper.isConnected || this.currentEnemy !== enemy) return;
            const battlerBtn = document.getElementById(`enemy-change-battler-${enemy.id}`);
            if (battlerBtn) {
                battlerBtn.addEventListener('click', () => this.selectBattlerImage(enemy));
                battlerBtn.addEventListener('mouseenter', () => { battlerBtn.style.backgroundColor = 'var(--color-accent-tint-25)'; });
                battlerBtn.addEventListener('mouseleave', () => { battlerBtn.style.backgroundColor = 'var(--color-bg-menubar)'; });
            }
            this.loadBattlerPreview(enemy);

            // Hue slider <-> number sync + live preview
            const hueSlider = document.getElementById(`enemy-hue-slider-${enemy.id}`);
            const hueNumber = document.getElementById(`enemy-hue-number-${enemy.id}`);
            const previewContainer = document.getElementById(`enemy-battler-preview-${enemy.id}`);

            if (hueSlider && hueNumber) {
                const applyHue = (val) => {
                    if (previewContainer) {
                        previewContainer.style.filter = !previewContainer.dataset.model && val > 0 ? `hue-rotate(${val}deg)` : '';
                    }
                };

                hueSlider.addEventListener('input', () => {
                    hueNumber.value = hueSlider.value;
                    applyHue(parseInt(hueSlider.value));
                });
                hueSlider.addEventListener('change', () => {
                    hueNumber.value = hueSlider.value;
                    hueNumber.dispatchEvent(new Event('change', { bubbles: true }));
                });
                hueNumber.addEventListener('input', () => {
                    const v = Math.max(0, Math.min(360, parseInt(hueNumber.value) || 0));
                    hueSlider.value = v;
                    applyHue(v);
                });

                // Apply initial hue
                applyHue(parseInt(hueSlider.value));
            }
        }, 0);

        // Action Patterns Section
        const actionsSection = document.createElement('div');
        actionsSection.className = 'database-section';
        actionsSection.style.marginBottom = '16px';
        actionsSection.setAttribute('tabindex', '0');
        actionsSection.style.outline = 'none';
        actionsSection.innerHTML = `
            <div class="database-section-header" data-section-key="action-patterns">${tt('Action Patterns')}</div>
            <div class="database-section-content">
                <table class="traits-table" id="enemy-actions-table-${enemy.id}">
                    <thead>
                        <tr>
                            <th style="width: 3px; padding: 0; border: none; background: transparent;"></th>
                            <th>${this.itemsOn() ? tt('Action') : tt('Skill')}</th>
                            <th>${tt('Condition')}</th>
                            <th>${tt('Rating')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${this.buildActionsHTML(enemy)}
                    </tbody>
                </table>
                <div class="action-action-buttons">
                    <button class="action-btn-add rr-btn-chip">${tt('Add')}</button>
                    <button class="action-btn-edit rr-btn-chip" disabled>${tt('Edit')}</button>
                    <button class="action-btn-delete rr-btn-chip" disabled>${tt('Delete')}</button>
                    ${this.itemsOn() ? `
                        <button type="button" class="rr-btn-chip enemy-items-open">${tt('Items...')}</button>
                        <span class="enemy-items-summary">${this.escapeHTML(RREnemyItems.summary(enemy, this.databaseManager))}</span>` : ''}
                </div>
                ${this.foresightHTML(enemy)}
                ${this.buildForecastHTML(enemy)}
            </div>
        `;
        wrapper.appendChild(actionsSection);

        // Setup action interaction after DOM is ready
        setTimeout(() => {
            if (!isCurrentDetail()) return;
            const actionsTable = document.getElementById(`enemy-actions-table-${enemy.id}`);
            if (actionsTable) {
                this.setupActionInteraction(actionsTable, enemy);
                this.setupActionsContextMenu(actionsTable, enemy);
                this.setupActionButtons(actionsSection, actionsTable, enemy);
                this.setupActionKeyboardShortcuts(actionsSection, actionsTable, enemy);
                this.updateActionButtonStates(actionsSection, actionsTable);
            }
            this.setupForecast(actionsSection, enemy);
            this.setupItemsControls(actionsSection, enemy);
        }, 0);

        // Passive States row (only when the project's plugins read them)
        const passiveSection = window.RRPassiveStates?.createSection({
            objectType: 'enemy', record: enemy,
            databaseManager: this.databaseManager, projectManager: this.projectManager
        });
        if (passiveSection) {
            passiveSection.style.marginBottom = '16px';
            wrapper.appendChild(passiveSection);
        }

        // Combat settings grouped by shared rules, Tactical movement and Action attacks.
        const tacticsSection = window.RRTactics?.createSection({ kind: 'enemy', record: enemy, databaseManager: this.databaseManager });
        if (tacticsSection) {
            tacticsSection.style.marginBottom = '16px';
            wrapper.appendChild(tacticsSection);
        }

        // Hit Animations (Database › Reactor Features): what plays on the target, by how the hit went.
        const hitAnimationsSection = window.RRHitAnimations?.createSection({ kind: 'enemy', record: enemy, databaseManager: this.databaseManager, projectManager: this.projectManager });
        if (hitAnimationsSection) {
            hitAnimationsSection.style.marginBottom = '16px';
            wrapper.appendChild(hitAnimationsSection);
        }

        // Traits + Note row (side by side)
        const traitsNoteRow = document.createElement('div');
        traitsNoteRow.className = 'database-enemy-bottom-row';
        traitsNoteRow.style.cssText = 'display: flex; gap: 16px;';

        // Traits Section
        const traitsSection = document.createElement('div');
        traitsSection.className = 'database-section';
        traitsSection.style.flex = '1';
        traitsSection.style.minWidth = '0';
        traitsSection.setAttribute('tabindex', '0');
        traitsSection.style.outline = 'none';
        traitsSection.innerHTML = `
            <div class="database-section-header" data-section-key="traits">${tt('Traits')}</div>
            <div class="database-section-content">
                <table class="traits-table" id="enemy-traits-table-${enemy.id}">
                    <thead>
                        <tr>
                            <th class="trait-indicator-heading" aria-hidden="true"></th><th scope="col">${tt('Type')}</th>
                            <th>${tt('Content')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${enemy.traits && enemy.traits.length > 0 ?
                            enemy.traits.map((trait, index) => `
                                <tr class="trait-row" data-trait-index="${index}">
                                    <td class="trait-indicator" style="width: 3px; padding: 0; border: none; background: transparent;"></td>
                                    <td>${this.escapeHTML(this.commonUI.getTraitName(trait.code))}</td>
                                    <td>${this.commonUI.getTraitValueHtml(trait)}</td>
                                </tr>
                            `).join('') :
                            `<tr><td style="width: 3px; padding: 0; border: none; background: transparent;"></td><td colspan="2" style="text-align: center; color: var(--color-text-muted); font-style: italic; padding: 12px;">${tt('No traits')}</td></tr>`}
                    </tbody>
                </table>
                <div class="trait-action-buttons">
                    <button class="trait-btn-add rr-btn-chip">${tt('Add')}</button>
                    <button class="trait-btn-edit rr-btn-chip" disabled>${tt('Edit')}</button>
                    <button class="trait-btn-copy rr-btn-chip" disabled>${tt('Copy')}</button>
                    <button class="trait-btn-paste rr-btn-chip">${tt('Paste')}</button>
                    <button class="trait-btn-delete rr-btn-chip" disabled>${tt('Delete')}</button>
                </div>
            </div>
        `;
        traitsNoteRow.appendChild(traitsSection);

        // Note Section
        const noteSection = document.createElement('div');
        noteSection.className = 'database-section';
        noteSection.style.flex = '1';
        noteSection.style.minWidth = '0';
        noteSection.style.display = 'flex';
        noteSection.style.flexDirection = 'column';
        noteSection.innerHTML = `
            <div class="database-section-header" data-section-key="note">${tt('Note')}</div>
            <div class="database-section-content" style="flex: 1; display: flex; flex-direction: column;">
                <textarea class="database-field-value" style="width: 100%; flex: 1 1 auto; min-height: 60px; resize: vertical;" data-field="note" data-enemy-id="${enemy.id}">${this.escapeHTML(enemy.note || '')}</textarea>
            </div>
        `;
        traitsNoteRow.appendChild(noteSection);

        wrapper.appendChild(traitsNoteRow);

        // Setup trait interaction after DOM is ready
        setTimeout(() => {
            if (!isCurrentDetail()) return;
            const traitsTable = document.getElementById(`enemy-traits-table-${enemy.id}`);
            if (traitsTable) {
                const traitsSect = traitsTable.closest('.database-section');
                this.setupTraitInteraction(traitsTable, enemy);
                this.setupTraitsContextMenu(traitsTable, enemy);
                if (traitsSect) {
                    this.setupTraitActionButtons(traitsSect, traitsTable, enemy);
                    this.setupTraitKeyboardShortcuts(traitsSect, traitsTable, enemy);
                    this.updateTraitButtonStates(traitsSect);
                }
            }
        }, 0);

        container.appendChild(wrapper);

        // Add event listeners for all editable fields
        setTimeout(() => {
            if (!isCurrentDetail()) return;
            const editableFields = container.querySelectorAll('[data-enemy-id]');
            editableFields.forEach(field => {
                field.addEventListener('change', (e) => {
                    const fieldName = e.target.dataset.field;
                    const enemyId = parseInt(e.target.dataset.enemyId);
                    const paramIndex = e.target.dataset.paramIndex;
                    const dropIndex = e.target.dataset.dropIndex;
                    const dropField = e.target.dataset.dropField;
                    const value = e.target.value;
                    this.updateEnemyField(enemyId, fieldName, value, paramIndex, dropIndex, dropField);
                    // Show what was stored when the box was clamped or paired.
                    const stored = this.databaseManager.getEnemy(enemyId);
                    if (stored && fieldName === 'rrStatVariance') e.target.value = String(stored.rrStatVariance || 0);
                    if (stored && fieldName === 'rrForesight') e.target.value = String(stored.rrForesight || 0);
                    if (stored && fieldName === 'rrLevel') e.target.value = String(stored.rrLevel || '');
                    // An empty Level box shows the level the note gives.
                    if (stored && fieldName === 'note') {
                        const level = container.querySelector(`input[data-field="rrLevel"][data-enemy-id="${enemyId}"]`);
                        if (level) level.placeholder = DatabaseEnemyEditor.noteLevel(stored);
                    }
                    // A blank maximum shows the base it falls back to.
                    if (stored && (fieldName === 'exp' || fieldName === 'gold')) {
                        const top = e.target.parentElement?.querySelector(`input[data-field="${fieldName === 'exp' ? 'rrExpMax' : 'rrGoldMax'}"]`);
                        if (top) top.placeholder = String(stored[fieldName] || 0);
                    }
                    if (stored && (dropField === 'rrQtyMin' || dropField === 'rrQtyMax' || dropField === 'kind')) {
                        const qty = DatabaseEnemyEditor.dropQuantity(stored.dropItems && stored.dropItems[parseInt(dropIndex)]);
                        for (const [key, shown] of [['rrQtyMin', qty.min], ['rrQtyMax', qty.max]]) {
                            const box = container.querySelector(`input[data-drop-index="${dropIndex}"][data-drop-field="${key}"][data-enemy-id="${enemyId}"]`);
                            if (box) box.value = String(shown);
                        }
                    }
                });
            });
            // Setup drop kind change listeners for show/hide behavior
            this.setupDropKindListeners(enemy);
            this.setupDropRateListeners(enemy);
        }, 0);
    }

    // ==========================================
    // PARAMETERS
    // ==========================================

    /**
     * The rows of the Parameters table. Max TP is the third resource pool,
     * so it reads under Max HP and Max MP; it is a row of the table but not a
     * parameter: no param index, its own field, and so never a ninth entry in
     * the eight-slot `params` array every engine loop indexes by paramId.
     */
    parameterRows(enemy) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const params = (enemy && enemy.params) || [0, 0, 0, 0, 0, 0, 0, 0];
        const rows = globalThis.rrParamNames(tt)
            .map((name, idx) => ({ label: name, value: params[idx] || 0, field: 'params', index: idx }));
        rows.splice(2, 0, { label: tt('Max TP'), value: this.enemyMaxTp(enemy), field: 'maxTp', index: null });
        return rows;
    }

    /**
     * Enemy Equipment (Database › Reactor Features). Off, this page shows no
     * equipment at all and the stored rows stay unread.
     */
    equipmentPreview(enemy) {
        if (typeof RREnemyEquipment === 'undefined' || !RREnemyEquipment.on(this.databaseManager)) return null;
        return RREnemyEquipment.preview(enemy.params, RREnemyEquipment.rows(enemy), this.databaseManager);
    }

    /**
     * Enemy Items (Database › Reactor Features). Off, this page shows no
     * item stock, an action pattern is always a skill, and stored rows stay
     * unread.
     */
    itemsOn() {
        return typeof RREnemyItems !== 'undefined' && RREnemyItems.on(this.databaseManager);
    }

    /** Enemies Think Ahead (Database › Reactor Features). Off, the strength is hidden and stays unread. */
    foresightHTML(enemy) {
        const features = typeof window !== 'undefined' ? window.ReactorFeatures : null;
        if (!features || !features.on('enemyForesight', this.databaseManager.getSystem?.() || {})) return '';
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const hint = this.escapeHTML(tt('How often this enemy tries out the next turns before it acts (0 = never, 100 = always). A pattern rated 9 is still always used.'));
        return `<label class="enemy-foresight" title="${hint}">${tt('Thinks Ahead %')}
                    <input type="number" class="database-field-value enemy-foresight-strength" value="${this.escapeHTML(enemy.rrForesight || 0)}" min="0" max="100" step="5" data-field="rrForesight" data-enemy-id="${enemy.id}">
                </label>`;
    }

    /** Enemy Levels (Database › Reactor Features). Off, the box is hidden and a stored level stays unread. */
    levelsOn() {
        const features = typeof window !== 'undefined' ? window.ReactorFeatures : null;
        return !!features && features.on('enemyLevels', this.databaseManager.getSystem?.() || {});
    }

    levelHTML(enemy) {
        if (!this.levelsOn()) return '';
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const hint = this.escapeHTML(tt("The enemy's level, for damage formulas and for plugins that read enemy levels, such as VisuStella's. Leave it empty to use a <Level: x> tag in the Note, if there is one."));
        return `<span class="db-col">
                            <label>${tt('Level')}</label>
                            <input type="number" class="database-field-value enemy-level" value="${this.escapeHTML(enemy.rrLevel || '')}" min="1" max="${globalThis.RR_LIMITS?.ACTOR_LEVEL || 9999}" step="1" placeholder="${this.escapeHTML(DatabaseEnemyEditor.noteLevel(enemy))}" data-field="rrLevel" data-enemy-id="${enemy.id}" title="${hint}">
                        </span>`;
    }

    /** What the note's own <Level: x> tag says, as VisuStella's plugins read it (one space after the colon), or ''. */
    static noteLevel(enemy) {
        const match = /<Level: ([^>\n]+)>/i.exec(String((enemy && enemy.note) || ''));
        return match ? match[1].trim() : '';
    }

    /** The item an action pattern row uses, or 0 for a skill row. */
    actionItemId(action) {
        return this.itemsOn() ? RREnemyItems.patternItemId(action) : 0;
    }

    actionName(action) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const itemId = this.actionItemId(action);
        if (itemId) return `${tt('Item')}: ${RREnemyItems.itemName(itemId, this.databaseManager)}`;
        return this.forecastSkillName(action.skillId);
    }

    setupItemsControls(section, enemy) {
        section.querySelector('.enemy-items-open')?.addEventListener('click', () => {
            RREnemyItems.open({
                enemy,
                databaseManager: this.databaseManager,
                onSave: () => this.refreshEnemyDetail(enemy)
            });
        });
    }

    /** What the forecast looks a row's skill or item up in. */
    forecastObjects(enemy) {
        const skills = this.databaseManager.getSkills() || [];
        const api = this.forecastApi();
        if (!api || !this.itemsOn()) return skills;
        return api.objectIndex(skills, this.databaseManager.getItems?.() || [], RREnemyItems.stock(enemy).keys());
    }

    /** The read-only columns of one row. Max TP is not a parameter and equipment does not touch it. */
    equipmentCellsHTML(preview, row) {
        if (row.index === null) return '<td class="enemy-param-readout">–</td><td class="enemy-param-readout">–</td>';
        const entry = preview[row.index];
        return `<td class="enemy-param-readout">${RREnemyEquipment.signed(entry.bonus)}</td>
            <td class="enemy-param-readout" data-equipped-total="${row.index}">${entry.total}</td>`;
    }

    setupEquipmentControls(section, enemy, preview) {
        section.querySelector('.enemy-equipment-open').addEventListener('click', () => {
            RREnemyEquipment.open({
                enemy,
                databaseManager: this.databaseManager,
                commonUI: this.commonUI,
                onSave: () => this.refreshEnemyDetail(enemy)
            });
        });
        // The total follows the Base box as it is typed in, before it is committed.
        section.querySelectorAll('.enemy-param-input[data-param-index]').forEach(input => {
            input.addEventListener('input', () => {
                const index = Number(input.dataset.paramIndex);
                const cell = section.querySelector(`[data-equipped-total="${index}"]`);
                if (cell) cell.textContent = String(RREnemyEquipment.total(input.value, preview[index].bonus));
            });
        });
    }

    /**
     * A reward and its optional top: EXP or Gold, then a "Maximum" box. Left
     * blank (or no higher than the first), the enemy gives exactly the first
     * value, as in RPG Maker MZ; above it, each defeated enemy rolls a whole
     * number between the two (Game_Enemy.rrRoll).
     */
    rewardRangeHTML(enemy, field, maxField) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const max = enemy[maxField];
        // Enemy Ranges off (Database › Reactor Features): the one MZ value; a stored maximum stays, unused.
        if (!this.rangesOn()) {
            return `<input type="number" class="database-field-value" value="${this.escapeHTML(enemy[field] || 0)}" min="0" data-field="${field}" data-enemy-id="${enemy.id}">`;
        }
        return `<span class="enemy-reward-range" style="display: flex; align-items: center; gap: 4px; min-width: 0;">
            <input type="number" class="database-field-value" style="flex: 1 1 0; min-width: 0;" value="${this.escapeHTML(enemy[field] || 0)}" min="0" data-field="${field}" data-enemy-id="${enemy.id}">
            <span style="color: var(--color-text-muted);">–</span>
            <input type="number" class="database-field-value" style="flex: 1 1 0; min-width: 0;" value="${Number.isFinite(max) ? this.escapeHTML(max) : ''}" min="0" placeholder="${this.escapeHTML(enemy[field] || 0)}" aria-label="${this.escapeHTML(tt('Maximum'))}" title="${this.escapeHTML(tt('Maximum'))}" data-field="${maxField}" data-enemy-id="${enemy.id}">
        </span>`;
    }

    /**
     * Whether the Enemy Ranges addition is on (Database › Reactor Features):
     * Stat Variance, an EXP or Gold maximum, and a drop's quantity range. Off,
     * their fields are hidden; what was entered stays saved and the game
     * ignores it (Game_Enemy.rrRoll, rrDropCount).
     */
    rangesOn() {
        const features = typeof window !== 'undefined' ? window.ReactorFeatures : null;
        return !features || features.on('enemyRanges', this.databaseManager.getSystem?.() || {});
    }

    /**
     * An enemy that was never given a Max TP has no `maxTp` key, and the
     * runtime falls back to Game_BattlerBase's 100 for it; the box shows
     * that same 100 and writes nothing until the value is changed.
     */
    enemyMaxTp(enemy) {
        const raw = enemy ? enemy.maxTp : undefined;
        const authored = typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '');
        const stored = authored ? Number(raw) : NaN;
        return Number.isFinite(stored) ? Math.max(0, stored) : DatabaseEnemyEditor.DEFAULT_MAX_TP;
    }

    // Every parameter gets the same space, including the themed stepper.
    // Editing HP must not change the alignment of the other values.
    paramInputWidth() {
        return 'calc(15ch + 48px)';
    }

    // Narrower with the two equipment columns beside it: all four must fit
    // the panel at the editor's smallest window.
    equippedParamInputWidth() {
        return 'calc(7ch + 40px)';
    }

    // ==========================================
    // DROP ITEMS
    // ==========================================

    buildDropItemsHTML(enemy) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const qtyOn = this.rangesOn();
        if (!enemy.dropItems) {
            enemy.dropItems = [
                { kind: 0, dataId: 1, denominator: 1 },
                { kind: 0, dataId: 1, denominator: 1 },
                { kind: 0, dataId: 1, denominator: 1 }
            ];
        }
        // At least RPG Maker MZ's three slots; the game rolls every slot there is.
        while (enemy.dropItems.length < DatabaseEnemyEditor.BASE_DROP_SLOTS) {
            enemy.dropItems.push({ kind: 0, dataId: 1, denominator: 1 });
        }

        let html = '';
        for (let i = 0; i < enemy.dropItems.length; i++) {
            const drop = enemy.dropItems[i] || (enemy.dropItems[i] = { kind: 0, dataId: 1, denominator: 1 });
            // Only an added slot can be removed, so every enemy keeps the three RPG Maker MZ shows.
            const removable = i >= DatabaseEnemyEditor.BASE_DROP_SLOTS;
            html += `
                <div class="enemy-drop-slot" style="margin-bottom: 10px; padding: 8px; background: var(--color-bg-base); border: 1px solid var(--color-border); border-radius: 4px;">
                    <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 11px; color: var(--color-text-muted); margin-bottom: 4px;">
                        <span>${tt('Drop Slot')} ${i + 1}</span>
                        ${removable ? `<button type="button" class="rr-btn-chip enemy-drop-remove" data-slot="${i}">${tt('Remove')}</button>` : ''}
                    </div>
                    <div style="display: flex; flex-direction: column; gap: 6px;">
                        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0;">
                            <div style="display: flex; align-items: center; gap: 4px; flex: 0 0 auto;">
                                <label class="database-field-label" style="font-size: 11px;">${tt('Kind:')}</label>
                                <select class="database-field-value" style="width: 90px; font-size: 11px;"
                                        data-field="dropItems" data-drop-index="${i}" data-drop-field="kind" data-enemy-id="${enemy.id}">
                                    <option value="0" ${drop.kind === 0 ? 'selected' : ''}>${tt('None')}</option>
                                    <option value="1" ${drop.kind === 1 ? 'selected' : ''}>${tt('Item')}</option>
                                    <option value="2" ${drop.kind === 2 ? 'selected' : ''}>${tt('Weapon')}</option>
                                    <option value="3" ${drop.kind === 3 ? 'selected' : ''}>${tt('Armor')}</option>
                                </select>
                            </div>
                            <div style="display: ${drop.kind === 0 ? 'none' : 'flex'}; align-items: center; gap: 4px; flex: 1 1 140px; min-width: 140px;" id="enemy-drop-dataid-wrapper-${enemy.id}-${i}">
                                <label class="database-field-label" style="font-size: 11px;">${tt('Item:')}</label>
                                <select class="database-field-value" data-rr-search="always" style="flex: 1 1 auto; min-width: 0; font-size: 11px;"
                                        data-field="dropItems" data-drop-index="${i}" data-drop-field="dataId" data-enemy-id="${enemy.id}"
                                        id="enemy-drop-dataid-${enemy.id}-${i}">
                                    ${this.getDropDataIdOptions(drop.kind, drop.dataId)}
                                </select>
                            </div>
                        </div>
                        <div style="display: ${drop.kind === 0 ? 'none' : 'flex'}; align-items: center; gap: 4px;" id="enemy-drop-denom-wrapper-${enemy.id}-${i}">
                            <label class="database-field-label" style="font-size: 11px;">1 /</label>
                            <input type="number" class="database-field-value database-field-value-small" style="width: 60px; font-size: 11px;"
                                   value="${drop.denominator || 1}" min="1"
                                   data-field="dropItems" data-drop-index="${i}" data-drop-field="denominator" data-enemy-id="${enemy.id}">
                            <span class="database-field-label" id="enemy-drop-rate-${enemy.id}-${i}" data-rr-i18n-skip
                                  style="font-size: 11px; color: var(--color-text-muted); min-width: 46px;">${this.formatDropRate(drop.denominator)}</span>
                        </div>
                        ${qtyOn ? `<div class="enemy-drop-qty" style="display: ${drop.kind === 0 ? 'none' : 'flex'}; align-items: center; gap: 4px;" id="enemy-drop-qty-wrapper-${enemy.id}-${i}">
                            <label class="database-field-label" style="font-size: 11px;">${tt('Qty')}</label>
                            <input type="number" class="database-field-value database-field-value-small" style="width: 48px; min-width: 0; font-size: 11px;"
                                   value="${DatabaseEnemyEditor.dropQuantity(drop).min}" min="1" max="9999" aria-label="${this.escapeHTML(tt('Qty'))}"
                                   data-field="dropItems" data-drop-index="${i}" data-drop-field="rrQtyMin" data-enemy-id="${enemy.id}">
                            <span style="font-size: 11px; color: var(--color-text-muted);">–</span>
                            <input type="number" class="database-field-value database-field-value-small" style="width: 48px; min-width: 0; font-size: 11px;"
                                   value="${DatabaseEnemyEditor.dropQuantity(drop).max}" min="1" max="9999" aria-label="${this.escapeHTML(tt('Maximum'))}" title="${this.escapeHTML(tt('Maximum'))}"
                                   data-field="dropItems" data-drop-index="${i}" data-drop-field="rrQtyMax" data-enemy-id="${enemy.id}">
                        </div>` : ''}
                    </div>
                </div>
            `;
        }
        return html;
    }

    getDropDataIdOptions(kind, selectedId) {
        let items = [];
        if (kind === 1) {
            items = this.databaseManager.getItems() || [];
        } else if (kind === 2) {
            items = this.databaseManager.getWeapons() || [];
        } else if (kind === 3) {
            items = this.databaseManager.getArmors() || [];
        }
        if (items.length === 0) return '';

        return items
            .filter(item => item && item.id > 0)
            .map(item => `<option value="${item.id}" ${item.id === selectedId ? 'selected' : ''}>#${item.id} ${this.escapeHTML(item.name || '')}</option>`)
            .join('');
    }

    /**
     * The chance a `1 / X` denominator is, shown beside it. Trailing zeros
     * are dropped: 1/1 reads 100%, 1/3 reads 33.333%.
     */
    formatDropRate(denominator) {
        const denom = Math.max(1, parseInt(denominator, 10) || 1);
        const percent = 100 / denom;
        const text = percent >= 100 ? '100' : percent.toFixed(3).replace(/\.?0+$/, '');
        return `${text}%`;
    }

    /**
     * The readout carries `data-rr-i18n-skip` and must keep it: the i18n
     * pass treats every `.database-field-label` as static copy and rewrites
     * it back to the first text it saw on each later DOM change.
     */
    setupDropRateListeners(enemy) {
        for (let i = 0; i < (enemy.dropItems || []).length; i++) {
            const input = document.querySelector(`input[data-drop-index="${i}"][data-drop-field="denominator"][data-enemy-id="${enemy.id}"]`);
            const readout = document.getElementById(`enemy-drop-rate-${enemy.id}-${i}`);
            if (!input || !readout) continue;
            input.addEventListener('input', () => { readout.textContent = this.formatDropRate(input.value); });
        }
    }

    /**
     * Add Drop Slot appends an empty slot; Remove takes out an added one.
     * Each stores the enemy and redraws the page, so every slot's controls
     * are wired again under their new indexes.
     */
    setupDropSlotButtons(section, enemy) {
        const change = edit => {
            if (!Array.isArray(enemy.dropItems)) enemy.dropItems = [];
            edit(enemy.dropItems);
            this.databaseManager.updateEnemy(enemy.id, enemy);
            this.refreshEnemyDetail(enemy);
        };
        section.querySelector('.enemy-drop-add')?.addEventListener('click', () => {
            change(list => list.push({ kind: 0, dataId: 1, denominator: 1 }));
        });
        section.querySelectorAll('.enemy-drop-remove').forEach(button => button.addEventListener('click', () => {
            const slot = parseInt(button.dataset.slot, 10);
            if (!(slot >= DatabaseEnemyEditor.BASE_DROP_SLOTS)) return;
            change(list => list.splice(slot, 1));
        }));
    }

    setupDropKindListeners(enemy) {
        for (let i = 0; i < (enemy.dropItems || []).length; i++) {
            const kindSelect = document.querySelector(`select[data-drop-index="${i}"][data-drop-field="kind"][data-enemy-id="${enemy.id}"]`);
            if (!kindSelect) continue;

            kindSelect.addEventListener('change', (e) => {
                const newKind = parseInt(e.target.value);
                const dropIndex = parseInt(e.target.dataset.dropIndex);

                const dataIdWrapper = document.getElementById(`enemy-drop-dataid-wrapper-${enemy.id}-${dropIndex}`);
                const denomWrapper = document.getElementById(`enemy-drop-denom-wrapper-${enemy.id}-${dropIndex}`);
                const qtyWrapper = document.getElementById(`enemy-drop-qty-wrapper-${enemy.id}-${dropIndex}`);
                const dataIdSelect = document.getElementById(`enemy-drop-dataid-${enemy.id}-${dropIndex}`);

                if (newKind === 0) {
                    if (dataIdWrapper) dataIdWrapper.style.display = 'none';
                    if (denomWrapper) denomWrapper.style.display = 'none';
                    if (qtyWrapper) qtyWrapper.style.display = 'none';
                    // None stores 1 / 1: the hidden box and its readout follow, so they
                    // do not show the old chance when the slot is used again.
                    const box = document.querySelector(`input[data-drop-index="${dropIndex}"][data-drop-field="denominator"][data-enemy-id="${enemy.id}"]`);
                    if (box) box.value = '1';
                    const readout = document.getElementById(`enemy-drop-rate-${enemy.id}-${dropIndex}`);
                    if (readout) readout.textContent = this.formatDropRate(1);
                } else {
                    // 'flex', not '': clearing the inline display drops the
                    // row to block and re-flows the controls it holds.
                    if (dataIdWrapper) dataIdWrapper.style.display = 'flex';
                    if (denomWrapper) denomWrapper.style.display = 'flex';
                    if (qtyWrapper) qtyWrapper.style.display = 'flex';
                    if (dataIdSelect) {
                        dataIdSelect.innerHTML = this.getDropDataIdOptions(newKind, 1);
                    }
                }
            });
        }
    }

    // ==========================================
    // ACTION PATTERNS
    // ==========================================

    conditionTypeCatalog() {
        return [
            { id: 1, label: 'Turn¦battle', fields: [
                { param: 1, label: 'Start', value: 1 },
                { param: 2, label: 'Interval', value: 0 }
            ] },
            { id: 2, label: 'HP', percent: true, fields: [
                { param: 1, label: 'Minimum', value: 0 },
                { param: 2, label: 'Maximum', value: 1 }
            ] },
            { id: 3, label: 'MP', percent: true, fields: [
                { param: 1, label: 'Minimum', value: 0 },
                { param: 2, label: 'Maximum', value: 1 }
            ] },
            { id: 7, label: 'TP', percent: true, fields: [
                { param: 1, label: 'Minimum', value: 0 },
                { param: 2, label: 'Maximum', value: 1 }
            ] },
            { id: 4, label: 'User State', fields: [
                { param: 1, kind: 'state', value: 1 }
            ] },
            // "Lacks" rows of their own rather than a "not" box: an action can
            // then require both at once - enraged, but not silenced.
            { id: 9, label: 'User Lacks State', fields: [
                { param: 1, kind: 'state', value: 1 }
            ] },
            { id: 8, label: 'Target State', fields: [
                { param: 1, kind: 'state', value: 1 }
            ] },
            { id: 10, label: 'Target Lacks State', fields: [
                { param: 1, kind: 'state', value: 1 }
            ] },
            { id: 5, label: 'Party Level', fields: [
                { param: 1, label: 'Minimum', value: 1 }
            ] },
            { id: 6, label: 'Switch', fields: [
                { param: 1, kind: 'switch', value: 1 }
            ] }
        ];
    }

    actionConditions(action) {
        if (Array.isArray(action?.conditions)) {
            return action.conditions
                .filter(condition => Number.isInteger(condition?.type) && condition.type > 0)
                .map(condition => {
                    const normalized = {
                        type: condition.type,
                        param1: Number(condition.param1) || 0,
                        param2: Number(condition.param2) || 0
                    };
                    const ids = this.parseConditionStateIds(condition.params);
                    if (ids.length > 0) normalized.params = ids;
                    return normalized;
                });
        }
        const type = Number(action?.conditionType) || 0;
        if (type <= 0) return [];
        return [{
            type,
            param1: Number(action?.conditionParam1) || 0,
            param2: Number(action?.conditionParam2) || 0
        }];
    }

    setActionConditions(action, conditions) {
        action.conditions = conditions;
        const first = conditions[0];
        action.conditionType = first ? first.type : 0;
        action.conditionParam1 = first ? first.param1 : 0;
        action.conditionParam2 = first ? first.param2 : 0;
    }

    mergeEditedActionConditions(action, editedConditions) {
        const catalogIds = new Set(this.conditionTypeCatalog().map(type => type.id));
        const editedByType = new Map(editedConditions.map(condition => [condition.type, condition]));
        if (!Array.isArray(action?.conditions)) {
            const legacyType = action?.conditionType;
            if (Number.isInteger(legacyType) && legacyType > 0 && !catalogIds.has(legacyType)) {
                return [{
                    type: action.conditionType,
                    param1: action.conditionParam1,
                    param2: action.conditionParam2
                }, ...editedConditions];
            }
            return editedConditions;
        }
        const emitted = new Set();
        const merged = [];

        for (const condition of action.conditions) {
            const type = condition?.type;
            if (!Number.isInteger(type) || !catalogIds.has(type)) {
                merged.push(condition);
            } else if (editedByType.has(type)) {
                if (emitted.has(type)) {
                    merged.push(condition);
                } else {
                    const edited = editedByType.get(type);
                    const next = { ...condition, ...edited };
                    if (!Array.isArray(edited.params)) delete next.params;
                    merged.push(next);
                    emitted.add(type);
                }
            }
        }
        for (const condition of editedConditions) {
            if (!emitted.has(condition.type)) merged.push(condition);
        }
        return merged;
    }

    /**
     * The state ids a condition names, in the shape the runtime reads them.
     *
     * `params` is the authored list and param1 is its first entry, kept for
     * the legacy fields; a condition written before lists existed has only
     * param1. Accepts the stored array or the comma-separated string the
     * dialog's hidden field holds, so both sides of an edit parse the same way.
     */
    parseConditionStateIds(value) {
        const parts = Array.isArray(value) ? value : String(value ?? '').split(',');
        return [...new Set(parts
            .map(part => Number(typeof part === 'string' ? part.trim() : part))
            .filter(id => Number.isInteger(id) && id > 0))];
    }

    conditionStateIds(condition) {
        const authored = this.parseConditionStateIds(condition?.params);
        return authored.length > 0 ? authored : [Number(condition?.param1) || 0];
    }

    conditionStateNames(condition) {
        return this.conditionStateIds(condition)
            .map(id => this.conditionStateName(id))
            .join(' / ');
    }

    conditionStateName(stateId) {
        const states = this.databaseManager.getStates() || [];
        const state = states.find(entry => entry && entry.id === stateId);
        return state ? state.name : `#${stateId}`;
    }

    describeRateCondition(label, condition) {
        return `${label} ${this.formatConditionPercent(condition.param1)}% ~ ${this.formatConditionPercent(condition.param2)}%`;
    }

    describeCondition(condition) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        switch (condition.type) {
            case 1:
                return condition.param2 > 0
                    ? `${tt('Turn¦battle')} ${condition.param1} + ${condition.param2}n`
                    : `${tt('Turn¦battle')} ${condition.param1}`;
            case 2:
                return this.describeRateCondition(tt('HP'), condition);
            case 3:
                return this.describeRateCondition(tt('MP'), condition);
            case 7:
                return this.describeRateCondition(tt('TP'), condition);
            case 4:
                return `${tt('User State')}: ${this.conditionStateNames(condition)}`;
            case 8:
                return `${tt('Target State')}: ${this.conditionStateNames(condition)}`;
            case 9:
                return `${tt('User Lacks State')}: ${this.conditionStateNames(condition)}`;
            case 10:
                return `${tt('Target Lacks State')}: ${this.conditionStateNames(condition)}`;
            case 5:
                return `${tt('Party Lv')} >= ${condition.param1}`;
            case 6:
                return `${tt('Switch')} #${condition.param1} ${tt('ON')}`;
            default:
                return tt('Unknown');
        }
    }

    describeConditions(action) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        if (Array.isArray(action?.conditions)) {
            if (action.conditions.length === 0) return tt('Always');
            return action.conditions
                .map(condition => {
                    const type = condition?.type;
                    if (!Number.isInteger(type) || type <= 0) return tt('Unknown');
                    return this.describeCondition({
                        params: condition.params,
                        type,
                        param1: Number(condition.param1) || 0,
                        param2: Number(condition.param2) || 0
                    });
                })
                .join(` ${tt('and')} `);
        }
        const conditions = this.actionConditions(action);
        if (conditions.length === 0) return tt('Always');
        return conditions
            .map(condition => this.describeCondition(condition))
            .join(` ${tt('and')} `);
    }

    buildActionsHTML(enemy) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;

        if (!enemy.actions || enemy.actions.length === 0) {
            return `<tr><td colspan="4" style="text-align: center; color: var(--color-text-muted);">${tt('No action patterns (right-click to add)')}</td></tr>`;
        }

        const carried = this.itemsOn() ? RREnemyItems.stock(enemy) : null;
        return enemy.actions.map((action, index) => {
            const itemId = this.actionItemId(action);
            // An item the enemy does not carry is never chosen in the game.
            const warning = itemId && !carried.has(itemId)
                ? ` <span class="enemy-action-warning">⚠ ${tt('Not carried')}</span>` : '';

            return `
                <tr class="action-row" data-action-index="${index}">
                    <td class="action-indicator" style="width: 3px; padding: 0; border: none; background: transparent;"></td>
                    <td>${this.escapeHTML(this.actionName(action))}${warning}</td>
                    <td>${this.escapeHTML(this.describeConditions(action))}</td>
                    <td>${action.rating}</td>
                </tr>
            `;
        }).join('');
    }

    // ==========================================
    // BEHAVIOUR FORECAST
    // ==========================================

    /**
     * The rating column is the most misread number on this screen. It is not a
     * weight of its own: the runtime takes the highest rating among the actions
     * valid at that moment and discards everything below a window measured down
     * from it, so a row dies whenever a better-rated row is valid beside it and
     * revives when that rival cannot pay its cost. The panel below spells that
     * out for a chosen situation, and lists the rows that can never win.
     */
    forecastApi() {
        return typeof RREnemyActionForecast !== 'undefined' ? RREnemyActionForecast : null;
    }

    forecastRules() {
        const api = this.forecastApi();
        if (!api) return null;
        return api.rules(this.databaseManager.getPluginManifest?.() || []);
    }

    /** What-if values, kept across the detail rebuild that follows every edit. */
    forecastState(enemy) {
        if (!this._forecast || this._forecast.enemyId !== enemy.id) {
            this._forecast = {
                enemyId: enemy.id,
                open: this._forecast ? this._forecast.open : false,
                values: {
                    turn: 1, hpRate: 1, partyLevel: 99,
                    mp: this.forecastApi()?.maxMp(enemy) ?? 0,
                    tp: this.forecastApi()?.maxTp(enemy) ?? 100,
                    userStates: [], targetStates: [], switches: []
                }
            };
        }
        return this._forecast;
    }

    forecastRuleText(rules) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        if (rules.style === 'random' || rules.style === 'casual') {
            return tt('Battle AI picks at random, ignoring ratings.');
        }
        if (rules.style === 'gambit') {
            return tt('Battle AI uses gambit order: the first valid action wins.');
        }
        if (rules.window === 0) return tt('Only the highest valid rating is ever chosen.');
        return tt('Only ratings within {n} of the highest valid rating are ever chosen.')
            .replace('{n}', rules.inclusive ? rules.window : Math.max(0, rules.window - 1));
    }

    forecastReasonText(entry) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        switch (entry.reason) {
            case 'priority': return tt('Battle AI uses gambit order: the first valid action wins.');
            case 'no-skill': return tt('The skill no longer exists.');
            case 'no-item': return tt('This enemy does not carry the item.');
            case 'occasion': return tt('This skill cannot be used in battle.');
            case 'cost': return tt('The cost is higher than this enemy can hold.');
            case 'condition': return tt('These conditions can never hold together.');
            case 'no-target': return tt('This skill targets nobody, so a Target State condition can never hold.');
            default:
                return tt('Outranked whenever it is usable: the ceiling never drops below {n}.')
                    .replace('{n}', entry.ceiling);
        }
    }

    forecastSkillName(skillId) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const skill = (this.databaseManager.getSkills() || []).find(s => s && s.id === skillId);
        return skill ? skill.name : `${tt('Skill')} #${skillId}`;
    }

    buildForecastHTML(enemy) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const api = this.forecastApi();
        const rules = this.forecastRules();
        if (!api || !rules || !enemy.actions || enemy.actions.length === 0) return '';

        const skills = this.forecastObjects(enemy);
        const { dead, truncated } = api.audit(enemy, skills, rules);
        const state = this.forecastState(enemy);

        const badge = truncated
            ? `<span class="enemy-forecast-badge is-unknown">${tt('Too many combinations to check.')}</span>`
            : dead.length
                ? `<span class="enemy-forecast-badge is-dead">${
                    tt('{n} of {total} unreachable').replace('{n}', dead.length).replace('{total}', enemy.actions.length)
                }</span>`
                : `<span class="enemy-forecast-badge is-clean">${tt('Every action can fire')}</span>`;

        return `
            <details class="enemy-forecast" id="enemy-forecast-${enemy.id}"${state.open ? ' open' : ''}>
                <summary class="enemy-forecast-summary">
                    <span>${tt('Behavior forecast')}</span>
                    ${badge}
                </summary>
                <div class="enemy-forecast-body">
                    <p class="enemy-forecast-rule">${this.escapeHTML(this.forecastRuleText(rules))}</p>
                    ${this.buildForecastControlsHTML(enemy)}
                    <div class="enemy-forecast-pool"></div>
                    ${this.buildForecastDeadHTML(dead, truncated)}
                    ${rules.onSpotAI ? `<p class="enemy-forecast-note">${tt('Battle AI counts turns on the spot, so a turn condition can sit one turn earlier than it reads.')}</p>` : ''}
                    <p class="enemy-forecast-note">${tt('Plugins can add conditions this panel cannot see.')}</p>
                </div>
            </details>
        `;
    }

    /** Only the variables that can change this enemy's outcome get a control. */
    buildForecastControlsHTML(enemy) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const api = this.forecastApi();
        const vars = api.variables(enemy, this.forecastObjects(enemy));
        const values = this.forecastState(enemy).values;
        const parts = [];

        const number = (key, label, value, min, max) => `
            <label class="enemy-forecast-control">
                <span>${label}</span>
                <input type="number" data-forecast="${key}" value="${value}" min="${min}" max="${max}" step="1">
            </label>`;

        // HP reads as a whole value beside MP and TP rather than as a percent,
        // even though the conditions underneath it are rates.
        const maxHp = Math.max(1, Number(enemy.params?.[0]) || 1);
        const minTurn = this.forecastRules()?.minTurn ?? 1;
        if (vars.turn) parts.push(number('turn', tt('Turn'), values.turn, minTurn, 999));
        if (vars.hp) parts.push(number('hp', tt('HP'), Math.round(values.hpRate * maxHp), 0, maxHp));
        if (vars.mp) parts.push(number('mp', tt('MP'), values.mp, 0, api.maxMp(enemy)));
        if (vars.tp) parts.push(number('tp', tt('TP'), values.tp, 0, api.maxTp(enemy)));
        if (vars.partyLevel) parts.push(number('partyLevel', tt('Party Level'), values.partyLevel, 1, 99));

        const toggles = (ids, key, label, name) => {
            for (const id of ids) {
                const checked = values[key].includes(id) ? ' checked' : '';
                parts.push(`
                    <label class="enemy-forecast-control is-toggle">
                        <input type="checkbox" data-forecast="${key}" value="${id}"${checked}>
                        <span>${label}: ${this.escapeHTML(name(id))}</span>
                    </label>`);
            }
        };
        const switchName = id => (this.databaseManager.getSystem()?.switches || [])[id] || `#${id}`;
        toggles(vars.userStates, 'userStates', tt('User State'), id => this.conditionStateName(id));
        toggles(vars.targetStates, 'targetStates', tt('Target State'), id => this.conditionStateName(id));
        toggles(vars.switches, 'switches', tt('Switch'), switchName);

        return parts.length ? `<div class="enemy-forecast-controls">${parts.join('')}</div>` : '';
    }

    buildForecastDeadHTML(dead, truncated) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        if (truncated || dead.length === 0) return '';
        const rows = dead.map(entry => `
            <li>
                <span class="enemy-forecast-dead-name">${this.escapeHTML(this.actionName(entry.action))}</span>
                <span class="enemy-forecast-dead-rating">${tt('Rating')} ${entry.action.rating}</span>
                <span class="enemy-forecast-dead-why">${this.escapeHTML(this.forecastReasonText(entry))}</span>
            </li>`).join('');
        return `
            <div class="enemy-forecast-dead">
                <div class="enemy-forecast-dead-header">${tt('Never fires')}</div>
                <ul>${rows}</ul>
            </div>`;
    }

    renderForecastPool(panel, enemy) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const host = panel.querySelector('.enemy-forecast-pool');
        if (!host) return;
        const api = this.forecastApi();
        const rules = this.forecastRules();
        const values = this.forecastState(enemy).values;
        const result = api.forecast(enemy, this.forecastObjects(enemy), rules, values);

        if (result.entries.length === 0) {
            host.innerHTML = `<p class="enemy-forecast-empty">${tt('No action can be chosen here.')}</p>`;
            return;
        }
        const rows = result.entries.map(entry => {
            const percent = Math.round(entry.chance * 100);
            return `
                <li>
                    <span class="enemy-forecast-pool-name">${this.escapeHTML(this.actionName(entry.action))}</span>
                    <span class="enemy-forecast-pool-rating">${tt('Rating')} ${entry.rating}</span>
                    <span class="enemy-forecast-pool-bar"><span style="width:${percent}%"></span></span>
                    <span class="enemy-forecast-pool-share">${result.exact ? '' : '~'}${percent}%</span>
                </li>`;
        }).join('');
        host.innerHTML = `
            ${result.ceiling === null ? '' : `<div class="enemy-forecast-ceiling">${tt('Rating ceiling')} ${result.ceiling}</div>`}
            <ul class="enemy-forecast-pool-list">${rows}</ul>`;
    }

    setupForecast(section, enemy) {
        const panel = section.querySelector('.enemy-forecast');
        if (!panel) return;
        const state = this.forecastState(enemy);

        panel.addEventListener('toggle', () => { state.open = panel.open; });

        panel.querySelectorAll('[data-forecast]').forEach(input => {
            const key = input.dataset.forecast;
            input.addEventListener('change', () => {
                if (input.type === 'checkbox') {
                    const id = Number(input.value);
                    const list = state.values[key];
                    const at = list.indexOf(id);
                    if (input.checked && at < 0) list.push(id);
                    if (!input.checked && at >= 0) list.splice(at, 1);
                } else if (key === 'turn') {
                    // Typing below the floor would show a turn the game cannot
                    // reach, which is the opposite of what this panel is for.
                    const minTurn = this.forecastRules()?.minTurn ?? 1;
                    state.values.turn = Math.max(minTurn, Number(input.value) || 0);
                    input.value = state.values.turn;
                } else if (key === 'hp') {
                    const maxHp = Math.max(1, Number(enemy.params?.[0]) || 1);
                    state.values.hpRate = Math.min(maxHp, Math.max(0, Number(input.value) || 0)) / maxHp;
                } else {
                    state.values[key] = Math.max(0, Number(input.value) || 0);
                }
                this.renderForecastPool(panel, enemy);
            });
        });

        this.renderForecastPool(panel, enemy);
    }

    setupActionInteraction(table, enemy) {
        const rows = table.querySelectorAll('.action-row');

        rows.forEach(row => {
            const indicator = row.querySelector('.action-indicator');
            const contentCells = Array.from(row.querySelectorAll('td:not(.action-indicator)'));

            row.addEventListener('mouseenter', () => {
                if (indicator) {
                    indicator.style.setProperty('background-color', 'var(--color-accent-bright)', 'important');
                }
                contentCells.forEach(cell => {
                    cell.style.setProperty('background-color', 'var(--color-bg-selected)', 'important');
                });
            });

            row.addEventListener('mouseleave', () => {
                if (indicator && !row.classList.contains('selected')) {
                    indicator.style.setProperty('background-color', 'transparent', 'important');
                }
                if (!row.classList.contains('selected')) {
                    contentCells.forEach(cell => {
                        cell.style.setProperty('background-color', '', 'important');
                    });
                }
            });

            row.addEventListener('click', () => {
                rows.forEach(r => {
                    r.classList.remove('selected');
                    const ind = r.querySelector('.action-indicator');
                    if (ind) ind.style.setProperty('background-color', 'transparent', 'important');
                    const cells = Array.from(r.querySelectorAll('td:not(.action-indicator)'));
                    cells.forEach(cell => cell.style.setProperty('background-color', '', 'important'));
                });

                row.classList.add('selected');
                if (indicator) {
                    indicator.style.setProperty('background-color', 'var(--color-accent-bright)', 'important');
                }
                contentCells.forEach(cell => {
                    cell.style.setProperty('background-color', 'var(--color-bg-selected)', 'important');
                });
                // On the click, not on the pointer passing over a row: that took the keyboard from a field being typed
                // in (Delete then removed the selected pattern), and a clicked row never brought Edit and Delete to life.
                table.closest('.database-section')?.focus();
                this.updateActionButtonStates(table.closest('.database-section'), table);
            });

            row.addEventListener('dblclick', () => {
                const actionIndex = parseInt(row.dataset.actionIndex);
                this.editAction(enemy, actionIndex);
            });
        });
    }

    formatConditionPercent(value) {
        return Math.round((Number(value) || 0) * 10000) / 100;
    }

    setupActionButtons(section, table, enemy) {
        section.querySelector('.action-btn-add').addEventListener('click', () => this.addAction(enemy));
        section.querySelector('.action-btn-edit').addEventListener('click', () => {
            const index = this.getSelectedActionIndex(table);
            if (index !== null) this.editAction(enemy, index);
        });
        section.querySelector('.action-btn-delete').addEventListener('click', () => {
            const index = this.getSelectedActionIndex(table);
            if (index !== null) this.deleteAction(enemy, index);
        });
    }

    getSelectedActionIndex(table) {
        const selected = table.querySelector('.action-row.selected');
        return selected ? parseInt(selected.dataset.actionIndex) : null;
    }

    updateActionButtonStates(section, table) {
        if (!section) return;
        const enabled = this.getSelectedActionIndex(table) !== null;
        section.querySelector('.action-btn-edit').disabled = !enabled;
        section.querySelector('.action-btn-delete').disabled = !enabled;
    }

    setupActionKeyboardShortcuts(section, table, enemy) {
        section.addEventListener('keydown', event => {
            if (event.target !== section) return;
            const index = this.getSelectedActionIndex(table);
            if (index === null || (event.key !== 'Enter' && event.key !== 'Delete')) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.key === 'Enter') this.editAction(enemy, index);
            else this.deleteAction(enemy, index);
        });
    }

    setupActionsContextMenu(table, enemy) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        table.addEventListener('contextmenu', (e) => {
            e.preventDefault();

            const row = e.target.closest('.action-row');
            const actionIndex = row ? parseInt(row.dataset.actionIndex) : null;

            const existingMenu = document.getElementById('actions-context-menu');
            if (existingMenu) existingMenu.remove();

            const menu = document.createElement('div');
            menu.id = 'actions-context-menu';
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
                { label: 'Add', action: () => this.addAction(enemy), enabled: true },
                { label: 'Edit', action: () => this.editAction(enemy, actionIndex), enabled: actionIndex !== null },
                { label: 'Delete', action: () => this.deleteAction(enemy, actionIndex), enabled: actionIndex !== null }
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
                    menuItem.addEventListener('mouseenter', () => {
                        menuItem.style.background = 'var(--color-border)';
                    });
                    menuItem.addEventListener('mouseleave', () => {
                        menuItem.style.background = 'transparent';
                    });
                    menuItem.addEventListener('click', () => {
                        item.action();
                        menu.remove();
                    });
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

    addAction(enemy) {
        const firstSkill = (this.databaseManager.getSkills() || []).find(skill => skill && skill.id > 0);
        const draft = { skillId: firstSkill?.id || 1, conditionType: 0, conditionParam1: 0, conditionParam2: 0, conditions: [], rating: 5 };
        this.showActionEditorModal(enemy, -1, draft);
    }

    editAction(enemy, actionIndex) {
        if (actionIndex === null || !enemy.actions || actionIndex >= enemy.actions.length) return;

        const action = enemy.actions[actionIndex];
        this.showActionEditorModal(enemy, actionIndex, action);
    }

    deleteAction(enemy, actionIndex) {
        if (actionIndex === null || !enemy.actions) return;
        enemy.actions.splice(actionIndex, 1);
        this.databaseManager.updateEnemy(enemy.id, enemy);
        this.refreshEnemyDetail(enemy);
    }

    getConditionSwitchOptions(selectedId) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const names = this.databaseManager.getSystem()?.switches || [];
        const options = [];
        for (let id = 1; id < names.length; id++) {
            const name = String(names[id] || '').trim()
                || `${tt('Switch')} ${String(id).padStart(4, '0')}`;
            options.push(`<option value="${id}" ${id === selectedId ? 'selected' : ''}>#${id} ${this.escapeHTML(name)}</option>`);
        }
        if (selectedId > 0 && selectedId >= names.length) {
            options.unshift(`<option value="${selectedId}" selected>#${selectedId}</option>`);
        }
        return options.join('');
    }

    buildConditionFieldsHTML(type, condition) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const fieldStyle = 'padding: 4px 6px; background: var(--color-bg-menubar); border: 1px solid var(--color-border-input); color: var(--color-text); border-radius: 3px; font-size: 12px; box-sizing: border-box;';
        const captionStyle = 'font-size: 11px; color: var(--color-text-muted);';

        return type.fields.map(field => {
            const stored = condition && (field.param === 2 ? condition.param2 : condition.param1);
            const raw = condition ? stored : field.value;
            const attrs = `class="action-cond-field" data-cond-type="${type.id}" data-cond-param="${field.param}"`;

            if (field.kind === 'state') {
                // The hidden field is the record: the chips and the select are
                // controls over it, and readConditionsFromModal reads it alone,
                // so nothing depends on scraping the rendered chips back.
                const ids = condition ? this.conditionStateIds(condition).filter(id => id > 0) : [];
                return `
                    <div class="action-cond-states" data-cond-type="${type.id}" style="flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 4px;">
                        <input type="hidden" class="action-cond-field" data-cond-type="${type.id}" data-cond-param="${field.param}" value="${ids.join(',')}">
                        ${this.buildConditionStateChoicesHTML(type.id, ids)}
                    </div>`;
            }
            if (field.kind === 'switch') {
                return `
                    <select ${attrs} style="${fieldStyle} flex: 1; min-width: 0;">${this.getConditionSwitchOptions(Number(raw) || 1)}</select>
                    <span style="${captionStyle}">${tt('ON')}</span>`;
            }

            const shown = type.percent ? this.formatConditionPercent(raw) : (Number(raw) || 0);
            const range = type.percent ? 'min="0" max="100" step="0.01"' : 'min="0" step="1"';
            return `
                <span style="display: flex; align-items: center; gap: 4px;">
                    <span style="${captionStyle}">${tt(field.label)}</span>
                    <input type="number" ${attrs} value="${shown}" ${range} style="${fieldStyle} width: 76px;">
                    ${type.percent ? `<span style="${captionStyle}">%</span>` : ''}
                </span>`;
        }).join('');
    }

    buildConditionStateChoicesHTML(typeId, ids) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const fieldStyle = 'padding: 4px 6px; background: var(--color-bg-menubar); border: 1px solid var(--color-border-input); color: var(--color-text); border-radius: 3px; font-size: 12px; box-sizing: border-box;';
        const chips = ids.map(id => `
            <button type="button" class="rr-btn-chip action-cond-state-chip" data-cond-type="${typeId}" data-state-id="${id}"
                style="font-size: 11px; padding: 2px 6px;">${this.escapeHTML(this.conditionStateName(id))} &times;</button>`).join('');
        const chosen = new Set(ids);
        const options = (this.databaseManager.getStates() || [])
            .filter(state => state && state.id > 0 && !chosen.has(state.id))
            .map(state => `<option value="${state.id}">#${state.id} ${this.escapeHTML(state.name || '')}</option>`)
            .join('');
        const empty = ids.length === 0
            ? `<span style="font-size: 11px; color: var(--color-text-muted);">${tt('No state chosen')}</span>`
            : '';
        return `${chips}${empty}
            <select class="action-cond-state-add" data-cond-type="${typeId}" style="${fieldStyle} flex: 0 1 auto; min-width: 0;">
                <option value="">${tt('Add state…')}</option>${options}
            </select>`;
    }

    /** Rewrites one state row's hidden field and the controls over it. */
    updateConditionStates(modal, typeId, change) {
        const box = modal.querySelector(`.action-cond-states[data-cond-type="${typeId}"]`);
        const field = box?.querySelector('.action-cond-field');
        if (!box || !field) return;
        const ids = change(this.parseConditionStateIds(field.value));
        field.value = ids.join(',');
        for (const child of [...box.children]) if (child !== field) child.remove();
        box.insertAdjacentHTML('beforeend', this.buildConditionStateChoicesHTML(typeId, ids));
        // Naming a state is asking for the condition, so the row ticks itself
        // rather than leaving a choice that quietly does nothing.
        const toggle = modal.querySelector(`.action-cond-toggle[data-cond-type="${typeId}"]`);
        if (toggle && ids.length > 0) toggle.checked = true;
        this.syncConditionRowStates(modal);
    }

    setupConditionStateControls(modal) {
        const box = modal.querySelector('#action-edit-conditions');
        if (!box) return;
        box.addEventListener('click', event => {
            const chip = event.target.closest?.('.action-cond-state-chip');
            if (!chip || chip.disabled) return;
            event.preventDefault();
            const stateId = Number(chip.dataset.stateId);
            this.updateConditionStates(modal, Number(chip.dataset.condType),
                ids => ids.filter(id => id !== stateId));
        });
        box.addEventListener('change', event => {
            const add = event.target.closest?.('.action-cond-state-add');
            if (!add || !add.value) return;
            const stateId = Number(add.value);
            this.updateConditionStates(modal, Number(add.dataset.condType),
                ids => (ids.includes(stateId) ? ids : [...ids, stateId]));
        });
    }

    buildConditionRowsHTML(conditions) {
        return this.conditionTypeCatalog().map(type => {
            const tt = text => window.I18n ? window.I18n.tText(text) : text;
            const condition = conditions.find(entry => entry.type === type.id);
            return `
                <div class="action-cond-row" data-cond-type="${type.id}" style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                    <input type="checkbox" class="action-cond-toggle" data-cond-type="${type.id}" ${condition ? 'checked' : ''}>
                    <label style="min-width: 92px; flex-shrink: 0; font-size: 12px;">${tt(type.label)}</label>
                    ${this.buildConditionFieldsHTML(type, condition)}
                </div>`;
        }).join('');
    }

    syncConditionRowStates(modal) {
        modal.querySelectorAll('.action-cond-row').forEach(row => {
            const checked = row.querySelector('.action-cond-toggle')?.checked;
            row.style.opacity = checked ? '1' : '0.5';
            row.querySelectorAll('.action-cond-field, .action-cond-state-chip, .action-cond-state-add')
                .forEach(field => { field.disabled = !checked; });
        });
    }

    readConditionsFromModal(modal) {
        const conditions = [];
        for (const type of this.conditionTypeCatalog()) {
            const toggle = modal.querySelector(`.action-cond-toggle[data-cond-type="${type.id}"]`);
            if (!toggle?.checked) continue;

            if (type.fields.some(field => field.kind === 'state')) {
                const field = modal.querySelector(
                    `.action-cond-field[data-cond-type="${type.id}"][data-cond-param="1"]`);
                const ids = this.parseConditionStateIds(field?.value);
                // A ticked row naming nothing is not a condition: stored, it
                // would read as state 0 and retire the action outright.
                if (ids.length === 0) continue;
                const condition = { type: type.id, param1: ids[0], param2: 0 };
                if (ids.length > 1) condition.params = ids;
                conditions.push(condition);
                continue;
            }

            const read = param => {
                const field = modal.querySelector(`.action-cond-field[data-cond-type="${type.id}"][data-cond-param="${param}"]`);
                const value = field ? parseFloat(field.value) : NaN;
                if (!Number.isFinite(value)) return 0;
                return type.percent
                    ? Math.min(1, Math.max(0, Math.round(value * 100) / 10000))
                    : Math.max(0, Math.round(value));
            };
            conditions.push({ type: type.id, param1: read(1), param2: read(2) });
        }
        return conditions;
    }

    showActionEditorModal(enemy, actionIndex, action) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const draft = { ...action };
        const overlay = document.createElement('div');
        overlay.className = 'rr-modal-overlay';
        overlay.style.zIndex = '10001';

        const modal = document.createElement('div');
        modal.className = 'rr-modal';
        modal.style.cssText = 'width: min(560px, calc(100vw - 24px));';

        const skills = this.databaseManager.getSkills() || [];
        const itemsOn = this.itemsOn();
        // A row that uses an item has no skill. With Enemy Items off the row
        // is kept as it is unless a skill is chosen for it.
        const heldItemId = typeof RREnemyItems !== 'undefined' ? RREnemyItems.patternItemId(action) : 0;
        // A skill no longer in the list is shown as missing and stays chosen: with no choice for it,
        // the list showed the first skill and OK saved that one.
        const missingSkill = draft.skillId > 0 && !skills.some(s => s && s.id === draft.skillId);
        const skillOptions = (heldItemId && !itemsOn
            ? `<option value="0" selected>${this.escapeHTML(`${tt('Item')} #${heldItemId}`)}</option>` : '')
            + (missingSkill ? `<option value="${Number(draft.skillId)}" selected>#${Number(draft.skillId)} (${tt('Missing')})</option>` : '')
            + skills
            .filter(s => s && s.id > 0)
            .map(s => `<option value="${s.id}" ${s.id === draft.skillId ? 'selected' : ''}>#${s.id} ${this.escapeHTML(s.name || '')}</option>`)
            .join('');
        let itemOptions = '';
        if (itemsOn) {
            const carried = RREnemyItems.stock(enemy);
            const listed = RREnemyItems.choices(this.databaseManager);
            // What this enemy carries comes first; a saved item that is gone stays listed and kept.
            const order = listed.filter(item => carried.has(item.id)).concat(listed.filter(item => !carried.has(item.id)));
            if (heldItemId && !listed.some(item => item.id === heldItemId)) order.unshift({ id: heldItemId, name: tt('Missing') });
            itemOptions = order.map(item => {
                const count = carried.get(item.id);
                const tail = count ? ` ×${count}` : ` (${tt('Not carried')})`;
                return `<option value="${item.id}" ${item.id === heldItemId ? 'selected' : ''}>#${item.id} ${this.escapeHTML(item.name || '')}${this.escapeHTML(tail)}</option>`;
            }).join('');
        }

        const inputStyle = 'width: 100%; padding: 6px; background: var(--color-bg-menubar); border: 1px solid var(--color-border-input); color: var(--color-text); border-radius: 3px; font-size: 12px; box-sizing: border-box;';

        modal.innerHTML = `
            <div class="rr-modal-header">
                <div class="rr-modal-title">${tt(actionIndex >= 0 ? 'Edit Action Pattern' : 'Add Action Pattern')}</div>
                <button class="rr-modal-close action-edit-close" type="button">&times;</button>
            </div>
            <div class="rr-modal-body">
                ${itemsOn ? `
                <div>
                    <label class="database-field-label" style="display: block; margin-bottom: 4px;">${tt('Type:')}</label>
                    <select id="action-edit-kind" style="${inputStyle}">
                        <option value="skill">${tt('Skill')}</option>
                        <option value="item" ${heldItemId ? 'selected' : ''} ${itemOptions ? '' : 'disabled'}>${tt('Item')}</option>
                    </select>
                </div>` : ''}
                <div id="action-edit-skill-row">
                    <label class="database-field-label" style="display: block; margin-bottom: 4px;">${tt('Skill:')}</label>
                    <select id="action-edit-skill" style="${inputStyle}">${skillOptions}</select>
                </div>
                ${itemsOn ? `
                <div id="action-edit-item-row">
                    <label class="database-field-label" style="display: block; margin-bottom: 4px;">${tt('Item:')}</label>
                    <select id="action-edit-item" style="${inputStyle}">${itemOptions}</select>
                </div>` : ''}
                <div>
                    <label class="database-field-label" style="display: block; margin-bottom: 4px;">${tt('Conditions')}</label>
                    <div id="action-edit-conditions" style="display: flex; flex-direction: column; gap: 6px; padding: 8px; background: var(--color-bg-input); border: 1px solid var(--color-border); border-radius: 4px;">
                        ${this.buildConditionRowsHTML(this.actionConditions(action))}
                    </div>
                    <div style="margin-top: 4px; font-size: 11px; color: var(--color-text-muted);">
                        ${tt('Every checked condition must be met. With none checked the action is always available.')}
                        ${tt('A condition that names several states holds when any one of them is there.')}
                    </div>
                </div>
                <div>
                    <label class="database-field-label" style="display: block; margin-bottom: 4px;">${tt('Rating (1-9):')}</label>
                    <input type="number" id="action-edit-rating" value="${draft.rating || 5}" min="1" max="9" style="${inputStyle}">
                </div>
            </div>
        `;

        modal.querySelectorAll('.action-cond-toggle').forEach(toggle => {
            toggle.addEventListener('change', () => this.syncConditionRowStates(modal));
        });
        this.setupConditionStateControls(modal);
        this.syncConditionRowStates(modal);

        const kindSelect = modal.querySelector('#action-edit-kind');
        const syncKind = () => {
            const useItem = kindSelect.value === 'item';
            modal.querySelector('#action-edit-skill-row').style.display = useItem ? 'none' : '';
            modal.querySelector('#action-edit-item-row').style.display = useItem ? '' : 'none';
        };
        if (kindSelect) {
            kindSelect.addEventListener('change', syncKind);
            syncKind();
        }

        const btnRow = document.createElement('div');
        btnRow.className = 'rr-modal-footer';

        const cancelBtn = document.createElement('button');
        cancelBtn.textContent = tt('Cancel');
        cancelBtn.className = 'rr-btn-secondary';
        const close = () => { overlay.remove(); overlay._rrModalKeys?.leave(); };
        cancelBtn.addEventListener('click', close);

        const okBtn = document.createElement('button');
        okBtn.textContent = tt('OK');
        okBtn.className = 'rr-button-primary';
        okBtn.addEventListener('click', () => {
            const pickedItem = kindSelect?.value === 'item' ? parseInt(modal.querySelector('#action-edit-item').value) || 0 : 0;
            const pickedSkill = parseInt(modal.querySelector('#action-edit-skill').value) || 0;
            if (pickedItem > 0) {
                draft.skillId = 0;
                draft.rrItemId = pickedItem;
            } else if (pickedSkill > 0 || itemsOn || !heldItemId) {
                draft.skillId = pickedSkill || 1;
                delete draft.rrItemId;
            }
            const editedConditions = this.readConditionsFromModal(modal);
            this.setActionConditions(
                draft,
                this.mergeEditedActionConditions(action, editedConditions)
            );
            draft.rating = Math.max(1, Math.min(9, parseInt(modal.querySelector('#action-edit-rating').value) || 5));

            if (!enemy.actions) enemy.actions = [];
            if (actionIndex >= 0) enemy.actions[actionIndex] = draft;
            else enemy.actions.push(draft);
            this.databaseManager.updateEnemy(enemy.id, enemy);
            close();
            this.refreshEnemyDetail(enemy);
        });

        btnRow.appendChild(cancelBtn);
        btnRow.appendChild(okBtn);
        modal.appendChild(btnRow);
        overlay.appendChild(modal);
        modal.querySelector('.action-edit-close')?.addEventListener('click', close);
        // A click on the backdrop no longer closes the dialog: close deliberately.
        document.body.appendChild(overlay);
        this.commonUI?.databaseEditor?.registerDetailModal(overlay);
        // Escape closes this dialog only: the keys follow the focus into it.
        window.RRKeyboardNavigation?.modal(overlay, { onEscape: close, container: () => modal });
        overlay._rrModalKeys?.enter();
    }

    // ==========================================
    // TRAITS (full CRUD, same as WeaponEditor)
    // ==========================================

    setupTraitInteraction(table, enemy) {
        const rows = table.querySelectorAll('.trait-row');

        rows.forEach(row => {
            const indicator = row.querySelector('.trait-indicator');
            const contentCells = Array.from(row.querySelectorAll('td:not(.trait-indicator)'));

            row.addEventListener('mouseenter', () => {
                if (indicator) {
                    indicator.style.setProperty('background-color', 'var(--color-accent-bright)', 'important');
                }
                contentCells.forEach(cell => {
                    cell.style.setProperty('background-color', 'var(--color-bg-selected)', 'important');
                });
            });

            row.addEventListener('mouseleave', () => {
                if (indicator && !row.classList.contains('selected')) {
                    indicator.style.setProperty('background-color', 'transparent', 'important');
                }
                if (!row.classList.contains('selected')) {
                    contentCells.forEach(cell => {
                        cell.style.setProperty('background-color', '', 'important');
                    });
                }
            });

            row.addEventListener('click', () => {
                rows.forEach(r => {
                    r.classList.remove('selected');
                    const ind = r.querySelector('.trait-indicator');
                    if (ind) ind.style.setProperty('background-color', 'transparent', 'important');
                    const cells = Array.from(r.querySelectorAll('td:not(.trait-indicator)'));
                    cells.forEach(cell => cell.style.setProperty('background-color', '', 'important'));
                });

                row.classList.add('selected');
                if (indicator) {
                    indicator.style.setProperty('background-color', 'var(--color-accent-bright)', 'important');
                }
                contentCells.forEach(cell => {
                    cell.style.setProperty('background-color', 'var(--color-bg-selected)', 'important');
                });

                const section = table.closest('.database-section');
                if (section) section.focus();
                this.updateTraitButtonStates(section);
            });

            row.addEventListener('dblclick', () => {
                const traitIndex = parseInt(row.dataset.traitIndex);
                if (!isNaN(traitIndex)) {
                    this.editTrait(enemy, traitIndex);
                }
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

    setupTraitsContextMenu(table, enemy) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        table.addEventListener('contextmenu', (e) => {
            e.preventDefault();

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
                { label: 'Add', action: () => this.addTrait(enemy), enabled: true },
                { label: 'Edit', action: () => this.editTrait(enemy, traitIndex), enabled: traitIndex !== null },
                { label: 'Cut', action: () => this.cutTrait(enemy, traitIndex), enabled: traitIndex !== null },
                { label: 'Copy', action: () => this.copyTrait(enemy, traitIndex), enabled: traitIndex !== null },
                { label: 'Paste', action: () => this.pasteTrait(enemy, traitIndex), enabled: true },
                { label: 'Delete', action: () => this.deleteTrait(enemy, traitIndex), enabled: traitIndex !== null },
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
                    menuItem.addEventListener('mouseenter', () => {
                        menuItem.style.background = 'var(--color-border)';
                    });
                    menuItem.addEventListener('mouseleave', () => {
                        menuItem.style.background = 'transparent';
                    });
                    menuItem.addEventListener('click', () => {
                        item.action();
                        menu.remove();
                    });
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

    addTrait(enemy) {
        if (!enemy.traits) enemy.traits = [];

        this.traitEditor.showTraitEditorModal(enemy, -1, (updatedEntry) => {
            this.databaseManager.updateEnemy(updatedEntry.id, updatedEntry);
            this.refreshEnemyDetail(updatedEntry);
        }, 'enemies');
    }

    editTrait(enemy, traitIndex) {
        if (traitIndex === null) return;

        this.traitEditor.showTraitEditorModal(enemy, traitIndex, (updatedEntry) => {
            this.databaseManager.updateEnemy(updatedEntry.id, updatedEntry);
            this.refreshEnemyDetail(updatedEntry);
        }, 'enemies');
    }

    async cutTrait(enemy, traitIndex) {
        if (traitIndex === null || !enemy.traits) return;
        const target = DatabaseRowClipboard.capturePasteTarget(this.parentEditor, this.projectManager, this.databaseManager, enemy.traits, traitIndex);
        const payload = this.copyTrait(enemy, traitIndex);
        if (!await DatabaseRowClipboard.confirmCut(payload)) return;
        if (this.currentEnemy !== enemy
            || !DatabaseRowClipboard.isPasteTargetCurrent(target, this.parentEditor, this.projectManager, this.databaseManager, enemy.traits)) return;
        enemy.traits.splice(traitIndex, 1);
        this.databaseManager.updateEnemy(enemy.id, enemy);
        this.refreshEnemyDetail(enemy);
    }

    copyTrait(enemy, traitIndex) {
        if (traitIndex === null || !enemy.traits) return;
        this.traitsClipboard = DatabaseRowClipboard.write('trait', enemy.traits[traitIndex], this.databaseManager);
        return this.traitsClipboard;
    }

    /** Paste goes after the selected row, or at the end with none selected: the same on every page with a trait table. */
    async pasteTrait(enemy, traitIndex = null) {
        const target = DatabaseRowClipboard.capturePasteTarget(this.parentEditor, this.projectManager, this.databaseManager, enemy.traits, enemy.traits ? traitIndex : null);
        const result = await DatabaseRowClipboard.read('trait', this.databaseManager, this.traitsClipboard);
        if (this.currentEnemy !== enemy
            || !DatabaseRowClipboard.isPasteTargetCurrent(target, this.parentEditor, this.projectManager, this.databaseManager, enemy.traits)) return;
        if (result.error) {
            DatabaseRowClipboard.showError(result);
            return;
        }
        if (!enemy.traits) enemy.traits = [];
        DatabaseRowClipboard.insertPasted(enemy.traits, traitIndex, result.row);
        this.databaseManager.updateEnemy(enemy.id, enemy);
        this.refreshEnemyDetail(enemy);
    }

    deleteTrait(enemy, traitIndex) {
        if (traitIndex === null || !enemy.traits) return;
        enemy.traits.splice(traitIndex, 1);
        this.databaseManager.updateEnemy(enemy.id, enemy);
        this.refreshEnemyDetail(enemy);
    }


    // ==========================================
    // FIELD UPDATE HANDLER
    // ==========================================

    updateEnemyField(enemyId, fieldName, value, paramIndex = null, dropIndex = null, dropField = null) {
        const enemy = this.databaseManager.getEnemy(enemyId);
        if (!enemy) return;

        // Handle params array
        if (fieldName === 'params' && paramIndex !== null) {
            if (!enemy.params) enemy.params = [0, 0, 0, 0, 0, 0, 0, 0];
            enemy.params[parseInt(paramIndex)] = parseInt(value) || 0;
            console.debug(`Updated enemy${enemyId} param[${paramIndex}] to:`, value);
        }
        // Handle drop items
        else if (fieldName === 'dropItems' && dropIndex !== null && dropField !== null) {
            if (!enemy.dropItems) {
                enemy.dropItems = [
                    { kind: 0, dataId: 1, denominator: 1 },
                    { kind: 0, dataId: 1, denominator: 1 },
                    { kind: 0, dataId: 1, denominator: 1 }
                ];
            }
            const idx = parseInt(dropIndex);
            if (dropField === 'kind') {
                enemy.dropItems[idx].kind = parseInt(value) || 0;
                // Reset dataId when kind changes
                if (enemy.dropItems[idx].kind === 0) {
                    enemy.dropItems[idx].dataId = 1;
                    enemy.dropItems[idx].denominator = 1;
                } else {
                    enemy.dropItems[idx].dataId = 1;
                }
            } else if (dropField === 'dataId') {
                enemy.dropItems[idx].dataId = parseInt(value) || 1;
            } else if (dropField === 'denominator') {
                enemy.dropItems[idx].denominator = Math.max(1, parseInt(value) || 1);
            } else if (dropField === 'rrQtyMin' || dropField === 'rrQtyMax') {
                const current = DatabaseEnemyEditor.dropQuantity(enemy.dropItems[idx]);
                current[dropField === 'rrQtyMin' ? 'min' : 'max'] = Math.min(9999, Math.max(1, parseInt(value) || 1));
                if (dropField === 'rrQtyMin' && current.max < current.min) current.max = current.min;
                if (dropField === 'rrQtyMax' && current.max < current.min) current.min = current.max;
                DatabaseEnemyEditor.setDropQuantity(enemy.dropItems[idx], current.min, current.max);
            }
            if (dropField === 'kind' && enemy.dropItems[idx].kind === 0) DatabaseEnemyEditor.setDropQuantity(enemy.dropItems[idx], 1, 1);
            console.debug(`Updated enemy${enemyId} dropItems[${idx}].${dropField} to:`, value);
        }
        // Handle numeric fields
        else if (fieldName === 'maxTp') {
            // Beside exp and gold, never in params: that array is indexed by
            // paramId and has exactly eight entries.
            enemy.maxTp = Math.max(0, parseInt(value) || 0);
        }
        // The top of an EXP or Gold range. A blank box stores nothing, and a
        // top no higher than the base gives the base: the stock fixed reward.
        else if (fieldName === 'rrExpMax' || fieldName === 'rrGoldMax') {
            const max = value === '' || value === null ? NaN : parseInt(value, 10);
            if (Number.isFinite(max) && max >= 0) enemy[fieldName] = max; else delete enemy[fieldName];
        }
        else if (fieldName === 'rrStatVariance') {
            const pct = Math.min(50, Math.max(0, parseInt(value, 10) || 0));
            if (pct > 0) enemy.rrStatVariance = pct; else delete enemy.rrStatVariance;
        }
        else if (fieldName === 'rrForesight') {
            const strength = Math.min(100, Math.max(0, parseInt(value, 10) || 0));
            if (strength > 0) enemy.rrForesight = strength; else delete enemy.rrForesight;
        }
        // A blank box stores nothing: the enemy keeps the level its note gives, or none.
        else if (fieldName === 'rrLevel') {
            const level = Math.min(globalThis.RR_LIMITS?.ACTOR_LEVEL || 9999, parseInt(value, 10) || 0);
            if (level > 0) enemy.rrLevel = level; else delete enemy.rrLevel;
        }
        else if (fieldName === 'battlerHue' || fieldName === 'exp' || fieldName === 'gold') {
            enemy[fieldName] = parseInt(value) || 0;
            console.debug(`Updated enemy${enemyId} field ${fieldName} to:`, value);
        }
        // Handle string fields (name, note)
        else {
            enemy[fieldName] = value;
            console.debug(`Updated enemy${enemyId} field ${fieldName} to:`, value);
        }

        this.databaseManager.updateEnemy(enemyId, enemy);
    }

    // ==========================================
    // BATTLER PREVIEW
    // ==========================================

    async loadBattlerPreview(enemy) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const container = document.getElementById(`enemy-battler-preview-${enemy.id}`);
        if (!container) return;
        // An explicit graphic type draws its own preview into this box.
        if (container.closest('[data-rr-explicit="true"]')) return;

        const project = this.projectManager.getCurrentProject();
        if (!project) return;
        const request = {};
        container._battlerPreviewRequest = request;
        const isCurrent = () => container.isConnected
            && container._battlerPreviewRequest === request
            && this.projectManager.getCurrentProject() === project;
        const message = text => {
            container.replaceChildren();
            const label = document.createElement('span');
            label.style.cssText = 'color:var(--color-text-muted);font-size:11px;';
            label.textContent = tt(text);
            container.appendChild(label);
        };
        try {
            const spec = typeof RRDatabase3DBindings !== 'undefined'
                ? RRDatabase3DBindings.get(project.path, 'enemies', enemy.id) : null;
            container.dataset.model = spec ? 'true' : '';
            container.style.filter = !spec && enemy.battlerHue > 0 ? `hue-rotate(${enemy.battlerHue}deg)` : '';
            if (spec) {
                message('Loading...');
                const url = await RRDatabase3DBindings.modelThumbnail(this.parentEditor.reactor3dEditor, spec);
                if (!isCurrent()) return;
                if (!url) { message('(Failed to load)'); return; }
                // Its picture for Battle Setup made ready too, in a quiet moment (RRBattleSetup.warm).
                window.RRBattleSetup?.warm?.({ record: 'enemy', id: enemy.id });
                const model = new Image();
                model.alt = spec.name;
                model.style.cssText = 'max-width:100%;height:200px;object-fit:contain;image-rendering:auto;';
                model.onerror = () => { if (isCurrent()) message('(Failed to load)'); };
                model.src = url;
                container.replaceChildren(model);
                return;
            }
        } catch (error) {
            if (isCurrent()) message('(Failed to load)');
            console.error('Could not preview enemy model:', error);
            return;
        }
        const battlerName = enemy.battlerName;
        if (!battlerName) { message('(No battler)'); return; }

        const path = require('path');

        // Search for battler image across directories
        const searchDirs = ['enemies', 'sv_enemies', 'characters'];
        let imagePath = null;
        for (const dir of searchDirs) {
            const battlerFile = RRAssetFiles.findImage(path.join(project.path, 'img', dir), battlerName);
            if (battlerFile) {
                imagePath = RRAssetFiles.toUrl(battlerFile.absolutePath);
                break;
            }
        }

        if (!imagePath) {
            container.innerHTML = `<span style="color: var(--color-border-input); font-size: 11px;">${tt('(Image not found)')}</span>`;
            return;
        }

        // Detect charset-style battler
        const firstChar = RRAssetFiles.basename(battlerName).charAt(0);
        const isBigChar = RRAssetFiles.isBigCharacter(battlerName);
        const isCharBattler = (firstChar === '!' || firstChar === '$');

        const img = new Image();
        img.onload = () => {
            if (!isCurrent()) return;
            container.innerHTML = '';

            if (isCharBattler) {
                // Extract single frame using canvas
                let fw, fh;
                if (isBigChar) {
                    // Big character ($): 3 cols x 4 rows
                    fw = img.naturalWidth / 3;
                    fh = img.naturalHeight / 4;
                } else {
                    // Standard charset: 12 cols x 8 rows
                    fw = img.naturalWidth / 12;
                    fh = img.naturalHeight / 8;
                }

                const canvas = document.createElement('canvas');
                canvas.width = fw;
                canvas.height = fh;
                const ctx = canvas.getContext('2d');
                // Draw middle frame (index 1) of first row (down-facing)
                ctx.drawImage(img, fw, 0, fw, fh, 0, 0, fw, fh);

                canvas.style.cssText = 'max-width: 100%; max-height: 200px; image-rendering: pixelated; object-fit: contain;';
                container.appendChild(canvas);
            } else {
                // Standard enemy: show full image
                img.style.cssText = 'max-width: 100%; max-height: 200px; image-rendering: pixelated; object-fit: contain;';
                container.appendChild(img);
            }
        };
        img.onerror = () => {
            if (!isCurrent()) return;
            container.innerHTML = `<span style="color: var(--color-border-input); font-size: 11px;">${tt('(Failed to load)')}</span>`;
        };
        img.src = imagePath;
    }

    // ==========================================
    // BATTLER IMAGE SELECTION
    // ==========================================

    selectBattlerImage(enemy) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const project = this.projectManager.getCurrentProject();
        if (!project) {
            RRDialog.alert(tt('No project loaded'), { title: tt('Enemies'), kind: 'warning' });
            return;
        }

        const path = require('path');
        const fs = require('fs');
        // Only the folder a battle loads the enemy from, as MZ offers it: side view reads img/sv_enemies/, front view
        // img/enemies/ (Sprite_Enemy.loadBitmap). A picture from another folder stopped the battle on a load error.
        // A character sheet is set under Battle Presentation instead.
        const sideView = !!this.databaseManager?.data?.system?.optSideView;
        const searchDirs = [sideView ? 'sv_enemies' : 'enemies'];

        // Collect files from the battler directory
        const fileMap = new Map(); // reference -> directory (first directory wins for preview)
        for (const dir of searchDirs) {
            const dirPath = path.join(project.path, 'img', dir);
            try {
                if (fs.existsSync(dirPath)) {
                    RRAssetFiles.listImageReferences(dirPath).forEach(reference => {
                        if (!fileMap.has(reference)) fileMap.set(reference, dirPath);
                    });
                }
            } catch (e) {
                console.error(`Error reading ${dir} folder:`, e);
            }
        }

        const files = Array.from(fileMap.keys()).sort();

        this.parentEditor.showImagePicker(tt('Select Enemy Battler'), files, (selectedFile) => {
            enemy.battlerName = selectedFile;
            this.databaseManager.updateEnemy(enemy.id, enemy);
            this.parentEditor?.updateStatus?.(tt('Enemy battler updated'));
            this.refreshEnemyDetail(enemy);
            this.parentEditor?.refreshListIcon?.(enemy, 'enemies');
        }, (fileName) => {
            const dirPath = fileMap.get(fileName);
            return dirPath ? RRAssetFiles.imageUrlFor(dirPath, fileName) : '';
        }, enemy.battlerName, { allowNone: true });
    }

    // ==========================================
    // REFRESH
    // ==========================================

    refreshEnemyDetail(enemy) {
        if (this.parentEditor?.showDatabaseDetail) {
            return this.parentEditor.showDatabaseDetail(enemy, 'enemies');
        }
        const container = document.getElementById('database-detail') || document.querySelector('.database-detail-panel');
        if (container) {
            container.innerHTML = '';
            this.showEnemyDetail(container, enemy);
        } else {
            console.warn('DatabaseEnemyEditor.refreshEnemyDetail - Could not find detail panel container!');
        }
    }

    // ==========================================
    // UTILITY
    // ==========================================

    escapeHTML(str) {
        return typeof rrEscapeHtml !== 'undefined'
            ? rrEscapeHtml(str)
            : require('../utils/HtmlEscape.js')(str);
    }
}

// What Game_BattlerBase.prototype.maxTp returns for an enemy that carries no
// maxTp of its own.
DatabaseEnemyEditor.DEFAULT_MAX_TP = 100;

// The drop slots RPG Maker MZ has. Every enemy keeps at least these; more can
// be added, and the game rolls them all (Game_Enemy.makeDropItems).
DatabaseEnemyEditor.BASE_DROP_SLOTS = 3;

// A drop slot's quantity range. RPG Maker MZ always drops one; a slot that
// says more carries rrQtyMin / rrQtyMax (Game_Enemy.rrDropCount), and a 1–1
// slot stores neither, so stock data stays stock.
DatabaseEnemyEditor.dropQuantity = function(drop) {
    const min = Math.max(1, Math.floor(Number(drop && drop.rrQtyMin)) || 1);
    const max = Math.max(min, Math.floor(Number(drop && drop.rrQtyMax)) || min);
    return { min, max };
};
DatabaseEnemyEditor.setDropQuantity = function(drop, min, max) {
    if (!drop) return;
    if (min > 1) drop.rrQtyMin = min; else delete drop.rrQtyMin;
    if (max > min) drop.rrQtyMax = max; else delete drop.rrQtyMax;
};
