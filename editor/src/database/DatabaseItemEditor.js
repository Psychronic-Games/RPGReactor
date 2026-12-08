/**
 * DatabaseItemEditor - Editor for managing item database entries
 * Handles display and editing of item properties including type, effects, damage, and general settings
 */

class DatabaseItemEditor {
    constructor(databaseManager, projectManager, commonUI, parentEditor) {
        this.databaseManager = databaseManager;
        this.projectManager = projectManager;
        this.commonUI = commonUI;
        this.parentEditor = parentEditor;
        this.currentItem = null;
        this.effectsClipboard = null;
        this.effectEditor = new DatabaseEffectEditor(databaseManager, commonUI);
    }

    showItemDetail(container, item) {
        const isCurrentDetail = this.parentEditor?.captureDetailContext?.() || (() => true);
        this.currentItem = item;

        const wrapper = document.createElement('div');
        wrapper.style.display = 'flex';
        wrapper.style.flexDirection = 'column';
        wrapper.style.height = '100%';
        wrapper.style.padding = '16px';
        wrapper.style.position = 'relative';

        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        // "Can't be sold", unless Database › Reactor Features leaves selling to a plugin (the flag stays saved).
        const noSell = !window.ReactorFeatures || window.ReactorFeatures.on('unsellableItems', this.databaseManager.getSystem?.() || {});
        const occasionNames = ['Always', 'Battle Only', 'Menu Only', 'Never'].map(tt);
        const hitTypeNames = ['Certain', 'Physical', 'Magical'].map(tt);
        const damageTypeNames = ['None', 'HP Damage', 'MP Damage', 'HP Recover', 'MP Recover', 'HP Drain', 'MP Drain'].map(tt);

        // Get system elements for the damage element dropdown
        const systemData = this.databaseManager.getSystem();
        const elements = systemData ? systemData.elements || [] : [];

        // Animation picker: -1 = Normal Attack, 0 = None; opens AnimationPickerModal
        const animations = this.databaseManager.getAnimations ? this.databaseManager.getAnimations() : [];
        const animationLabel = (current) => AnimationPickerModal.label(animations, current);

        // --- General Settings ---
        const generalSection = document.createElement('div');
        generalSection.className = 'database-section';
        generalSection.innerHTML = `
            <div class="database-section-header" data-section-key="general">${tt('General')}</div>
            <div class="database-section-content"><div class="db-general-grid">
                <div style="display: flex; flex-direction: column; align-items: center; gap: 6px;">
                    <label style="font-size: 11px; color: var(--color-text-muted); font-weight: 600;">${tt('Icon')}</label>
                    <div id="item-icon-container-${item.id}"></div>
                </div>
                <div class="db-form db-fill">
                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('Name')}</label>
                            <input type="text" class="database-field-value" value="${rrEscapeHtml(item.name)}" data-field="name" data-item-id="${item.id}">
                        </span>
                    </div>
                    <div class="db-row-cols db-row-grow">
                        <span class="db-col">
                            <label>${tt('Description')}</label>
                            <textarea class="database-field-value" rows="2" data-field="description" data-item-id="${item.id}" data-rr-textcodes="help">${rrEscapeHtml(item.description)}</textarea>
                            <div data-rr-textcodes-panel="help" style="margin-top: 4px;"></div>
                        </span>
                    </div>
                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('Item Type')}</label>
                            <select class="database-field-value" data-field="itypeId" data-item-id="${item.id}">
                                <option value="1" ${item.itypeId === 1 ? 'selected' : ''}>${tt('Regular Item')}</option>
                                <option value="2" ${item.itypeId === 2 ? 'selected' : ''}>${tt('Key Item')}</option>
                                <option value="3" ${item.itypeId === 3 ? 'selected' : ''}>${tt('Hidden Item A')}</option>
                                <option value="4" ${item.itypeId === 4 ? 'selected' : ''}>${tt('Hidden Item B')}</option>
                            </select>
                        </span>
                        <span class="db-col">
                            <label>${tt('Price')}</label>
                            <input type="number" class="database-field-value" value="${rrEscapeHtml(item.price || 0)}" min="0" data-field="price" data-item-id="${item.id}">
                            ${noSell ? `
                            <span class="db-no-sell" style="display: flex; align-items: center; gap: 6px; margin-top: 4px; font-size: 11px; color: var(--color-text-muted);">
                                <input type="checkbox" class="system-checkbox" id="item-no-sell-${item.id}" ${item.rrNoSell ? 'checked' : ''} data-field="rrNoSell" data-item-id="${item.id}">
                                <label for="item-no-sell-${item.id}" style="margin: 0; cursor: pointer;">${tt("Can't be sold")}</label>
                            </span>` : ''}
                        </span>
                        <span class="db-col">
                            <label>${tt('Scope')}</label>
                            <select class="database-field-value" data-field="scope" data-item-id="${item.id}">
                                ${ActionScopes.optionsHtml(item.scope)}
                            </select>
                        </span>
                        <span class="db-col">
                            <label>${tt('Occasion')}</label>
                            <select class="database-field-value" data-field="occasion" data-item-id="${item.id}">
                                ${occasionNames.map((name, idx) => `<option value="${idx}" ${item.occasion === idx ? 'selected' : ''}>${name}</option>`).join('')}
                            </select>
                        </span>
                    </div>
                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('Consumable')}</label>
                            <span style="display: flex; align-items: center; gap: 8px;">
                                <input type="checkbox" class="system-checkbox" ${item.consumable ? 'checked' : ''} data-field="consumable" data-item-id="${item.id}">
                                <span style="color: var(--color-text-muted); font-size: 11px;">${tt('Item is removed from inventory after use')}</span>
                            </span>
                        </span>
                    </div>
                </div></div>
            </div>
        `;
        // General flows into the two-column grid with the other sections

        // Add icon to the designated container after the DOM is ready
        setTimeout(() => {
            if (!isCurrentDetail()) return;
            const iconContainer = document.getElementById(`item-icon-container-${item.id}`);
            if (iconContainer) {
                this.parentEditor.addDatabasePreview(iconContainer, item, 'items');
            }
        }, 0);

        if (typeof RRDatabase3DBindings !== 'undefined') {
            // The row sits with the form fields; the mini model preview
            // sits under the icon.
            RRDatabase3DBindings.attachRow(generalSection.querySelector('.db-form'), {
                projectManager: this.projectManager,
                section: 'items',
                id: item.id,
                previewHost: generalSection.querySelector('.db-general-grid > div'),
                thumbnail: spec => RRDatabase3DBindings.modelThumbnail(
                    this.parentEditor.reactor3dEditor, spec)
            });
        }

        // Grid wrapper for all sections
        const gridWrapper = document.createElement('div');
        gridWrapper.className = 'database-sections-grid database-item-columns';
        gridWrapper.appendChild(generalSection);

        // --- Invocation Section ---
        const invocationSection = document.createElement('div');
        invocationSection.className = 'database-section';
        invocationSection.innerHTML = `
            <div class="database-section-header" data-section-key="invocation">${tt('Invocation')}</div>
            <div class="database-section-content">
                <div class="db-form">
                    <div class="db-row-pair">
                        <label title="${rrEscapeHtml(tt('Turn order on the battle screen. Battles on the map go by Agility alone.'))}">${tt('Speed')}</label>
                        <input type="number" class="database-field-value" title="${rrEscapeHtml(tt('Turn order on the battle screen. Battles on the map go by Agility alone.'))}" value="${rrEscapeHtml(item.speed || 0)}" data-field="speed" data-item-id="${item.id}">
                        <label>${tt('Success %')}</label>
                        <input type="number" class="database-field-value" value="${rrEscapeHtml(item.successRate != null ? item.successRate : 100)}" data-field="successRate" data-item-id="${item.id}">
                    </div>
                    ${DatabaseSkillEditor.poolRowsHTML(this.databaseManager.getSystem(), item, tt, [
                        `<label>${tt('Repeats')}</label>
                        ${ActionRepeats.minFieldHTML(item, 'data-item-id')}`, ['tp', 'tpGain', 'TP Gain']], 'data-item-id')}
                    ${ActionRepeats.maxRowHTML(item, 'data-item-id')}
                    <div class="db-row-pair">
                        <label>${tt('Hit Type')}</label>
                        <select class="database-field-value" data-field="hitType" data-item-id="${item.id}">
                            ${hitTypeNames.map((name, idx) => `<option value="${idx}" ${item.hitType === idx ? 'selected' : ''}>${name}</option>`).join('')}
                        </select>
                        <label>${tt('Animation')}</label>
                        <span style="display: flex; min-width: 0;">
                            <button type="button" class="database-field-value db-anim-picker" data-target-field="animationId" data-allow-normal-attack="1" data-rr-i18n-skip>${rrEscapeHtml(animationLabel(item.animationId || 0))}</button>
                            <input type="hidden" value="${rrEscapeHtml(item.animationId || 0)}" data-field="animationId" data-item-id="${item.id}">
                        </span>
                    </div>
                </div>
            </div>
        `;
        gridWrapper.appendChild(invocationSection);

        // --- Damage Section ---
        const damage = item.damage || { type: 0, elementId: -1, formula: '0', variance: 20, critical: false };
        // Built outside the template: the note is read to find its element tag, and the field escapes what it shows.
        const tagsCount = ActionElements.noteTagsCount(this.projectManager);
        const elementField = ActionElements.fieldHtml('item', item.id, elements, damage, tagsCount ? item.note : '');
        const damageSection = document.createElement('div');
        damageSection.className = 'database-section';
        damageSection.innerHTML = `
            <div class="database-section-header" data-section-key="damage">${tt('Damage')}</div>
            <div class="database-section-content">
                <div class="db-form">
                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('Formula')}</label>
                            <input type="text" class="database-field-value" style="font-family: monospace;" value="${rrEscapeHtml(damage.formula || '0')}" data-field="damage.formula" data-item-id="${item.id}">
                        </span>
                    </div>
                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('Type')}</label>
                            <select class="database-field-value" data-field="damage.type" data-item-id="${item.id}">
                                ${damageTypeNames.map((name, idx) => `<option value="${idx}" ${damage.type === idx ? 'selected' : ''}>${name}</option>`).join('')}
                            </select>
                        </span>
                        <span class="db-col">
                            <label>${tt('Element')}</label>
                            ${elementField}
                        </span>
                        <span class="db-col">
                            <label>${tt('Variance %')}</label>
                            <input type="number" class="database-field-value" value="${rrEscapeHtml(damage.variance != null ? damage.variance : 20)}" data-field="damage.variance" data-item-id="${item.id}">
                        </span>
                        <span class="db-col">
                            <label>${tt('Critical')}</label>
                            <input type="checkbox" class="system-checkbox" ${damage.critical ? 'checked' : ''} data-field="damage.critical" data-item-id="${item.id}">
                        </span>
                    </div>
                    ${ActionSecondaryDamage.rowHTML(damage, 'data-item-id', item.id, damageTypeNames)}
                </div>
            </div>
        `;
        gridWrapper.appendChild(damageSection);

        // --- Effects Section ---
        const effectsSection = document.createElement('div');
        effectsSection.className = 'database-section';
        effectsSection.setAttribute('tabindex', '0');
        effectsSection.style.outline = 'none';
        effectsSection.innerHTML = `
            <div class="database-section-header" data-section-key="effects">${tt('Effects')}</div>
            <div class="database-section-content">
                <table class="traits-table" id="item-effects-table-${item.id}">
                    <thead>
                        <tr>
                            <th style="width: 3px; padding: 0; border: none; background: transparent;"></th>
                            <th>${tt('Effect')}</th>
                            <th>${tt('Value')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${item.effects && item.effects.length > 0 ?
                            item.effects.map((effect, index) => `
                                <tr class="effect-row" data-effect-index="${index}">
                                    <td class="effect-indicator" style="width: 3px; padding: 0; border: none; background: transparent;"></td>
                                    <td>${rrEscapeHtml(DatabaseEffectEditor.getEffectName(effect.code))}</td>
                                    <td>${rrEscapeHtml(DatabaseEffectEditor.getEffectValue(effect, this.databaseManager))}</td>
                                </tr>
                            `).join('') :
                            `<tr><td style="width: 3px; padding: 0; border: none; background: transparent;"></td><td colspan="2" style="text-align: center; color: var(--color-text-muted); font-style: italic; padding: 12px;">${tt('No effects')}</td></tr>`}
                    </tbody>
                </table>
                <div class="effect-action-buttons">
                    <button class="effect-btn-add rr-btn-chip">${tt('Add')}</button>
                    <button class="effect-btn-edit rr-btn-chip" disabled>${tt('Edit')}</button>
                    <button class="effect-btn-copy rr-btn-chip" disabled>${tt('Copy')}</button>
                    <button class="effect-btn-paste rr-btn-chip">${tt('Paste')}</button>
                    <button class="effect-btn-delete rr-btn-chip" disabled>${tt('Delete')}</button>
                </div>
            </div>
        `;
        gridWrapper.appendChild(effectsSection);

        // Setup effect interaction after DOM is ready
        setTimeout(() => {
            if (!isCurrentDetail()) return;
            const effectsTable = document.getElementById(`item-effects-table-${item.id}`);
            if (effectsTable) {
                this.setupEffectInteraction(effectsTable, item);
                this.setupEffectsContextMenu(effectsTable, item);
                this.setupEffectActionButtons(effectsSection, effectsTable, item);
                this.setupEffectKeyboardShortcuts(effectsSection, effectsTable, item);
                this.updateEffectButtonStates(effectsSection, effectsTable);
            }
        }, 0);

        // Combat settings grouped by shared rules, Tactical movement and Action attacks.
        const tacticsSection = window.RRTactics?.createSection({ kind: 'item', record: item, databaseManager: this.databaseManager });
        if (tacticsSection) gridWrapper.appendChild(tacticsSection);

        // --- Note Section ---
        const noteSection = document.createElement('div');
        noteSection.className = 'database-section';
        noteSection.innerHTML = `
            <div class="database-section-header" data-section-key="note">${tt('Note')}</div>
            <div class="database-section-content">
                <textarea class="database-field-value" rows="4" style="width: 100%;" data-field="note" data-item-id="${item.id}">${rrEscapeHtml(item.note)}</textarea>
            </div>
        `;
        gridWrapper.appendChild(noteSection);

        const leftColumn = document.createElement('div');
        const rightColumn = document.createElement('div');
        leftColumn.className = rightColumn.className = 'database-item-column';
        leftColumn.append(generalSection, noteSection);
        // Combat settings grouped by shared rules, Tactical movement and Action attacks.
        // cell of the grid they would take the place of a column.
        rightColumn.append(...[invocationSection, damageSection, effectsSection, tacticsSection].filter(Boolean));
        gridWrapper.append(leftColumn, rightColumn);
        wrapper.appendChild(gridWrapper);
        container.appendChild(wrapper);

        // Add event listeners for all editable fields
        setTimeout(() => {
            if (!isCurrentDetail()) return;
            AnimationPickerModal.bindTriggers(container, this.databaseManager, this.projectManager);
            ActionElements.bindTriggers(container, {
                names: elements,
                record: id => { const record = this.databaseManager.getItem(parseInt(id)); return record ? { damage: record.damage, note: tagsCount ? record.note : '' } : {}; },
                onChange: (id, ids) => this.updateItemField(parseInt(id), 'damage.elementIds', ids)
            });
            const editableFields = container.querySelectorAll('[data-item-id]');
            editableFields.forEach(field => {
                field.addEventListener('change', (e) => {
                    const fieldName = e.target.dataset.field;
                    const itemId = parseInt(e.target.dataset.itemId);
                    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
                    const normalized = this.updateItemField(itemId, fieldName, value);
                    if (normalized !== undefined && e.target.type === 'number') e.target.value = String(normalized);
                    if (fieldName === 'repeats' || fieldName === 'repeatsMax') ActionRepeats.syncFields(container, this.databaseManager.getItem(itemId), 'data-item-id');
                    if (fieldName === 'damage.type' || fieldName.startsWith('damage.secondary.')) ActionSecondaryDamage.syncFields(container, this.databaseManager.getItem(itemId), 'data-item-id', damageTypeNames);
                });
            });
            ActionSecondaryDamage.syncFields(container, item, 'data-item-id', damageTypeNames);
        }, 0);
    }

