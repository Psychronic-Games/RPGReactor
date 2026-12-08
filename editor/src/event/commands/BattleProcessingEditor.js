/**
 * BattleProcessingEditor - Editor for Battle Processing event command (code 301)
 */
class BattleProcessingEditor {
    constructor(databaseManager, projectController) {
        this.databaseManager = databaseManager;
        this.projectController = projectController;
        this.modal = null;
        this.callback = null;
        this.designation = 0;
        this.troopId = 1;
        this.canEscape = false;
        this.canLose = false;
    }

    /**
     * Show editor for a battle processing command
     * @param {object} command - The command to edit (or null for new)
     * @param {function} callback - Callback when done editing
     * @param {*} options - unused; the third argument every table-driven dialog takes
     * @param {object} hooks - `beforeStore(command)` resolves false to keep the dialog open with nothing stored
     */
    show(command, callback, options, hooks) {
        this.callback = callback;
        this.hooks = hooks || null;
        this.saving = false;

        if (command && command.code === 301) {
            const params = command.parameters;
            this.designation = params[0] || 0;
            this.troopId = params[1] || 1;
            this.canEscape = params[2] || false;
            this.canLose = params[3] || false;
        } else {
            this.designation = 0;
            this.troopId = 1;
            this.canEscape = false;
            this.canLose = false;
        }

        if (!this.modal) {
            this.createModal();
        }

        this.renderContent();
        this.modal.style.display = 'flex';
    }

    /**
     * Create modal structure
     */
    createModal() {
        this.modal = document.createElement('div');
        this.modal.className = 'battle-processing-editor-modal';
        this.modal.style.cssText = 'display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background-color: rgba(0,0,0,0.7); z-index: 10005; justify-content: center; align-items: center;';

        const container = document.createElement('div');
        container.className = 'battle-processing-container';
        container.style.cssText = 'background-color: var(--color-bg-surface); border: 1px solid var(--color-border); border-radius: 6px; width: 500px; display: flex; flex-direction: column; box-shadow: 0 4px 20px rgba(0,0,0,0.5);';

        this.modal.appendChild(container);

        this.modal.addEventListener('click', (e) => {
            // A click on the backdrop no longer closes the dialog: an accidental
            // click beside it must never cost in-progress work. Close deliberately.
        });

        document.body.appendChild(this.modal);
    }

    /**
     * Browse variables using SwitchVariablePicker
     */
    browseVariables(property) {
        const picker = new SwitchVariablePicker(this.databaseManager, this.projectController);
        picker.show('variable', this[property] || 1, (selectedId) => {
            if (selectedId) {
                this[property] = selectedId;
                this.renderContent();
            }
        });
    }

