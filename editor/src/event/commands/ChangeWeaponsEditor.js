/**
 * ChangeWeaponsEditor - Editor for Change Weapons event command (code 127)
 */
class ChangeWeaponsEditor {
    constructor(databaseManager, projectController) {
        this.databaseManager = databaseManager;
        this.projectController = projectController;
        this.modal = null;
        this.callback = null;

        // Parameters: [weaponId, operation, operandType, operand, includeEquipment]
        // operation: 0=Increase, 1=Decrease
        // operandType: 0=Constant, 1=Variable
        // includeEquipment: true/false (whether to include equipped weapons when decreasing)
        this.weaponId = 1;
        this.operation = 0; // 0=Increase, 1=Decrease
        this.operandType = 0; // 0=Constant, 1=Variable
        this.operand = 1;
        this.includeEquipment = true;
    }

    show(command, callback) {
        this.callback = callback;

        if (command && command.code === 127) {
            const params = command.parameters;
            this.weaponId = params[0] || 1;
            this.operation = params[1] || 0;
            this.operandType = params[2] || 0;
            this.operand = params[3] ?? 1;
            // Random (operand type 2): params[5] is the top of the range.
            this.operandMax = params[5] ?? this.operand;
            this.includeEquipment = !!params[4];
        } else {
            this.weaponId = 1;
            this.operation = 0;
            this.operandType = 0;
            this.operand = 1;
            this.operandMax = 1;
            this.includeEquipment = true;
        }

        if (!this.modal) {
            this.createModal();
        }

        this.renderContent();
        this.modal.style.display = 'flex';
    }

    createModal() {
        this.modal = document.createElement('div');
        this.modal.className = 'change-weapons-editor-modal';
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
        container.className = 'change-weapons-container rr-modal';
        container.style.cssText = `width: min(450px, calc(100vw - 24px)); max-height: 92vh;`;

        this.modal.appendChild(container);

        this.modal.addEventListener('click', (e) => {
            // A click on the backdrop no longer closes the dialog: an accidental
            // click beside it must never cost in-progress work. Close deliberately.
        });

        document.body.appendChild(this.modal);
    }

