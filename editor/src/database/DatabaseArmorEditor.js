/**
 * DatabaseArmorEditor - Editor for managing armor database entries
 * Handles display and editing of armor properties including parameters, traits, and general settings
 */

class DatabaseArmorEditor {
    constructor(databaseManager, projectManager, commonUI, parentEditor) {
        this.databaseManager = databaseManager;
        this.projectManager = projectManager;
        this.commonUI = commonUI;
        this.parentEditor = parentEditor;
        this.currentArmor = null;
        this.traitsClipboard = null;
        this.traitEditor = new DatabaseTraitEditor(databaseManager, commonUI);
    }

    showArmorDetail(container, armor) {
        const isCurrentDetail = this.parentEditor?.captureDetailContext?.() || (() => true);
        this.currentArmor = armor;

        const wrapper = document.createElement('div');
        wrapper.style.display = 'flex';
        wrapper.style.flexDirection = 'column';
        wrapper.style.height = '100%';
        wrapper.style.padding = '16px';
        wrapper.style.position = 'relative';

        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        // "Can't be sold", unless Database › Reactor Features leaves selling to a plugin (the flag stays saved).
        const noSell = !window.ReactorFeatures || window.ReactorFeatures.on('unsellableItems', this.databaseManager.getSystem?.() || {});

        // Get armor types and equip types from system data
        const armorTypeNames = this.databaseManager.getSystem()?.armorTypes || [];
        const equipTypeNames = this.databaseManager.getSystem()?.equipTypes || [];

        // General Settings
        const generalSection = document.createElement('div');
        generalSection.className = 'database-section';
        generalSection.innerHTML = `
            <div class="database-section-header" data-section-key="general">${tt('General')}</div>
            <div class="database-section-content"><div class="db-general-grid">
                <div style="display: flex; flex-direction: column; align-items: center; gap: 6px;">
                    <label style="font-size: 11px; color: var(--color-text-muted); font-weight: 600;">${tt('Icon')}</label>
                    <div id="armor-icon-container-${armor.id}"></div>
                </div>
                <div class="db-form db-fill">
                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('Name')}</label>
                            <input type="text" class="database-field-value" value="${rrEscapeHtml(armor.name)}" data-field="name" data-armor-id="${armor.id}">
                        </span>
                    </div>
                    <div class="db-row-cols db-row-grow">
                        <span class="db-col">
                            <label>${tt('Description')}</label>
                            <textarea class="database-field-value" rows="2" data-field="description" data-armor-id="${armor.id}" data-rr-textcodes="help">${rrEscapeHtml(armor.description)}</textarea>
                            <div data-rr-textcodes-panel="help" style="margin-top: 4px;"></div>
                        </span>
                    </div>
                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('Armor Type')}</label>
                            <select class="database-field-value" data-field="atypeId" data-armor-id="${armor.id}">
                                ${/* None (0) and a type with no name keep their own entry, so the field shows what is stored. */ DatabaseSkillEditor.skillTypeOptions(armorTypeNames, armor.atypeId || 0, tt)}
                            </select>
                        </span>
                        <span class="db-col">
                            <label>${tt('Equip Type')}</label>
                            <select class="database-field-value" data-field="etypeId" data-armor-id="${armor.id}">
                                ${/* A stored type with no name (or 0) keeps its own entry, so the field shows what is stored. */ equipTypeNames[armor.etypeId] && armor.etypeId > 0 ? '' : `<option value="${rrEscapeHtml(armor.etypeId || 0)}" selected>#${rrEscapeHtml(armor.etypeId || 0)}</option>`}
                                ${equipTypeNames.map((name, idx) => idx > 0 && name ? `<option value="${idx}" ${armor.etypeId === idx ? 'selected' : ''}>${rrEscapeHtml(name)}</option>` : '').join('')}
                            </select>
                        </span>
                        <span class="db-col">
                            <label>${tt('Price')}</label>
                            <input type="number" class="database-field-value" value="${rrEscapeHtml(armor.price || 0)}" min="0" data-field="price" data-armor-id="${armor.id}">
                            ${noSell ? `
                            <span class="db-no-sell" style="display: flex; align-items: center; gap: 6px; margin-top: 4px; font-size: 11px; color: var(--color-text-muted);">
                                <input type="checkbox" class="system-checkbox" id="armor-no-sell-${armor.id}" ${armor.rrNoSell ? 'checked' : ''} data-field="rrNoSell" data-armor-id="${armor.id}">
                                <label for="armor-no-sell-${armor.id}" style="margin: 0; cursor: pointer;">${tt("Can't be sold")}</label>
                            </span>` : ''}
                        </span>
                    </div>
                </div></div>
            </div>
        `;
        // General flows into the two-column grid with the other sections

        // Add icon to the designated container after the DOM is ready
        setTimeout(() => {
            if (!isCurrentDetail()) return;
            const iconContainer = document.getElementById(`armor-icon-container-${armor.id}`);
            if (iconContainer) {
                this.parentEditor.addDatabasePreview(iconContainer, armor, 'armors');
            }
        }, 0);

        if (typeof RRDatabase3DBindings !== 'undefined') {
            // The row sits with the form fields; the mini model preview
            // sits under the icon.
            RRDatabase3DBindings.attachRow(generalSection.querySelector('.db-form'), {
                projectManager: this.projectManager,
                section: 'armors',
                id: armor.id,
                previewHost: generalSection.querySelector('.db-general-grid > div'),
                thumbnail: spec => RRDatabase3DBindings.modelThumbnail(
                    this.parentEditor.reactor3dEditor, spec)
            });
        }

        // Grid wrapper for sections below general
        const gridWrapper = document.createElement('div');
        gridWrapper.className = 'database-sections-grid';
        gridWrapper.appendChild(generalSection);

        // Parameters Section
        const params = armor.params || [0,0,0,0,0,0,0,0];
        const paramNames = globalThis.rrParamNames();
        const paramsSection = document.createElement('div');
        paramsSection.className = 'database-section';
        paramsSection.innerHTML = `
            <div class="database-section-header" data-section-key="parameters">${tt('Parameters')}</div>
            <div class="database-section-content">
                <table class="traits-table">
                    <thead>
                        <tr>
                            <th>${tt('Parameter')}</th>
                            <th>${tt('Value')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${paramNames.map((name, idx) => `
                            <tr>
                                <td>${rrEscapeHtml(name)}</td>
                                <td>
                                    <input type="number"
                                           class="database-field-value database-field-value-small"
                                           value="${rrEscapeHtml(params[idx] || 0)}"
                                           data-field="params"
                                           data-param-index="${idx}"
                                           data-armor-id="${armor.id}"
                                           style="width: 80px; background: var(--color-bg-panel);">
                                </td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
        `;
        gridWrapper.appendChild(paramsSection);

        // Traits Section
        const traitsSection = document.createElement('div');
        traitsSection.className = 'database-section';
        traitsSection.setAttribute('tabindex', '0');
        traitsSection.style.outline = 'none';
        traitsSection.innerHTML = `
            <div class="database-section-header" data-section-key="traits">${tt('Traits')}</div>
            <div class="database-section-content">
                <table class="traits-table" id="armor-traits-table-${armor.id}">
                    <thead>
                        <tr>
                            <th class="trait-indicator-heading" aria-hidden="true"></th><th scope="col">${tt('Type')}</th>
                            <th>${tt('Content')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${armor.traits && armor.traits.length > 0 ?
                            armor.traits.map((trait, index) => `
                                <tr class="trait-row" data-trait-index="${index}">
                                    <td class="trait-indicator" style="width: 3px; padding: 0; border: none; background: transparent;"></td>
                                    <td>${rrEscapeHtml(this.commonUI.getTraitName(trait.code))}</td>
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
        gridWrapper.appendChild(traitsSection);

        // Setup trait interaction after DOM is ready
        setTimeout(() => {
            if (!isCurrentDetail()) return;
            const traitsTable = document.getElementById(`armor-traits-table-${armor.id}`);
            if (traitsTable) {
                this.setupTraitInteraction(traitsTable, armor);
                this.setupTraitsContextMenu(traitsTable, armor);
                this.setupTraitActionButtons(traitsSection, traitsTable, armor);
                this.setupTraitKeyboardShortcuts(traitsSection, traitsTable, armor);
            }
        }, 0);

        // Passive States (only when the project's plugins read them)
        const passiveSection = window.RRPassiveStates?.createSection({
            objectType: 'armor', record: armor,
            databaseManager: this.databaseManager, projectManager: this.projectManager
        });
        if (passiveSection) gridWrapper.appendChild(passiveSection);

        // Combat settings grouped by shared rules, Tactical movement and Action attacks.
        const tacticsSection = window.RRTactics?.createSection({ kind: 'armor', record: armor, databaseManager: this.databaseManager });
        if (tacticsSection) gridWrapper.appendChild(tacticsSection);

        // Grapple: pulls the wearer up to a roof edge or ledge in battles on the map.
        const grappleSection = window.RRGrapple?.createSection({ record: armor, databaseManager: this.databaseManager });
        if (grappleSection) gridWrapper.appendChild(grappleSection);

        // Opening Gun: makes two linked custom openings on the map (the Demo's Stargate Gun).
        const openingGunSection = window.RROpeningGun?.createSection({ kind: 'armor', record: armor, databaseManager: this.databaseManager });
        if (openingGunSection) gridWrapper.appendChild(openingGunSection);

        // Note Section
        const noteSection = document.createElement('div');
        noteSection.className = 'database-section';
        noteSection.innerHTML = `
            <div class="database-section-header" data-section-key="note">${tt('Note')}</div>
            <div class="database-section-content">
                <textarea class="database-field-value" rows="4" style="width: 100%;" data-field="note" data-armor-id="${armor.id}">${rrEscapeHtml(armor.note)}</textarea>
            </div>
        `;
        gridWrapper.appendChild(noteSection);

        // Two columns, each stacked on its own (as Items): a short section beside a tall one is no longer stretched
        // to its height and left with an empty card under its fields. The record's look and stats on the left, what it
        // does on the right.
        gridWrapper.classList.add('database-item-columns');
        const leftColumn = document.createElement('div'), rightColumn = document.createElement('div');
        leftColumn.className = rightColumn.className = 'database-item-column';
        leftColumn.append(generalSection, paramsSection, noteSection);
        rightColumn.append(...[traitsSection, passiveSection, tacticsSection, grappleSection, openingGunSection].filter(Boolean));
        gridWrapper.append(leftColumn, rightColumn);
        wrapper.appendChild(gridWrapper);
        container.appendChild(wrapper);

        // Add event listeners
        setTimeout(() => {
            if (!isCurrentDetail()) return;
            const editableFields = container.querySelectorAll('[data-armor-id]');
            editableFields.forEach(field => {
                field.addEventListener('change', (e) => {
                    const fieldName = e.target.dataset.field;
                    const armorId = parseInt(e.target.dataset.armorId);
                    const paramIndex = e.target.dataset.paramIndex;
                    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
                    this.updateArmorField(armorId, fieldName, value, paramIndex);
                });
            });
        }, 0);
    }

    updateArmorField(armorId, fieldName, value, paramIndex = null) {
        const armor = this.databaseManager.getArmor(armorId);
        if (!armor) return;

        // Handle special case for parameters array
        if (fieldName === 'params' && paramIndex !== null) {
            if (!armor.params) armor.params = [0,0,0,0,0,0,0,0];
            armor.params[parseInt(paramIndex)] = parseInt(value) || 0;
            console.debug(`Updated armor ${armorId} param[${paramIndex}] to:`, value);
        }
        // Can't be sold: stored only when on, so a stock record stays stock.
        else if (fieldName === 'rrNoSell') {
            if (value === true) armor.rrNoSell = true; else delete armor.rrNoSell;
        }
        // Handle numeric fields
        else if (fieldName === 'price' || fieldName === 'atypeId' || fieldName === 'etypeId') {
            armor[fieldName] = parseInt(value) || 0;
            console.debug(`Updated armor ${armorId} field ${fieldName} to:`, value);
        }
        // Handle string fields
        else {
            armor[fieldName] = value;
            console.debug(`Updated armor ${armorId} field ${fieldName} to:`, value);
        }

        this.databaseManager.updateArmor(armorId, armor);
    }

    setupTraitInteraction(table, armor) {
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
                this.editTrait(armor, traitIndex);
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

    setupTraitsContextMenu(table, armor) {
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
                { label: 'Add', action: () => this.addTrait(armor), enabled: true },
                { label: 'Edit', action: () => this.editTrait(armor, traitIndex), enabled: traitIndex !== null },
                { label: 'Cut', action: () => this.cutTrait(armor, traitIndex), enabled: traitIndex !== null },
                { label: 'Copy', action: () => this.copyTrait(armor, traitIndex), enabled: traitIndex !== null },
                { label: 'Paste', action: () => this.pasteTrait(armor, traitIndex), enabled: true },
                { label: 'Delete', action: () => this.deleteTrait(armor, traitIndex), enabled: traitIndex !== null },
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

    addTrait(armor) {
        console.debug('DatabaseArmorEditor.addTrait - Adding new trait to armor:', armor.id);
        console.debug('DatabaseArmorEditor.addTrait - Current traits:', armor.traits);

        // Initialize traits array if needed
        if (!armor.traits) armor.traits = [];

        // Open trait editor for a new trait (index -1)
        console.debug('DatabaseArmorEditor.addTrait - Opening editor for new trait');

        this.traitEditor.showTraitEditorModal(armor, -1, (updatedEntry) => {
            console.debug('DatabaseArmorEditor.addTrait - Callback received entry:', updatedEntry);
            console.debug('DatabaseArmorEditor.addTrait - Entry traits:', updatedEntry.traits);

            this.databaseManager.updateArmor(updatedEntry.id, updatedEntry);
            console.debug('DatabaseArmorEditor.addTrait - Updated armor in database');

            this.refreshArmorDetail(updatedEntry);
            console.debug('DatabaseArmorEditor.addTrait - Refreshed armor detail');
        });
    }

    editTrait(armor, traitIndex) {
        if (traitIndex === null) return;

        this.traitEditor.showTraitEditorModal(armor, traitIndex, (updatedEntry) => {
            this.databaseManager.updateArmor(updatedEntry.id, updatedEntry);
            this.refreshArmorDetail(updatedEntry);
        });
    }

    async cutTrait(armor, traitIndex) {
        if (traitIndex === null || !armor.traits) return;
        const target = DatabaseRowClipboard.capturePasteTarget(this.parentEditor, this.projectManager, this.databaseManager, armor.traits, traitIndex);
        const payload = this.copyTrait(armor, traitIndex);
        if (!await DatabaseRowClipboard.confirmCut(payload)) return;
        if (this.currentArmor !== armor
            || !DatabaseRowClipboard.isPasteTargetCurrent(target, this.parentEditor, this.projectManager, this.databaseManager, armor.traits)) return;
        armor.traits.splice(traitIndex, 1);
        this.databaseManager.updateArmor(armor.id, armor);
        this.refreshArmorDetail(armor);
    }

    copyTrait(armor, traitIndex) {
        if (traitIndex === null || !armor.traits) return;
        this.traitsClipboard = DatabaseRowClipboard.write('trait', armor.traits[traitIndex], this.databaseManager);
        return this.traitsClipboard;
    }

    /** Paste goes after the selected row, or at the end with none selected: the same on every page with a trait table. */
    async pasteTrait(armor, traitIndex = null) {
        const target = DatabaseRowClipboard.capturePasteTarget(this.parentEditor, this.projectManager, this.databaseManager, armor.traits, armor.traits ? traitIndex : null);
        const result = await DatabaseRowClipboard.read('trait', this.databaseManager, this.traitsClipboard);
        if (this.currentArmor !== armor
            || !DatabaseRowClipboard.isPasteTargetCurrent(target, this.parentEditor, this.projectManager, this.databaseManager, armor.traits)) return;
        if (result.error) {
            DatabaseRowClipboard.showError(result);
            return;
        }
        if (!armor.traits) armor.traits = [];
        DatabaseRowClipboard.insertPasted(armor.traits, traitIndex, result.row);
        this.databaseManager.updateArmor(armor.id, armor);
        this.refreshArmorDetail(armor);
    }

    deleteTrait(armor, traitIndex) {
        if (traitIndex === null || !armor.traits) return;
        armor.traits.splice(traitIndex, 1);
        this.databaseManager.updateArmor(armor.id, armor);
        this.refreshArmorDetail(armor);
    }


    refreshArmorDetail(armor) {
        if (this.parentEditor?.showDatabaseDetail) {
            return this.parentEditor.showDatabaseDetail(armor, 'armors');
        }
        console.debug('DatabaseArmorEditor.refreshArmorDetail - Refreshing armor:', armor.id);
        console.debug('DatabaseArmorEditor.refreshArmorDetail - Armor traits:', armor.traits);

        const container = document.getElementById('database-detail');
        if (container) {
            console.debug('DatabaseArmorEditor.refreshArmorDetail - Found container, clearing and rebuilding');
            container.innerHTML = '';
            this.showArmorDetail(container, armor);
            console.debug('DatabaseArmorEditor.refreshArmorDetail - Detail rebuilt');
        } else {
            console.warn('DatabaseArmorEditor.refreshArmorDetail - Could not find detail panel container!');
        }
    }
}
