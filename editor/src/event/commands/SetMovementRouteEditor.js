/**
 * SetMovementRouteEditor - Two-panel editor for Set Movement Route (code 205)
 *
 * Left panel:  character dropdown, command list, action buttons, options
 * Right panel: 3-column grid of all 45 movement commands
 *
 * Supports multi-select (Ctrl+click, Shift+click), reorder (Up/Down),
 * and clipboard (Ctrl+X/C/V).
 */
class SetMovementRouteEditor {
    constructor(databaseManager, projectController) {
        this.databaseManager = databaseManager;
        this.projectController = projectController;
        this.modal = null;
        this.callback = null;
        this.characterId = -1; // -1 = Player, 0 = This Event, >0 = Event ID
        this.moveRoute = {
            repeat: true,
            skippable: false,
            wait: false,
            list: [{ code: 0 }]
        };
        /*
         * Editing a page's own movement rather than a Set Movement Route
         * command.
         *
         * The same route, and the same forty-five commands to build it from —
         * an autonomous custom route *is* a move route, which is why RPG Maker
         * opens the same dialog for both. Two differences, and both are things
         * the page has already answered: it is always this event, so there is
         * nobody to choose; and nothing is waiting for it to finish, so there
         * is nothing to wait for.
         */
        this.autonomous = false;
        this.selectedIndices = new Set();
        this.lastClickedIndex = -1;
        this.clipboard = [];
        this.commandListEl = null;
        this.inlineDialog = null;
    }

    _t(text) {
        return window.I18n ? window.I18n.tText(text) : text;
    }

    // ----------------------------------------------------------------
    //  Lifecycle
    // ----------------------------------------------------------------

    /**
     * Edit a page's autonomous custom route.
     *
     * Hands back the route itself rather than a command, because that is what
     * the page stores — `page.moveRoute`, beside its speed and frequency.
     */
    showRoute(moveRoute, callback) {
        this.autonomous = true;
        this.callback = callback;
        this.characterId = 0;
        this.moveRoute = moveRoute
            ? JSON.parse(JSON.stringify(moveRoute))
            : { repeat: true, skippable: false, wait: false, list: [{ code: 0 }] };
        this._openWithRoute();
    }

    /** The tail every entry point shares: fix the list, then put it on screen. */
    _openWithRoute() {
        if (!this.moveRoute.list || this.moveRoute.list.length === 0) {
            this.moveRoute.list = [{ code: 0 }];
        }
        const last = this.moveRoute.list[this.moveRoute.list.length - 1];
        if (!last || last.code !== 0) {
            this.moveRoute.list.push({ code: 0 });
        }
        this.selectedIndices = new Set();
        this.lastClickedIndex = -1;
        if (!this.modal) {
            this.createModal();
        }
        this.renderContent();
        this.modal.style.display = 'flex';
    }

    static newCommandRoute() {
        return { repeat: false, skippable: false, wait: true, list: [{ code: 0 }] };
    }

    show(command, callback) {
        this.autonomous = false;
        this.callback = callback;

        if (command && command.code === 205) {
            const params = command.parameters;
            this.characterId = (params[0] != null) ? params[0] : -1;
            this.moveRoute = params[1]
                ? JSON.parse(JSON.stringify(params[1]))
                : SetMovementRouteEditor.newCommandRoute();
        } else {
            // A new command runs its route once and the event waits for it;
            // only a page's autonomous route repeats.
            this.characterId = -1;
            this.moveRoute = SetMovementRouteEditor.newCommandRoute();
        }

        this._openWithRoute();
    }

