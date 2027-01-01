/**
 * ShowAnimationEditor - Editor for Show Animation event command (code 212)
 */
class ShowAnimationEditor {
    constructor(databaseManager, projectController) {
        this.databaseManager = databaseManager;
        this.projectController = projectController;
        this.modal = null;
        this.callback = null;
        this.characterId = -1; // -1=Player, 0=This Event, >0=Event ID
        this.animationId = 1;
        this.waitForCompletion = false;
        this.layer = null; // null: no layer of its own; else the tilemap's z
    }

    /** The layers the dropdown names, from the top of the map down: [z, option, explanation, name in the event list]. */
    static LAYERS = [
        [8, 'Over everything (layer 8)', 'Nothing on the map covers it.', 'Over everything'],
        [3.5, 'Over characters, under overhead tiles (layer 3.5)', 'Treetops, roofs and other overhead tiles cover it.', 'Over characters'],
        [2, 'On the floor, under characters (layer 2)', 'Characters stand on top of it. Good for magic circles and marks on the ground.', 'On the floor']
    ];

    /** What the picture of the layers shows, from the top down: [z, name]. */
    static STACK = [[4, 'Overhead tiles'], [3, 'Characters'], [0, 'Ground']];

    /** A stored layer: a number, or null for Automatic. */
    static layerOf(value) {
        return typeof value === 'number' && Number.isFinite(value) ? value : null;
    }

    /** A layer as the event list says it; '' for Automatic. */
    static layerName(value, tt = text => text) {
        const z = ShowAnimationEditor.layerOf(value);
        if (z === null) return '';
        const named = ShowAnimationEditor.LAYERS.find(layer => layer[0] === z);
        return named ? tt(named[3]) : tt('Layer {z}').replace('{z}', z);
    }

    /** The layer an event's note asks for, as the runtime reads it (Spriteset_Base.authoredAnimationZ), or null. */
    static noteLayer(note) {
        const text = String(note || '');
        const stated = text.match(/<\s*anim(?:ation)?\s+z\s*:\s*(-?\d+(?:\.\d+)?)\s*>/i);
        if (stated) return Number(stated[1]);
        return /<\s*anim(?:ation)?\s+over\s*>/i.test(text) ? 8 : null;
    }

    /** Whether a 3D map can lay an animation on its ground: an Effekseer one, not HDR, not played over the whole screen. */
    static liesOnGround(animation) {
        return !animation || (!animation.frames && !!animation.effectName && !/-hdr$/i.test(animation.effectName) && animation.displayType !== 2);
    }

