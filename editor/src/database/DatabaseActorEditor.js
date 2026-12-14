/**
 * DatabaseActorEditor - Actor-specific database editor
 * Handles rendering and editing of Actor entries
 */
class DatabaseActorEditor {
    constructor(databaseManager, projectManager, commonUI, parentEditor) {
        this.databaseManager = databaseManager;
        this.projectManager = projectManager;
        this.commonUI = commonUI;
        this.parentEditor = parentEditor; // Reference to main editor for addDatabasePreview, etc.
        this.currentProject = projectManager.getCurrentProject();
        this.currentActor = null;
        this.traitEditor = new DatabaseTraitEditor(databaseManager, commonUI);
        this.traitsClipboard = null;
    }

    /**
     * Show actor detail view
     */
    showActorDetail(container, actor) {
        this.currentActor = actor;
        // Create a wrapper for better layout
        const wrapper = document.createElement('div');
        wrapper.style.cssText = 'display: flex; flex-direction: column; height: 100%; padding: 16px; overflow-y: auto;';

        // Independent columns let Traits use the space beneath General while
        // the image slots keep their own height. They stack in narrow panes.
        const columns = document.createElement('div');
        columns.className = 'database-sections-grid database-item-columns database-actor-columns';
        const details = document.createElement('div');
        details.className = 'database-item-column';
        const graphics = document.createElement('div');
        graphics.className = 'database-item-column';
        details.appendChild(this.createGeneralSettingsSection(actor));
        details.appendChild(this.createTraitsSection(actor));
        // Combat settings grouped by shared rules, Tactical movement and Action attacks.
        const tacticsSection = window.RRTactics?.createSection({ kind: 'actor', record: actor, databaseManager: this.databaseManager });
        if (tacticsSection) details.appendChild(tacticsSection);
        details.appendChild(this.createNoteSection(actor));
        graphics.appendChild(this.createImagesSection(actor));
        graphics.appendChild(this.createEquipmentSection(actor));
        const passiveSection = window.RRPassiveStates?.createSection({
            objectType: 'actor', record: actor,
            databaseManager: this.databaseManager, projectManager: this.projectManager
        });
        if (passiveSection) graphics.appendChild(passiveSection);
        columns.append(details, graphics);
        wrapper.appendChild(columns);

        // Add wrapper to container
        container.appendChild(wrapper);

        // Add event listeners
        this.attachEventListeners(wrapper, actor);
    }

    /**
     * Create Images section
     */
    createImagesSection(actor) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const imagesSection = document.createElement('div');
        imagesSection.className = 'database-section database-actor-images';
        imagesSection.style.display = 'flex';
        imagesSection.style.flexDirection = 'column';

        const imagesContent = document.createElement('div');
        imagesContent.className = 'database-section-content';
        imagesContent.style.flex = '1';

        imagesSection.innerHTML = `<div class="database-section-header" data-section-key="images">${tt('Images')}</div>`;
        imagesSection.appendChild(imagesContent);

        // Add previews (delegates to parent editor)
        this.parentEditor.addDatabasePreview(imagesContent, actor, 'actors');

        // Each graphic goes 3D on its own: a game can mix a 2D face with a
        // 3D map sprite and a 3D side-view battler, or any other blend.
        if (typeof RRDatabase3DBindings !== 'undefined') {
            const boxes = imagesContent.querySelectorAll('.graphic-preview-box');
            const thumbnail = spec => RRDatabase3DBindings.modelThumbnail(
                this.parentEditor.reactor3dEditor, spec);
            // A slot that goes 3D drops the 2D image it replaces: the game
            // never loads it, and a stale name reads as still in use.
            const slots = [
                { slot: 'character', label: 'Character Model', clear2d: { characterName: '', characterIndex: 0 } },
                { slot: 'face', label: 'Face Model', framing: true, clear2d: { faceName: '', faceIndex: 0 } },
                { slot: 'battler', label: 'Battler', clear2d: { battlerName: '' } }
            ];
            slots.forEach((entry, index) => {
                if (!boxes[index]) return;
                RRDatabase3DBindings.decorateSlot(boxes[index], {
                    projectManager: this.projectManager,
                    id: actor.id,
                    slot: entry.slot,
                    label: entry.label,
                    framing: entry.framing,
                    thumbnail,
                    onBound: () => {
                        if (Object.keys(entry.clear2d).every(key => actor[key] === entry.clear2d[key])) return;
                        Object.assign(actor, entry.clear2d);
                        this.parentEditor.showDatabaseDetail(actor, 'actors');
                        if (entry.slot === 'face') this.parentEditor.refreshListIcon(actor, 'actors');
                    }
                });
            });
        }