    createModal() {
        this.modal = document.createElement('div');
        this.modal.className = 'set-movement-route-editor-modal';
        this.modal.style.cssText = `
            display: none;
            position: fixed;
            top: 0; left: 0; width: 100%; height: 100%;
            background-color: rgba(0, 0, 0, 0.7);
            z-index: 10005;
            justify-content: center;
            align-items: center;
        `;

        const container = document.createElement('div');
        container.className = 'set-movement-route-container rr-modal';
        container.style.cssText = `width: min(950px, calc(100vw - 24px)); max-height: 90vh;`;

        this.modal.appendChild(container);

        // Close on backdrop click
        this.modal.addEventListener('click', (e) => {
            // A click on the backdrop no longer closes the dialog: an accidental
            // click beside it must never cost in-progress work. Close deliberately.
        });

        // Keyboard shortcuts (bubble from children)
        this.modal.addEventListener('keydown', (e) => {
            const tag = (e.target.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

            const ctrl = e.ctrlKey || e.metaKey;

            if (e.key === 'Delete' && this.selectedIndices.size > 0) {
                this.deleteSelected();
                e.preventDefault();
            } else if (ctrl && e.key === 'a') {
                this.selectAll();
                e.preventDefault();
            } else if (ctrl && e.key === 'x') {
                this.cutSelected();
                e.preventDefault();
            } else if (ctrl && e.key === 'c') {
                this.copySelected();
                e.preventDefault();
            } else if (ctrl && e.key === 'v') {
                this.pasteClipboard();
                e.preventDefault();
            }
        });

        document.body.appendChild(this.modal);
    }

    // ----------------------------------------------------------------
    //  Content rendering
    // ----------------------------------------------------------------

    renderContent() {
        const container = this.modal.querySelector('.set-movement-route-container');
        container.innerHTML = '';

        // ---- Header ----
        const header = document.createElement('div');
        header.className = 'rr-modal-header';
        header.innerHTML = `
            <div class="rr-modal-title">${this._t('Set Movement Route')}</div>
            <button class="rr-modal-close close-btn" type="button">&#215;</button>
        `;
        header.querySelector('.close-btn').addEventListener('click', () => this.close());
        container.appendChild(header);

        // ---- Body (two panels) ----
        const body = document.createElement('div');
        body.style.cssText = `
            display: flex;
            flex: 1;
            overflow: hidden;
            min-height: 0;
        `;
        this.renderLeftPanel(body);
        this.renderRightPanel(body);
        container.appendChild(body);

        // ---- Footer ----
        const footer = document.createElement('div');
        footer.className = 'rr-modal-footer';

        const cancelBtn = document.createElement('button');
        cancelBtn.textContent = window.I18n ? window.I18n.tText('Cancel') : 'Cancel';
        cancelBtn.className = 'rr-btn-secondary';
        cancelBtn.addEventListener('click', () => this.close());

        const okBtn = document.createElement('button');
        okBtn.textContent = window.I18n ? window.I18n.tText('OK') : 'OK';
        okBtn.className = 'rr-button-primary';
        okBtn.addEventListener('click', () => this.save());

        footer.appendChild(cancelBtn);
        footer.appendChild(okBtn);
        container.appendChild(footer);
    }

    // ----------------------------------------------------------------
    //  Left panel
    // ----------------------------------------------------------------

    renderLeftPanel(parent) {
        const panel = document.createElement('div');
        panel.className = 'rr-accent-scrollbar';
        panel.style.cssText = `
            width: 320px;
            display: flex;
            flex-direction: column;
            padding: 12px;
            gap: 10px;
            border-right: 1px solid var(--color-border);
            overflow-y: auto;
        `;

        if (!this.autonomous) this.renderCharacterDropdown(panel);
        this.renderCommandListSection(panel);
        this.renderActionButtons(panel);
        this.renderOptions(panel);

        parent.appendChild(panel);
    }

    renderCharacterDropdown(parent) {
        const row = document.createElement('div');
        row.style.cssText = 'display: flex; align-items: center; gap: 8px;';

        const label = document.createElement('span');
        label.textContent = this._t('Character:');
        label.style.cssText = 'color: var(--color-text); font-size: 13px; min-width: 72px;';

        const select = document.createElement('select');
        select.style.cssText = `
            flex: 1;
            padding: 5px 8px;
            background-color: var(--color-bg-input);
            color: var(--color-text);
            border: 1px solid var(--color-border-input);
            border-radius: 3px;
            font-size: 12px;
        `;

        select.appendChild(this._option('-1', 'Player', this.characterId === -1, true));
        select.appendChild(this._option('0', 'This Event', this.characterId === 0, true));

        // The party's followers, as many as the game's party has; one the command names beyond that is kept and marked.
        const followers = this._followerTargets();
        followers.forEach(target => {
            select.appendChild(this._option(String(target.value), target.label, this.characterId === target.value, false));
        });

        const events = this._getEventOptions();
        events.forEach(ev => {
            select.appendChild(this._option(
                String(ev.id),
                `${String(ev.id).padStart(3, '0')}: ${ev.name}`,
                this.characterId === ev.id,
                false
            ));
        });
        // An event the open map does not have (the command was written for another map) is kept and shown.
        if (this.characterId > 0 && !events.some(ev => ev.id === this.characterId)) {
            select.appendChild(this._option(String(this.characterId), `EV${String(this.characterId).padStart(3, '0')}`, true, false));
        }

        // What a route does to a follower, in one line, while one is chosen.
        const followerHint = document.createElement('div');
        followerHint.className = 'movement-route-follower-hint';
        followerHint.style.cssText = 'color: var(--color-text-muted); font-size: 11px; margin: -4px 0 0 80px;';
        followerHint.textContent = this._t('A follower leaves the line for the route and stays where it ends until told to follow.');
        const showHint = () => {
            followerHint.style.display = followers.some(target => target.value === this.characterId) ? '' : 'none';
            // The closed list cuts a long target short: its whole text is the tooltip.
            const chosen = select.options[select.selectedIndex];
            select.title = chosen ? chosen.textContent : '';
        };
        showHint();

        select.addEventListener('change', (e) => {
            this.characterId = parseInt(e.target.value);
            showHint();
        });

        row.appendChild(label);
        row.appendChild(select);
        parent.appendChild(row);
        parent.appendChild(followerHint);
    }

    /** The followers a route can be given to, as `{ value, label }`: Follower 1 to the last the game's party has. */
    _followerTargets() {
        if (typeof FollowerCommandEditor === 'undefined') return [];
        let system = null, plugins = [];
        try {
            system = this.databaseManager.getSystem();
            plugins = this.databaseManager.getPluginManifest ? this.databaseManager.getPluginManifest() : [];
        } catch (e) { /* no project open */ }
        return FollowerCommandEditor.routeTargets(FollowerCommandEditor.followerCount(system, plugins), this.characterId);
    }

    renderCommandListSection(parent) {
        const title = document.createElement('div');
        title.textContent = this._t('Movement Commands:');
        title.style.cssText = 'color: var(--color-text); font-size: 13px; font-weight: bold;';
        parent.appendChild(title);

        this.commandListEl = document.createElement('div');
        this.commandListEl.className = 'rr-accent-scrollbar';
        this.commandListEl.style.cssText = `
            background-color: var(--color-bg-list-item);
            border: 1px solid var(--color-border);
            border-radius: 3px;
            min-height: 200px;
            max-height: 320px;
            overflow-y: auto;
            flex: 1;
        `;
        this.commandListEl.setAttribute('tabindex', '0');
        this.refreshCommandList();
        parent.appendChild(this.commandListEl);
    }

    refreshCommandList() {
        if (!this.commandListEl) return;
        this.commandListEl.innerHTML = '';

        const commandCount = this.moveRoute.list.length - 1; // exclude end marker

        if (commandCount === 0) {
            const empty = document.createElement('div');
            empty.style.cssText = 'color: var(--color-text-dim); text-align: center; padding: 20px; font-size: 12px;';
            empty.textContent = this._t('No commands added yet');
            this.commandListEl.appendChild(empty);
            return;
        }

        for (let i = 0; i < commandCount; i++) {
            const cmd = this.moveRoute.list[i];
            const selected = this.selectedIndices.has(i);

            const item = document.createElement('div');
            item.style.cssText = `
                padding: 4px 8px;
                color: ${selected ? 'var(--color-text-strong)' : 'var(--color-text)'};
                background-color: ${selected ? 'var(--color-bg-selected)' : 'transparent'};
                font-size: 12px;
                cursor: pointer;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
                font-family: monospace;
                user-select: none;
            `;
            item.textContent = this.getCommandText(cmd);

            const idx = i;
            item.addEventListener('click', (e) => {
                this._handleListClick(idx, e);
            });
            item.addEventListener('dblclick', () => {
                this.editCommand(idx);
            });

            item.addEventListener('mouseenter', () => {
                if (!this.selectedIndices.has(idx)) item.style.backgroundColor = 'var(--color-bg-list-item)';
            });
            item.addEventListener('mouseleave', () => {
                if (!this.selectedIndices.has(idx)) item.style.backgroundColor = 'transparent';
            });

            this.commandListEl.appendChild(item);
        }
    }

    _handleListClick(idx, e) {
        const ctrl = e.ctrlKey || e.metaKey;
        const shift = e.shiftKey;

        if (shift && this.lastClickedIndex >= 0) {
            // Range select
            const from = Math.min(this.lastClickedIndex, idx);
            const to = Math.max(this.lastClickedIndex, idx);
            if (!ctrl) this.selectedIndices.clear();
            for (let i = from; i <= to; i++) {
                this.selectedIndices.add(i);
            }
        } else if (ctrl) {
            // Toggle individual
            if (this.selectedIndices.has(idx)) {
                this.selectedIndices.delete(idx);
            } else {
                this.selectedIndices.add(idx);
            }
            this.lastClickedIndex = idx;
        } else {
            // Single select
            this.selectedIndices.clear();
            this.selectedIndices.add(idx);
            this.lastClickedIndex = idx;
        }

        this.refreshCommandList();
        // Keep focus on the list for keyboard shortcuts
        this.commandListEl.focus();
    }

    renderActionButtons(parent) {
        // Row 1: Delete, Up, Down
        const row1 = document.createElement('div');
        row1.style.cssText = 'display: flex; gap: 6px;';

        const deleteBtn = this._btn('Delete', 'var(--color-bg-panel)', 'var(--color-text)', '1px solid var(--color-border-input)');
        deleteBtn.style.flex = '1';
        deleteBtn.addEventListener('click', () => this.deleteSelected());

        const upBtn = this._btn('Up', 'var(--color-bg-panel)', 'var(--color-text)', '1px solid var(--color-border-input)');
        upBtn.style.flex = '1';
        upBtn.addEventListener('click', () => this.moveSelectedUp());

        const downBtn = this._btn('Down', 'var(--color-bg-panel)', 'var(--color-text)', '1px solid var(--color-border-input)');
        downBtn.style.flex = '1';
        downBtn.addEventListener('click', () => this.moveSelectedDown());

        row1.appendChild(deleteBtn);
        row1.appendChild(upBtn);
        row1.appendChild(downBtn);
        parent.appendChild(row1);

        // Row 2: Cut, Copy, Paste
        const row2 = document.createElement('div');
        row2.style.cssText = 'display: flex; gap: 6px;';

        const cutBtn = this._btn('Cut', 'var(--color-bg-panel)', 'var(--color-text)', '1px solid var(--color-border-input)');
        cutBtn.style.flex = '1';
        cutBtn.addEventListener('click', () => this.cutSelected());

        const copyBtn = this._btn('Copy', 'var(--color-bg-panel)', 'var(--color-text)', '1px solid var(--color-border-input)');
        copyBtn.style.flex = '1';
        copyBtn.addEventListener('click', () => this.copySelected());

        const pasteBtn = this._btn('Paste', 'var(--color-bg-panel)', 'var(--color-text)', '1px solid var(--color-border-input)');
        pasteBtn.style.flex = '1';
        pasteBtn.addEventListener('click', () => this.pasteClipboard());

        row2.appendChild(cutBtn);
        row2.appendChild(copyBtn);
        row2.appendChild(pasteBtn);
        parent.appendChild(row2);
    }

    renderOptions(parent) {
        const section = document.createElement('div');
        section.style.cssText = `
            display: flex; flex-direction: column; gap: 4px;
            padding: 8px; background-color: var(--color-bg-list-item); border-radius: 3px;
        `;

        const title = document.createElement('div');
        title.textContent = this._t('Options:');
        title.style.cssText = 'color: var(--color-text); font-size: 12px; font-weight: bold; margin-bottom: 2px;';
        section.appendChild(title);

        section.appendChild(this._checkbox('Repeat Movements', this.moveRoute.repeat,
            (v) => this.moveRoute.repeat = v));
        section.appendChild(this._checkbox('Skip If Cannot Move', this.moveRoute.skippable,
            (v) => this.moveRoute.skippable = v));
        if (!this.autonomous) {
            section.appendChild(this._checkbox('Wait for Completion', this.moveRoute.wait,
                (v) => this.moveRoute.wait = v));
        }
        if (!this.autonomous && (this._legacyTiming() || this.moveRoute.rrFrequency > 0)) section.appendChild(this._frequencyRow());

        parent.appendChild(section);
    }

    /** Whether the project moves as RPG Maker 2000/2003 does (System › rrLegacyMotion), where a route keeps its own frequency. */
    _legacyTiming() {
        try { return !!(this.databaseManager && this.databaseManager.getSystem().rrLegacyMotion); } catch (e) { return false; }
    }

    /**
     * Set Move Route's frequency, as RPG Maker 2000/2003 had it (route.rrFrequency, 1-8): the pause after each step
     * and turn on this route (8 none). Not set runs every command in turn, as MZ does.
     */
    _frequencyRow() {
        const row = document.createElement('label');
        row.style.cssText = 'display: flex; align-items: center; gap: 6px; color: var(--color-text); font-size: 12px; margin-top: 2px;';
        row.title = this._t('How long the character pauses after each step and turn on this route (RPG Maker 2000/2003 timing)');
        row.appendChild(document.createTextNode(this._t('Frequency:')));
        const select = document.createElement('select');
        select.className = 'movement-route-frequency';
        select.style.cssText = 'flex: 1; padding: 3px 6px; background-color: var(--color-bg-input); color: var(--color-text); border: 1px solid var(--color-border-input); border-radius: 3px; font-size: 12px;';
        const current = this.moveRoute.rrFrequency > 0 ? Math.max(1, Math.min(8, Math.round(this.moveRoute.rrFrequency))) : 0;
        select.appendChild(this._option('0', 'Not set', current === 0, true));
        for (let f = 8; f >= 1; f--) {
            const name = f === 8 ? `8: ${this._t('Highest')}` : f === 1 ? `1: ${this._t('Lowest')}` : String(f);
            select.appendChild(this._option(String(f), name, current === f, false));
        }
        select.addEventListener('change', () => {
            const f = Number(select.value);
            if (f > 0) this.moveRoute.rrFrequency = f; else delete this.moveRoute.rrFrequency;
        });
        row.appendChild(select);
        return row;
    }

    // ----------------------------------------------------------------
    //  Right panel — 3-column button grid
    // ----------------------------------------------------------------

    renderRightPanel(parent) {
        const panel = document.createElement('div');
        // The app's accent scrollbar, as the Database's lists wear it.
        panel.className = 'rr-accent-scrollbar movement-route-commands';
        panel.style.cssText = `
            flex: 1;
            display: flex;
            flex-direction: column;
            padding: 12px;
            overflow-y: auto;
        `;

        const title = document.createElement('div');
        title.textContent = this._t('Movement Commands');
        title.style.cssText = 'color: var(--color-text); font-size: 13px; font-weight: bold; margin-bottom: 8px;';
        panel.appendChild(title);

        const grid = document.createElement('div');
        grid.style.cssText = 'display: flex; gap: 6px; flex: 1;';

        const defs = this._buttonDefs();
        grid.appendChild(this._renderColumn(defs.column1));
        grid.appendChild(this._renderColumn(defs.column2));
        grid.appendChild(this._renderColumn(defs.column3));

        panel.appendChild(grid);
        parent.appendChild(panel);
    }

    _renderColumn(buttons) {
        const col = document.createElement('div');
        col.style.cssText = 'flex: 1; display: flex; flex-direction: column; gap: 3px;';

        buttons.forEach(btn => {
            if (btn.kind === 'turn') { col.appendChild(this._turnSelect(btn)); return; }
            const el = document.createElement('button');
            el.textContent = this._t(btn.label);
            el.style.cssText = `
                padding: 5px 4px;
                background-color: var(--color-bg-input);
                color: var(--color-text);
                border: 1px solid var(--color-border);
                border-radius: 3px;
                cursor: pointer;
                font-size: 11px;
                text-align: center;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
                transition: background-color 0.1s;
            `;
            el.addEventListener('mouseenter', () => el.style.backgroundColor = 'var(--color-border)');
            el.addEventListener('mouseleave', () => el.style.backgroundColor = 'var(--color-bg-input)');
            el.addEventListener('click', () => this._handleGridClick(btn.code, btn));
            col.appendChild(el);
        });

        return col;
    }

    /** Turn: a list of the eight directions; choosing one adds the step and the list reads "Turn to:" again. */
    _turnSelect(btn) {
        const select = document.createElement('select');
        select.className = 'route-turn-select';
        select.title = this._t('Turn to a direction');
        select.style.cssText = 'padding: 4px; background-color: var(--color-bg-input); color: var(--color-text); border: 1px solid var(--color-border); border-radius: 3px; font-size: 11px; cursor: pointer;';
        const head = document.createElement('option');
        head.value = '';
        head.textContent = this._t(btn.label);
        select.appendChild(head);
        for (const [dir] of SetMovementRouteEditor.TURN_CHOICES) {
            const option = document.createElement('option');
            option.value = String(dir);
            option.textContent = this._t(SetMovementRouteEditor.DIRECTION_NAMES[dir]);
            select.appendChild(option);
        }
        select.addEventListener('change', () => {
            const dir = Number(select.value), choice = SetMovementRouteEditor.TURN_CHOICES.find(entry => entry[0] === dir);
            select.value = '';
            if (!choice) return;
            if (choice[1] === 'face8') this._addCommand(45, SetMovementRouteEditor.routeCommand('face8', dir).parameters);
            else this._addCommand(choice[1]);
        });
        return select;
    }

    // ----------------------------------------------------------------
    //  Command management
    // ----------------------------------------------------------------

    _handleGridClick(code, btn) {
        if (btn && btn.reactor) {
            if (btn.reactor === 'height') {
                this._dlgHeight(null, (z) => this._addCommand(45, SetMovementRouteEditor.routeCommand('height', z).parameters));
            } else if (btn.reactor === 'rotate') {
                this._dlgRotate(null, (turn) => this._addCommand(45, SetMovementRouteEditor.routeCommand('rotate', turn).parameters));
            } else if (btn.reactor === 'moveto' || btn.reactor === 'teleport') {
                this._dlgMoveTo(null, (tile) => this._addCommand(45, SetMovementRouteEditor.routeCommand(btn.reactor, tile).parameters), btn.reactor);
            } else {
                this._addCommand(45, SetMovementRouteEditor.routeCommand(btn.reactor, 1).parameters);
            }
            return;
        }
        if (this._needsParams(code)) {
            this._openParamDialog(code, null, (params) => {
                this._addCommand(code, params);
            });
        } else {
            this._addCommand(code);
        }
    }

    /** Rotate to a direction: the angle that points the picture's top that way. */
    static get ROTATE_DIRECTIONS() {
        return { 8: 0, 9: 45, 6: 90, 3: 135, 2: 180, 1: 225, 4: 270, 7: 315 };
    }

    /** The eight directions by their numbers (the number pad's: 2 down, 7 upper left), as the editor names them. */
    static get DIRECTION_NAMES() {
        return { 1: 'Lower Left', 2: 'Down', 3: 'Lower Right', 4: 'Left', 6: 'Right', 7: 'Upper Left', 8: 'Up', 9: 'Upper Right' };
    }

    /** The Turn list: each direction and the step that turns that way (RPG Maker's own for the four straight ones). */
    static get TURN_CHOICES() {
        return [[2, 16], [4, 17], [6, 18], [8, 19], [1, 'face8'], [3, 'face8'], [7, 'face8'], [9, 'face8']];
    }

    /** The Reactor route steps a marked Script entry can be. */
    static get ROUTE_OPS() {
        return ['rise', 'descend', 'height', 'faceceiling', 'faceground', 'standup', 'rotate', 'moveto', 'teleport', 'face8',
            'mirroron', 'mirroroff', 'flipon', 'flipoff', 'resetimage'];
    }

    /**
     * A Reactor route step (Rise, Descend, Set Height) saved as a Script
     * step whose text carries a marker, so RPG Maker's own runtime runs a
     * guarded no-op and Reactor's runs the move.
     */
    static routeBody(data) {
        const op = data && data.op;
        if (op === 'rise') return `if (typeof this.reactorRise === "function") this.reactorRise(${Number(data.n) || 1});`;
        if (op === 'descend') return `if (typeof this.reactorRise === "function") this.reactorRise(${-(Number(data.n) || 1)});`;
        if (op === 'height') return `if (typeof this.reactorSetHeight === "function") this.reactorSetHeight(${Number(data.n) || 0});`;
        // Turn to a diagonal (1 lower left, 3 lower right, 7 upper left, 9 upper right): where the character shows one.
        if (op === 'face8') return `if (typeof this.reactorFace8 === "function") this.reactorFace8(${[1, 3, 7, 9].includes(Number(data.n)) ? Number(data.n) : 3});`;
        if (op === 'faceceiling') return 'if (typeof this.reactorFacePose === "function") this.reactorFacePose(1);';
        if (op === 'faceground') return 'if (typeof this.reactorFacePose === "function") this.reactorFacePose(-1);';
        if (op === 'standup') return 'if (typeof this.reactorFacePose === "function") this.reactorFacePose(0);';
        // Rotate: to an angle (or a direction's angle), or `mode: 'by'` on from where it stands.
        if (op === 'rotate') {
            const call = data.mode === 'by' ? 'reactorRotateBy' : 'reactorRotate';
            return `if (typeof this.${call} === "function") this.${call}(${Number(data.n) || 0}${data.pivot === 'center' ? ', "center"' : ''});`;
        }
        // Mirror (faces the other way), Flip (upside down) and Reset Image: the picture's own turn, kept with the game.
        if (op === 'mirroron' || op === 'mirroroff') return `if (typeof this.reactorMirror === "function") this.reactorMirror(${op === 'mirroron'});`;
        if (op === 'flipon' || op === 'flipoff') return `if (typeof this.reactorFlip === "function") this.reactorFlip(${op === 'flipon'});`;
        if (op === 'resetimage') return 'if (typeof this.reactorResetImage === "function") this.reactorResetImage();';
        // Move to Tile: the character walks there by path finding, and the route waits on this step until it stands there.
        if (op === 'moveto') return `if (typeof this.reactorMoveToTile === "function") this.reactorMoveToTile(${Math.floor(Number(data.x) || 0)}, ${Math.floor(Number(data.y) || 0)});`;
        // Teleport to Tile: there at once, no walk; the route goes straight on.
        if (op === 'teleport') return `if (typeof this.reactorTeleportTo === "function") this.reactorTeleportTo(${Math.floor(Number(data.x) || 0)}, ${Math.floor(Number(data.y) || 0)});`;
        return '';
    }

    /** A Move to Tile or Teleport to Tile step in a list: "Move to (14, 9)", "Teleport to (14, 9)". */
    static moveToText(step, translate) {
        const word = step.op === 'teleport' ? 'Teleport to' : 'Move to';
        return `${translate ? translate(word) : word} (${step.x}, ${step.y})`;
    }

    /** The route steps that name a tile as `{ x, y }`. */
    static isTileOp(op) {
        return op === 'moveto' || op === 'teleport';
    }

    /** A Reactor route step: `n` its number, or for Move to Tile and Teleport to Tile the tile as `{ x, y }`. */

    static routeCommand(op, n) {
        const codec = typeof ReactorEventCommandCodec !== 'undefined' ? ReactorEventCommandCodec
            : (typeof require === 'function' ? require('./ReactorEventCommandCodec.js') : null);
        // Rotate takes its angle as a number or as `{ n, pivot, mode, dir }`: "center" turns it about its middle;
        // mode 'by' turns it on by n from where it stands; mode 'dir' points its top at a direction (8 up 0°, 6 right 90°,
        // 2 down 180°, 4 left 270°). 0 stands it straight.
        const rotate = op === 'rotate' && n && typeof n === 'object';
        const dir = rotate && n.mode === 'dir' ? SetMovementRouteEditor.ROTATE_DIRECTIONS[Number(n.dir)] : null;
        const data = SetMovementRouteEditor.isTileOp(op)
            ? { op, x: Math.max(0, Math.floor(Number(n && n.x) || 0)), y: Math.max(0, Math.floor(Number(n && n.y) || 0)) }
            : { op, n: dir != null ? dir : Math.round((Number(rotate ? n.n : n) || (op === 'height' || op === 'rotate' ? 0 : 1)) * 100) / 100 };
        if (rotate && n.mode === 'by') data.mode = 'by';
        if (dir != null) { data.mode = 'dir'; data.dir = Number(n.dir); }
        if (rotate && n.pivot === 'center') data.pivot = 'center';
        return { code: 45, parameters: [codec.createText('route', data, SetMovementRouteEditor.routeBody(data))] };
    }

    /** A Reactor route step as a line in a list ("Rotate: 90° (about its middle)", "Mirror ON"); `translate` turns the words. */
    static stepText(step, translate) {
        const tt = translate || (text => text);
        const words = { rise: 'Rise', descend: 'Descend', faceceiling: 'Face Ceiling', faceground: 'Face Ground', standup: 'Stand Up',
            mirroron: 'Mirror ON', mirroroff: 'Mirror OFF', flipon: 'Flip ON', flipoff: 'Flip OFF', resetimage: 'Reset Image' };
        if (words[step.op]) return tt(words[step.op]);
        if (step.op === 'face8') return `${tt('Turn')} ${tt(SetMovementRouteEditor.DIRECTION_NAMES[step.n] || 'Lower Right')}`;
        if (step.op === 'rotate') {
            const about = step.pivot === 'center' ? ` (${tt('About Center')})` : '';
            if (step.mode === 'by') return `${tt('Rotate by')} ${step.n >= 0 ? '+' : ''}${step.n}°${about}`;
            const named = SetMovementRouteEditor.DIRECTION_NAMES[step.dir];
            if (step.mode === 'dir' && named) return `${tt('Rotate to')} ${tt(named)} (${step.n}°)${about}`;
            return `${tt('Rotate to')} ${step.n}°${about}`;
        }
        if (SetMovementRouteEditor.isTileOp(step.op)) return SetMovementRouteEditor.moveToText(step, tt);
        return `${tt('Set Height')}: ${step.n}`;
    }

    /** The Reactor step a Script route entry is, or null for a plain script. */
    static parseRouteCommand(cmd) {
        if (!cmd || cmd.code !== 45 || !cmd.parameters) return null;
        const codec = typeof ReactorEventCommandCodec !== 'undefined' ? ReactorEventCommandCodec
            : (typeof require === 'function' ? require('./ReactorEventCommandCodec.js') : null);
        if (!codec) return null;
        let parsed = null;
        try { parsed = codec.parseText(String(cmd.parameters[0] || ''), 'route'); } catch (_) { return null; }
        if (!parsed || !parsed.data
            || !SetMovementRouteEditor.ROUTE_OPS.includes(parsed.data.op)) return null;
        if (parsed.body !== SetMovementRouteEditor.routeBody(parsed.data)) return null;
        return parsed.data;
    }

    _dlgHeight(existing, callback) {
        const { content, okBtn, cancelBtn } = this._createDialog('Set Height', 320);
        const label = document.createElement('span');
        label.textContent = this._t('Height (tiles):');
        label.style.cssText = 'color: var(--color-text); font-size: 12px;';
        const input = document.createElement('input');
        input.type = 'number';
        input.min = '0';
        input.max = '512';
        input.step = '0.25';
        input.value = existing && existing.n != null ? String(existing.n) : '0';
        input.style.cssText = 'width: 100%; margin-top: 6px; padding: 5px 6px; background: var(--color-bg-input); color: var(--color-text); border: 1px solid var(--color-border-input); border-radius: 3px;';
        content.appendChild(label);
        content.appendChild(input);
        okBtn.addEventListener('click', () => { callback(Number(input.value) || 0); this._closeDialog(); });
        cancelBtn.addEventListener('click', () => this._closeDialog());
        setTimeout(() => input.focus(), 0);
    }

    /**
     * Move to Tile (walks there) or Teleport to Tile (`op` 'teleport': there at once): the tile's X and Y,
     * typed or picked on the open map's picture (the picker Transfer Player uses, kept to this map).
     */
    _dlgMoveTo(existing, callback, op = 'moveto') {
        const teleport = op === 'teleport';
        const { content, okBtn, cancelBtn } = this._createDialog(teleport ? 'Teleport to Tile' : 'Move to Tile', 360);
        const grid = document.createElement('div');
        grid.style.cssText = 'display: grid; grid-template-columns: max-content 1fr; gap: 8px 10px; align-items: center;';
        const field = (text, value, id) => {
            const label = document.createElement('label');
            label.textContent = this._t(text);
            label.htmlFor = id;
            label.style.cssText = 'color: var(--color-text); font-size: 12px;';
            const input = document.createElement('input');
            input.type = 'number';
            input.id = id;
            input.min = '0';
            input.max = '9999';
            input.step = '1';
            input.value = String(value);
            input.style.cssText = 'width: 100%; box-sizing: border-box; padding: 5px 6px; background: var(--color-bg-input); color: var(--color-text); border: 1px solid var(--color-border-input); border-radius: 3px; font-size: 12px;';
            grid.appendChild(label);
            grid.appendChild(input);
            return input;
        };
        const from = existing && existing.x != null && existing.y != null ? existing : this._moveToStart();
        const xInput = field('X:', from.x, 'dlg-moveto-x');
        const yInput = field('Y:', from.y, 'dlg-moveto-y');
        const spacer = document.createElement('span');
        const pickBtn = document.createElement('button');
        pickBtn.type = 'button';
        pickBtn.className = 'rr-btn-secondary dlg-moveto-pick';
        pickBtn.textContent = this._t('Pick on the Map...');
        pickBtn.style.justifySelf = 'start';
        grid.appendChild(spacer);
        grid.appendChild(pickBtn);
        content.appendChild(grid);
        const hint = document.createElement('div');
        hint.style.cssText = 'color: var(--color-text-muted); font-size: 11px;';
        hint.textContent = this._t(teleport ? 'Appears there at once, wherever it stands. The route goes straight on.'
            : 'Walks there by the shortest open way. The route waits until it arrives.');
        content.appendChild(hint);
        const mapId = this._currentMapId();
        pickBtn.disabled = !(mapId > 0) || typeof TransferPlayerEditor === 'undefined';
        pickBtn.addEventListener('click', () => {
            new TransferPlayerEditor(this.databaseManager, this.projectController).showMapPicker({
                mapId, x: Number(xInput.value) || 0, y: Number(yInput.value) || 0,
                title: this._t('Pick a tile'), thisMapOnly: true,
                onConfirm: location => { xInput.value = String(location.x); yInput.value = String(location.y); }
            });
        });
        okBtn.addEventListener('click', () => {
            const tile = { x: Math.max(0, Math.floor(Number(xInput.value) || 0)), y: Math.max(0, Math.floor(Number(yInput.value) || 0)) };
            this._closeDialog();
            callback(tile);
        });
        cancelBtn.addEventListener('click', () => this._closeDialog());
        setTimeout(() => xInput.focus(), 0);
    }

    /**
     * The tile a new Move to Tile opens on: the route's last Move to Tile,
     * else the tile of the map event being edited, else (0, 0).
     */
    _moveToStart() {
        const list = (this.moveRoute && this.moveRoute.list) || [];
        for (let i = list.length - 1; i >= 0; i--) {
            const step = SetMovementRouteEditor.parseRouteCommand(list[i]);
            if (step && SetMovementRouteEditor.isTileOp(step.op)) return { x: step.x, y: step.y };
        }
        try {
            const editor = this.projectController.eventManager.eventEditor;
            const modal = typeof document !== 'undefined' ? document.getElementById('event-editor-modal') : null;
            const event = editor && editor.currentEvent;
            if (event && modal && modal.getClientRects().length && Number.isFinite(event.x) && Number.isFinite(event.y)) {
                return { x: Math.max(0, event.x), y: Math.max(0, event.y) };
            }
        } catch (e) { /* no map event is open (a common event) */ }
        return { x: 0, y: 0 };
    }

    /** The id of the map the route is written on, or 0 where there is none (a common event). */
    _currentMapId() {
        try {
            const controller = this.projectController;
            const map = controller.eventManager && controller.eventManager.currentMap;
            return Number(map && map.id) || Number(controller.tilemapManager && controller.tilemapManager.currentMapId) || 0;
        } catch (e) {
            return 0;
        }
    }

    /**
     * Rotate: to an angle (any, clockwise; 0 stands it straight), by a number
     * of degrees from where it stands, or to a direction (the picture's top
     * points down, left, right or up); quick 90° steps lay it on its side or
     * stand it on its head; it turns about its feet or about its middle (in
     * place). OK gives `{ n, pivot, mode, dir }` for routeCommand.
     */
    _dlgRotate(existing, callback) {
        const { content, okBtn, cancelBtn } = this._createDialog('Rotate', 360);
        const fieldCss = 'width: 100%; box-sizing: border-box; padding: 5px 6px; background: var(--color-bg-input); color: var(--color-text); border: 1px solid var(--color-border-input); border-radius: 3px; font-size: 12px;';
        const grid = document.createElement('div');
        grid.style.cssText = 'display: grid; grid-template-columns: max-content 1fr; gap: 8px 10px; align-items: center; color: var(--color-text); font-size: 12px;';
        // Each control in a holder of its own: the holder is what hides (a themed dropdown is more than its <select>).
        const row = (text, control) => {
            const label = document.createElement('span');
            label.textContent = this._t(text);
            const holder = document.createElement('div');
            holder.appendChild(control);
            grid.appendChild(label);
            grid.appendChild(holder);
            return [label, holder];
        };
        const mode = document.createElement('select');
        mode.className = 'dlg-rotate-mode';
        mode.style.cssText = fieldCss;
        [['to', 'To an angle'], ['by', 'By degrees (relative)'], ['dir', 'To a direction']].forEach(([value, text]) => {
            const o = document.createElement('option');
            o.value = value;
            o.textContent = this._t(text);
            mode.appendChild(o);
        });
        mode.value = existing && (existing.mode === 'by' || existing.mode === 'dir') ? existing.mode : 'to';
        row('Turn:', mode);
        // An angle: typed, or one of the quick steps.
        const angleBox = document.createElement('div');
        const input = document.createElement('input');
        input.type = 'number';
        input.className = 'dlg-rotate-angle';
        input.min = '-360';
        input.max = '360';
        input.step = '5';
        input.value = existing && existing.n != null && existing.mode !== 'dir' ? String(existing.n) : '90';
        input.style.cssText = fieldCss;
        const steps = document.createElement('div');
        steps.style.cssText = 'display: flex; gap: 4px; margin-top: 4px;';
        [0, 45, 90, 180, 270].forEach(deg => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'rr-btn-secondary dlg-rotate-step';
            b.textContent = `${deg}°`;
            b.style.cssText = 'flex: 1; padding: 3px 0; font-size: 11px;';
            b.addEventListener('click', () => { input.value = String(deg); });
            steps.appendChild(b);
        });
        angleBox.appendChild(input);
        angleBox.appendChild(steps);
        const angleRow = row('Rotation (degrees):', angleBox);
        // A direction: the way the picture's top points.
        const dir = document.createElement('select');
        dir.className = 'dlg-rotate-dir';
        dir.style.cssText = fieldCss;
        [[8, 'Up'], [9, 'Upper Right'], [6, 'Right'], [3, 'Lower Right'], [2, 'Down'], [1, 'Lower Left'], [4, 'Left'], [7, 'Upper Left']].forEach(([value, text]) => {
            const o = document.createElement('option');
            o.value = String(value);
            o.textContent = `${this._t(text)} (${SetMovementRouteEditor.ROTATE_DIRECTIONS[value]}°)`;
            dir.appendChild(o);
        });
        dir.value = existing && existing.mode === 'dir' && existing.dir ? String(existing.dir) : '2';
        dir.title = this._t('The top of the picture points that way');
        const dirRow = row('Direction:', dir);
        const pivotRow = document.createElement('label');
        pivotRow.style.cssText = 'display: flex; align-items: center; gap: 6px; margin-top: 8px; color: var(--color-text); font-size: 12px;';
        const pivot = document.createElement('input');
        pivot.type = 'checkbox';
        pivot.className = 'dlg-rotate-center';
        pivot.checked = !!(existing && existing.pivot === 'center');
        pivotRow.appendChild(pivot);
        pivotRow.appendChild(document.createTextNode(this._t('About Center')));
        pivotRow.title = this._t('Turn in place about the middle of the picture, not its feet');
        const shown = () => {
            const byDir = mode.value === 'dir';
            for (const e of angleRow) e.style.display = byDir ? 'none' : '';
            for (const e of dirRow) e.style.display = byDir ? '' : 'none';
        };
        mode.addEventListener('change', shown);
        shown();
        content.appendChild(grid);
        content.appendChild(pivotRow);
        okBtn.addEventListener('click', () => {
            callback({ n: Number(input.value) || 0, pivot: pivot.checked ? 'center' : 'feet', mode: mode.value, dir: Number(dir.value) || 2 });
            this._closeDialog();
        });
        cancelBtn.addEventListener('click', () => this._closeDialog());
        setTimeout(() => input.focus(), 0);
    }