    /**
     * Render modal content
     */
    renderContent() {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const container = this.modal.querySelector('.battle-processing-container');
        container.innerHTML = '';

        // Header
        const header = document.createElement('div');
        header.className = 'rr-modal-header';
        header.innerHTML = `
            <div class="rr-modal-title">${tt('Battle Processing')}</div>
            <button class="rr-modal-close close-btn" type="button">\u00d7</button>
        `;
        container.appendChild(header);

        header.querySelector('.close-btn').addEventListener('click', () => this.close());

        // Content
        const content = document.createElement('div');
        content.style.cssText = 'padding: 16px; display: flex; flex-direction: column; gap: 12px; overflow-y: auto; flex: 1;';

        // Designation radio buttons
        const designSection = document.createElement('div');
        designSection.style.cssText = 'display: flex; flex-direction: column; gap: 8px;';

        const designLabel = document.createElement('span');
        designLabel.textContent = tt('Troop Designation:');
        designLabel.style.cssText = 'color: var(--color-text); font-size: 13px; font-weight: bold;';
        designSection.appendChild(designLabel);

        const radioRow = document.createElement('div');
        radioRow.style.cssText = 'display: flex; gap: 16px;';

        // Direct radio
        const directRadio = document.createElement('input');
        directRadio.type = 'radio';
        directRadio.name = 'battle-designation';
        directRadio.value = '0';
        directRadio.checked = this.designation === 0;
        directRadio.addEventListener('change', () => {
            this.designation = 0;
            this.renderContent();
        });

        const directLabel = document.createElement('label');
        directLabel.textContent = tt('Direct');
        directLabel.style.cssText = 'color: var(--color-text); font-size: 13px; cursor: pointer;';
        directLabel.addEventListener('click', () => { directRadio.checked = true; directRadio.dispatchEvent(new Event('change')); });

        // Variable radio
        const varRadio = document.createElement('input');
        varRadio.type = 'radio';
        varRadio.name = 'battle-designation';
        varRadio.value = '1';
        varRadio.checked = this.designation === 1;
        varRadio.addEventListener('change', () => {
            this.designation = 1;
            this.renderContent();
        });

        const varLabel = document.createElement('label');
        varLabel.textContent = tt('Variable');
        varLabel.style.cssText = 'color: var(--color-text); font-size: 13px; cursor: pointer;';
        varLabel.addEventListener('click', () => { varRadio.checked = true; varRadio.dispatchEvent(new Event('change')); });

        // Random radio
        const randomRadio = document.createElement('input');
        randomRadio.type = 'radio';
        randomRadio.name = 'battle-designation';
        randomRadio.value = '2';
        randomRadio.checked = this.designation === 2;
        randomRadio.addEventListener('change', () => {
            this.designation = 2;
            this.renderContent();
        });

        const randomLabel = document.createElement('label');
        randomLabel.textContent = tt('Random Encounter');
        randomLabel.style.cssText = 'color: var(--color-text); font-size: 13px; cursor: pointer;';
        randomLabel.addEventListener('click', () => { randomRadio.checked = true; randomRadio.dispatchEvent(new Event('change')); });

        radioRow.appendChild(directRadio);
        radioRow.appendChild(directLabel);
        radioRow.appendChild(varRadio);
        radioRow.appendChild(varLabel);
        radioRow.appendChild(randomRadio);
        radioRow.appendChild(randomLabel);
        designSection.appendChild(radioRow);
        content.appendChild(designSection);

        // Designation-specific inputs
        if (this.designation === 0) {
            // Direct - Troop dropdown
            const troopRow = document.createElement('div');
            troopRow.style.cssText = 'display: flex; align-items: center; gap: 8px;';

            const troopLabel = document.createElement('span');
            troopLabel.textContent = tt('Troop:');
            troopLabel.style.cssText = 'color: var(--color-text); font-size: 13px; min-width: 120px;';

            const troopSelect = document.createElement('select');
            troopSelect.style.cssText = 'padding: 6px 10px; background-color: var(--color-bg-input); color: var(--color-text); border: 1px solid var(--color-border-input); border-radius: 3px; font-size: 12px; flex: 1;';

            const troops = this.databaseManager.data.troops;
            if (troops) {
                for (let i = 1; i < troops.length; i++) {
                    const troop = troops[i];
                    if (troop) {
                        const option = document.createElement('option');
                        option.value = i;
                        option.textContent = `${i.toString().padStart(4, '0')}: ${troop.name || tt('Unnamed')}`;
                        if (i === this.troopId) {
                            option.selected = true;
                        }
                        troopSelect.appendChild(option);
                    }
                }
            }

            // A number with no troop behind it (a troop since deleted, or a variable's number left from
            // the other mode) is shown as what it is: with no option for it the list showed the first
            // troop while OK saved the missing one.
            if (!troopSelect.querySelector('option[selected]') && ![...troopSelect.options].some(option => option.selected && Number(option.value) === this.troopId)) {
                const missing = document.createElement('option');
                missing.value = this.troopId;
                missing.textContent = `${String(this.troopId).padStart(4, '0')}: (${tt('Missing')})`;
                missing.selected = true;
                troopSelect.insertBefore(missing, troopSelect.firstChild);
            }

            troopSelect.addEventListener('change', (e) => {
                this.troopId = parseInt(e.target.value);
            });

            troopRow.appendChild(troopLabel);
            troopRow.appendChild(troopSelect);
            content.appendChild(troopRow);
        } else if (this.designation === 1) {
            // Variable - variable input + browse
            const varRow = document.createElement('div');
            varRow.style.cssText = 'display: flex; align-items: center; gap: 8px;';

            const varRowLabel = document.createElement('span');
            varRowLabel.textContent = tt('Variable:');
            varRowLabel.style.cssText = 'color: var(--color-text); font-size: 13px; min-width: 120px;';

            const varInput = document.createElement('input');
            varInput.type = 'number';
            varInput.min = 1;
            varInput.value = this.troopId;
            varInput.style.cssText = 'padding: 6px 10px; background-color: var(--color-bg-input); color: var(--color-text); border: 1px solid var(--color-border-input); border-radius: 3px; font-size: 12px; width: 80px;';
            varInput.addEventListener('input', (e) => {
                this.troopId = parseInt(e.target.value) || 1;
            });

            const varBrowse = document.createElement('button');
            varBrowse.textContent = '...';
            varBrowse.className = 'rr-btn-browse';
            varBrowse.addEventListener('click', () => this.browseVariables('troopId'));

            varRow.appendChild(varRowLabel);
            varRow.appendChild(varInput);
            varRow.appendChild(varBrowse);
            content.appendChild(varRow);
        }
        // Random encounter - no extra input needed

        // Separator
        const separator = document.createElement('div');
        separator.style.cssText = 'border-top: 1px solid var(--color-border); padding-top: 8px;';

        // Can Escape checkbox
        const escapeRow = document.createElement('div');
        escapeRow.style.cssText = 'display: flex; align-items: center; gap: 8px;';

        const escapeCheckbox = document.createElement('input');
        escapeCheckbox.type = 'checkbox';
        escapeCheckbox.id = 'battle-can-escape';
        escapeCheckbox.checked = this.canEscape;
        escapeCheckbox.addEventListener('change', (e) => {
            this.canEscape = e.target.checked;
        });

        const escapeLabel = document.createElement('label');
        escapeLabel.htmlFor = 'battle-can-escape';
        escapeLabel.textContent = tt('Can Escape');
        escapeLabel.style.cssText = 'color: var(--color-text); font-size: 13px; cursor: pointer;';

        escapeRow.appendChild(escapeCheckbox);
        escapeRow.appendChild(escapeLabel);
        separator.appendChild(escapeRow);

        // Can Lose checkbox
        const loseRow = document.createElement('div');
        loseRow.style.cssText = 'display: flex; align-items: center; gap: 8px; margin-top: 8px;';

        const loseCheckbox = document.createElement('input');
        loseCheckbox.type = 'checkbox';
        loseCheckbox.id = 'battle-can-lose';
        loseCheckbox.checked = this.canLose;
        loseCheckbox.addEventListener('change', (e) => {
            this.canLose = e.target.checked;
        });

        const loseLabel = document.createElement('label');
        loseLabel.htmlFor = 'battle-can-lose';
        loseLabel.textContent = tt('Can Lose');
        loseLabel.style.cssText = 'color: var(--color-text); font-size: 13px; cursor: pointer;';

        loseRow.appendChild(loseCheckbox);
        loseRow.appendChild(loseLabel);
        separator.appendChild(loseRow);

        content.appendChild(separator);

        const fought = this.foughtOnMapLine();
        if (fought) {
            const line = document.createElement('div');
            line.className = 'battle-processing-on-map';
            line.style.cssText = 'color: var(--color-text-muted); font-size: 12px; line-height: 1.4;';
            line.textContent = fought;
            content.appendChild(line);
        }
        container.appendChild(content);

        // Footer
        const footer = document.createElement('div');
        footer.className = 'rr-modal-footer';

        const cancelBtn = document.createElement('button');
        cancelBtn.textContent = tt('Cancel');
        cancelBtn.className = 'rr-btn-secondary';
        cancelBtn.addEventListener('click', () => this.close());

        const okBtn = document.createElement('button');
        okBtn.textContent = tt('OK');
        okBtn.className = 'rr-button-primary';
        okBtn.addEventListener('click', () => this.save());

        footer.appendChild(cancelBtn);
        footer.appendChild(okBtn);
        container.appendChild(footer);
    }

