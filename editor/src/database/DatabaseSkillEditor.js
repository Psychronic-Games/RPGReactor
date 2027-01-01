/**
 * DatabaseSkillEditor - Editor for managing skill database entries
 * Handles display and editing of skill properties including costs, damage, effects, and general settings
 */

class DatabaseSkillEditor {
    constructor(databaseManager, projectManager, commonUI, parentEditor) {
        this.databaseManager = databaseManager;
        this.projectManager = projectManager;
        this.commonUI = commonUI;
        this.parentEditor = parentEditor;
        this.currentSkill = null;
        this.effectsClipboard = null;
        this.effectEditor = new DatabaseEffectEditor(databaseManager, commonUI);
    }

    /**
     * The Skill Type choices: None (0, the type of Attack and Guard), then every named type. A skill
     * whose type has no name keeps its own entry, so the field always shows what is stored.
     */
    static skillTypeOptions(names, current, tt = text => text) {
        const option = (value, label) => `<option value="${value}" ${current === value ? 'selected' : ''}>${rrEscapeHtml(label)}</option>`;
        const rows = [option(0, tt('None'))];
        names.forEach((name, idx) => {
            if (idx > 0 && (name || current === idx)) rows.push(option(idx, name || `#${idx}`));
        });
        return rows.join('');
    }

    /**
     * Label-and-number pairs, two to a row. A pair given as [pool, field, label] names its pool by the
     * project's term, and is left out when the project turned that pool off (System 1 > Resource Pools)
     * - unless the record still holds a value there, which then shows flagged as ignored.
     */
    static poolRowsHTML(system, record, tt, pairs, idAttribute = 'data-skill-id') {
        const pools = globalThis.ResourcePools;
        const cells = pairs.map(pair => {
            if (typeof pair === 'string') return pair;
            const [key, field, label] = pair;
            const off = !!pools && pools.isOff(system, key);
            const value = Number(record[field]) || 0;
            if (off && !value) return '';
            const name = pools ? pools.label(system, key, tt(label)) : tt(label);
            const flag = off ? ` class="rr-pool-off" style="color: var(--color-warning, #d9a400);" title="${rrEscapeHtml(tt('This pool is turned off in System 1: the value is ignored.'))}"` : '';
            return `<label${flag}>${rrEscapeHtml(name)}${off ? ` (${rrEscapeHtml(tt('off'))})` : ''}</label>
                        <input type="number" class="database-field-value" value="${rrEscapeHtml(record[field] || 0)}" data-field="${field}" ${idAttribute}="${record.id}">`;
        }).filter(Boolean);
        const rows = [];
        for (let i = 0; i < cells.length; i += 2) rows.push(`<div class="db-row-pair">${cells.slice(i, i + 2).join('')}</div>`);
        return rows.join('');
    }

    /** Extra Resource Pool cost inputs for Skills (stored in skill.rrCosts). */
    static customPoolCostsHTML(system, skill, tt) {
        const pools = globalThis.ResourcePools;
        if (!pools) return '';
        if (typeof globalThis.ReactorFeatures !== 'undefined' &&
            !globalThis.ReactorFeatures.on('customResourcePools', system)) {
            return '';
        }
        const defs = pools.customPools(system);
        if (defs.length === 0) return '';
        const cells = defs.map(def => {
            const val = pools.skillCost(skill, def.id);
            const label = `${def.name} ${tt('Cost')}`;
            return `<label>${rrEscapeHtml(label)}</label>
                <input type="number" min="0" class="rr-custom-pool-cost" value="${val}" data-pool-id="${rrEscapeHtml(def.id)}" data-skill-id="${skill.id}">`;
        });
        const rows = [];
        for (let i = 0; i < cells.length; i += 2) rows.push(`<div class="db-row-pair">${cells.slice(i, i + 2).join('')}</div>`);
        return rows.join('');
    }