    _addCommand(code, parameters) {
        const cmd = { code };
        if (parameters) cmd.parameters = parameters;

        // Insert after the highest selected index, or at end (before code 0)
        let insertAt;
        if (this.selectedIndices.size > 0) {
            insertAt = Math.max(...this.selectedIndices) + 1;
        } else {
            insertAt = this.moveRoute.list.length - 1;
        }

        this.moveRoute.list.splice(insertAt, 0, cmd);
        this.selectedIndices.clear();
        this.selectedIndices.add(insertAt);
        this.lastClickedIndex = insertAt;
        this.refreshCommandList();
    }

    /** Get sorted array of selected indices */
    _sortedSelection() {
        return [...this.selectedIndices].sort((a, b) => a - b);
    }

    selectAll() {
        const count = this.moveRoute.list.length - 1;
        this.selectedIndices.clear();
        for (let i = 0; i < count; i++) {
            this.selectedIndices.add(i);
        }
        this.refreshCommandList();
    }

    deleteSelected() {
        if (this.selectedIndices.size === 0) return;

        // Remove in descending order to preserve indices
        const sorted = this._sortedSelection().reverse();
        for (const idx of sorted) {
            if (idx < this.moveRoute.list.length - 1) { // don't remove end marker
                this.moveRoute.list.splice(idx, 1);
            }
        }

        // Select the item at the position of the first deleted, or last item
        const firstDeleted = Math.min(...sorted);
        const maxIdx = this.moveRoute.list.length - 2;
        this.selectedIndices.clear();
        if (maxIdx >= 0) {
            const newSel = Math.min(firstDeleted, maxIdx);
            this.selectedIndices.add(newSel);
            this.lastClickedIndex = newSel;
        } else {
            this.lastClickedIndex = -1;
        }
        this.refreshCommandList();
    }