        return imagesSection;
    }

    /**
     * Create General Settings section
     */
    createGeneralSettingsSection(actor) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const generalSection = document.createElement('div');
        generalSection.className = 'database-section';

        // Get all classes for dropdown
        const allClasses = this.databaseManager.getClasses();
        // A class that is no longer in the list is shown as missing: with no choice for it the list
        // showed class 1 while the actor kept the removed number.
        const classOptions = (allClasses.some(cls => cls.id === actor.classId) ? ''
            : `<option value="${Number(actor.classId) || 0}" selected>#${Number(actor.classId) || 0} (${tt('Missing')})</option>`)
            + allClasses.map(cls =>
            `<option value="${cls.id}" ${cls.id === actor.classId ? 'selected' : ''}>#${cls.id} ${rrEscapeHtml(cls.name)}</option>`
        ).join('');

        generalSection.innerHTML = `
            <div class="database-section-header" data-section-key="general-settings">${tt('General Settings')}</div>
            <div class="database-section-content">
                <div class="db-form db-fill">
                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('Name')}</label>
                            <input type="text" class="database-field-value" value="${rrEscapeHtml(actor.name)}" data-field="name" data-actor-id="${actor.id}">
                        </span>
                        <span class="db-col">
                            <label>${tt('Nickname')}</label>
                            <input type="text" class="database-field-value" value="${rrEscapeHtml(actor.nickname)}" data-field="nickname" data-actor-id="${actor.id}">
                        </span>
                    </div>
                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('Class')}</label>
                            <select class="database-field-value" data-field="classId" data-actor-id="${actor.id}">
                                ${classOptions}
                            </select>
                        </span>
                        <span class="db-col">
                            <label>${tt('Initial Level')}</label>
                            <input type="number" class="database-field-value" value="${rrEscapeHtml(actor.initialLevel || 1)}" min="1" max="${globalThis.RR_LIMITS?.ACTOR_LEVEL || 9999}" data-field="initialLevel" data-actor-id="${actor.id}">
                        </span>
                        <span class="db-col">
                            <label>${tt('Max Level')}</label>
                            <input type="number" class="database-field-value" value="${rrEscapeHtml(actor.maxLevel || 99)}" min="1" max="${globalThis.RR_LIMITS?.ACTOR_LEVEL || 9999}" data-field="maxLevel" data-actor-id="${actor.id}">
                        </span>
                    </div>
                    <div class="db-row-cols db-row-grow">
                        <span class="db-col">
                            <label>${tt('Profile')}</label>
                            <textarea class="database-field-value" rows="3" data-field="profile" data-actor-id="${actor.id}">${rrEscapeHtml(actor.profile)}</textarea>
                        </span>
                    </div>
                </div>
            </div>
        `;
        return generalSection;
    }

    /**
     * Create Equipment section.
     *
     * Explicit class slot metadata is authoritative; otherwise use engine slots.
     * Slots sealed by TRAIT_EQUIP_SEAL (code 54) are hidden, and each dropdown
     * is filtered to items the actor's class+actor WTYPE/ATYPE traits allow.
     * Empty unsupported slots stay hidden unless they contain stale equipment
     * that the user needs to see and clear.
     */
    createEquipmentSection(actor) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const equipmentSection = document.createElement('div');
        equipmentSection.className = 'database-section';

        const systemData = this.databaseManager.getSystem() || {};
        const equipTypes = systemData.equipTypes || [];
        const weaponTypes = systemData.weaponTypes || [];
        const armorTypes = systemData.armorTypes || [];

        const allowedWtypes = this.getActorAllowedWtypeIds(actor);
        const allowedAtypes = this.getActorAllowedAtypeIds(actor);
        const sealedEtypes = this.getActorSealedEtypeIds(actor);
        this.followSlotLayout(actor);
        const equipSlots = this.getActorEquipSlotBindings(actor)
            // Hide slots whose equipType has no name (unnamed/placeholder rows in System.equipTypes).
            .filter(s => typeof equipTypes[s.etypeId] === 'string' && equipTypes[s.etypeId].trim() !== '')
            .filter(s => !sealedEtypes.has(s.etypeId));

        // Pad actor.equips to cover all slots if System grew since the actor was created.
        if (!actor.equips) actor.equips = [];
        const maxIdx = equipSlots.reduce((m, s) => Math.max(m, s.slotIndex), -1);
        while (actor.equips.length <= maxIdx) actor.equips.push(0);

        const actorClass = this.databaseManager.getClass(actor.classId);
        const sourceLabel = actorClass
            ? `${tt('Filtered by class:')} <span style="color: var(--color-accent-bright); font-weight: 600;">${rrEscapeHtml(actorClass.name)}</span>`
            : tt('Filtered by actor traits');

        let equipmentHTML = '';
        equipSlots.forEach(({ etypeId, slotIndex }) => {
            const equipId = actor.equips[slotIndex] || 0;
            const slotName = equipTypes[etypeId] || `${tt('Slot')} ${slotIndex}`;

            let options = `<option value="0">${tt('(None)')}</option>`;
            let compatibleCount = 0;

            if (etypeId === 1) {
                const weapons = this.databaseManager.getWeapons();
                weapons.forEach(weapon => {
                    if (!weapon || !allowedWtypes.has(weapon.wtypeId)) return;
                    compatibleCount++;
                    const weaponType = weaponTypes[weapon.wtypeId] || tt('Weapon');
                    const selected = weapon.id === equipId ? 'selected' : '';
                    options += `<option value="${weapon.id}" ${selected}>${rrEscapeHtml(weapon.name)} (${rrEscapeHtml(weaponType)})</option>`;
                });
            } else {
                const armors = this.databaseManager.getArmors();
                armors.forEach(armor => {
                    if (!armor || armor.etypeId !== etypeId) return;
                    if (!allowedAtypes.has(armor.atypeId)) return;
                    compatibleCount++;
                    const armorType = armorTypes[armor.atypeId] || tt('Armor');
                    const selected = armor.id === equipId ? 'selected' : '';
                    options += `<option value="${armor.id}" ${selected}>${rrEscapeHtml(armor.name)} (${rrEscapeHtml(armorType)})</option>`;
                });
            }

            // If something is currently equipped but no longer compatible, surface it as a stale option.
            const equippedIsKnown = options.includes(`value="${equipId}" selected`);
            if (equipId > 0 && !equippedIsKnown) {
                const stale = etypeId === 1
                    ? this.databaseManager.getWeapons().find(w => w && w.id === equipId)
                    : this.databaseManager.getArmors().find(a => a && a.id === equipId);
                const staleLabel = stale
                    ? `${rrEscapeHtml(stale.name)} ${tt('(incompatible)')}`
                    : `#${equipId} ${tt('(missing)')}`;
                options += `<option value="${equipId}" selected style="color: var(--color-warning);">${staleLabel}</option>`;
            }

            if (compatibleCount === 0 && equipId === 0) return;

            equipmentHTML += `
                <tr>
                    <td style="width: 120px;">${this.commonUI.nameHtml(slotName)}</td>
                    <td>
                        <select class="database-field-value equipment-select" data-rr-search="always"
                                data-actor-id="${actor.id}"
                                data-slot-index="${slotIndex}"
                                style="width: 100%;">
                            ${options}
                        </select>
                    </td>
                </tr>
            `;
        });

        equipmentSection.innerHTML = `
            <div class="database-section-header" data-section-key="equipment">${tt('Equipment')}</div>
            <div class="database-section-content">
                <div style="font-size: 10px; color: var(--color-text-muted); padding: 4px 8px 8px;">${sourceLabel}</div>
                <table class="traits-table">
                    <thead>
                        <tr>
                            <th>${tt('Slot')}</th>
                            <th>${tt('Item')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${equipmentHTML || `<tr><td colspan="2" style="text-align: center; color: var(--color-text-muted);">${tt('No equipment slots available')}</td></tr>`}
                    </tbody>
                </table>
            </div>
        `;
        return equipmentSection;
    }

    /**
     * Collect trait dataIds from the actor + their class.
     */
    _collectTraitDataIds(actor, traitCode) {
        const result = new Set();
        const collect = (traits) => {
            if (!traits) return;
            for (const t of traits) {
                if (t.code === traitCode) result.add(t.dataId);
            }
        };
        collect(actor.traits);
        const actorClass = this.databaseManager.getClass(actor.classId);
        if (actorClass) collect(actorClass.traits);
        return result;
    }

    /**
     * Allowed weapon types (TRAIT_EQUIP_WTYPE = code 51) from actor + class.
     */
    getActorAllowedWtypeIds(actor) {
        return this._collectTraitDataIds(actor, 51);
    }

    /**
     * Allowed armor types (TRAIT_EQUIP_ATYPE = code 52) from actor + class.
     */
    getActorAllowedAtypeIds(actor) {
        return this._collectTraitDataIds(actor, 52);
    }

    /**
     * Sealed equipment slot etypeIds (TRAIT_EQUIP_SEAL = code 54) from actor + class.
     */
    getActorSealedEtypeIds(actor) {
        const sealed = this._collectTraitDataIds(actor, 54);
        // A type named since the last save is a slot of no class yet.
        for (const id of this.databaseManager.unsettledEquipTypes?.(actor.classId) || []) sealed.add(id);
        return sealed;
    }

    /**
     * Create Traits section with interactive table and context menu
     */
    createTraitsSection(actor) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const section = document.createElement('div');
        section.className = 'database-section';
        section.setAttribute('data-actor-id', actor.id);
        section.setAttribute('tabindex', '0');
        section.style.outline = 'none';

        const traitsHTML = actor.traits && actor.traits.length > 0 ?
            actor.traits.map((trait, index) => `
                <tr class="trait-row" data-trait-index="${index}" data-actor-id="${actor.id}"
                    style="cursor: pointer; transition: all 0.15s ease;">
                    <td class="trait-indicator" style="width: 3px; padding: 0; border: none; background: transparent;"></td>
                    <td>${rrEscapeHtml(this.commonUI.getTraitName(trait.code))}</td>
                    <td>${this.commonUI.getTraitValueHtml(trait)}</td>
                </tr>
            `).join('') :
            `<tr><td style="width: 3px; padding: 0; border: none; background: transparent;"></td><td colspan="2" style="text-align: center; color: var(--color-text-muted); font-style: italic; padding: 12px;">${tt('No traits')}</td></tr>`;

        section.innerHTML = `
            <div class="database-section-header" data-section-key="traits">${tt('Traits')}</div>
            <div class="database-section-content">
                <table class="traits-table" id="actor-traits-table-${actor.id}">
                    <thead>
                        <tr>
                            <th class="trait-indicator-heading" aria-hidden="true"></th><th scope="col">${tt('Type')}</th>
                            <th>${tt('Content')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${traitsHTML}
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

        // Add context menu handling, interaction effects, button wiring, and keyboard shortcuts
        setTimeout(() => {
            if (!section.isConnected) return;
            const table = section.querySelector('.traits-table');
            if (table) {
                this.setupTraitsContextMenu(table, actor);
                this.setupTraitInteraction(table);
                this.setupTraitActionButtons(section, table, actor);
                this.setupTraitKeyboardShortcuts(section, table, actor);
            }
        }, 0);

        return section;
    }

    /**
     * Setup hover/click interaction effects on trait rows
     */
    setupTraitInteraction(table) {
        const tbody = table.querySelector('tbody');
        if (!tbody) return;

        const rows = tbody.querySelectorAll('.trait-row');

        rows.forEach(row => {
            const cells = row.querySelectorAll('td');
            const indicator = row.querySelector('.trait-indicator');
            const contentCells = Array.from(cells).slice(1);

            // Hover effect
            row.addEventListener('mouseenter', () => {
                if (indicator) {
                    indicator.style.setProperty('background-color', 'var(--color-accent-bright)', 'important');
                }
                contentCells.forEach(cell => {
                    cell.style.setProperty('background-color', 'var(--color-bg-selected)', 'important');
                });
            });

            row.addEventListener('mouseleave', () => {
                if (!row.classList.contains('trait-selected')) {
                    if (indicator) {
                        indicator.style.setProperty('background-color', 'transparent', 'important');
                    }
                    contentCells.forEach(cell => {
                        cell.style.setProperty('background-color', '', 'important');
                    });
                }
            });

            // Click to select
            row.addEventListener('click', (e) => {
                if (e.button !== 0) return;

                // Deselect all other rows
                rows.forEach(r => {
                    r.classList.remove('trait-selected');
                    const rIndicator = r.querySelector('.trait-indicator');
                    const rCells = Array.from(r.querySelectorAll('td')).slice(1);
                    if (rIndicator) rIndicator.style.setProperty('background-color', 'transparent', 'important');
                    rCells.forEach(cell => cell.style.setProperty('background-color', '', 'important'));
                });

                // Select this row
                row.classList.add('trait-selected');
                if (indicator) indicator.style.setProperty('background-color', 'var(--color-accent-bright)', 'important');
                contentCells.forEach(cell => cell.style.setProperty('background-color', 'var(--color-bg-selected)', 'important'));

                // Focus the section so keyboard shortcuts work here instead of on the list
                const section = table.closest('.database-section');
                if (section) section.focus();

                // Update action button states
                this.updateTraitButtonStates(section);
            });

            // Double-click to edit
            row.addEventListener('dblclick', () => {
                const traitIndex = parseInt(row.dataset.traitIndex);
                const actorId = parseInt(row.dataset.actorId);
                const actor = this.databaseManager.getActor(actorId);
                if (actor) {
                    this.editTrait(actor, traitIndex);
                }
            });
        });
    }

    /**
     * Wire up the Add/Edit/Copy/Paste/Delete buttons below the traits table
     */
    setupTraitActionButtons(section, table, actor) {
        const btnAdd = section.querySelector('.trait-btn-add');
        const btnEdit = section.querySelector('.trait-btn-edit');
        const btnCopy = section.querySelector('.trait-btn-copy');
        const btnPaste = section.querySelector('.trait-btn-paste');
        const btnDelete = section.querySelector('.trait-btn-delete');

        // Hover styling for enabled buttons

        btnAdd.addEventListener('click', () => this.addTrait(actor));

        btnEdit.addEventListener('click', () => {
            const idx = this.getSelectedTraitIndex(table);
            if (idx !== null) this.editTrait(actor, idx);
        });

        btnCopy.addEventListener('click', () => {
            const idx = this.getSelectedTraitIndex(table);
            if (idx !== null) {
                this.copyTrait(actor, idx);
                this.updateTraitButtonStates(section);
            }
        });

        btnPaste.addEventListener('click', () => {
            const idx = this.getSelectedTraitIndex(table);
            this.pasteTrait(actor, idx);
        });

        btnDelete.addEventListener('click', () => {
            const idx = this.getSelectedTraitIndex(table);
            if (idx !== null) this.deleteTrait(actor, idx);
        });
    }

    /**
     * Get the currently selected trait index from the table
     */
    getSelectedTraitIndex(table) {
        const selected = table.querySelector('.trait-row.trait-selected');
        return selected ? parseInt(selected.dataset.traitIndex) : null;
    }

    /**
     * Enable/disable action buttons based on current selection
     */
    updateTraitButtonStates(section) {
        if (!section) return;
        const table = section.querySelector('.traits-table');
        const hasSelection = table && table.querySelector('.trait-row.trait-selected');

        const setBtn = (btn, enabled) => {
            if (!btn) return;
            btn.disabled = !enabled;
        };

        setBtn(section.querySelector('.trait-btn-edit'), hasSelection);
        setBtn(section.querySelector('.trait-btn-copy'), hasSelection);
        setBtn(section.querySelector('.trait-btn-paste'), true);
        setBtn(section.querySelector('.trait-btn-delete'), hasSelection);
    }

    /**
     * Setup keyboard shortcuts on the traits section.
     * When the section has focus (after clicking a trait row), Ctrl+C/X/V and Delete
     * operate on traits and stop propagation so the parent list handler doesn't fire.
     */
    setupTraitKeyboardShortcuts(section, table, actor) {
        section.addEventListener('keydown', (e) => {
            const idx = this.getSelectedTraitIndex(table);

            // Delete key - delete selected trait
            if (e.key === 'Delete' && idx !== null) {
                e.preventDefault();
                e.stopPropagation();
                this.deleteTrait(actor, idx);
                return;
            }

            // Enter key - edit selected trait
            if (e.key === 'Enter' && idx !== null) {
                e.preventDefault();
                e.stopPropagation();
                this.editTrait(actor, idx);
                return;
            }

            if (!e.ctrlKey && !e.metaKey) return;

            if (e.key === 'c' && idx !== null) {
                e.preventDefault();
                e.stopPropagation();
                this.copyTrait(actor, idx);
                this.updateTraitButtonStates(section);
            } else if (e.key === 'x' && idx !== null) {
                e.preventDefault();
                e.stopPropagation();
                this.cutTrait(actor, idx);
            } else if (e.key === 'v') {
                e.preventDefault();
                e.stopPropagation();
                this.pasteTrait(actor, idx);
            }
        });
    }

    /**
     * Setup right-click context menu for traits table
     */
    setupTraitsContextMenu(table, actor) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const tbody = table.querySelector('tbody');
        if (!tbody) return;

        tbody.addEventListener('contextmenu', (e) => {
            e.preventDefault();

            // Remove any existing context menu
            const existing = document.getElementById('traits-context-menu');
            if (existing) existing.remove();

            const row = e.target.closest('.trait-row');
            const traitIndex = row ? parseInt(row.dataset.traitIndex) : null;

            const menu = document.createElement('div');
            menu.id = 'traits-context-menu';
            menu.style.cssText = `
                position: fixed;
                left: ${e.clientX}px;
                top: ${e.clientY}px;
                background: var(--color-bg-menubar);
                border: 1px solid var(--color-accent-bright);
                border-radius: 4px;
                padding: 4px 0;
                z-index: 10000;
                min-width: 150px;
                box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5);
            `;

            const menuItems = [
                { label: 'Add', action: () => this.addTrait(actor), disabled: false },
                { label: 'Edit', action: () => this.editTrait(actor, traitIndex), disabled: traitIndex === null },
                { label: 'Cut', action: () => this.cutTrait(actor, traitIndex), disabled: traitIndex === null },
                { label: 'Copy', action: () => this.copyTrait(actor, traitIndex), disabled: traitIndex === null },
                { label: 'Paste', action: () => this.pasteTrait(actor, traitIndex), disabled: false },
                { label: 'Delete', action: () => this.deleteTrait(actor, traitIndex), disabled: traitIndex === null },
            ];

            menuItems.forEach(item => {
                if (item.divider) {
                    const divider = document.createElement('div');
                    divider.style.cssText = 'height: 1px; background: var(--color-bg-button-hover); margin: 4px 0;';
                    menu.appendChild(divider);
                    return;
                }

                const menuItem = document.createElement('div');
                menuItem.style.cssText = `
                    padding: 6px 16px;
                    color: ${item.disabled ? 'var(--color-text-dim)' : 'var(--color-text-strong)'};
                    cursor: ${item.disabled ? 'default' : 'pointer'};
                    font-size: 13px;
                    transition: background 0.15s;
                `;
                menuItem.textContent = tt(item.label);

                if (!item.disabled) {
                    menuItem.addEventListener('mouseenter', () => {
                        menuItem.style.background = 'var(--color-accent-tint-25)';
                    });
                    menuItem.addEventListener('mouseleave', () => {
                        menuItem.style.background = 'transparent';
                    });
                    menuItem.addEventListener('click', () => {
                        menu.remove();
                        item.action();
                    });
                }

                menu.appendChild(menuItem);
            });

            document.body.appendChild(menu);

            const closeMenu = (e) => {
                if (!menu.contains(e.target)) {
                    menu.remove();
                    document.removeEventListener('click', closeMenu);
                }
            };
            setTimeout(() => document.addEventListener('click', closeMenu), 0);
        });
    }

    /**
     * Add a new trait to the actor
     */
    addTrait(actor) {
        if (!actor.traits) actor.traits = [];

        this.traitEditor.showTraitEditorModal(actor, -1, (updatedEntry) => {
            this.saveTraitRecord(updatedEntry);
            this.refreshActorDetail(updatedEntry);
        });
    }

    /**
     * Edit an existing trait
     */
    editTrait(actor, traitIndex) {
        if (traitIndex === null) return;

        this.traitEditor.showTraitEditorModal(actor, traitIndex, (updatedEntry) => {
            this.saveTraitRecord(updatedEntry);
            this.refreshActorDetail(updatedEntry);
        });
    }

    /**
     * Cut a trait (copy + delete)
     */
    async cutTrait(actor, traitIndex) {
        if (traitIndex === null || !actor.traits?.[traitIndex]) return;
        const target = DatabaseRowClipboard.capturePasteTarget(this.parentEditor, this.projectManager, this.databaseManager, actor.traits, traitIndex);
        const payload = this.copyTrait(actor, traitIndex);
        if (!await DatabaseRowClipboard.confirmCut(payload)) return;
        if (this.currentActor !== actor
            || !DatabaseRowClipboard.isPasteTargetCurrent(target, this.parentEditor, this.projectManager, this.databaseManager, actor.traits)) return;
        this.deleteTrait(actor, traitIndex);
    }

    /**
     * Copy a trait to clipboard
     */
    copyTrait(actor, traitIndex) {
        if (traitIndex === null) return;
        const trait = actor.traits[traitIndex];
        if (!trait) return;

        this.traitsClipboard = DatabaseRowClipboard.write('trait', trait, this.databaseManager);
        return this.traitsClipboard;
    }

    /**
     * Paste a trait from clipboard
     */
    async pasteTrait(actor, traitIndex) {
        const target = DatabaseRowClipboard.capturePasteTarget(this.parentEditor, this.projectManager, this.databaseManager, actor.traits, traitIndex);
        const result = await DatabaseRowClipboard.read('trait', this.databaseManager, this.traitsClipboard);
        if (this.currentActor !== actor
            || !DatabaseRowClipboard.isPasteTargetCurrent(target, this.parentEditor, this.projectManager, this.databaseManager, actor.traits)) return;
        if (result.error) {
            DatabaseRowClipboard.showError(result);
            return;
        }

        const newTrait = result.row;

        // After the selected row, or at the end with none selected: the same on every page with a trait table.
        DatabaseRowClipboard.insertPasted(actor.traits, traitIndex, newTrait);

        this.saveTraitRecord(actor);
        this.refreshActorDetail(actor);
    }

    /**
     * Delete a trait
     */
    deleteTrait(actor, traitIndex) {
        if (traitIndex === null) return;

        actor.traits.splice(traitIndex, 1);
        this.saveTraitRecord(actor);
        this.refreshActorDetail(actor);
    }


    /**
     * Refresh the actor detail view after changes
     */
    saveTraitRecord(record) {
        if (this.recordOwner?.save) return this.recordOwner.save(record);
        return this.databaseManager.updateActor(record.id, record);
    }

    refreshActorDetail(actor) {
        if (this.recordOwner?.refresh) return this.recordOwner.refresh(actor);
        if (this.parentEditor?.showDatabaseDetail) {
            return this.parentEditor.showDatabaseDetail(actor, 'actors');
        }
        const container = document.querySelector('.database-detail');
        if (container) {
            container.innerHTML = '';
            this.showActorDetail(container, actor);
        }
    }

    /**
     * Create Note section
     */
    createNoteSection(actor) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const noteSection = document.createElement('div');
        noteSection.className = 'database-section';
        noteSection.innerHTML = `
            <div class="database-section-header" data-section-key="note">${tt('Note')}</div>
            <div class="database-section-content">
                <textarea class="database-field-value" rows="5" style="width: 100%;" data-field="note" data-actor-id="${actor.id}">${rrEscapeHtml(actor.note)}</textarea>
            </div>
        `;
        return noteSection;
    }

    /**
     * Attach event listeners for editing
     */
    attachEventListeners(container, actor) {
        setTimeout(() => {
            if (!container.isConnected) return;
            // Equipment changes
            const equipSelects = container.querySelectorAll('.equipment-select');
            equipSelects.forEach(select => {
                select.addEventListener('change', (e) => {
                    const actorId = parseInt(e.target.dataset.actorId);
                    const slotIndex = parseInt(e.target.dataset.slotIndex);
                    const newEquipId = parseInt(e.target.value);
                    this.changeActorEquipment(actorId, slotIndex, newEquipId);
                });
            });

            // Field changes
            const editableFields = container.querySelectorAll('[data-field]');
            editableFields.forEach(field => {
                field.addEventListener('change', (e) => {
                    const fieldName = e.target.dataset.field;
                    const actorId = parseInt(e.target.dataset.actorId || actor.id);
                    const value = e.target.value;
                    const normalized = this.updateActorField(actorId, fieldName, value);
                    if (normalized !== undefined && e.target.type === 'number') e.target.value = String(normalized);
                    if (fieldName === 'maxLevel') {
                        const initialLevel = container.querySelector('[data-field="initialLevel"]');
                        if (initialLevel) initialLevel.value = String(actor.initialLevel);
                    }
                });
            });
        }, 0);
    }

    /**
     * Get equipment slots for an actor
     */
    getActorEquipSlots(actor) {
        return RREquipSlots.resolve(
            this.databaseManager,
            this.projectManager?.getCurrentProject?.() || this.currentProject,
            actor,
            this.isDualWield(actor)
        );
    }

    /**
     * The actor's slots changed since its equipment was last drawn, and nothing else moved its starting
     * equipment meanwhile (a Slot Type trait put on, changed or taken off here): each slot's equipment
     * moves with its type, so a ring stays a ring when a slot layout drops the Shield and Head slots.
     * (A class's own list moves its actors' equipment itself, in a new array, which is left as it is.)
     */
    followSlotLayout(actor) {
        if (!actor || typeof RREquipSlots === 'undefined' || !RREquipSlots.remapEquips) return;
        const now = this.getActorEquipSlots(actor);
        const system = this.databaseManager.getSystem() || {};
        const layout = !!RREquipSlots.layoutFor?.(system, actor, this.databaseManager.getClass(actor.classId));
        this._slotsSeen = this._slotsSeen || new WeakMap();
        const seen = this._slotsSeen.get(actor);
        const equips = Array.isArray(actor.equips) ? actor.equips : null;
        // Only where a layout is involved: a class picked or Dual Wield alone keeps MZ's places.
        if (seen && equips && seen.equips === equips && (seen.layout || layout) && seen.slots.join(',') !== now.join(',')) {
            actor.equips = RREquipSlots.remapEquips(seen.slots, now, equips);
            this.databaseManager.updateActor?.(actor.id, actor);
        }
        this._slotsSeen.set(actor, { slots: now.slice(), equips: actor.equips, layout });
    }

    getActorEquipSlotBindings(actor) {
        return RREquipSlots.resolveInitialBindings(
            this.databaseManager,
            this.projectManager?.getCurrentProject?.() || this.currentProject,
            actor,
            this.isDualWield(actor)
        );
    }

    /**
     * Check if actor has dual-wield trait
     */
    isDualWield(actor) {
        if (actor.traits) {
            for (const trait of actor.traits) {
                if (trait.code === 55 && trait.dataId === 1) {
                    return true;
                }
            }
        }

        const actorClass = this.databaseManager.getClass(actor.classId);
        if (actorClass && actorClass.traits) {
            for (const trait of actorClass.traits) {
                if (trait.code === 55 && trait.dataId === 1) {
                    return true;
                }
            }
        }

        return false;
    }

    /**
     * Change actor equipment
     */
    changeActorEquipment(actorId, slotIndex, equipId) {
        const actor = this.databaseManager.getActor(actorId);
        if (!actor) return;

        actor.equips[slotIndex] = equipId;
        this.databaseManager.updateActor(actorId, actor);
        console.debug(`Changed actor${actorId} slot ${slotIndex} to equipment ${equipId}`);

        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        this.commonUI.updateStatus(tt('Equipment changed'));
    }

    /**
     * Update actor field
     */
    updateActorField(actorId, fieldName, value) {
        const actor = this.databaseManager.getActor(actorId);
        if (!actor) return;

        // Handle different field types
        if (fieldName === 'initialLevel' || fieldName === 'maxLevel' || fieldName === 'classId') {
            // A cleared input parses to NaN, which JSON-serializes to null
            // and breaks the runtime — fall back to the field's default.
            const parsed = parseInt(value, 10);
            const fallback = fieldName === 'maxLevel' ? 99 : 1;
            actor[fieldName] = Number.isFinite(parsed) ? parsed : fallback;
            if (fieldName === 'initialLevel' || fieldName === 'maxLevel') {
                const levelLimit = globalThis.RR_LIMITS?.ACTOR_LEVEL || 9999;
                const maximum = fieldName === 'initialLevel'
                    ? Math.max(1, Math.min(levelLimit, Number(actor.maxLevel) || levelLimit))
                    : levelLimit;
                actor[fieldName] = Math.max(1, Math.min(maximum, actor[fieldName]));
                if (fieldName === 'maxLevel' && actor.initialLevel > actor.maxLevel) {
                    actor.initialLevel = actor.maxLevel;
                }
            }
        } else {
            actor[fieldName] = value;
        }

        this.databaseManager.updateActor(actorId, actor);
        console.debug(`Updated actor${actorId} field ${fieldName} to ${value}`);
        // The Equipment section lists what the class can wear: drawn again for the new class.
        if (fieldName === 'classId') this.refreshActorDetail(actor);

        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        this.commonUI.updateStatus(`${fieldName} ${tt('updated')}`);
        return actor[fieldName];
    }
}
