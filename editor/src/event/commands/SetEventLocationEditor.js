/**
 * SetEventLocationEditor - Editor for Set Event Location event command (code 203)
 */
class SetEventLocationEditor {
    constructor(databaseManager, projectController) {
        this.databaseManager = databaseManager;
        this.projectController = projectController;
        this.modal = null;
        this.callback = null;

        // Parameters: [characterId, type, x|variable|otherCharacterId, y|variable, direction]
        // type: 0=Direct designation, 1=Designation with variables, 2=Exchange with another event
        this.characterId = -1; // -1=Player, 0=This Event, 1+=Event ID
        this.type = 0;
        this.x = 0;
        this.y = 0;
        this.xVariable = 1;
        this.yVariable = 1;
        // Type 2 swaps with another character on THIS map; params[2] is that
        // character's id. There is no map id in this command form.
        this.exchangeCharacterId = 1;
        this.direction = 0; // 0=Retain, 2=Down, 4=Left, 6=Right, 8=Up
    }

    show(command, callback) {
        this.callback = callback;

        // Every field starts from its default: the ones this command's own kind does not use kept
        // the last edited command's values, and showed them when the kind was switched.
        this.x = 0;
        this.y = 0;
        this.xVariable = 1;
        this.yVariable = 1;
        this.exchangeCharacterId = 1;
        this.direction = 0;
        if (command && command.code === 203) {
            const params = command.parameters;
            // A diagonal is kept after the direction (`{ rrDir8 }`, which RPG Maker passes by); params[4] holds its four-way half.
            const diagonal = typeof TransferPlayerEditor !== 'undefined' ? TransferPlayerEditor.diagonalOf(params[5]) : 0;
            this.characterId = params[0] !== undefined ? params[0] : -1;
            this.type = params[1] || 0;

            if (this.type === 0) {
                // Direct designation
                this.x = params[2] || 0;
                this.y = params[3] || 0;
                this.direction = params[4] || 0;
            } else if (this.type === 1) {
                // Variable designation
                this.xVariable = params[2] || 1;
                this.yVariable = params[3] || 1;
                this.direction = params[4] || 0;
            } else if (this.type === 2) {
                // Exchange with another character on this map.
                this.exchangeCharacterId = params[2] ?? 0;
                this.direction = params[4] || 0;
            }
            if (diagonal) this.direction = diagonal;
        } else {
            this.characterId = -1;
            this.type = 0;
            this.x = 0;
            this.y = 0;
            this.xVariable = 1;
            this.yVariable = 1;
            this.exchangeCharacterId = 1;
            this.direction = 0;
        }

        if (!this.modal) {
            this.createModal();
        }

        this.renderContent();
        this.modal.style.display = 'flex';
    }

    createModal() {
        this.modal = document.createElement('div');
        this.modal.className = 'set-event-location-editor-modal';
        this.modal.style.cssText = `
            display: none;
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background-color: rgba(0, 0, 0, 0.7);
            z-index: 10005;
            justify-content: center;
            align-items: center;
        `;

        const container = document.createElement('div');
        container.className = 'set-event-location-container rr-modal';
        container.style.cssText = `width: min(500px, calc(100vw - 24px)); max-height: 92vh;`;

        this.modal.appendChild(container);

        this.modal.addEventListener('click', (e) => {
            // A click on the backdrop no longer closes the dialog: an accidental
            // click beside it must never cost in-progress work. Close deliberately.
        });

        document.body.appendChild(this.modal);
    }