    moveSelectedUp() {
        if (this.selectedIndices.size === 0) return;
        const sorted = this._sortedSelection();
        if (sorted[0] <= 0) return; // already at top

        const list = this.moveRoute.list;
        const newSelected = new Set();

        for (const i of sorted) {
            [list[i - 1], list[i]] = [list[i], list[i - 1]];
            newSelected.add(i - 1);
        }

        this.selectedIndices = newSelected;
        this.lastClickedIndex = Math.max(this.lastClickedIndex - 1, 0);
        this.refreshCommandList();
    }

    moveSelectedDown() {
        if (this.selectedIndices.size === 0) return;
        const sorted = this._sortedSelection();
        const maxIdx = this.moveRoute.list.length - 2;
        if (sorted[sorted.length - 1] >= maxIdx) return; // already at bottom

        const list = this.moveRoute.list;
        const newSelected = new Set();

        // Iterate in reverse so swaps don't interfere
        for (let j = sorted.length - 1; j >= 0; j--) {
            const i = sorted[j];
            [list[i], list[i + 1]] = [list[i + 1], list[i]];
            newSelected.add(i + 1);
        }

        this.selectedIndices = newSelected;
        this.lastClickedIndex = Math.min(this.lastClickedIndex + 1, maxIdx);
        this.refreshCommandList();
    }