    showSkillDetail(container, skill) {
        const isCurrentDetail = this.parentEditor?.captureDetailContext?.() || (() => true);
        this.currentSkill = skill;

        const wrapper = document.createElement('div');
        wrapper.style.display = 'flex';
        wrapper.style.flexDirection = 'column';
        wrapper.style.height = '100%';
        wrapper.style.padding = '16px';
        wrapper.style.position = 'relative';

        // Lookup arrays
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const occasionNames = ['Always', 'Battle Only', 'Menu Only', 'Never'].map(tt);
        const damageTypeNames = ['None', 'HP Damage', 'MP Damage', 'HP Recover', 'MP Recover', 'HP Drain', 'MP Drain'].map(tt);
        const hitTypeNames = ['Certain', 'Physical', 'Magical'].map(tt);

        // Get skill types from system data
        const skillTypeNames = this.databaseManager.getSystem()?.skillTypes || [];

        // Get elements from system data
        const elementNames = this.databaseManager.getSystem()?.elements || [];

        // Weapon types for the required-weapon selects
        const weaponTypeNames = this.databaseManager.getSystem()?.weaponTypes || [];

        // Animation picker: -1 = Normal Attack, 0 = None; opens AnimationPickerModal
        const animations = this.databaseManager.getAnimations ? this.databaseManager.getAnimations() : [];
        const animationLabel = (current) => AnimationPickerModal.label(animations, current);

        // ── General Section ──
        const generalSection = document.createElement('div');
        generalSection.className = 'database-section';
        generalSection.innerHTML = `
            <div class="database-section-header" data-section-key="general">${tt('General')}</div>
            <div class="database-section-content"><div class="db-general-grid">
                <div style="display: flex; flex-direction: column; align-items: center; gap: 6px;">
                    <label style="font-size: 11px; color: var(--color-text-muted); font-weight: 600;">${tt('Icon')}</label>
                    <div id="skill-icon-container-${skill.id}"></div>
                </div>
                <div class="db-form db-fill">
                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('Name')}</label>
                            <input type="text" class="database-field-value" value="${rrEscapeHtml(skill.name)}" data-field="name" data-skill-id="${skill.id}">
                        </span>
                    </div>

                    <div class="db-row-cols db-row-grow">
                        <span class="db-col">
                            <label>${tt('Description')}</label>
                            <textarea class="database-field-value" rows="2" data-field="description" data-skill-id="${skill.id}" data-rr-textcodes="help">${rrEscapeHtml(skill.description)}</textarea>
                            <div data-rr-textcodes-panel="help" style="margin-top: 4px;"></div>
                        </span>
                    </div>

                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('Skill Type')}</label>
                            <select class="database-field-value" data-field="stypeId" data-skill-id="${skill.id}">
                                ${DatabaseSkillEditor.skillTypeOptions(skillTypeNames, skill.stypeId, tt)}
                            </select>
                        </span>
                        <span class="db-col">
                            <label>${tt('Scope')}</label>
                            <select class="database-field-value" data-field="scope" data-skill-id="${skill.id}">
                                ${ActionScopes.optionsHtml(skill.scope)}
                            </select>
                        </span>
                        <span class="db-col">
                            <label>${tt('Occasion')}</label>
                            <select class="database-field-value" data-field="occasion" data-skill-id="${skill.id}">
                                ${occasionNames.map((name, idx) => `<option value="${idx}" ${skill.occasion === idx ? 'selected' : ''}>${name}</option>`).join('')}
                            </select>
                        </span>
                    </div>
                </div></div>
            </div>
        `;
        // General flows into the two-column grid with the other sections

        // Add icon to the designated container after the DOM is ready
        setTimeout(() => {
            if (!isCurrentDetail()) return;
            const iconContainer = document.getElementById(`skill-icon-container-${skill.id}`);
            if (iconContainer) {
                this.parentEditor.addDatabasePreview(iconContainer, skill, 'skills');
            }
        }, 0);

        // Grid wrapper for all sections
        const gridWrapper = document.createElement('div');
        gridWrapper.className = 'database-sections-grid';
        gridWrapper.appendChild(generalSection);

        // ── Invocation Section ──
        const invocationSection = document.createElement('div');
        invocationSection.className = 'database-section database-skill-invocation';
        invocationSection.innerHTML = `
            <div class="database-section-header" data-section-key="invocation">${tt('Invocation')}</div>
            <div class="database-section-content">
                <div class="db-form">
                    ${DatabaseSkillEditor.poolRowsHTML(this.databaseManager.getSystem(), skill, tt, [
                        ['mp', 'mpCost', 'MP Cost'], ['tp', 'tpCost', 'TP Cost'], ['tp', 'tpGain', 'TP Gain'],
                        // (Speed is read by the battle screen's turn order only: the tooltip says so.)
                        `<label title="${rrEscapeHtml(tt('Turn order on the battle screen. Battles on the map go by Agility alone.'))}">${tt('Speed')}</label>
                        <input type="number" class="database-field-value" title="${rrEscapeHtml(tt('Turn order on the battle screen. Battles on the map go by Agility alone.'))}" value="${rrEscapeHtml(skill.speed || 0)}" data-field="speed" data-skill-id="${skill.id}">`])}
                    ${DatabaseSkillEditor.customPoolCostsHTML(this.databaseManager.getSystem(), skill, tt)}
                    <div class="db-row-pair">
                        <label>${tt('Success %')}</label>
                        <input type="number" class="database-field-value" value="${rrEscapeHtml(skill.successRate != null ? skill.successRate : 100)}" data-field="successRate" data-skill-id="${skill.id}">
                        <label>${tt('Repeats')}</label>
                        ${ActionRepeats.minFieldHTML(skill, 'data-skill-id')}
                    </div>
                    ${ActionRepeats.maxRowHTML(skill, 'data-skill-id', true)}
                    <div class="db-row-pair">
                        <label>${tt('Hit Type')}</label>
                        <select class="database-field-value" data-field="hitType" data-skill-id="${skill.id}">
                            ${hitTypeNames.map((name, idx) => `<option value="${idx}" ${skill.hitType === idx ? 'selected' : ''}>${name}</option>`).join('')}
                        </select>
                        <label>${tt('Animation')}</label>
                        <span style="display: flex; min-width: 0;">
                            <button type="button" class="database-field-value db-anim-picker" data-target-field="animationId" data-allow-normal-attack="1" data-rr-i18n-skip>${rrEscapeHtml(animationLabel(skill.animationId || 0))}</button>
                            <input type="hidden" value="${rrEscapeHtml(skill.animationId || 0)}" data-field="animationId" data-skill-id="${skill.id}">
                        </span>
                    </div>
                    <div class="db-row-pair">
                        <label>${tt('Req. Weapon 1')}</label>
                        <select class="database-field-value" data-field="requiredWtypeId1" data-skill-id="${skill.id}">
                            <option value="0" ${!skill.requiredWtypeId1 ? 'selected' : ''}>${tt('None')}</option>
                            ${weaponTypeNames.map((name, idx) => idx > 0 && name ? `<option value="${idx}" ${skill.requiredWtypeId1 === idx ? 'selected' : ''}>${rrEscapeHtml(name)}</option>` : '').join('')}
                        </select>
                        <label>${tt('Req. Weapon 2')}</label>
                        <select class="database-field-value" data-field="requiredWtypeId2" data-skill-id="${skill.id}">
                            <option value="0" ${!skill.requiredWtypeId2 ? 'selected' : ''}>${tt('None')}</option>
                            ${weaponTypeNames.map((name, idx) => idx > 0 && name ? `<option value="${idx}" ${skill.requiredWtypeId2 === idx ? 'selected' : ''}>${rrEscapeHtml(name)}</option>` : '').join('')}
                        </select>
                    </div>
                </div>
            </div>
        `;
        gridWrapper.appendChild(invocationSection);
        // Hit Frames (Database › Reactor Features): says when the animation marks another number of hits.
        window.RRHitFrames?.mountCount(invocationSection, { kind: 'skill', record: skill, databaseManager: this.databaseManager, projectManager: this.projectManager, page: container });

        // ── Costs (only when the project's Skills and States Core defines cost types) ──
        const costsSection = window.RRSkillCosts?.createSection({
            record: skill, databaseManager: this.databaseManager, projectManager: this.projectManager
        });
        if (costsSection) gridWrapper.appendChild(costsSection);

        // ── Message Section ──
        const messageSection = document.createElement('div');
        messageSection.className = 'database-section';
        messageSection.innerHTML = `
            <div class="database-section-header" data-section-key="message">${tt('Message')}</div>
            <div class="database-section-content">
                <div class="db-form">
                    <label>${tt('Message 1')}</label>
                    <input type="text" class="database-field-value" value="${rrEscapeHtml(skill.message1)}" data-field="message1" data-skill-id="${skill.id}" data-rr-textcodes="battlelog:skillMessage">
                    <label>${tt('Message 2')}</label>
                    <input type="text" class="database-field-value" value="${rrEscapeHtml(skill.message2)}" data-field="message2" data-skill-id="${skill.id}" data-rr-textcodes="battlelog:skillMessage">
                    <label>${tt('Message 3')}</label>
                    <input type="text" class="database-field-value" value="${rrEscapeHtml(skill.message3)}" data-field="message3" data-skill-id="${skill.id}" data-rr-textcodes="battlelog:skillMessage">
                    <label>${tt('Message 4')}</label>
                    <input type="text" class="database-field-value" value="${rrEscapeHtml(skill.message4)}" data-field="message4" data-skill-id="${skill.id}" data-rr-textcodes="battlelog:skillMessage">
                    <div style="grid-column: 1 / -1; font-size: 11px; color: var(--color-text-muted); margin-top: -2px;">${tt('Messages 1 and 2 are shown when the skill is used. Message 3 is shown when it connects, Message 4 when it misses or has no effect. %1 = user name, %2 = skill name')}</div>
                    <div data-rr-textcodes-panel="battlelog:skillMessage" style="grid-column: 1 / -1;"></div>
                </div>
            </div>
        `;
        gridWrapper.appendChild(messageSection);

        // ── Damage Section ──
        const damage = skill.damage || { type: 0, elementId: -1, formula: '', variance: 20, critical: false };
        // Built outside the template: the note is read to find its element tag, and the field escapes what it shows.
        const tagsCount = ActionElements.noteTagsCount(this.projectManager);
        const elementField = ActionElements.fieldHtml('skill', skill.id, elementNames, damage, tagsCount ? skill.note : '');
        const damageSection = document.createElement('div');
        damageSection.className = 'database-section';
        damageSection.innerHTML = `
            <div class="database-section-header" data-section-key="damage">${tt('Damage')}</div>
            <div class="database-section-content">
                <div class="db-form">
                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('Formula')}</label>
                            <input type="text" class="database-field-value" style="font-family: monospace;" value="${rrEscapeHtml(damage.formula || '')}" data-field="damage.formula" data-skill-id="${skill.id}">
                        </span>
                    </div>
                    <div class="db-row-cols">
                        <span class="db-col">
                            <label>${tt('Type')}</label>
                            <select class="database-field-value" data-field="damage.type" data-skill-id="${skill.id}">
                                ${damageTypeNames.map((name, idx) => `<option value="${idx}" ${damage.type === idx ? 'selected' : ''}>${name}</option>`).join('')}
                            </select>
                        </span>
                        <span class="db-col">
                            <label>${tt('Element')}</label>
                            ${elementField}
                        </span>
                        <span class="db-col">
                            <label>${tt('Variance %')}</label>
                            <input type="number" class="database-field-value" value="${rrEscapeHtml(damage.variance != null ? damage.variance : 20)}" data-field="damage.variance" data-skill-id="${skill.id}">
                        </span>
                        <span class="db-col">
                            <label>${tt('Critical')}</label>
                            <input type="checkbox" class="system-checkbox" ${damage.critical ? 'checked' : ''} data-field="damage.critical" data-skill-id="${skill.id}">
                        </span>
                    </div>
                    ${ActionSecondaryDamage.rowHTML(damage, 'data-skill-id', skill.id, damageTypeNames)}
                </div>
            </div>
        `;
        gridWrapper.appendChild(damageSection);

        // ── Effects Section ──
        const effectsSection = document.createElement('div');
        effectsSection.className = 'database-section';
        effectsSection.setAttribute('tabindex', '0');
        effectsSection.style.outline = 'none';
        effectsSection.innerHTML = `
            <div class="database-section-header" data-section-key="effects">${tt('Effects')}</div>
            <div class="database-section-content">
                <table class="traits-table" id="skill-effects-table-${skill.id}">
                    <thead>
                        <tr>
                            <th style="width: 3px; padding: 0; border: none; background: transparent;"></th>
                            <th>${tt('Effect')}</th>
                            <th>${tt('Value')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${skill.effects && skill.effects.length > 0 ?
                            skill.effects.map((effect, index) => `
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
            const effectsTable = document.getElementById(`skill-effects-table-${skill.id}`);
            if (effectsTable) {
                this.setupEffectInteraction(effectsTable, skill);
                this.setupEffectsContextMenu(effectsTable, skill);
                this.setupEffectActionButtons(effectsSection, effectsTable, skill);
                this.setupEffectKeyboardShortcuts(effectsSection, effectsTable, skill);
                this.updateEffectButtonStates(effectsSection, effectsTable);
            }
        }, 0);

        // ── Passive States (only when the project's plugins read them) ──
        const passiveSection = window.RRPassiveStates?.createSection({
            objectType: 'skill', record: skill,
            databaseManager: this.databaseManager, projectManager: this.projectManager
        });
        if (passiveSection) gridWrapper.appendChild(passiveSection);

        // Combat settings grouped by shared rules, Tactical movement and Action attacks.
        const tacticsSection = window.RRTactics?.createSection({ kind: 'skill', record: skill, databaseManager: this.databaseManager });
        if (tacticsSection) gridWrapper.appendChild(tacticsSection);

        // Hit Animations (Database › Reactor Features): what plays on the target, by how the hit went.
        const hitAnimationsSection = window.RRHitAnimations?.createSection({ kind: 'skill', record: skill, databaseManager: this.databaseManager, projectManager: this.projectManager });
        if (hitAnimationsSection) gridWrapper.appendChild(hitAnimationsSection);

        // ── Note Section ──
        const noteSection = document.createElement('div');
        noteSection.className = 'database-section';
        noteSection.innerHTML = `
            <div class="database-section-header" data-section-key="note">${tt('Note')}</div>
            <div class="database-section-content">
                <textarea class="database-field-value" rows="4" style="width: 100%;" data-field="note" data-skill-id="${skill.id}">${rrEscapeHtml(skill.note)}</textarea>
            </div>
        `;
        gridWrapper.appendChild(noteSection);

        wrapper.appendChild(gridWrapper);
        container.appendChild(wrapper);

        invocationSection.querySelectorAll('.rr-custom-pool-cost').forEach(input => {
            input.addEventListener('change', () => {
                const pools = globalThis.ResourcePools;
                if (!pools) return;
                const amt = Math.max(0, parseInt(input.value, 10) || 0);
                input.value = amt;
                pools.setSkillCost(skill, input.dataset.poolId, amt);
                this.databaseManager.mutationGeneration = (this.databaseManager.mutationGeneration || 0) + 1;
            });
        });

        // Add event listeners for all editable fields
        setTimeout(() => {
            if (!isCurrentDetail()) return;
            AnimationPickerModal.bindTriggers(container, this.databaseManager, this.projectManager);
            ActionElements.bindTriggers(container, {
                names: elementNames,
                record: id => { const record = this.databaseManager.getSkill(parseInt(id)); return record ? { damage: record.damage, note: tagsCount ? record.note : '' } : {}; },
                onChange: (id, ids) => this.updateSkillField(parseInt(id), 'damage.elementIds', ids)
            });
            const editableFields = container.querySelectorAll('[data-skill-id]');
            editableFields.forEach(field => {
                field.addEventListener('change', (e) => {
                    const fieldName = e.target.dataset.field;
                    const skillId = parseInt(e.target.dataset.skillId);
                    let value;
                    if (e.target.type === 'checkbox') {
                        value = e.target.checked;
                    } else {
                        value = e.target.value;
                    }
                    const normalized = this.updateSkillField(skillId, fieldName, value);
                    if (normalized !== undefined && e.target.type === 'number') e.target.value = String(normalized);
                    if (fieldName === 'repeats' || fieldName === 'repeatsMax') ActionRepeats.syncFields(container, this.databaseManager.getSkill(skillId), 'data-skill-id');
                    if (fieldName === 'damage.type' || fieldName.startsWith('damage.secondary.')) ActionSecondaryDamage.syncFields(container, this.databaseManager.getSkill(skillId), 'data-skill-id', damageTypeNames);
                });
            });
            ActionSecondaryDamage.syncFields(container, skill, 'data-skill-id', damageTypeNames);
        }, 0);
    }

    updateSkillField(skillId, fieldName, value) {
        const skill = this.databaseManager.getSkill(skillId);
        if (!skill) return;

        // The secondary channel's fields. Before the damage arm below, whose
        // parseInt would read an effect name as 0 and a formula as NaN.
        if (fieldName.startsWith('damage.secondary.')) {
            if (!skill.damage) {
                skill.damage = { type: 0, elementId: -1, formula: '', variance: 20, critical: false };
            }
            const shown = ActionSecondaryDamage.write(skill.damage, fieldName.split('.')[2], value);
            console.debug(`Updated skill${skillId} ${fieldName} to:`, shown);
            this.databaseManager.updateSkill(skillId, skill);
            return shown;
        }
        // Handle nested damage fields (damage.type, damage.elementId, etc.)
        if (fieldName.startsWith('damage.')) {
            const subField = fieldName.split('.')[1];
            if (!skill.damage) {
                skill.damage = { type: 0, elementId: -1, formula: '', variance: 20, critical: false };
            }
            if (subField === 'formula') {
                skill.damage[subField] = value;
            } else if (subField === 'critical') {
                skill.damage[subField] = !!value;
            } else if (subField === 'elementIds') {
                // The whole list at once: elementId follows its first entry,
                // and the array exists only for two or more. This arm has to
                // come before the numeric one - parseInt([2, 11]) is 2, and
                // the second element would have vanished without a word.
                ActionElements.write(skill.damage, value);
            } else if (subField === 'elementId') {
                // A single element written directly retires any list that
                // no longer starts with it, so the two never disagree.
                skill.damage.elementId = parseInt(value) || 0;
                if (Array.isArray(skill.damage.elementIds) && skill.damage.elementIds[0] !== skill.damage.elementId) delete skill.damage.elementIds;
            } else {
                // type, variance
                skill.damage[subField] = parseInt(value) || 0;
            }
            console.debug(`Updated skill${skillId} damage.${subField} to:`, skill.damage[subField]);
        }
        // Either end of the hit-count range. A range that stops being one
        // deletes repeatsMax, so the field to show is not skill[fieldName].
        else if (fieldName === 'repeats' || fieldName === 'repeatsMax') {
            const shown = ActionRepeats.write(skill, fieldName, value);
            console.debug(`Updated skill${skillId} field ${fieldName} to:`, shown);
            this.databaseManager.updateSkill(skillId, skill);
            return shown;
        }
        // Handle numeric fields
        else if (['stypeId', 'scope', 'occasion', 'mpCost', 'tpCost', 'tpGain',
                   'speed', 'successRate', 'hitType', 'animationId',
                   'requiredWtypeId1', 'requiredWtypeId2'].includes(fieldName)) {
            skill[fieldName] = parseInt(value) || 0;
            console.debug(`Updated skill${skillId} field ${fieldName} to:`, skill[fieldName]);
        }
        // Handle string fields (name, description, note, message1-4)
        else {
            skill[fieldName] = value;
            console.debug(`Updated skill${skillId} field ${fieldName} to:`, value);
        }

        this.databaseManager.updateSkill(skillId, skill);
        return fieldName.startsWith('damage.') ? skill.damage[fieldName.split('.')[1]] : skill[fieldName];
    }

    setupEffectInteraction(table, skill) {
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

            row.addEventListener('dblclick', () => this.editEffect(skill, parseInt(row.dataset.effectIndex)));
        });
    }

    setupEffectActionButtons(section, table, skill) {
        section.querySelector('.effect-btn-add').addEventListener('click', () => this.addEffect(skill));
        section.querySelector('.effect-btn-edit').addEventListener('click', () => {
            const index = this.getSelectedEffectIndex(table);
            if (index !== null) this.editEffect(skill, index);
        });
        // Copy and Paste, as under the trait tables (the right-click menu always had them).
        section.querySelector('.effect-btn-copy').addEventListener('click', () => {
            const index = this.getSelectedEffectIndex(table);
            if (index !== null) this.copyEffect(skill, index);
        });
        section.querySelector('.effect-btn-paste').addEventListener('click', () => this.pasteEffect(skill));
        section.querySelector('.effect-btn-delete').addEventListener('click', () => {
            const index = this.getSelectedEffectIndex(table);
            if (index !== null) this.deleteEffect(skill, index);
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

    setupEffectKeyboardShortcuts(section, table, skill) {
        section.addEventListener('keydown', event => {
            if (event.target !== section) return;
            const index = this.getSelectedEffectIndex(table);
            if (index === null || (event.key !== 'Enter' && event.key !== 'Delete')) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.key === 'Enter') this.editEffect(skill, index);
            else this.deleteEffect(skill, index);
        });
    }

    setupEffectsContextMenu(table, skill) {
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
                { label: 'Add', action: () => this.addEffect(skill), enabled: true },
                { label: 'Edit', action: () => this.editEffect(skill, effectIndex), enabled: effectIndex !== null },
                { label: 'Cut', action: () => this.cutEffect(skill, effectIndex), enabled: effectIndex !== null },
                { label: 'Copy', action: () => this.copyEffect(skill, effectIndex), enabled: effectIndex !== null },
                { label: 'Paste', action: () => this.pasteEffect(skill), enabled: true },
                { label: 'Delete', action: () => this.deleteEffect(skill, effectIndex), enabled: effectIndex !== null }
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

    addEffect(skill) {
        if (!skill.effects) skill.effects = [];

        this.effectEditor.showEffectEditorModal(skill, -1, (updatedEntry) => {
            this.databaseManager.updateSkill(updatedEntry.id, updatedEntry);
            this.refreshSkillDetail(updatedEntry);
        });
    }

    editEffect(skill, effectIndex) {
        if (effectIndex === null) return;

        this.effectEditor.showEffectEditorModal(skill, effectIndex, (updatedEntry) => {
            this.databaseManager.updateSkill(updatedEntry.id, updatedEntry);
            this.refreshSkillDetail(updatedEntry);
        });
    }

    async cutEffect(skill, effectIndex) {
        if (effectIndex === null || !skill.effects) return;
        const target = DatabaseRowClipboard.capturePasteTarget(this.parentEditor, this.projectManager, this.databaseManager, skill.effects, effectIndex);
        const payload = this.copyEffect(skill, effectIndex);
        if (!await DatabaseRowClipboard.confirmCut(payload)) return;
        if (this.currentSkill !== skill
            || !DatabaseRowClipboard.isPasteTargetCurrent(target, this.parentEditor, this.projectManager, this.databaseManager, skill.effects)) return;
        skill.effects.splice(effectIndex, 1);
        this.databaseManager.updateSkill(skill.id, skill);
        this.refreshSkillDetail(skill);
    }

    copyEffect(skill, effectIndex) {
        if (effectIndex === null || !skill.effects) return;
        this.effectsClipboard = DatabaseRowClipboard.write('effect', skill.effects[effectIndex], this.databaseManager);
        return this.effectsClipboard;
    }

    async pasteEffect(skill) {
        const target = DatabaseRowClipboard.capturePasteTarget(this.parentEditor, this.projectManager, this.databaseManager, skill.effects);
        const result = await DatabaseRowClipboard.read('effect', this.databaseManager, this.effectsClipboard);
        if (this.currentSkill !== skill
            || !DatabaseRowClipboard.isPasteTargetCurrent(target, this.parentEditor, this.projectManager, this.databaseManager, skill.effects)) return;
        if (result.error) {
            DatabaseRowClipboard.showError(result);
            return;
        }
        if (!skill.effects) skill.effects = [];
        skill.effects.push(result.row);
        this.databaseManager.updateSkill(skill.id, skill);
        this.refreshSkillDetail(skill);
    }

    deleteEffect(skill, effectIndex) {
        if (effectIndex === null || !skill.effects) return;
        skill.effects.splice(effectIndex, 1);
        this.databaseManager.updateSkill(skill.id, skill);
        this.refreshSkillDetail(skill);
    }

    refreshSkillDetail(skill) {
        if (this.parentEditor?.showDatabaseDetail) {
            return this.parentEditor.showDatabaseDetail(skill, 'skills');
        }
        const container = document.getElementById('database-detail');
        if (container) {
            container.innerHTML = '';
            this.showSkillDetail(container, skill);
        }
    }
}