    renderContent() {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const container = this.modal.querySelector('.set-event-location-container');
        container.innerHTML = '';

        // Header
        const header = document.createElement('div');
        header.className = 'rr-modal-header';
        header.innerHTML = `
            <div class="rr-modal-title">${tt('Set Event Location')}</div>
            <button class="rr-modal-close close-btn" type="button">×</button>
        `;
        container.appendChild(header);

        header.querySelector('.close-btn').addEventListener('click', () => this.close());

        // Content
        const content = document.createElement('div');
        content.style.cssText = `
            padding: 16px;
            display: flex;
            flex-direction: column;
            gap: 12px;
            overflow-y: auto;
            min-height: 0;
        `;

        // Character selector
        const charRow = document.createElement('div');
        charRow.style.cssText = 'display: flex; align-items: center; gap: 8px;';

        const charLabel = document.createElement('span');
        charLabel.textContent = tt('Character:');
        charLabel.style.cssText = 'color: var(--color-text); font-size: 13px; min-width: 100px;';

        const charSelect = document.createElement('select');
        charSelect.style.cssText = `
            padding: 6px 10px;
            background-color: var(--color-bg-input);
            color: var(--color-text);
            border: 1px solid var(--color-border-input);
            border-radius: 3px;
            font-size: 12px;
            flex: 1;
        `;
        charSelect.innerHTML = `
            <option value="-1">${window.I18n ? window.I18n.tText('Player') : 'Player'}</option>
            <option value="0">${window.I18n ? window.I18n.tText('This Event') : 'This Event'}</option>
        `;
        const room=this.projectController?.battleRoomMap;
        if(room){
            charSelect.querySelector('option[value="-1"]').remove();
            for(const event of room.events.filter(Boolean)){const option=document.createElement('option');option.value=event.id;option.textContent=tt('Event')+' '+event.id+': '+event.name;charSelect.append(option);}
        }else for (const event of this.mapEvents()) {
            const option = document.createElement('option');
            option.value = event.id;
            option.textContent = `${tt('Event')} ${String(event.id).padStart(3, '0')}${event.name ? ': ' + event.name : ''}`;
            charSelect.appendChild(option);
        }
        // An event the list does not have (of another map) is kept and shown.
        if (this.characterId > 0 && !Array.from(charSelect.options).some(option => option.value === this.characterId.toString())) {
            const option = document.createElement('option');
            option.value = this.characterId;
            option.textContent = `EV${this.characterId.toString().padStart(3, '0')}`;
            charSelect.appendChild(option);
        }
        charSelect.value = this.characterId.toString();
        charSelect.addEventListener('change', (e) => {
            this.characterId = parseInt(e.target.value);
        });

        charRow.appendChild(charLabel);
        charRow.appendChild(charSelect);
        content.appendChild(charRow);

        // Type selector
        const typeRow = document.createElement('div');
        typeRow.style.cssText = 'display: flex; flex-direction: column; gap: 8px; padding-top: 8px; border-top: 1px solid var(--color-border);';

        const typeLabel = document.createElement('div');
        typeLabel.textContent = tt('Location Type:');
        typeLabel.style.cssText = 'color: var(--color-text); font-size: 13px; font-weight: bold;';
        typeRow.appendChild(typeLabel);

        const typeButtons = document.createElement('div');
        typeButtons.style.cssText = 'display: flex; gap: 8px;';

        const types = [
            { value: 0, label: 'Direct' },
            { value: 1, label: 'Variables' },
            { value: 2, label: 'Exchange' }
        ];

        types.forEach(({ value, label }) => {
            const btn = document.createElement('button');
            btn.textContent = window.I18n ? window.I18n.tText(label) : label;
            btn.style.cssText = `
                flex: 1;
                padding: 8px;
                background-color: ${this.type === value ? 'var(--color-accent)' : 'var(--color-bg-input)'};
                color: ${this.type === value ? 'var(--color-accent-on)' : 'var(--color-text-strong)'};
                border: 1px solid ${this.type === value ? 'var(--color-accent)' : 'var(--color-border-input)'};
                border-radius: 3px;
                cursor: pointer;
                font-size: 12px;
                transition: all 0.15s;
            `;

            btn.addEventListener('click', () => {
                this.type = value;
                this.renderContent();
            });

            btn.addEventListener('mouseenter', () => {
                if (this.type !== value) {
                    btn.style.backgroundColor = 'var(--color-bg-hover)';
                }
            });

            btn.addEventListener('mouseleave', () => {
                if (this.type !== value) {
                    btn.style.backgroundColor = 'var(--color-bg-input)';
                }
            });

            typeButtons.appendChild(btn);
        });

        typeRow.appendChild(typeButtons);
        content.appendChild(typeRow);

        // Type-specific inputs
        const inputSection = document.createElement('div');
        inputSection.style.cssText = 'display: flex; flex-direction: column; gap: 8px; padding: 12px; background-color: var(--color-bg-list-item); border-radius: 3px;';

        if (this.type === 0) {
            // Direct designation
            const xRow = this.createNumberInput('X:', this.x, (value) => { this.x = value; });
            const yRow = this.createNumberInput('Y:', this.y, (value) => { this.y = value; });
            const dirRow = this.createDirectionSelector();

            inputSection.appendChild(xRow);
            inputSection.appendChild(yRow);
            inputSection.appendChild(dirRow);
        } else if (this.type === 1) {
            // Variable designation
            const xVarRow = this.createVariableInput('X Variable:', this.xVariable, (value) => { this.xVariable = value; });
            const yVarRow = this.createVariableInput('Y Variable:', this.yVariable, (value) => { this.yVariable = value; });
            const dirRow = this.createDirectionSelector();

            inputSection.appendChild(xVarRow);
            inputSection.appendChild(yVarRow);
            inputSection.appendChild(dirRow);
        } else if (this.type === 2) {
            // Exchange with event
            const mapRow = this.createNumberInput('Event ID:', this.exchangeCharacterId,
                (value) => { this.exchangeCharacterId = value; }, 0, 999);
            const eventRow = this.createDirectionSelector();

            const noteDiv = document.createElement('div');
            noteDiv.textContent = tt('Exchange positions with another event');
            noteDiv.style.cssText = 'color: var(--color-text-muted); font-size: 11px; font-style: italic;';

            inputSection.appendChild(mapRow);
            inputSection.appendChild(eventRow);
            inputSection.appendChild(noteDiv);
        }

        content.appendChild(inputSection);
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

    createNumberInput(label, value, onChange, min = 0, max = 999) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const row = document.createElement('div');
        row.style.cssText = 'display: flex; align-items: center; gap: 8px;';

        const labelSpan = document.createElement('span');
        labelSpan.textContent = tt(label);
        labelSpan.style.cssText = 'color: var(--color-text); font-size: 12px; min-width: 80px;';

        const input = document.createElement('input');
        input.type = 'number';
        input.min = min;
        input.max = max;
        input.value = value;
        input.style.cssText = `
            padding: 6px 10px;
            background-color: var(--color-bg-input);
            color: var(--color-text);
            border: 1px solid var(--color-border-input);
            border-radius: 3px;
            font-size: 12px;
            width: 100px;
        `;
        input.addEventListener('input', (e) => {
            onChange(parseInt(e.target.value) || 0);
        });

        row.appendChild(labelSpan);
        row.appendChild(input);

        return row;
    }