    /**
     * Where the battle is fought, in words, when this command sits in a map
     * event on a map whose mode in force is on the map; '' for a Classic map
     * and outside the map's event editor.
     */
    foughtOnMapLine() {
        if (typeof FightCommandEditor === 'undefined' || typeof document === 'undefined') return '';
        const editor = document.getElementById('event-editor-modal');
        if (!editor || editor.style.display === 'none') return '';
        return BattleProcessingEditor.foughtOnMap(FightCommandEditor.context({ databaseManager: this.databaseManager }));
    }

    static foughtOnMap(context) {
        const mode = FightCommandEditor.modeInForce(context);
        if (!FightCommandEditor.ON_MAP.includes(mode)) return '';
        const name = FightCommandEditor._t((FightCommandEditor.MODES.find(([value]) => value === mode) || ['', mode])[1]);
        return FightCommandEditor._t("Fought on this map as {mode} (this map's mode): the troop appears round the party and the enemy units near it join.", { mode: name });
    }

    /**
     * Build command from current data
     */
    buildCommand() {
        return {
            code: 301,
            indent: 0,
            parameters: [this.designation, this.troopId, this.canEscape, this.canLose]
        };
    }

    /**
     * What OK hands to an event list: the command, then its branch rows when
     * the battle can be escaped or lost: If Win, If Escape when the party can
     * escape, If Lose when the game goes on after a loss, and the end row.
     */
    static block(command) {
        if (!command || command.code !== 301) return command ? [command] : [];
        const indent = command.indent || 0, params = command.parameters || [];
        if (!params[2] && !params[3]) return [command];
        const row = code => [{ code, indent, parameters: [] }, { code: 0, indent: indent + 1, parameters: [] }];
        return [command].concat(row(601), params[2] ? row(602) : [], params[3] ? row(603) : [], [{ code: 604, indent, parameters: [] }]);
    }

    /**
     * Save and return command
     */
    async save() {
        if (this.saving) return;
        const command = this.buildCommand();
        if (this.hooks && typeof this.hooks.beforeStore === 'function') {
            this.saving = true;
            let go = false;
            try { go = await this.hooks.beforeStore(command); } finally { this.saving = false; }
            if (!go) return;
        }
        this.close();
        if (this.callback) this.callback(command);
    }

    /**
     * Close modal
     */
    close() {
        if (this.modal) {
            this.modal.style.display = 'none';
        }
    }
}

// Export
if (typeof module !== 'undefined' && module.exports) {
    module.exports = BattleProcessingEditor;
}