    cutSelected() {
        if (this.selectedIndices.size === 0) return;
        this.copySelected();
        this.deleteSelected();
    }

    copySelected() {
        if (this.selectedIndices.size === 0) return;
        const sorted = this._sortedSelection();
        this.clipboard = sorted.map(i =>
            JSON.parse(JSON.stringify(this.moveRoute.list[i]))
        );
        if (typeof ReactorClipboard !== 'undefined') {
            ReactorClipboard.write('movementRouteCommands', { commands: this.clipboard });
        }
    }

    async pasteClipboard() {
        const targetRoute = this.moveRoute;
        let commands = null;
        if (typeof ReactorClipboard !== 'undefined') {
            const clipboardData = await ReactorClipboard.read('movementRouteCommands');
            commands = clipboardData?.payload?.commands || null;
        } else {
            commands = this.clipboard;
        }
        if (this.moveRoute !== targetRoute) return;
        if (!commands?.length) return;

        // Insert after highest selected, or at end
        let insertAt;
        if (this.selectedIndices.size > 0) {
            insertAt = Math.max(...this.selectedIndices) + 1;
        } else {
            insertAt = this.moveRoute.list.length - 1;
        }

        const copies = commands.map(c => JSON.parse(JSON.stringify(c)));
        this.moveRoute.list.splice(insertAt, 0, ...copies);

        // Select the pasted commands
        this.selectedIndices.clear();
        for (let i = 0; i < copies.length; i++) {
            this.selectedIndices.add(insertAt + i);
        }
        this.lastClickedIndex = insertAt + copies.length - 1;
        this.refreshCommandList();
    }