    renderContent() {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const container = this.modal.querySelector('.change-weapons-container');
        container.innerHTML = '';

        // Header
        const header = document.createElement('div');
        header.className = 'rr-modal-header';
        header.innerHTML = `
            <div class="rr-modal-title">${tt('Change Weapons')}</div>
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

        // Weapon selector
        const weaponRow = document.createElement('div');
        weaponRow.style.cssText = 'display: flex; align-items: center; gap: 8px;';

        const weaponLabel = document.createElement('span');
        weaponLabel.textContent = tt('Weapon:');
        weaponLabel.style.cssText = 'color: var(--color-text); font-size: 13px; min-width: 80px;';

        const weaponSelect = document.createElement('select');
        weaponSelect.dataset.rrSearch = 'always';
        weaponSelect.style.cssText = `
            padding: 6px 10px;
            background-color: var(--color-bg-input);
            color: var(--color-text);
            border: 1px solid var(--color-border-input);
            border-radius: 3px;
            font-size: 12px;
            flex: 1;
        `;

        // Get weapons from database
        const weapons = this.getWeapons();
        weapons.forEach(weapon => {
            if (weapon) {
                const option = document.createElement('option');
                option.value = weapon.id;
                option.textContent = `#${weapon.id.toString().padStart(4, '0')}: ${weapon.name}`;
                weaponSelect.appendChild(option);
            }
        });

        weaponSelect.value = this.weaponId;
        weaponSelect.addEventListener('change', (e) => {
            this.weaponId = parseInt(e.target.value);
        });

        weaponRow.appendChild(weaponLabel);
        weaponRow.appendChild(weaponSelect);
        content.appendChild(weaponRow);

        // Operation selector
        const operationSection = document.createElement('div');
        operationSection.style.cssText = 'display: flex; flex-direction: column; gap: 8px; padding-top: 8px; border-top: 1px solid var(--color-border);';

        const operationLabel = document.createElement('div');
        operationLabel.textContent = tt('Operation:');
        operationLabel.style.cssText = 'color: var(--color-text); font-size: 13px; font-weight: bold;';
        operationSection.appendChild(operationLabel);

        const operationButtons = document.createElement('div');
        operationButtons.style.cssText = 'display: flex; gap: 8px;';

        const operations = [
            { value: 0, label: 'Increase' },
            { value: 1, label: 'Decrease' }
        ];

        operations.forEach(({ value, label }) => {
            const btn = document.createElement('button');
            btn.textContent = tt(label);
            btn.style.cssText = `
                flex: 1;
                padding: 8px;
                background-color: ${this.operation === value ? 'var(--color-accent)' : 'var(--color-bg-input)'};
                color: ${this.operation === value ? 'var(--color-accent-on)' : 'var(--color-text-strong)'};
                border: 1px solid ${this.operation === value ? 'var(--color-accent)' : 'var(--color-border-input)'};
                border-radius: 3px;
                cursor: pointer;
                font-size: 12px;
                transition: all 0.15s;
            `;

            btn.addEventListener('click', () => {
                this.operation = value;
                this.renderContent();
            });

            btn.addEventListener('mouseenter', () => {
                if (this.operation !== value) {
                    btn.style.backgroundColor = 'var(--color-bg-hover)';
                }
            });

            btn.addEventListener('mouseleave', () => {
                if (this.operation !== value) {
                    btn.style.backgroundColor = 'var(--color-bg-input)';
                }
            });

            operationButtons.appendChild(btn);
        });

        operationSection.appendChild(operationButtons);
        content.appendChild(operationSection);

        // Operand type selector
        const operandTypeSection = document.createElement('div');
        operandTypeSection.style.cssText = 'display: flex; flex-direction: column; gap: 8px; padding-top: 8px; border-top: 1px solid var(--color-border);';

        const operandTypeLabel = document.createElement('div');
        operandTypeLabel.textContent = tt('Amount Type:');
        operandTypeLabel.style.cssText = 'color: var(--color-text); font-size: 13px; font-weight: bold;';
        operandTypeSection.appendChild(operandTypeLabel);

        const operandTypeButtons = document.createElement('div');
        operandTypeButtons.style.cssText = 'display: flex; gap: 8px;';

        const operandTypes = [
            { value: 0, label: 'Constant' },
            { value: 1, label: 'Variable' },
            { value: 2, label: 'Random' }
        ];

        operandTypes.forEach(({ value, label }) => {
            const btn = document.createElement('button');
            btn.textContent = tt(label);
            btn.style.cssText = `
                flex: 1;
                padding: 8px;
                background-color: ${this.operandType === value ? 'var(--color-accent)' : 'var(--color-bg-input)'};
                color: ${this.operandType === value ? 'var(--color-accent-on)' : 'var(--color-text-strong)'};
                border: 1px solid ${this.operandType === value ? 'var(--color-accent)' : 'var(--color-border-input)'};
                border-radius: 3px;
                cursor: pointer;
                font-size: 12px;
                transition: all 0.15s;
            `;

            btn.addEventListener('click', () => {
                this.operandType = value;
                this.renderContent();
            });

            btn.addEventListener('mouseenter', () => {
                if (this.operandType !== value) {
                    btn.style.backgroundColor = 'var(--color-bg-hover)';
                }
            });

            btn.addEventListener('mouseleave', () => {
                if (this.operandType !== value) {
                    btn.style.backgroundColor = 'var(--color-bg-input)';
                }
            });

            operandTypeButtons.appendChild(btn);
        });

        operandTypeSection.appendChild(operandTypeButtons);
        content.appendChild(operandTypeSection);

        // Operand input
        const operandSection = document.createElement('div');
        operandSection.style.cssText = 'padding: 12px; background-color: var(--color-bg-list-item); border-radius: 3px;';

        if (this.operandType === 0) {
            // Constant
            const operandRow = document.createElement('div');
            operandRow.style.cssText = 'display: flex; align-items: center; gap: 8px;';

            const operandLabel = document.createElement('span');
            operandLabel.textContent = tt('Amount:');
            operandLabel.style.cssText = 'color: var(--color-text); font-size: 12px; min-width: 80px;';

            const operandInput = document.createElement('input');
            operandInput.type = 'number';
            operandInput.min = 1;
            operandInput.max = 9999;
            operandInput.value = this.operand;
            operandInput.style.cssText = `
                padding: 6px 10px;
                background-color: var(--color-bg-input);
                color: var(--color-text);
                border: 1px solid var(--color-border-input);
                border-radius: 3px;
                font-size: 12px;
                width: 100px;
            `;
            operandInput.addEventListener('input', (e) => {
                this.operand = parseInt(e.target.value) || 1;
            });

            operandRow.appendChild(operandLabel);
            operandRow.appendChild(operandInput);
            operandSection.appendChild(operandRow);
        } else if (this.operandType === 2) {
            // Random: a whole number between the two ends, rolled when the command runs.
            const operandRow = document.createElement('div');
            operandRow.className = 'rr-random-range';
            operandRow.style.cssText = 'display: flex; align-items: center; gap: 8px;';
            const operandLabel = document.createElement('span');
            operandLabel.textContent = tt('Amount:');
            operandLabel.style.cssText = 'color: var(--color-text); font-size: 12px; min-width: 80px;';
            operandRow.appendChild(operandLabel);
            const field = (value, onInput) => {
                const input = document.createElement('input');
                input.type = 'number'; input.min = 1; input.max = 9999; input.value = value;
                input.style.cssText = 'padding:6px 10px; background-color:var(--color-bg-input); color:var(--color-text); border:1px solid var(--color-border-input); border-radius:3px; font-size:12px; width:80px;';
                input.addEventListener('input', onInput);
                return input;
            };
            operandRow.appendChild(field(this.operand, e => { this.operand = parseInt(e.target.value) || 1; }));
            const dash = document.createElement('span');
            dash.textContent = '–';
            dash.style.cssText = 'color: var(--color-text-muted);';
            operandRow.appendChild(dash);
            operandRow.appendChild(field(this.operandMax, e => { this.operandMax = parseInt(e.target.value) || 1; }));
            operandSection.appendChild(operandRow);
        } else {
            // Variable
            const operandRow = document.createElement('div');
            operandRow.style.cssText = 'display: flex; align-items: center; gap: 8px;';

            const operandLabel = document.createElement('span');
            operandLabel.textContent = tt('Variable:');
            operandLabel.style.cssText = 'color: var(--color-text); font-size: 12px; min-width: 80px;';

            const operandSelect = document.createElement('select');
            operandSelect.style.cssText = `
                padding: 6px 10px;
                background-color: var(--color-bg-input);
                color: var(--color-text);
                border: 1px solid var(--color-border-input);
                border-radius: 3px;
                font-size: 12px;
                flex: 1;
            `;

            // Every variable the project has, by name (100 unnamed without System data).
            const system = this.databaseManager && this.databaseManager.data && this.databaseManager.data.system;
            const names = system && Array.isArray(system.variables) && system.variables.length > 1 ? system.variables : new Array(101).fill('');
            for (let i = 1; i < names.length; i++) {
                const option = document.createElement('option');
                option.value = i;
                const label = typeof names[i] === 'string' ? names[i].trim() : '';
                option.textContent = `#${i.toString().padStart(4, '0')}${label ? ' ' + label : ''}`;
                operandSelect.appendChild(option);
            }

            operandSelect.value = this.operand;
            operandSelect.addEventListener('change', (e) => {
                this.operand = parseInt(e.target.value);
            });

            operandRow.appendChild(operandLabel);
            operandRow.appendChild(operandSelect);
            operandSection.appendChild(operandRow);
        }

        content.appendChild(operandSection);

        // Include equipment checkbox (only for Decrease operation)
        if (this.operation === 1) {
            const equipSection = document.createElement('div');
            equipSection.style.cssText = 'padding: 12px; background-color: var(--color-bg-list-item); border-radius: 3px; margin-top: 4px;';

            const equipRow = document.createElement('div');
            equipRow.style.cssText = 'display: flex; align-items: center; gap: 8px;';

            const equipCheckbox = document.createElement('input');
            equipCheckbox.type = 'checkbox';
            equipCheckbox.id = 'include-equipment';
            equipCheckbox.checked = this.includeEquipment;
            equipCheckbox.addEventListener('change', (e) => {
                this.includeEquipment = e.target.checked;
            });

            const equipLabel = document.createElement('label');
            equipLabel.htmlFor = 'include-equipment';
            equipLabel.textContent = tt('Include equipped weapons');
            equipLabel.style.cssText = 'color: var(--color-text); font-size: 12px; cursor: pointer;';

            equipRow.appendChild(equipCheckbox);
            equipRow.appendChild(equipLabel);
            equipSection.appendChild(equipRow);

            content.appendChild(equipSection);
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

    getWeapons() {
        // Get weapons from database manager
        if (this.databaseManager && this.databaseManager.data && this.databaseManager.data.weapons) {
            return this.databaseManager.data.weapons;
        }

        // Fallback: create dummy weapons list
        const weapons = [null]; // Index 0 is null
        for (let i = 1; i <= 100; i++) {
            weapons.push({
                id: i,
                name: `Weapon ${i.toString().padStart(3, '0')}`
            });
        }
        return weapons;
    }

    buildCommand() {
        return {
            code: 127,
            indent: 0,
            // Random (operand type 2) adds the top of the range; any other
            // amount keeps RPG Maker MZ's own parameter list.
            parameters: this.operandType === 2
                ? [this.weaponId, this.operation, this.operandType, this.operand, this.includeEquipment, this.operandMax]
                : [this.weaponId, this.operation, this.operandType, this.operand, this.includeEquipment]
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
}

// Export
if (typeof module !== 'undefined' && module.exports) {
    module.exports = ChangeWeaponsEditor;
}