    updateItemField(itemId, fieldName, value) {
        const item = this.databaseManager.getItem(itemId);
        if (!item) return;

        // The secondary channel's fields. Before the damage arm below, whose
        // parseInt would read an effect name as 0 and a formula as NaN.
        if (fieldName.startsWith('damage.secondary.')) {
            if (!item.damage) {
                item.damage = { type: 0, elementId: -1, formula: '0', variance: 20, critical: false };
            }
            const shown = ActionSecondaryDamage.write(item.damage, fieldName.split('.')[2], value);
            console.debug(`Updated item${itemId} ${fieldName} to:`, shown);
            this.databaseManager.updateItem(itemId, item);
            return shown;
        }
        // Handle nested damage fields (e.g. "damage.type", "damage.formula")
        if (fieldName.startsWith('damage.')) {
            const subField = fieldName.split('.')[1];
            if (!item.damage) {
                item.damage = { type: 0, elementId: -1, formula: '0', variance: 20, critical: false };
            }
            // Boolean sub-fields
            if (subField === 'critical') {
                item.damage[subField] = !!value;
            }
            // String sub-fields
            else if (subField === 'formula') {
                item.damage[subField] = value;
            }
            // The element list: before the numeric arm, which would flatten
            // it to its first entry (parseInt([2, 11]) is 2).
            else if (subField === 'elementIds') {
                ActionElements.write(item.damage, value);
            }
            else if (subField === 'elementId') {
                item.damage.elementId = parseInt(value) || 0;
                if (Array.isArray(item.damage.elementIds) && item.damage.elementIds[0] !== item.damage.elementId) delete item.damage.elementIds;
            }
            // Numeric sub-fields
            else {
                item.damage[subField] = parseInt(value) || 0;
            }
            console.debug(`Updated item${itemId} damage.${subField} to:`, item.damage[subField]);
        }
        // Handle boolean fields
        else if (fieldName === 'consumable') {
            item[fieldName] = !!value;
            console.debug(`Updated item${itemId} field ${fieldName} to:`, item[fieldName]);
        }
        // Can't be sold: stored only when on, so a stock record stays stock.
        else if (fieldName === 'rrNoSell') {
            if (value) item.rrNoSell = true; else delete item.rrNoSell;
        }
        // Either end of the hit-count range. A range that stops being one
        // deletes repeatsMax, so the field to show is not item[fieldName].
        else if (fieldName === 'repeats' || fieldName === 'repeatsMax') {
            const shown = ActionRepeats.write(item, fieldName, value);
            console.debug(`Updated item${itemId} field ${fieldName} to:`, shown);
            this.databaseManager.updateItem(itemId, item);
            return shown;
        }
        // Handle numeric fields
        else if (['itypeId', 'price', 'scope', 'occasion', 'speed', 'successRate', 'hitType', 'animationId', 'tpGain'].includes(fieldName)) {
            item[fieldName] = parseInt(value) || 0;
            console.debug(`Updated item${itemId} field ${fieldName} to:`, item[fieldName]);
        }
        // Handle string fields (name, description, note)
        else {
            item[fieldName] = value;
            console.debug(`Updated item${itemId} field ${fieldName} to:`, value);
        }

        this.databaseManager.updateItem(itemId, item);
        return fieldName.startsWith('damage.') ? item.damage[fieldName.split('.')[1]] : item[fieldName];
    }