    editCommand(index) {
        const cmd = this.moveRoute.list[index];
        if (!cmd || !this._needsParams(cmd.code)) return;

        const step = SetMovementRouteEditor.parseRouteCommand(cmd);
        if (step && step.op === 'rotate') {
            this._dlgRotate(step, (turn) => {
                this.moveRoute.list[index].parameters = SetMovementRouteEditor.routeCommand('rotate', turn).parameters;
                this.refreshCommandList();
            });
            return;
        }
        if (step && SetMovementRouteEditor.isTileOp(step.op)) {
            this._dlgMoveTo(step, (tile) => {
                this.moveRoute.list[index].parameters = SetMovementRouteEditor.routeCommand(step.op, tile).parameters;
                this.refreshCommandList();
            }, step.op);
            return;
        }

        if (step && step.op === 'height') {
            this._dlgHeight(step, (z) => {
                this.moveRoute.list[index].parameters = SetMovementRouteEditor.routeCommand('height', z).parameters;
                this.refreshCommandList();
            });
            return;
        }
        // Any other step the editor made (Rise, Descend, Mirror ON and the like) has nothing to set:
        // the Script box showed its generated text, and an edit there turned the step into a script.
        if (step) return;

        this._openParamDialog(cmd.code, cmd.parameters, (params) => {
            this.moveRoute.list[index].parameters = params;
            this.refreshCommandList();
        });
    }

    // ----------------------------------------------------------------
    //  Parameter dialogs — router
    // ----------------------------------------------------------------

    _needsParams(code) {
        return [14, 15, 27, 28, 29, 30, 41, 42, 43, 44, 45].includes(code);
    }

    _openParamDialog(code, existing, callback) {
        switch (code) {
            case 14: return this._dlgJump(existing, callback);
            case 15: return this._dlgWait(existing, callback);
            case 27: // fall through
            case 28: return this._dlgSwitch(code, existing, callback);
            case 29: return this._dlgSpeed(existing, callback);
            case 30: return this._dlgFreq(existing, callback);
            case 41: return this._dlgImage(existing, callback);
            case 42: return this._dlgOpacity(existing, callback);
            case 43: return this._dlgBlend(existing, callback);
            case 44: return this._dlgPlaySE(existing, callback);
            case 45: return this._dlgScript(existing, callback);
        }
    }

    // ----------------------------------------------------------------
    //  Inline dialog helper
    // ----------------------------------------------------------------

    _createDialog(title, width) {
        this._closeDialog();

        const overlay = document.createElement('div');
        overlay.className = 'movement-inline-dialog-overlay';
        overlay.style.cssText = `
            position: fixed; top: 0; left: 0; width: 100%; height: 100%;
            background: rgba(0, 0, 0, 0.4); z-index: 10006;
            display: flex; justify-content: center; align-items: center;
        `;

        const dialog = document.createElement('div');
        dialog.className = 'rr-modal';
        dialog.style.cssText = `width: min(500px, calc(100vw - 24px)); max-height: 92vh;`;

        // Title bar
        const titleBar = document.createElement('div');
        titleBar.style.cssText = `
            padding: 10px 14px; background-color: var(--color-bg-panel);
            border-bottom: 1px solid var(--color-border); border-radius: 6px 6px 0 0;
        `;
        titleBar.innerHTML = `<span style="color: var(--color-text-strong); font-size: 14px;">${this._t(title)}</span>`;
        dialog.appendChild(titleBar);

        // Content
        const content = document.createElement('div');
        content.style.cssText = 'padding: 14px; display: flex; flex-direction: column; gap: 10px;';
        dialog.appendChild(content);

        // Footer
        const footer = document.createElement('div');
        footer.className = 'rr-modal-footer';
        const cancelBtn = document.createElement('button');
        cancelBtn.textContent = window.I18n ? window.I18n.tText('Cancel') : 'Cancel';
        cancelBtn.className = 'rr-btn-secondary';
        const okBtn = document.createElement('button');
        okBtn.textContent = window.I18n ? window.I18n.tText('OK') : 'OK';
        okBtn.className = 'rr-button-primary';
        footer.appendChild(cancelBtn);
        footer.appendChild(okBtn);
        dialog.appendChild(footer);

        overlay.appendChild(dialog);
        overlay.addEventListener('click', (e) => {
            // A click on the backdrop no longer closes the dialog: an accidental
            // click beside it must never cost in-progress work. Close deliberately.
        });
        document.body.appendChild(overlay);
        this.inlineDialog = overlay;

        return { content, okBtn, cancelBtn };
    }

    _closeDialog() {
        if (this.inlineDialog && this.inlineDialog.parentNode) {
            this.inlineDialog.parentNode.removeChild(this.inlineDialog);
        }
        this.inlineDialog = null;
    }

    // ----------------------------------------------------------------
    //  Specific parameter dialogs — inline
    // ----------------------------------------------------------------

    _dlgJump(existing, callback) {
        const { content, okBtn, cancelBtn } = this._createDialog('Jump', 300);
        const x = existing ? existing[0] : 0;
        const y = existing ? existing[1] : 0;

        content.appendChild(this._labeledInput('X Offset:', 'number', x, 'dlg-x'));
        content.appendChild(this._labeledInput('Y Offset:', 'number', y, 'dlg-y'));

        okBtn.addEventListener('click', () => {
            const xv = parseInt(content.querySelector('#dlg-x').value) || 0;
            const yv = parseInt(content.querySelector('#dlg-y').value) || 0;
            this._closeDialog();
            callback([xv, yv]);
        });
        cancelBtn.addEventListener('click', () => this._closeDialog());
    }

    _dlgWait(existing, callback) {
        const { content, okBtn, cancelBtn } = this._createDialog('Wait', 300);
        const frames = existing ? existing[0] : 60;

        content.appendChild(this._labeledInput('Frames:', 'number', frames, 'dlg-frames', { min: 1 }));

        okBtn.addEventListener('click', () => {
            const v = parseInt(content.querySelector('#dlg-frames').value) || 60;
            this._closeDialog();
            callback([v]);
        });
        cancelBtn.addEventListener('click', () => this._closeDialog());
    }

    _dlgSpeed(existing, callback) {
        const { content, okBtn, cancelBtn } = this._createDialog('Change Speed', 300);
        const speed = existing ? existing[0] : 4;

        const options = [
            { value: 1, text: '1: x8 Slower' },
            { value: 2, text: '2: x4 Slower' },
            { value: 3, text: '3: x2 Slower' },
            { value: 4, text: '4: Normal' },
            { value: 5, text: '5: x2 Faster' },
            { value: 6, text: '6: x4 Faster' },
        ];
        content.appendChild(this._labeledSelect('Speed:', options, speed, 'dlg-speed'));

        okBtn.addEventListener('click', () => {
            this._closeDialog();
            callback([parseInt(content.querySelector('#dlg-speed').value)]);
        });
        cancelBtn.addEventListener('click', () => this._closeDialog());
    }

    _dlgFreq(existing, callback) {
        const { content, okBtn, cancelBtn } = this._createDialog('Change Frequency', 300);
        const freq = existing ? existing[0] : 3;

        const options = [
            { value: 1, text: '1: Lowest' },
            { value: 2, text: '2: Lower' },
            { value: 3, text: '3: Normal' },
            { value: 4, text: '4: Higher' },
            { value: 5, text: '5: Highest' },
        ];
        content.appendChild(this._labeledSelect('Frequency:', options, freq, 'dlg-freq'));

        okBtn.addEventListener('click', () => {
            this._closeDialog();
            callback([parseInt(content.querySelector('#dlg-freq').value)]);
        });
        cancelBtn.addEventListener('click', () => this._closeDialog());
    }