    createVariableInput(label, value, onChange) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const row = document.createElement('div');
        row.style.cssText = 'display: flex; align-items: center; gap: 8px;';

        const labelSpan = document.createElement('span');
        labelSpan.textContent = tt(label);
        labelSpan.style.cssText = 'color: var(--color-text); font-size: 12px; min-width: 80px;';

        const select = document.createElement('select');
        select.style.cssText = `
            padding: 6px 10px;
            background-color: var(--color-bg-input);
            color: var(--color-text);
            border: 1px solid var(--color-border-input);
            border-radius: 3px;
            font-size: 12px;
            flex: 1;
        `;

        // Every variable the project has, by name.
        const names = this.variableNames();
        for (let i = 1; i < names.length; i++) {
            const option = document.createElement('option');
            option.value = i;
            option.textContent = `#${i.toString().padStart(4, '0')}${names[i] ? ' ' + names[i] : ''}`;
            select.appendChild(option);
        }

        select.value = value;
        select.addEventListener('change', (e) => {
            onChange(parseInt(e.target.value));
        });

        row.appendChild(labelSpan);
        row.appendChild(select);

        return row;
    }

    createDirectionSelector() {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const row = document.createElement('div');
        row.style.cssText = 'display: flex; align-items: center; gap: 8px;';

        const labelSpan = document.createElement('span');
        labelSpan.textContent = tt('Direction:');
        labelSpan.style.cssText = 'color: var(--color-text); font-size: 12px; min-width: 80px;';

        const select = document.createElement('select');
        select.style.cssText = `
            padding: 6px 10px;
            background-color: var(--color-bg-input);
            color: var(--color-text);
            border: 1px solid var(--color-border-input);
            border-radius: 3px;
            font-size: 12px;
            flex: 1;
        `;
        select.innerHTML = `
            <option value="0">${window.I18n ? window.I18n.tText('Retain') : 'Retain'}</option>
            <option value="2">${window.I18n ? window.I18n.tText('Down') : 'Down'} ▼</option>
            <option value="4">${window.I18n ? window.I18n.tText('Left') : 'Left'} ◄</option>
            <option value="6">${window.I18n ? window.I18n.tText('Right') : 'Right'} ►</option>
            <option value="8">${window.I18n ? window.I18n.tText('Up') : 'Up'} ▲</option>
            <option value="1">${window.I18n ? window.I18n.tText('Lower Left') : 'Lower Left'} ◣</option>
            <option value="3">${window.I18n ? window.I18n.tText('Lower Right') : 'Lower Right'} ◢</option>
            <option value="7">${window.I18n ? window.I18n.tText('Upper Left') : 'Upper Left'} ◤</option>
            <option value="9">${window.I18n ? window.I18n.tText('Upper Right') : 'Upper Right'} ◥</option>
        `;
        select.value = this.direction.toString();
        select.addEventListener('change', (e) => {
            this.direction = parseInt(e.target.value);
        });

        row.appendChild(labelSpan);
        row.appendChild(select);

        return row;
    }

    buildCommand() {
        const params = [this.characterId, this.type];
        // A diagonal: its four-way half where RPG Maker reads the direction, the diagonal itself after it.
        const diagonal = [1, 3, 7, 9].includes(this.direction), four = diagonal ? (this.direction === 1 || this.direction === 7 ? 4 : 6) : this.direction;

        if (this.type === 0) {
            // Direct designation
            params.push(this.x, this.y, four);
        } else if (this.type === 1) {
            // Variable designation
            params.push(this.xVariable, this.yVariable, four);
        } else if (this.type === 2) {
            // The engine reads params[2] as the other character and params[4]
            // as the direction; params[3] is unused but must be present so the
            // direction lands in the slot the engine looks at.
            params.push(this.exchangeCharacterId, 0, four);
        }
        if (diagonal) params.push({ rrDir8: this.direction });

        return {
            code: 203,
            indent: 0,
            parameters: params
        };
    }

    save() {
        if (this.callback) {
            const command = this.buildCommand();
            this.callback(command);
        }
        this.close();
    }

    close() {
        if (this.modal) {
            this.modal.style.display = 'none';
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

    /** The project's variable names, index 0 unused; 100 unnamed when there is no System data. */
    variableNames() {
        const system = this.databaseManager && this.databaseManager.data && this.databaseManager.data.system;
        const names = system && Array.isArray(system.variables) && system.variables.length > 1 ? system.variables : null;
        return names ? names.map(name => (typeof name === 'string' ? name.trim() : '')) : Array.from({ length: 101 }, () => '');
    }
}

// Export
if (typeof module !== 'undefined' && module.exports) {
    module.exports = SetEventLocationEditor;
}
