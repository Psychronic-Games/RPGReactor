/**
 * GetLocationInfoEditor - Editor for Get Location Info event command (code 285)
 */
class GetLocationInfoEditor {
    constructor(databaseManager, projectController) {
        this.databaseManager = databaseManager;
        this.projectController = projectController;
        this.modal = null;
        this.callback = null;
        this.variableId = 1;
        this.infoType = 0;
        // 0 = the tile given here, 1 = the tile two variables hold, 2 = the tile a character stands on
        this.designType = 0;
        // The two numbers of the designation in use: a tile (0) or two variable ids (1)
        this.x = 0;
        this.y = 0;
        this.characterId = -1; // -1=Player, 0=This Event, 1+=Event ID
        this.kept = {}; // the two numbers of the designation not in use, by designation
    }

    /**
     * Show editor for a get location info command
     * @param {object} command - The command to edit (or null for new)
     * @param {function} callback - Callback when done editing
     */
    show(command, callback) {
        this.callback = callback;

        this.load(command);

        if (!this.modal) {
            this.createModal();
        }

        this.renderContent();
        this.modal.style.display = 'flex';
    }

    /**
     * Takes the dialog's values from a command (null, or another command, for a new one).
     * Parameters: [variableId, infoType, designation, x|variable|characterId, y|variable]
     */
    load(command) {
        const params = command && command.code === 285 && Array.isArray(command.parameters) ? command.parameters : null;
        this.variableId = 1;
        this.infoType = 0;
        this.designType = 0;
        this.x = 0;
        this.y = 0;
        this.characterId = -1;
        this.kept = {};
        if (!params) return;
        this.variableId = params[0] || 1;
        this.infoType = params[1] || 0;
        this.designType = params[2] || 0;
        if (this.designType === 2) {
            // The first number is a character, not a tile or a variable.
            const id = Math.trunc(Number(params[3]));
            this.characterId = Number.isFinite(id) ? Math.max(-1, id) : -1;
        } else {
            this.x = params[3] || 0;
            this.y = params[4] || 0;
        }
    }

    /**
     * Changes the designation. A tile, two variables and a character each keep
     * their own numbers: a tile's X is never read as a variable's id or as an
     * event's, and what was set comes back when its designation is chosen again.
     */
    setDesignation(type) {
        if (type === this.designType) return;
        if (this.designType !== 2) this.kept[this.designType] = [this.x, this.y];
        this.designType = type;
        if (type === 2) return;
        [this.x, this.y] = this.kept[type] || [0, 0];
        if (type === 1) {
            // The two numbers are variables now: one left at 0 would read tile (0, 0) in the game.
            if (!(this.x > 0)) this.x = 1;
            if (!(this.y > 0)) this.y = 1;
        }
    }

    /** The open map's events, in order ({ id, name }); events 1 to 20 when no map is open. */
    mapEvents() {
        const pc = this.projectController;
        const map = pc && ((pc.tilemapManager && pc.tilemapManager.currentMap) || (pc.eventManager && pc.eventManager.currentMap));
        if (!map || !Array.isArray(map.events)) return Array.from({ length: 20 }, (_, i) => ({ id: i + 1, name: '' }));
        return map.events.filter(event => event && Number.isInteger(Number(event.id)) && Number(event.id) > 0)
            .map(event => ({ id: Number(event.id), name: typeof event.name === 'string' ? event.name.trim() : '' }));
    }

    /**
     * The characters the list offers, `[{ id, name }]`: the player (-1), this
     * event (0), then the open map's events. `name` is '' for the first two
     * (the dialog names them in the editor's language) and "EV003: Name" for
     * an event. An event the map does not have (of another map) is kept and
     * shown as its own entry.
     */
    characterChoices() {
        const label = event => `EV${String(event.id).padStart(3, '0')}${event.name ? ': ' + event.name : ''}`;
        const choices = [{ id: -1, name: '' }, { id: 0, name: '' }];
        for (const event of this.mapEvents()) choices.push({ id: event.id, name: label(event) });
        if (this.characterId > 0 && !choices.some(choice => choice.id === this.characterId)) {
            choices.push({ id: this.characterId, name: label({ id: this.characterId, name: '' }) });
        }
        return choices;
    }