    _dlgOpacity(existing, callback) {
        const { content, okBtn, cancelBtn } = this._createDialog('Change Opacity', 300);
        const opacity = existing ? existing[0] : 255;

        content.appendChild(this._labeledInput('Opacity:', 'number', opacity, 'dlg-opacity',
            { min: 0, max: 255 }));

        const hint = document.createElement('div');
        hint.style.cssText = 'color: var(--color-text-muted); font-size: 11px;';
        hint.textContent = this._t('Range: 0 (transparent) to 255 (opaque)');
        content.appendChild(hint);

        okBtn.addEventListener('click', () => {
            let v = parseInt(content.querySelector('#dlg-opacity').value);
            v = Math.max(0, Math.min(255, v || 0));
            this._closeDialog();
            callback([v]);
        });
        cancelBtn.addEventListener('click', () => this._closeDialog());
    }

    _dlgBlend(existing, callback) {
        const { content, okBtn, cancelBtn } = this._createDialog('Change Blend Mode', 300);
        const mode = existing ? existing[0] : 0;

        const options = [
            { value: 0, text: 'Normal' },
            { value: 1, text: 'Additive' },
            { value: 2, text: 'Multiply' },
            { value: 3, text: 'Screen' },
        ];
        content.appendChild(this._labeledSelect('Blend Mode:', options, mode, 'dlg-blend'));

        okBtn.addEventListener('click', () => {
            this._closeDialog();
            callback([parseInt(content.querySelector('#dlg-blend').value)]);
        });
        cancelBtn.addEventListener('click', () => this._closeDialog());
    }

    _dlgScript(existing, callback) {
        const { content, okBtn, cancelBtn } = this._createDialog('Script', 450);
        const code = existing ? existing[0] : '';

        const label = document.createElement('span');
        label.textContent = this._t('Script:');
        label.style.cssText = 'color: var(--color-text); font-size: 12px;';
        content.appendChild(label);

        const textarea = document.createElement('textarea');
        textarea.id = 'dlg-script';
        textarea.value = code;
        textarea.style.cssText = `
            width: 100%; min-height: 120px; padding: 8px;
            background: var(--color-bg-input); color: var(--color-text); border: 1px solid var(--color-border-input);
            border-radius: 3px; font-size: 12px; font-family: monospace;
            resize: vertical; box-sizing: border-box;
        `;
        content.appendChild(textarea);

        okBtn.addEventListener('click', () => {
            this._closeDialog();
            callback([textarea.value]);
        });
        cancelBtn.addEventListener('click', () => this._closeDialog());
    }

    // ----------------------------------------------------------------
    //  Specific parameter dialogs — external pickers
    // ----------------------------------------------------------------

    _dlgSwitch(code, existing, callback) {
        const currentId = existing ? existing[0] : 1;
        const picker = new SwitchVariablePicker(this.databaseManager, this.projectController);
        picker.show('switch', currentId, (id) => {
            callback([id]);
        });
        // Raise above our modal (10005) and any inline dialog (10006)
        if (picker.modal) {
            picker.modal.style.zIndex = '10007';
        }
    }

    _dlgImage(existing, callback) {
        const name = existing ? existing[0] : '';
        const index = existing ? existing[1] : 0;
        const picker = new CharacterGraphicPicker(this.projectController);
        picker.show(name, index, 0, 2, (result) => {
            callback([result.characterName, result.characterIndex]);
        });
    }

    _dlgPlaySE(existing, callback) {
        const se = (existing && existing[0])
            ? existing[0]
            : { name: '', volume: 90, pitch: 100, pan: 0 };

        // Load SE file list from project
        let seFiles = [];
        try {
            const fs = require('fs');
            const pathMod = require('path');
            const project = this.projectController.getCurrentProject
                ? this.projectController.getCurrentProject()
                : this.projectController.currentProject;
            if (project && project.path) {
                const sePath = pathMod.join(project.path, 'audio', 'se');
                if (fs.existsSync(sePath)) {
                    seFiles = RRAssetFiles.listUnique(sePath, RRAssetFiles.AUDIO_EXTENSIONS);
                }
            }
        } catch (e) { /* no project or folder */ }

        RRAudioPickerModal.open({
            title: 'Play SE',
            folderLabel: 'SE',
            files: seFiles,
            selected: se.name || '',
            levels: {
                volume: se.volume !== undefined ? se.volume : 90,
                pitch: se.pitch !== undefined ? se.pitch : 100,
                pan: se.pan !== undefined ? se.pan : 0
            },
            loopDefault: false,
            zIndex: 10007,
            onOk: result => callback([result])
        });
    }

    // ----------------------------------------------------------------
    //  Command display text
    // ----------------------------------------------------------------

    getCommandText(cmd) {
        const NAMES = {
            1: 'Move Down', 2: 'Move Left', 3: 'Move Right', 4: 'Move Up',
            5: 'Move Lower Left', 6: 'Move Lower Right',
            7: 'Move Upper Left', 8: 'Move Upper Right',
            9: 'Move at Random', 10: 'Move toward Player',
            11: 'Move away from Player', 12: '1 Step Forward', 13: '1 Step Backward',
            14: 'Jump', 15: 'Wait',
            16: 'Turn Down', 17: 'Turn Left', 18: 'Turn Right', 19: 'Turn Up',
            20: 'Turn 90\u00B0 Right', 21: 'Turn 90\u00B0 Left', 22: 'Turn 180\u00B0',
            23: 'Turn 90\u00B0 Right or Left', 24: 'Turn at Random',
            25: 'Turn toward Player', 26: 'Turn away from Player',
            27: 'Switch ON', 28: 'Switch OFF',
            29: 'Change Speed', 30: 'Change Frequency',
            31: 'Walking Anim ON', 32: 'Walking Anim OFF',
            33: 'Stepping Anim ON', 34: 'Stepping Anim OFF',
            35: 'Direction Fix ON', 36: 'Direction Fix OFF',
            37: 'Through ON', 38: 'Through OFF',
            39: 'Transparent ON', 40: 'Transparent OFF',
            41: 'Change Image', 42: 'Change Opacity',
            43: 'Change Blend Mode', 44: 'Play SE', 45: 'Script',
        };

        const name = NAMES[cmd.code] ? this._t(NAMES[cmd.code]) : `${this._t('Unknown')} (${cmd.code})`;
        const p = cmd.parameters;
        if (!p) return name;

        switch (cmd.code) {
            case 14: return `${name}: ${p[0]}, ${p[1]}`;
            case 15: return `${name}: ${p[0]} ${this._t('frames')}`;
            case 27:
            case 28: {
                const sn = this._switchName(p[0]) || `${this._t('Switch')} ${String(p[0]).padStart(4, '0')}`;
                return `${name}: [${p[0]}] ${sn}`;
            }
            case 29: {
                const s = { 1: 'x8 Slower', 2: 'x4 Slower', 3: 'x2 Slower',
                             4: 'Normal', 5: 'x2 Faster', 6: 'x4 Faster' };
                return `${name}: ${s[p[0]] ? this._t(s[p[0]]) : p[0]}`;
            }
            case 30: {
                const f = { 1: 'Lowest', 2: 'Lower', 3: 'Normal', 4: 'Higher', 5: 'Highest' };
                return `${name}: ${f[p[0]] ? this._t(f[p[0]]) : p[0]}`;
            }
            case 41: return `${name}: ${p[0] || this._t('(none)')} [${p[1]}]`;
            case 42: return `${name}: ${p[0]}`;
            case 43: {
                const b = { 0: 'Normal', 1: 'Additive', 2: 'Multiply', 3: 'Screen' };
                return `${name}: ${b[p[0]] ? this._t(b[p[0]]) : p[0]}`;
            }
            case 44: {
                const se = p[0];
                return (se && se.name) ? `${name}: ${se.name}` : `${name}: ${this._t('(none)')}`;
            }
            case 45: {
                const step = SetMovementRouteEditor.parseRouteCommand(cmd);
                if (step) return SetMovementRouteEditor.stepText(step, text => this._t(text));
                const src = String(p[0] || '');
                return `${name}: ${src.length > 30 ? src.substring(0, 30) + '...' : src}`;
            }
            default: return name;
        }
    }

    // ----------------------------------------------------------------
    //  Button definitions: RPG Maker's 3 columns × 15 rows, then Reactor's steps under them (20 / 19 / 20, Script last)
    // ----------------------------------------------------------------

    _buttonDefs() {
        const defs = this._allButtonDefs();
        // Sprite Transforms off (Database › Reactor Features): no Rotate, Mirror, Flip or Reset Image to add.
        // Steps already in a route stay listed and saved; the game passes over them.
        if (!this._transformsOn()) {
            for (const key of ['column1', 'column2', 'column3']) defs[key] = defs[key].filter(def => !SetMovementRouteEditor.TRANSFORM_OPS.includes(def.reactor));
        }
        return defs;
    }

    /** The route steps that turn the drawn image (the Sprite Transforms feature). */
    static get TRANSFORM_OPS() {
        return ['rotate', 'mirroron', 'mirroroff', 'flipon', 'flipoff', 'resetimage'];
    }

    _transformsOn() {
        const features = typeof window !== 'undefined' ? window.ReactorFeatures : globalThis.ReactorFeatures;
        let system = null;
        try { system = this.databaseManager && this.databaseManager.getSystem ? this.databaseManager.getSystem() : null; } catch (e) { system = null; }
        return !features || features.on('spriteTransforms', system || {});
    }