    setupEffectInteraction(table, item) {
        const rows = table.querySelectorAll('.effect-row');

        rows.forEach(row => {
            const indicator = row.querySelector('.effect-indicator');
            const contentCells = Array.from(row.querySelectorAll('td:not(.effect-indicator)'));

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
                    const ind = r.querySelector('.effect-indicator');
                    if (ind) ind.style.setProperty('background-color', 'transparent', 'important');
                    const cells = Array.from(r.querySelectorAll('td:not(.effect-indicator)'));
                    cells.forEach(cell => cell.style.setProperty('background-color', '', 'important'));
                });

                row.classList.add('selected');
                if (indicator) {
                    indicator.style.setProperty('background-color', 'var(--color-accent-bright)', 'important');
                }
                contentCells.forEach(cell => {
                    cell.style.setProperty('background-color', 'var(--color-bg-selected)', 'important');
                });
                table.closest('.database-section')?.focus();
                this.updateEffectButtonStates(table.closest('.database-section'), table);
            });

            row.addEventListener('dblclick', () => this.editEffect(item, parseInt(row.dataset.effectIndex)));
        });
    }

    setupEffectActionButtons(section, table, item) {
        section.querySelector('.effect-btn-add').addEventListener('click', () => this.addEffect(item));
        section.querySelector('.effect-btn-edit').addEventListener('click', () => {
            const index = this.getSelectedEffectIndex(table);
            if (index !== null) this.editEffect(item, index);
        });
        // Copy and Paste, as under the trait tables (the right-click menu always had them).
        section.querySelector('.effect-btn-copy').addEventListener('click', () => {
            const index = this.getSelectedEffectIndex(table);
            if (index !== null) this.copyEffect(item, index);
        });
        section.querySelector('.effect-btn-paste').addEventListener('click', () => this.pasteEffect(item));
        section.querySelector('.effect-btn-delete').addEventListener('click', () => {
            const index = this.getSelectedEffectIndex(table);
            if (index !== null) this.deleteEffect(item, index);
        });
    }

    getSelectedEffectIndex(table) {
        const selected = table.querySelector('.effect-row.selected');
        return selected ? parseInt(selected.dataset.effectIndex) : null;
    }

    updateEffectButtonStates(section, table) {
        if (!section) return;
        const enabled = this.getSelectedEffectIndex(table) !== null;
        section.querySelector('.effect-btn-edit').disabled = !enabled;
        section.querySelector('.effect-btn-copy').disabled = !enabled;
        section.querySelector('.effect-btn-delete').disabled = !enabled;
    }

    setupEffectKeyboardShortcuts(section, table, item) {
        section.addEventListener('keydown', event => {
            if (event.target !== section) return;
            const index = this.getSelectedEffectIndex(table);
            if (index === null || (event.key !== 'Enter' && event.key !== 'Delete')) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.key === 'Enter') this.editEffect(item, index);
            else this.deleteEffect(item, index);
        });
    }

    setupEffectsContextMenu(table, item) {
        table.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            const tt = text => window.I18n ? window.I18n.tText(text) : text;

            const row = e.target.closest('.effect-row');
            const effectIndex = row ? parseInt(row.dataset.effectIndex) : null;

            const existingMenu = document.getElementById('effects-context-menu');
            if (existingMenu) existingMenu.remove();

            const menu = document.createElement('div');
            menu.id = 'effects-context-menu';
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
                { label: 'Add', action: () => this.addEffect(item), enabled: true },
                { label: 'Edit', action: () => this.editEffect(item, effectIndex), enabled: effectIndex !== null },
                { label: 'Cut', action: () => this.cutEffect(item, effectIndex), enabled: effectIndex !== null },
                { label: 'Copy', action: () => this.copyEffect(item, effectIndex), enabled: effectIndex !== null },
                { label: 'Paste', action: () => this.pasteEffect(item), enabled: true },
                { label: 'Delete', action: () => this.deleteEffect(item, effectIndex), enabled: effectIndex !== null }
            ];

            menuItems.forEach(menuItemDef => {
                const menuItem = document.createElement('div');
                menuItem.textContent = tt(menuItemDef.label);
                menuItem.style.cssText = `
                    padding: 8px 16px;
                    cursor: ${menuItemDef.enabled ? 'pointer' : 'not-allowed'};
                    color: ${menuItemDef.enabled ? 'var(--color-text-strong)' : 'var(--color-text-dim)'};
                    transition: background 0.1s;
                `;

                if (menuItemDef.enabled) {
                    menuItem.addEventListener('mouseenter', () => {
                        menuItem.style.background = 'var(--color-border)';
                    });
                    menuItem.addEventListener('mouseleave', () => {
                        menuItem.style.background = 'transparent';
                    });
                    menuItem.addEventListener('click', () => {
                        menuItemDef.action();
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

    addEffect(item) {
        if (!item.effects) item.effects = [];

        this.effectEditor.showEffectEditorModal(item, -1, (updatedEntry) => {
            this.databaseManager.updateItem(updatedEntry.id, updatedEntry);
            this.refreshItemDetail(updatedEntry);
        });
    }

    editEffect(item, effectIndex) {
        if (effectIndex === null) return;

        this.effectEditor.showEffectEditorModal(item, effectIndex, (updatedEntry) => {
            this.databaseManager.updateItem(updatedEntry.id, updatedEntry);
            this.refreshItemDetail(updatedEntry);
        });
    }

    async cutEffect(item, effectIndex) {
        if (effectIndex === null || !item.effects) return;
        const target = DatabaseRowClipboard.capturePasteTarget(this.parentEditor, this.projectManager, this.databaseManager, item.effects, effectIndex);
        const payload = this.copyEffect(item, effectIndex);
        if (!await DatabaseRowClipboard.confirmCut(payload)) return;
        if (this.currentItem !== item
            || !DatabaseRowClipboard.isPasteTargetCurrent(target, this.parentEditor, this.projectManager, this.databaseManager, item.effects)) return;
        item.effects.splice(effectIndex, 1);
        this.databaseManager.updateItem(item.id, item);
        this.refreshItemDetail(item);
    }

    copyEffect(item, effectIndex) {
        if (effectIndex === null || !item.effects) return;
        this.effectsClipboard = DatabaseRowClipboard.write('effect', item.effects[effectIndex], this.databaseManager);
        return this.effectsClipboard;
    }

    async pasteEffect(item) {
        const target = DatabaseRowClipboard.capturePasteTarget(this.parentEditor, this.projectManager, this.databaseManager, item.effects);
        const result = await DatabaseRowClipboard.read('effect', this.databaseManager, this.effectsClipboard);
        if (this.currentItem !== item
            || !DatabaseRowClipboard.isPasteTargetCurrent(target, this.parentEditor, this.projectManager, this.databaseManager, item.effects)) return;
        if (result.error) {
            DatabaseRowClipboard.showError(result);
            return;
        }
        if (!item.effects) item.effects = [];
        item.effects.push(result.row);
        this.databaseManager.updateItem(item.id, item);
        this.refreshItemDetail(item);
    }

    deleteEffect(item, effectIndex) {
        if (effectIndex === null || !item.effects) return;
        item.effects.splice(effectIndex, 1);
        this.databaseManager.updateItem(item.id, item);
        this.refreshItemDetail(item);
    }

    refreshItemDetail(item) {
        if (this.parentEditor?.showDatabaseDetail) {
            return this.parentEditor.showDatabaseDetail(item, 'items');
        }
        const container = document.getElementById('database-detail');
        if (container) {
            container.innerHTML = '';
            this.showItemDetail(container, item);
        } else {
            console.warn('DatabaseItemEditor.refreshItemDetail - Could not find detail panel container!');
        }
    }
}