    /**
     * Create modal structure
     */
    createModal() {
        this.modal = document.createElement('div');
        this.modal.className = 'get-location-info-editor-modal';
        this.modal.style.cssText = 'display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background-color: rgba(0,0,0,0.7); z-index: 10005; justify-content: center; align-items: center;';

        const container = document.createElement('div');
        container.className = 'get-location-info-container';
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
        const container = this.modal.querySelector('.get-location-info-container');
        container.innerHTML = '';

        // Header
        const header = document.createElement('div');
        header.className = 'rr-modal-header';
        header.innerHTML = `
            <div class="rr-modal-title">${tt('Get Location Info')}</div>
            <button class="rr-modal-close close-btn" type="button">\u00d7</button>
        `;
        container.appendChild(header);

        header.querySelector('.close-btn').addEventListener('click', () => this.close());

        // Content
        const content = document.createElement('div');
        content.style.cssText = 'padding: 16px; display: flex; flex-direction: column; gap: 12px; overflow-y: auto; flex: 1;';

        // Variable picker for result variable
        const varRow = document.createElement('div');
        varRow.style.cssText = 'display: flex; align-items: center; gap: 8px;';

        const varLabel = document.createElement('span');
        varLabel.textContent = tt('Variable:');
        varLabel.style.cssText = 'color: var(--color-text); font-size: 13px; min-width: 120px;';

        const varInput = document.createElement('input');
        varInput.type = 'number';
        varInput.min = 1;
        varInput.value = this.variableId;
        varInput.style.cssText = 'padding: 6px 10px; background-color: var(--color-bg-input); color: var(--color-text); border: 1px solid var(--color-border-input); border-radius: 3px; font-size: 12px; width: 80px;';
        varInput.addEventListener('input', (e) => {
            this.variableId = parseInt(e.target.value) || 1;
        });

        const varBrowse = document.createElement('button');
        varBrowse.textContent = '...';
        varBrowse.className = 'rr-btn-browse';
        varBrowse.addEventListener('click', () => this.browseVariables('variableId'));

        varRow.appendChild(varLabel);
        varRow.appendChild(varInput);
        varRow.appendChild(varBrowse);
        content.appendChild(varRow);

        // Info type dropdown
        const infoRow = document.createElement('div');
        infoRow.style.cssText = 'display: flex; align-items: center; gap: 8px;';

        const infoLabel = document.createElement('span');
        infoLabel.textContent = tt('Info Type:');
        infoLabel.style.cssText = 'color: var(--color-text); font-size: 13px; min-width: 120px;';

        const infoSelect = document.createElement('select');
        infoSelect.style.cssText = 'padding: 6px 10px; background-color: var(--color-bg-input); color: var(--color-text); border: 1px solid var(--color-border-input); border-radius: 3px; font-size: 12px; flex: 1;';
        infoSelect.innerHTML = `
            <option value="0" ${this.infoType === 0 ? 'selected' : ''}>${window.I18n ? window.I18n.tText('Terrain Tag') : 'Terrain Tag'}</option>
            <option value="1" ${this.infoType === 1 ? 'selected' : ''}>${window.I18n ? window.I18n.tText('Event ID') : 'Event ID'}</option>
            <option value="2" ${this.infoType === 2 ? 'selected' : ''}>${window.I18n ? window.I18n.tText('Tile ID (Layer 1)') : 'Tile ID (Layer 1)'}</option>
            <option value="3" ${this.infoType === 3 ? 'selected' : ''}>${window.I18n ? window.I18n.tText('Tile ID (Layer 2)') : 'Tile ID (Layer 2)'}</option>
            <option value="4" ${this.infoType === 4 ? 'selected' : ''}>${window.I18n ? window.I18n.tText('Tile ID (Layer 3)') : 'Tile ID (Layer 3)'}</option>
            <option value="5" ${this.infoType === 5 ? 'selected' : ''}>${window.I18n ? window.I18n.tText('Tile ID (Layer 4)') : 'Tile ID (Layer 4)'}</option>
            <option value="6" ${this.infoType === 6 ? 'selected' : ''}>${window.I18n ? window.I18n.tText('Region ID') : 'Region ID'}</option>
        `;
        infoSelect.addEventListener('change', (e) => {
            this.infoType = parseInt(e.target.value);
        });

        infoRow.appendChild(infoLabel);
        infoRow.appendChild(infoSelect);
        content.appendChild(infoRow);

        // Designation radio buttons
        const designRow = document.createElement('div');
        designRow.style.cssText = 'display: flex; align-items: center; gap: 16px;';

        const designLabel = document.createElement('span');
        designLabel.textContent = tt('Designation:');
        designLabel.style.cssText = 'color: var(--color-text); font-size: 13px; min-width: 120px;';
        designRow.appendChild(designLabel);

        for (const [type, label] of [[0, 'Direct'], [1, 'Variable'], [2, 'Character']]) {
            const radio = document.createElement('input');
            radio.type = 'radio';
            radio.name = 'location-info-design';
            radio.value = String(type);
            radio.checked = this.designType === type;
            radio.addEventListener('change', () => {
                this.setDesignation(type);
                this.renderContent();
            });

            const radioLabel = document.createElement('label');
            radioLabel.textContent = tt(label);
            radioLabel.style.cssText = 'color: var(--color-text); font-size: 13px; cursor: pointer;';
            radioLabel.addEventListener('click', () => { radio.checked = true; radio.dispatchEvent(new Event('change')); });

            designRow.appendChild(radio);
            designRow.appendChild(radioLabel);
        }
        content.appendChild(designRow);

        if (this.designType === 2) {
            // Character mode - the tile the player or an event stands on when the command runs
            const charRow = document.createElement('div');
            charRow.style.cssText = 'display: flex; align-items: center; gap: 8px;';

            const charLabel = document.createElement('span');
            charLabel.textContent = tt('Character:');
            charLabel.style.cssText = 'color: var(--color-text); font-size: 13px; min-width: 120px;';

            const charSelect = document.createElement('select');
            charSelect.style.cssText = 'padding: 6px 10px; background-color: var(--color-bg-input); color: var(--color-text); border: 1px solid var(--color-border-input); border-radius: 3px; font-size: 12px; flex: 1;';
            for (const choice of this.characterChoices()) {
                const option = document.createElement('option');
                option.value = choice.id;
                option.textContent = choice.id === -1 ? tt('Player') : choice.id === 0 ? tt('This Event') : choice.name;
                charSelect.appendChild(option);
            }
            charSelect.value = this.characterId.toString();
            charSelect.addEventListener('change', (e) => {
                this.characterId = parseInt(e.target.value);
            });

            charRow.appendChild(charLabel);
            charRow.appendChild(charSelect);
            content.appendChild(charRow);
        } else if (this.designType === 0) {
            // Direct mode - X, Y number inputs
            const xRow = document.createElement('div');
            xRow.style.cssText = 'display: flex; align-items: center; gap: 8px;';

            const xLabel = document.createElement('span');
            xLabel.textContent = tt('X:');
            xLabel.style.cssText = 'color: var(--color-text); font-size: 13px; min-width: 120px;';

            const xInput = document.createElement('input');
            xInput.type = 'number';
            xInput.min = 0;
            xInput.max = 999;
            xInput.value = this.x;
            xInput.style.cssText = 'padding: 6px 10px; background-color: var(--color-bg-input); color: var(--color-text); border: 1px solid var(--color-border-input); border-radius: 3px; font-size: 12px; width: 100px;';
            xInput.addEventListener('input', (e) => {
                this.x = parseInt(e.target.value) || 0;
            });

            xRow.appendChild(xLabel);
            xRow.appendChild(xInput);
            content.appendChild(xRow);

            const yRow = document.createElement('div');
            yRow.style.cssText = 'display: flex; align-items: center; gap: 8px;';

            const yLabel = document.createElement('span');
            yLabel.textContent = tt('Y:');
            yLabel.style.cssText = 'color: var(--color-text); font-size: 13px; min-width: 120px;';

            const yInput = document.createElement('input');
            yInput.type = 'number';
            yInput.min = 0;
            yInput.max = 999;
            yInput.value = this.y;
            yInput.style.cssText = 'padding: 6px 10px; background-color: var(--color-bg-input); color: var(--color-text); border: 1px solid var(--color-border-input); border-radius: 3px; font-size: 12px; width: 100px;';
            yInput.addEventListener('input', (e) => {
                this.y = parseInt(e.target.value) || 0;
            });

            yRow.appendChild(yLabel);
            yRow.appendChild(yInput);
            content.appendChild(yRow);
        } else {
            // Variable mode - variable pickers for X, Y
            const xVarRow = document.createElement('div');
            xVarRow.style.cssText = 'display: flex; align-items: center; gap: 8px;';

            const xVarLabel = document.createElement('span');
            xVarLabel.textContent = tt('X Var:');
            xVarLabel.style.cssText = 'color: var(--color-text); font-size: 13px; min-width: 120px;';

            const xVarInput = document.createElement('input');
            xVarInput.type = 'number';
            xVarInput.min = 1;
            xVarInput.value = this.x;
            xVarInput.style.cssText = 'padding: 6px 10px; background-color: var(--color-bg-input); color: var(--color-text); border: 1px solid var(--color-border-input); border-radius: 3px; font-size: 12px; width: 80px;';
            xVarInput.addEventListener('input', (e) => {
                this.x = parseInt(e.target.value) || 1;
            });

            const xVarBrowse = document.createElement('button');
            xVarBrowse.textContent = '...';
            xVarBrowse.className = 'rr-btn-browse';
            xVarBrowse.addEventListener('click', () => this.browseVariables('x'));

            xVarRow.appendChild(xVarLabel);
            xVarRow.appendChild(xVarInput);
            xVarRow.appendChild(xVarBrowse);
            content.appendChild(xVarRow);

            const yVarRow = document.createElement('div');
            yVarRow.style.cssText = 'display: flex; align-items: center; gap: 8px;';

            const yVarLabel = document.createElement('span');
            yVarLabel.textContent = tt('Y Var:');
            yVarLabel.style.cssText = 'color: var(--color-text); font-size: 13px; min-width: 120px;';

            const yVarInput = document.createElement('input');
            yVarInput.type = 'number';
            yVarInput.min = 1;
            yVarInput.value = this.y;
            yVarInput.style.cssText = 'padding: 6px 10px; background-color: var(--color-bg-input); color: var(--color-text); border: 1px solid var(--color-border-input); border-radius: 3px; font-size: 12px; width: 80px;';
            yVarInput.addEventListener('input', (e) => {
                this.y = parseInt(e.target.value) || 1;
            });

            const yVarBrowse = document.createElement('button');
            yVarBrowse.textContent = '...';
            yVarBrowse.className = 'rr-btn-browse';
            yVarBrowse.addEventListener('click', () => this.browseVariables('y'));

            yVarRow.appendChild(yVarLabel);
            yVarRow.appendChild(yVarInput);
            yVarRow.appendChild(yVarBrowse);
            content.appendChild(yVarRow);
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
     * Build command from current data
     */
    buildCommand() {
        // By character: the game reads the character's own tile, the last number is unused.
        const place = this.designType === 2 ? [this.characterId, 0]
            // By variables: variable ids, never 0 (the game has no variable 0).
            : this.designType === 1 ? [Math.max(1, this.x || 1), Math.max(1, this.y || 1)]
            : [this.x, this.y];
        return {
            code: 285,
            indent: 0,
            parameters: [this.variableId, this.infoType, this.designType, place[0], place[1]]
        };
    }

    /**
     * Save and return command
     */
    save() {
        if (this.callback) {
            const command = this.buildCommand();
            this.callback(command);
        }
        this.close();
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
    module.exports = GetLocationInfoEditor;
}