    _allButtonDefs() {
        return {
            column1: [
                { code: 1,  label: 'Move Down' },
                { code: 2,  label: 'Move Left' },
                { code: 3,  label: 'Move Right' },
                { code: 4,  label: 'Move Up' },
                { code: 5,  label: 'Move Lower L' },
                { code: 6,  label: 'Move Lower R' },
                { code: 7,  label: 'Move Upper L' },
                { code: 8,  label: 'Move Upper R' },
                { code: 9,  label: 'Move Random' },
                { code: 10, label: 'Move toward' },
                { code: 11, label: 'Move away' },
                { code: 12, label: '1 Step Forward' },
                { code: 13, label: '1 Step Back' },
                { code: 14, label: 'Jump...' },
                { code: 45, reactor: 'rise', label: 'Rise' },
                { code: 45, reactor: 'descend', label: 'Descend' },
                { code: 45, reactor: 'height', label: 'Set Height...' },
                { code: 45, reactor: 'moveto', label: 'Move to Tile...' },
                { code: 45, reactor: 'teleport', label: 'Teleport to Tile...' },
            ],
            column2: [
                // The eight ways to turn in one list (owner, 2026-12-11: "a dropdown or something so that all the options will fit").
                { kind: 'turn', label: 'Turn to:' },
                { code: 20, label: 'Turn 90\u00B0 R' },
                { code: 21, label: 'Turn 90\u00B0 L' },
                { code: 22, label: 'Turn 180\u00B0' },
                { code: 23, label: 'Turn 90\u00B0 R/L' },
                { code: 24, label: 'Turn Random' },
                { code: 25, label: 'Turn toward' },
                { code: 26, label: 'Turn away' },
                { code: 27, label: 'Switch ON...' },
                { code: 28, label: 'Switch OFF...' },
                { code: 29, label: 'Change Speed...' },
                { code: 30, label: 'Change Freq...' },
                { code: 15, label: 'Wait...' },
                { code: 45, reactor: 'faceceiling', label: 'Face Ceiling' },
                { code: 45, reactor: 'faceground', label: 'Face Ground' },
                { code: 45, reactor: 'standup', label: 'Stand Up' },
                { code: 45, reactor: 'rotate', label: 'Rotate...' },
                // (The animation switches go on at the top of the next column.)
                { code: 31, label: 'Walk Anim ON' },
                { code: 32, label: 'Walk Anim OFF' },
            ],
            column3: [
                { code: 33, label: 'Step Anim ON' },
                { code: 34, label: 'Step Anim OFF' },
                { code: 35, label: 'Dir Fix ON' },
                { code: 36, label: 'Dir Fix OFF' },
                { code: 37, label: 'Through ON' },
                { code: 38, label: 'Through OFF' },
                { code: 39, label: 'Transparent ON' },
                { code: 40, label: 'Transparent OFF' },
                { code: 41, label: 'Change Image...' },
                { code: 42, label: 'Change Opacity...' },
                { code: 43, label: 'Change Blend...' },
                { code: 44, label: 'Play SE...' },
                { code: 45, reactor: 'mirroron', label: 'Mirror ON' },
                { code: 45, reactor: 'mirroroff', label: 'Mirror OFF' },
                { code: 45, reactor: 'flipon', label: 'Flip ON' },
                { code: 45, reactor: 'flipoff', label: 'Flip OFF' },
                { code: 45, reactor: 'resetimage', label: 'Reset Image' },
                // Last, in the lower right: the open-ended one.
                { code: 45, label: 'Script...' },
            ],
        };
    }

    // ----------------------------------------------------------------
    //  Helpers
    // ----------------------------------------------------------------

    _getEventOptions() {
        try {
            const events = this.projectController.eventManager.currentMap.events;
            if (events && Array.isArray(events)) {
                return events
                    .filter(e => e && e.id)
                    .map(e => ({
                        id: e.id,
                        name: e.name || `${this._t('Event')} ${String(e.id).padStart(3, '0')}`,
                    }));
            }
        } catch (e) { /* no map data */ }
        // Fallback
        const opts = [];
        for (let i = 1; i <= 20; i++) {
            opts.push({ id: i, name: `${this._t('Event')} ${String(i).padStart(3, '0')}` });
        }
        return opts;
    }

    _switchName(id) {
        try {
            const sys = this.databaseManager.getSystem();
            if (sys && sys.switches && sys.switches[id]) {
                const n = sys.switches[id].trim();
                if (n) return n;
            }
        } catch (e) { /* */ }
        return '';
    }

    /** Create a styled button */
    _btn(text, bg, fg, border) {
        const b = document.createElement('button');
        b.textContent = this._t(text);
        b.style.cssText = `
            padding: 6px 16px;
            background-color: ${bg};
            color: ${fg};
            border: ${border};
            border-radius: 3px;
            cursor: pointer;
            font-size: 12px;
        `;
        return b;
    }

    /** Create an <option> element */
    _option(value, text, selected, translate = false) {
        const o = document.createElement('option');
        o.value = value;
        o.textContent = translate ? this._t(text) : text;
        if (selected) o.selected = true;
        return o;
    }

    /** Create a labeled checkbox row */
    _checkbox(label, checked, onChange) {
        const row = document.createElement('label');
        row.style.cssText = 'display: flex; align-items: center; gap: 6px; color: var(--color-text); font-size: 12px; cursor: pointer;';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = checked;
        cb.addEventListener('change', () => onChange(cb.checked));
        row.appendChild(cb);
        row.appendChild(document.createTextNode(this._t(label)));
        return row;
    }

    /** Create a labeled input row for dialogs */
    _labeledInput(label, type, value, id, attrs) {
        const row = document.createElement('div');
        row.style.cssText = 'display: flex; align-items: center; gap: 8px;';

        const lbl = document.createElement('span');
        lbl.textContent = this._t(label);
        lbl.style.cssText = 'color: var(--color-text); font-size: 12px; min-width: 70px;';

        const input = document.createElement('input');
        input.type = type;
        input.value = value;
        input.id = id;
        input.style.cssText = `
            flex: 1; padding: 5px; background: var(--color-bg-input); color: var(--color-text);
            border: 1px solid var(--color-border-input); border-radius: 3px; font-size: 12px;
        `;
        if (attrs) {
            Object.entries(attrs).forEach(([k, v]) => input.setAttribute(k, v));
        }

        row.appendChild(lbl);
        row.appendChild(input);
        return row;
    }

    /** Create a labeled <select> row for dialogs */
    _labeledSelect(label, options, selectedValue, id) {
        const row = document.createElement('div');
        row.style.cssText = 'display: flex; align-items: center; gap: 8px;';

        const lbl = document.createElement('span');
        lbl.textContent = this._t(label);
        lbl.style.cssText = 'color: var(--color-text); font-size: 12px; min-width: 70px;';

        const sel = document.createElement('select');
        sel.id = id;
        sel.style.cssText = `
            flex: 1; padding: 5px; background: var(--color-bg-input); color: var(--color-text);
            border: 1px solid var(--color-border-input); border-radius: 3px; font-size: 12px;
        `;
        options.forEach(opt => {
            const o = document.createElement('option');
            o.value = (opt.value != null) ? opt.value : opt.text;
            o.textContent = opt.i18n === false ? opt.text : this._t(opt.text);
            if (String(opt.value) === String(selectedValue)) o.selected = true;
            sel.appendChild(o);
        });

        row.appendChild(lbl);
        row.appendChild(sel);
        return row;
    }

    /** Create a labeled range slider row for dialogs */
    _labeledRange(label, min, max, value, id) {
        const row = document.createElement('div');
        row.style.cssText = 'display: flex; align-items: center; gap: 8px;';

        const lbl = document.createElement('span');
        lbl.textContent = this._t(label);
        lbl.style.cssText = 'color: var(--color-text); font-size: 12px; min-width: 70px;';

        const slider = document.createElement('input');
        slider.type = 'range';
        slider.min = min;
        slider.max = max;
        slider.value = value;
        slider.id = id;
        slider.style.cssText = 'flex: 1;';

        const display = document.createElement('span');
        display.style.cssText = 'color: var(--color-text); font-size: 12px; min-width: 36px; text-align: right;';
        display.textContent = value;
        slider.addEventListener('input', () => display.textContent = slider.value);

        row.appendChild(lbl);
        row.appendChild(slider);
        row.appendChild(display);
        return row;
    }

    // ----------------------------------------------------------------
    //  Save / Close
    // ----------------------------------------------------------------

    buildCommand() {
        return {
            code: 205,
            indent: 0,
            parameters: [this.characterId, this.moveRoute],
        };
    }

    save() {
        if (this.callback) {
            this.callback(this.autonomous ? this.moveRoute : this.buildCommand());
        }
        this.close();
    }

    close() {
        this._closeDialog();
        if (this.modal) {
            this.modal.style.display = 'none';
        }
    }
}

// Export
if (typeof module !== 'undefined' && module.exports) {
    module.exports = SetMovementRouteEditor;
}