    /**
     * Show editor for a show animation command
     * @param {object} command - The command to edit (or null for new)
     * @param {function} callback - Callback when done editing
     */
    show(command, callback) {
        this.callback = callback;

        if (command && command.code === 212) {
            const params = command.parameters;
            this.characterId = params[0] !== undefined ? params[0] : -1;
            this.animationId = params[1] || 1;
            this.waitForCompletion = params[2] || false;
            this.layer = ShowAnimationEditor.layerOf(params[3]);
        } else {
            this.characterId = -1;
            this.animationId = 1;
            this.waitForCompletion = false;
            this.layer = null;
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
        this.modal.className = 'show-animation-editor-modal';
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
        container.className = 'show-animation-container rr-modal';
        container.style.cssText = `width: min(480px, calc(100vw - 24px)); max-height: 92vh;`;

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
        const container = this.modal.querySelector('.show-animation-container');
        container.innerHTML = '';

        // Header
        const header = document.createElement('div');
        header.className = 'rr-modal-header';
        header.innerHTML = `
            <div class="rr-modal-title">${tt('Show Animation')}</div>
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
            gap: 16px;
            overflow-y: auto;
            min-height: 0;
        `;

        // Character selection
        const characterSection = document.createElement('div');
        characterSection.style.cssText = 'display: flex; flex-direction: column; gap: 8px;';

        const characterLabel = document.createElement('span');
        characterLabel.textContent = tt('Character:');
        characterLabel.style.cssText = 'color: var(--color-text); font-size: 13px; font-weight: bold;';
        characterSection.appendChild(characterLabel);

        const characterSelect = document.createElement('select');
        characterSelect.style.cssText = `
            padding: 6px 10px;
            background-color: var(--color-bg-input);
            color: var(--color-text);
            border: 1px solid var(--color-border-input);
            border-radius: 3px;
            font-size: 12px;
        `;

        // Add character options
        const playerOption = document.createElement('option');
        playerOption.value = '-1';
        playerOption.textContent = tt('Player');
        playerOption.selected = (this.characterId === -1);
        characterSelect.appendChild(playerOption);

        const thisEventOption = document.createElement('option');
        thisEventOption.value = '0';
        thisEventOption.textContent = tt('This Event');
        thisEventOption.selected = (this.characterId === 0);
        characterSelect.appendChild(thisEventOption);

        // Add events from current map
        let mapData = null;
        if (this.projectController && this.projectController.tilemapManager) {
            mapData = this.projectController.tilemapManager.currentMap;
        }

        if (mapData && mapData.events) {
            mapData.events.forEach((event, index) => {
                if (event && index > 0) {
                    const eventName = event.name || `${tt('Event')} ${String(index).padStart(3, '0')}`;
                    const option = document.createElement('option');
                    option.value = index.toString();
                    option.textContent = `${tt('Event')} ${String(index).padStart(3, '0')} - ${eventName}`;
                    option.selected = (this.characterId === index);
                    characterSelect.appendChild(option);
                }
            });
        }
        // An event the open map does not have (the command was written for another map) is kept and shown.
        if (this.characterId > 0 && !(mapData && mapData.events && mapData.events[this.characterId])) {
            const option = document.createElement('option');
            option.value = this.characterId.toString();
            option.textContent = `EV${String(this.characterId).padStart(3, '0')}`;
            option.selected = true;
            characterSelect.appendChild(option);
        }

        characterSelect.addEventListener('change', (e) => {
            this.characterId = parseInt(e.target.value);
            this.refreshLayer();
        });

        characterSection.appendChild(characterSelect);
        content.appendChild(characterSection);

        // Animation selection
        const animationSection = document.createElement('div');
        animationSection.style.cssText = 'display: flex; flex-direction: column; gap: 8px;';

        const animationLabel = document.createElement('span');
        animationLabel.textContent = tt('Animation:');
        animationLabel.style.cssText = 'color: var(--color-text); font-size: 13px; font-weight: bold;';
        animationSection.appendChild(animationLabel);

        const animationRow = document.createElement('div');
        animationRow.style.cssText = 'display: flex; gap: 8px; align-items: center;';

        const animationInput = document.createElement('input');
        const animationLimit = globalThis.RR_LIMITS?.DATABASE_ENTRIES?.animations || 5000;
        animationInput.type = 'number';
        animationInput.min = 1;
        animationInput.max = animationLimit;
        animationInput.value = this.animationId;
        animationInput.style.cssText = `
            padding: 6px 10px;
            background-color: var(--color-bg-input);
            color: var(--color-text);
            border: 1px solid var(--color-border-input);
            border-radius: 3px;
            font-size: 12px;
            width: 80px;
        `;
        animationInput.addEventListener('input', (e) => {
            this.animationId = Math.max(1, Math.min(animationLimit, parseInt(e.target.value) || 1));
            this.refreshLayer();
        });

        const browseBtn = document.createElement('button');
        browseBtn.textContent = '...';
        browseBtn.className = 'rr-btn-browse';
        browseBtn.addEventListener('click', () => {
            if (!this._animationPicker) {
                this._animationPicker = new AnimationPicker(this.databaseManager, this.projectController);
            }
            this._animationPicker.show(this.animationId, (selectedId) => {
                this.animationId = selectedId;
                animationInput.value = selectedId;
                this.refreshLayer();
            });
        });

        animationRow.appendChild(animationInput);
        animationRow.appendChild(browseBtn);
        animationSection.appendChild(animationRow);
        content.appendChild(animationSection);

        content.appendChild(this.layerSection(tt));

        // Wait for completion checkbox
        const waitSection = document.createElement('div');
        waitSection.style.cssText = 'display: flex; align-items: center; gap: 8px; padding-top: 8px; border-top: 1px solid var(--color-border);';

        const waitCheck = document.createElement('input');
        waitCheck.type = 'checkbox';
        waitCheck.id = 'wait-for-completion';
        waitCheck.checked = this.waitForCompletion;
        waitCheck.addEventListener('change', (e) => {
            this.waitForCompletion = e.target.checked;
        });

        const waitLabel = document.createElement('label');
        waitLabel.htmlFor = 'wait-for-completion';
        waitLabel.textContent = tt('Wait for Completion');
        waitLabel.style.cssText = 'color: var(--color-text); font-size: 12px; cursor: pointer;';

        waitSection.appendChild(waitCheck);
        waitSection.appendChild(waitLabel);
        content.appendChild(waitSection);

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
        const parameters = [this.characterId, this.animationId, this.waitForCompletion];
        // Automatic is the command as RPG Maker writes it.
        if (this.layer !== null) parameters.push(this.layer);
        return { code: 212, indent: 0, parameters };
    }

    /** The Layer dropdown, a number field for a layer of one's own, and a picture of where the animation lands. */
    layerSection(tt) {
        const section = document.createElement('div');
        section.className = 'rr-anim-layer';

        const label = document.createElement('label');
        label.htmlFor = 'show-animation-layer';
        label.className = 'rr-anim-layer-label';
        label.textContent = tt('Layer:');
        section.appendChild(label);

        const row = document.createElement('div');
        row.className = 'rr-anim-layer-row';
        const select = document.createElement('select');
        select.id = 'show-animation-layer';
        select.className = 'rr-anim-layer-select';
        const add = (value, text) => {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = text;
            select.appendChild(option);
        };
        add('auto', tt('Automatic'));
        for (const [z, text] of ShowAnimationEditor.LAYERS) add(String(z), tt(text));
        add('custom', tt('Another layer number'));
        const named = z => ShowAnimationEditor.LAYERS.some(layer => layer[0] === z);
        select.value = this.layer === null ? 'auto' : named(this.layer) ? String(this.layer) : 'custom';
        row.appendChild(select);

        const number = document.createElement('input');
        number.type = 'number';
        number.min = 0;
        number.max = 9;
        number.step = 0.5;
        number.className = 'rr-anim-layer-number';
        number.setAttribute('aria-label', tt('Another layer number'));
        row.appendChild(number);
        section.appendChild(row);

        const hint = document.createElement('div');
        hint.className = 'rr-anim-layer-hint';
        const stack = document.createElement('div');
        stack.className = 'rr-anim-layer-stack';
        section.appendChild(stack);
        section.appendChild(hint);
        this._layerUi = { tt, select, number, hint, stack };

        select.addEventListener('change', () => {
            if (select.value === 'auto') this.layer = null;
            else if (select.value !== 'custom') this.layer = Number(select.value);
            else if (this.layer === null) this.layer = 8;
            this.refreshLayer();
        });
        number.addEventListener('input', () => {
            const z = number.value.trim() === '' ? NaN : Number(number.value);
            if (Number.isFinite(z)) this.layer = z;
            this.refreshLayer(true);
        });
        this.refreshLayer();
        return section;
    }

    /** The event the animation plays on, where the open map or the open event window has it. */
    targetEvent() {
        if (this.characterId === 0) {
            const editor = typeof window !== 'undefined' ? window.reactor?.eventManager?.eventEditor : null;
            return editor?.isOpen?.() ? editor.currentEvent : null;
        }
        return this.characterId > 0 ? this.projectController?.tilemapManager?.currentMap?.events?.[this.characterId] || null : null;
    }

    /** The words and the picture under the dropdown, for what is chosen now. */
    refreshLayer(typing = false) {
        const ui = this._layerUi;
        if (!ui) return;
        const E = ShowAnimationEditor, { tt, select, number, hint, stack } = ui;
        const custom = select.value === 'custom';
        number.style.display = custom ? '' : 'none';
        if (custom && !typing) number.value = this.layer;

        const map = this.projectController?.tilemapManager?.currentMap;
        const mode = typeof map?.reactor3d?.mode === 'string' ? map.reactor3d.mode : '3d';
        const in3D = /<3d>/i.test(String(map?.note || '')) && mode === '3d';
        const noted = this.layer === null ? E.noteLayer(this.targetEvent()?.note) : null;
        const z = this.layer !== null ? this.layer : noted !== null ? noted : in3D ? 3.5 : 8;

        const words = [];
        if (custom) words.push(tt('0 is the ground, 3 the characters, 4 the overhead tiles and 8 over everything.'));
        else if (this.layer !== null) words.push(tt(E.LAYERS.find(layer => layer[0] === this.layer)[2]));
        else if (noted !== null) words.push(tt("The event's note tag puts it on layer {z}.").replace('{z}', noted));
        else words.push(tt('Follows the note tag of the event it plays on. Without one, it plays over everything on a flat map and just in front of its target on a 3D map.'));
        if (z > 0 && z < 3 && !E.liesOnGround(this.databaseManager?.getAnimations?.()?.[this.animationId])) {
            words.push(tt('On a 3D map, this kind of animation still shows over characters that are 3D models.'));
        }
        hint.textContent = words.join(' ');

        stack.replaceChildren();
        const rows = E.STACK.map(([level, name]) => ({ level, name: tt(name) }));
        const at = rows.findIndex(row => row.level <= z);
        rows.splice(at < 0 ? rows.length : at, 0, { level: z, name: tt('Animation'), here: true });
        for (const { level, name, here } of rows) {
            const line = document.createElement('div');
            line.className = here ? 'rr-anim-layer-line is-here' : 'rr-anim-layer-line';
            const word = document.createElement('span'), value = document.createElement('span');
            word.textContent = name;
            value.textContent = level;
            line.append(word, value);
            stack.appendChild(line);
        }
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
    module.exports = ShowAnimationEditor;
}
