/**
 * WaitCommandEditor - Editor for Wait event command (code 230)
 */
class WaitCommandEditor {
    constructor(databaseManager, projectController) {
        this.databaseManager = databaseManager;
        this.projectController = projectController;
        this.modal = null;
        this.callback = null;
        this.duration = 60; // Default 1 second (60 frames)
        this.random = false;
        this.durationMax = 60;
    }

    /**
     * Show editor for a wait command
     * @param {object} command - The command to edit (or null for new)
     * @param {function} callback - Callback when done editing
     */
    show(command, callback) {
        this.callback = callback;

        if (command && command.code === 230) {
            this.duration = command.parameters[0] ?? 60;
            this.random = command.parameters[1] != null;
            this.durationMax = command.parameters[1] ?? this.duration;
        } else {
            this.duration = 60;
            this.random = false;
            this.durationMax = 60;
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
        this.modal.className = 'wait-command-editor-modal';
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
        container.className = 'wait-command-container rr-modal';
        container.style.cssText = `width: min(400px, calc(100vw - 24px)); max-height: 92vh;`;

        this.modal.appendChild(container);

        this.modal.addEventListener('click', (e) => {
            // A click on the backdrop no longer closes the dialog: an accidental
            // click beside it must never cost in-progress work. Close deliberately.
        });

        document.body.appendChild(this.modal);
    }

    /**
     * Render modal content
     */
    renderContent() {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const container = this.modal.querySelector('.wait-command-container');
        container.innerHTML = '';

        // Header
        const header = document.createElement('div');
        header.className = 'rr-modal-header';
        header.innerHTML = `
            <div class="rr-modal-title">${tt('Wait')}</div>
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

        const label = document.createElement('div');
        label.textContent = tt('Duration (frames, 60 frames = 1 second):');
        label.style.cssText = 'font-weight: bold; font-size: 13px; color: var(--color-text);';

        const inputRow = document.createElement('div');
        inputRow.style.cssText = 'display: flex; gap: 8px; align-items: center; flex-wrap: wrap;';

        const input = document.createElement('input');
        input.type = 'number';
        input.min = 1;
        input.max = 999;
        input.value = this.duration;
        input.className = 'duration-input';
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
            this.duration = parseInt(e.target.value) || 60;
        });

        const framesLabel = document.createElement('span');
        framesLabel.style.cssText = 'color: var(--color-text-muted); font-size: 12px;';
        framesLabel.textContent = tt('frames');

        const secondsLabel = document.createElement('span');
        secondsLabel.className = 'seconds-label';
        secondsLabel.style.cssText = 'color: var(--color-text-muted); font-size: 12px; margin-left: 8px;';
        const updateSeconds = () => {
            secondsLabel.textContent = this.random
                ? `(${(this.duration / 60).toFixed(2)}–${(this.durationMax / 60).toFixed(2)}s)`
                : `(${(this.duration / 60).toFixed(2)}s)`;
        };
        updateSeconds();

        input.addEventListener('input', updateSeconds);

        inputRow.appendChild(input);
        if (this.random) {
            const dash = document.createElement('span');
            dash.textContent = '–';
            dash.style.cssText = 'color: var(--color-text-muted);';
            const maxInput = document.createElement('input');
            maxInput.type = 'number';
            maxInput.min = 1;
            maxInput.max = 999;
            maxInput.value = this.durationMax;
            maxInput.className = 'duration-max-input';
            maxInput.style.cssText = input.style.cssText;
            maxInput.addEventListener('input', (e) => {
                this.durationMax = parseInt(e.target.value) || 60;
                updateSeconds();
            });
            inputRow.appendChild(dash);
            inputRow.appendChild(maxInput);
        }
        inputRow.appendChild(framesLabel);
        inputRow.appendChild(secondsLabel);

        const randomRow = document.createElement('div');
        randomRow.style.cssText = 'display: flex; align-items: center; gap: 8px;';
        const randomBox = document.createElement('input');
        randomBox.type = 'checkbox';
        randomBox.id = 'wait-random-230';
        randomBox.checked = this.random;
        randomBox.addEventListener('change', (e) => {
            this.random = e.target.checked;
            if (this.random && this.durationMax < this.duration) this.durationMax = this.duration;
            this.renderContent();
        });
        const randomLabel = document.createElement('label');
        randomLabel.htmlFor = 'wait-random-230';
        randomLabel.textContent = tt('Random');
        randomLabel.style.cssText = 'color: var(--color-text); font-size: 13px; cursor: pointer;';
        randomRow.appendChild(randomBox);
        randomRow.appendChild(randomLabel);

        content.appendChild(label);
        content.appendChild(inputRow);
        content.appendChild(randomRow);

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
        return {
            code: 230,
            indent: 0,
            parameters: this.random ? [this.duration, this.durationMax] : [this.duration]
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
    module.exports = WaitCommandEditor;
}
