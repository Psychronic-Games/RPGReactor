/**
 * DatabaseControlsEditor - Database › Controls.
 *
 * Which keys and gamepad buttons do what in the game, starting from RPG
 * Maker's own mapping. The project's jumping, gravity and swimming on 3D maps
 * are game rules and stand in System 2 (`physicsCards`, `showPhysicsIn`).
 * Written to System.json: `reactorControls` (only once anything differs from
 * the stock mapping) and `reactorPhysics`. The runtime (reactor_controls.js,
 * reactor_physics.js) applies them; a map may set its own gravity and jump in
 * Map Properties.
 *
 * A key is added by pressing it: "+" listens for the next key or button. A
 * key belongs to one action, except Jump's keys, which jump only on 3D maps
 * and keep their other action everywhere else (Space confirms in menus).
 */
class DatabaseControlsEditor {
    static ACTIONS = [
        ['ok', 'Confirm'], ['escape', 'Cancel / Menu'], ['shift', 'Dash'], ['pageup', 'Previous page'], ['pagedown', 'Next page'],
        ['up', 'Up'], ['down', 'Down'], ['left', 'Left'], ['right', 'Right'], ['debug', 'Debug (playtest)']
    ];
    static PAD_ACTIONS = [
        ['ok', 'Confirm'], ['cancel', 'Cancel'], ['menu', 'Menu'], ['shift', 'Dash'], ['pageup', 'Previous page'], ['pagedown', 'Next page'],
        ['up', 'Up'], ['down', 'Down'], ['left', 'Left'], ['right', 'Right']
    ];
    static DEFAULT_KEYS = {
        9: 'tab', 13: 'ok', 16: 'shift', 17: 'control', 18: 'control', 27: 'escape', 32: 'ok', 33: 'pageup', 34: 'pagedown',
        37: 'left', 38: 'up', 39: 'right', 40: 'down', 45: 'escape', 81: 'pageup', 87: 'pagedown', 88: 'escape', 90: 'ok',
        96: 'escape', 98: 'down', 100: 'left', 102: 'right', 104: 'up', 120: 'debug'
    };
    static DEFAULT_GAMEPAD = { 0: 'ok', 1: 'cancel', 2: 'shift', 3: 'menu', 4: 'pageup', 5: 'pagedown', 12: 'up', 13: 'down', 14: 'left', 15: 'right' };
    // An Action battle's own keys and buttons (runtime/reactor_controls.js: the same names and defaults).
    static BATTLE_ACTIONS = [
        ['attack', 'Attack (hold to fire)'], ['aim', 'Aim'], ['dodge', 'Dodge'], ['guard', 'Guard'], ['reload', 'Reload¦weapon'], ['weapon', 'Next weapon'], ['lock', 'Lock on'],
        ['hotbar1', 'Hotbar {n}'], ['hotbar2', 'Hotbar {n}'], ['hotbar3', 'Hotbar {n}'], ['hotbar4', 'Hotbar {n}'],
        ['hotbar5', 'Hotbar {n}'], ['hotbar6', 'Hotbar {n}'], ['hotbar7', 'Hotbar {n}'], ['hotbar8', 'Hotbar {n}']
    ];
    static BATTLE_PAD_ACTIONS = [
        ['attack', 'Attack (hold to fire)'], ['aim', 'Aim'], ['dodge', 'Dodge'], ['guard', 'Guard'], ['reload', 'Reload¦weapon'], ['weapon', 'Next weapon'], ['lock', 'Lock on'], ['menu', 'Menu'],
        ['hotbar1', 'Hotbar {n}'], ['hotbar2', 'Hotbar {n}'], ['hotbar3', 'Hotbar {n}'], ['hotbar4', 'Hotbar {n}'],
        ['hotbar5', 'Hotbar {n}'], ['hotbar6', 'Hotbar {n}'], ['hotbar7', 'Hotbar {n}'], ['hotbar8', 'Hotbar {n}']
    ];
    static DEFAULT_ACTION_KEYS = { 70: 'attack', 71: 'aim', 67: 'dodge', 86: 'guard', 82: 'reload', 81: 'weapon', 9: 'lock',
        49: 'hotbar1', 50: 'hotbar2', 51: 'hotbar3', 52: 'hotbar4', 53: 'hotbar5', 54: 'hotbar6', 55: 'hotbar7', 56: 'hotbar8' };
    // The hotbar's first slot stands on Back, the one button a battle leaves free but L3 (clicked by accident too easily: owner, 2026-12-03); the D-pad's four are
    // the left stick's as well (the game reads the stick as buttons 12-15), so a slot there would stop the walk.
    static DEFAULT_ACTION_BUTTONS = { 7: 'attack', 6: 'aim', 1: 'dodge', 5: 'guard', 3: 'reload', 4: 'weapon', 11: 'lock', 9: 'menu', 8: 'hotbar1' };
    // A Tactical battle's own keys and buttons (runtime/reactor_controls.js: the same names and defaults). Until a
    // project binds its own, each stands on the keys and buttons of an ordinary action (TACTICAL_SYMBOLS).
    static TACTICAL_ACTIONS = [
        ['viewLeft', 'Turn the view left'], ['viewRight', 'Turn the view right'],
        ['panUp', 'Move the view up'], ['panDown', 'Move the view down'], ['panLeft', 'Move the view left'], ['panRight', 'Move the view right'],
        ['level', 'Cursor to the next level'],
        ['unit', 'Back to the acting unit'], ['skip', "End a unit's turn (hold: fast-forward)"], ['grapple', 'Show where the grapple reaches']
    ];
    static TACTICAL_SYMBOLS = { viewLeft: 'pageup', viewRight: 'pagedown', level: 'control', unit: 'tab', skip: 'shift' };
    static TACTICAL_VIEW_KEYS = { 87: 'panUp', 65: 'panLeft', 83: 'panDown', 68: 'panRight', 69: 'viewRight', 71: 'grapple' };
    static TACTICAL_VIEW_STOCK = { 87: 'pagedown' };
    static DEFAULT_TACTICAL_KEYS = { 33: 'viewLeft', 81: 'viewLeft', 34: 'viewRight', 69: 'viewRight', 87: 'panUp', 65: 'panLeft', 83: 'panDown', 68: 'panRight', 17: 'level', 18: 'level', 9: 'unit', 16: 'skip', 71: 'grapple' };
    static DEFAULT_TACTICAL_BUTTONS = { 4: 'viewLeft', 5: 'viewRight', 2: 'skip', 11: 'level', 10: 'unit' };
    // The keys of `reactorControls` this page writes; any other (a hand-written key) is kept as it is.
    static MANAGED = ['keys', 'gamepad', 'jump', 'jumpKeys', 'jumpButtons', 'crouchKeys', 'crouchButtons', 'actionKeys', 'actionButtons', 'tacticalKeys', 'tacticalButtons', 'lookSensitivity', 'lookInvert', 'viewZoom'];
    // The look behind or through the player (runtime/reactor_3d.js `lookSetting`): how fast it turns, a multiplier
    // the game holds between these, and whether up and down are swapped. Not keys or buttons: the reset leaves them.
    static LOOK = ['lookSensitivity', 'lookInvert', 'viewZoom'];
    static LOOK_SPEED = { min: 0.1, max: 5, step: 0.1, stock: 1 };

    /** The look speed a value stands for: within the game's range, the stock one for anything that is no number. */
    static lookSpeedOf(value) {
        const n = Number(value), range = DatabaseControlsEditor.LOOK_SPEED;
        if (value === undefined || value === null || value === '' || !Number.isFinite(n)) return range.stock;
        return Math.round(Math.max(range.min, Math.min(range.max, n)) * 100) / 100;
    }
    static DEFAULT_JUMP_KEYS = [32];
    static DEFAULT_JUMP_BUTTONS = [2];
    // Crouch on a 3D map (runtime/reactor_controls.js): Ctrl, as most games crouch, and R3.
    static DEFAULT_CROUCH_KEYS = [17];
    static DEFAULT_CROUCH_BUTTONS = [11];
    static BUTTON_NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'L3', 'R3', 'D-pad Up', 'D-pad Down', 'D-pad Left', 'D-pad Right'];
    static GRAVITY_PRESETS = [['1', 'Earth'], ['0.38', 'Mars'], ['0.166', 'Moon'], ['0.5', 'Low'], ['2', 'Heavy']];
    /** What a long fall does in a battle on the map (ReactorPhysics.BATTLE_FALLS). */
    static BATTLE_FALLS = [['hurt', 'Jump down; past the safe fall it hurts'], ['safe', 'Jump down any height unhurt'], ['off', 'No deeper than the safe fall']];
    /** A jump down that would leave the player's unit with no HP (ReactorPhysics.LETHAL_FALLS). */
    static LETHAL_FALLS = [['ask', 'Ask first'], ['allow', 'Allowed without asking'], ['never', 'Not allowed']];

    constructor(databaseManager, projectController, commonUI, parentEditor) {
        this.databaseManager = databaseManager;
        this.projectController = projectController;
        this.commonUI = commonUI;
        this.parentEditor = parentEditor;
        this._capture = null;
        this._onCaptureKey = event => this.captureKey(event);
        // A click anywhere but the "+" that started it stops listening, keeping the keys as they were.
        this._onCaptureAway = event => {
            if (this._capture && !(event.target && event.target.closest && event.target.closest('.rr-controls-add, .rr-controls-listen'))) { this.stopCapture(); this.render(); }
        };
    }

    _t(text, params) {
        let value = window.I18n ? window.I18n.tText(text) : text;
        for (const [key, replacement] of Object.entries(params || {})) value = value.split(`{${key}}`).join(String(replacement));
        return value;
    }

    system() { return this.databaseManager.getSystem ? this.databaseManager.getSystem() : this.databaseManager.data.system; }

    /** The tactical bindings a set of ordinary ones gives when the project names none (the runtime's `tacticalFrom`). */
    static tacticalFrom(mapper, extras, view) {
        const out = {}, taken = {};
        for (const [code, symbol] of Object.entries(mapper || {})) {
            for (const [name] of DatabaseControlsEditor.TACTICAL_ACTIONS) if (DatabaseControlsEditor.TACTICAL_SYMBOLS[name] === symbol) { out[code] = name; taken[name] = true; }
        }
        for (const [code, name] of Object.entries(extras || {})) if (!taken[name] && mapper[code] === undefined) out[code] = name;
        for (const [code, name] of Object.entries(view || {})) {
            const symbol = (mapper || {})[code];
            if (symbol === undefined || symbol === DatabaseControlsEditor.TACTICAL_VIEW_STOCK[code]) out[code] = name;
        }
        return out;
    }

    /** The controls as the game will have them: the project's, else the stock ones. */
    controls() {
        const own = this.system().reactorControls || {};
        const keys = own.keys && typeof own.keys === 'object' ? Object.assign({}, own.keys) : Object.assign({}, DatabaseControlsEditor.DEFAULT_KEYS);
        const gamepad = own.gamepad && typeof own.gamepad === 'object' ? Object.assign({}, own.gamepad) : Object.assign({}, DatabaseControlsEditor.DEFAULT_GAMEPAD);
        return {
            keys,
            gamepad,
            // A Tactical battle's own, else what the ordinary keys and buttons give it (and follow them until one is changed here).
            tacticalKeysOwn: !!(own.tacticalKeys && typeof own.tacticalKeys === 'object'),
            tacticalButtonsOwn: !!(own.tacticalButtons && typeof own.tacticalButtons === 'object'),
            tacticalKeys: own.tacticalKeys && typeof own.tacticalKeys === 'object' ? Object.assign({}, own.tacticalKeys) : DatabaseControlsEditor.tacticalFrom(keys, null, DatabaseControlsEditor.TACTICAL_VIEW_KEYS),
            tacticalButtons: own.tacticalButtons && typeof own.tacticalButtons === 'object' ? Object.assign({}, own.tacticalButtons)
                : DatabaseControlsEditor.tacticalFrom(gamepad, DatabaseControlsEditor.DEFAULT_TACTICAL_BUTTONS),
            jump: own.jump !== false,
            jumpKeys: Array.isArray(own.jumpKeys) ? own.jumpKeys.map(Number) : DatabaseControlsEditor.DEFAULT_JUMP_KEYS.slice(),
            jumpButtons: Array.isArray(own.jumpButtons) ? own.jumpButtons.map(Number) : DatabaseControlsEditor.DEFAULT_JUMP_BUTTONS.slice(),
            crouchKeys: Array.isArray(own.crouchKeys) ? own.crouchKeys.map(Number) : DatabaseControlsEditor.DEFAULT_CROUCH_KEYS.slice(),
            crouchButtons: Array.isArray(own.crouchButtons) ? own.crouchButtons.map(Number) : DatabaseControlsEditor.DEFAULT_CROUCH_BUTTONS.slice(),
            actionKeys: own.actionKeys && typeof own.actionKeys === 'object' ? Object.assign({}, own.actionKeys) : Object.assign({}, DatabaseControlsEditor.DEFAULT_ACTION_KEYS),
            actionButtons: own.actionButtons && typeof own.actionButtons === 'object' ? Object.assign({}, own.actionButtons) : Object.assign({}, DatabaseControlsEditor.DEFAULT_ACTION_BUTTONS),
            lookSensitivity: DatabaseControlsEditor.lookSpeedOf(own.lookSensitivity),
            lookInvert: own.lookInvert === true,
            // Whether the player may bring the third person view nearer or further off (the mouse wheel, + and -).
            viewZoom: own.viewZoom !== false
        };
    }

    /** Write the controls back, leaving System.json untouched while they are the stock ones. */
    saveControls(controls) {
        const system = this.system();
        const same = (a, b) => JSON.stringify(Object.keys(a).sort().map(k => [k, a[k]])) === JSON.stringify(Object.keys(b).sort().map(k => [k, b[k]]));
        const stock = same(controls.keys, DatabaseControlsEditor.DEFAULT_KEYS) && same(controls.gamepad, DatabaseControlsEditor.DEFAULT_GAMEPAD)
            && controls.jump && JSON.stringify(controls.jumpKeys) === JSON.stringify(DatabaseControlsEditor.DEFAULT_JUMP_KEYS)
            && JSON.stringify(controls.jumpButtons) === JSON.stringify(DatabaseControlsEditor.DEFAULT_JUMP_BUTTONS);
        const own = system.reactorControls && typeof system.reactorControls === 'object' ? system.reactorControls : {};
        const next = {};
        for (const [key, value] of Object.entries(own)) if (!DatabaseControlsEditor.MANAGED.includes(key)) next[key] = value;
        if (!stock) Object.assign(next, { keys: controls.keys, gamepad: controls.gamepad, jump: controls.jump, jumpKeys: controls.jumpKeys, jumpButtons: controls.jumpButtons });
        // Crouch's keys and buttons are stored only where they differ from Ctrl and R3.
        if (controls.crouchKeys && JSON.stringify(controls.crouchKeys) !== JSON.stringify(DatabaseControlsEditor.DEFAULT_CROUCH_KEYS)) next.crouchKeys = controls.crouchKeys;
        if (controls.crouchButtons && JSON.stringify(controls.crouchButtons) !== JSON.stringify(DatabaseControlsEditor.DEFAULT_CROUCH_BUTTONS)) next.crouchButtons = controls.crouchButtons;
        // An Action battle's bindings are stored only where they differ from the stock ones.
        if (controls.actionKeys && !same(controls.actionKeys, DatabaseControlsEditor.DEFAULT_ACTION_KEYS)) next.actionKeys = controls.actionKeys;
        if (controls.actionButtons && !same(controls.actionButtons, DatabaseControlsEditor.DEFAULT_ACTION_BUTTONS)) next.actionButtons = controls.actionButtons;
        // The look's speed and its inversion are stored only where they differ from the game's own (1, not inverted).
        if (DatabaseControlsEditor.lookSpeedOf(controls.lookSensitivity) !== DatabaseControlsEditor.LOOK_SPEED.stock) next.lookSensitivity = DatabaseControlsEditor.lookSpeedOf(controls.lookSensitivity);
        if (controls.lookInvert === true) next.lookInvert = true;
        if (controls.viewZoom === false) next.viewZoom = false;
        // A Tactical battle's are stored only where they differ from what the ordinary keys and buttons give it.
        if (controls.tacticalKeysOwn && controls.tacticalKeys && !same(controls.tacticalKeys, DatabaseControlsEditor.tacticalFrom(controls.keys, null, DatabaseControlsEditor.TACTICAL_VIEW_KEYS))) next.tacticalKeys = controls.tacticalKeys;
        if (controls.tacticalButtonsOwn && controls.tacticalButtons && !same(controls.tacticalButtons, DatabaseControlsEditor.tacticalFrom(controls.gamepad, DatabaseControlsEditor.DEFAULT_TACTICAL_BUTTONS))) next.tacticalButtons = controls.tacticalButtons;
        if (Object.keys(next).length) system.reactorControls = next; else delete system.reactorControls;
        this.databaseManager.mutationGeneration = (this.databaseManager.mutationGeneration || 0) + 1;
        this.parentEditor?._markDatabaseMutation?.();
    }

    physics() {
        return Object.assign({ gravity: 1, jumpHeight: 1.25, fallDamage: false, fallFrom: 6, fallPercent: 10, fallCommonEvent: 0, swim: true, swimDepth: 2.2, splashSe: null, landSe: null, hardLandSe: null, ragdoll: true, mantle: true, mantleReach: 3, stepUp: true, stepUpReach: 1.5, battleClimb: true, climbHeight: 6, climbCost: 0.75, battleFall: 'hurt', lethalFall: 'ask', crouch: true, crouchSpeed: 50, crouchToggle: false }, this.system().reactorPhysics || {});
    }

    /** The variable a long fall's tiles are stored in, as the game reads it (`settings.fallVariable > 0`); 0 for none. */
    static fallVariableOf(physics) {
        const id = Math.floor(Number(physics && physics.fallVariable) || 0);
        return id > 0 ? id : 0;
    }

    /** Sets that variable on the physics settings; none removes the key, so a project that stores nothing has no field. */
    static setFallVariable(physics, value) {
        const id = DatabaseControlsEditor.fallVariableOf({ fallVariable: value });
        if (id) physics.fallVariable = id; else delete physics.fallVariable;
        return physics;
    }

    savePhysics(physics) {
        this.system().reactorPhysics = physics;
        this.databaseManager.mutationGeneration = (this.databaseManager.mutationGeneration || 0) + 1;
        this.parentEditor?._markDatabaseMutation?.();
    }

    /** A key's name as the keyboard shows it. */
    static keyName(code) {
        const names = { 8: 'Backspace', 9: 'Tab', 13: 'Enter', 16: 'Shift', 17: 'Ctrl', 18: 'Alt', 27: 'Esc', 32: 'Space', 33: 'Page Up', 34: 'Page Down',
            35: 'End', 36: 'Home', 37: '←', 38: '↑', 39: '→', 40: '↓', 45: 'Insert', 46: 'Delete', 186: ';', 187: '=', 188: ',', 189: '-', 190: '.', 191: '/', 192: '`', 219: '[', 220: '\\', 221: ']', 222: "'" };
        const n = Number(code);
        if (names[n]) return names[n];
        if (n >= 48 && n <= 57) return String.fromCharCode(n);
        if (n >= 65 && n <= 90) return String.fromCharCode(n);
        if (n >= 96 && n <= 105) return 'Num ' + (n - 96);
        if (n >= 112 && n <= 123) return 'F' + (n - 111);
        return 'Key ' + n;
    }

    static buttonName(index) {
        // Face and shoulder buttons keep their printed names; the D-pad and unnamed buttons are described.
        const tt = text => (typeof window !== 'undefined' && window.I18n ? window.I18n.tText(text) : text);
        const name = DatabaseControlsEditor.BUTTON_NAMES[Number(index)];
        if (!name) return tt('Button {n}').replace('{n}', String(index));
        return name.startsWith('D-pad') ? tt(name) : name;
    }

    showControlsDetail(container) {
        this.container = container;
        this.render();
    }

    render() {
        const container = this.container;
        if (!container) return;
        const tt = text => this._t(text);
        const controls = this.controls();
        const chip = (label, data) => `<span class="rr-controls-chip">${rrEscapeHtml(label)}<button type="button" class="rr-controls-remove" ${data} title="${rrEscapeHtml(tt('Remove'))}" aria-label="${rrEscapeHtml(tt('Remove'))}">×</button></span>`;
        const add = data => `<button type="button" class="rr-btn-chip rr-controls-add" ${data} title="${rrEscapeHtml(tt('Press a key or button to add it'))}">+</button>`;
        const listening = (kind, action) => this._capture && this._capture.kind === kind && this._capture.action === action;
        const keyRow = ([action, label]) => {
            const codes = Object.keys(controls.keys).filter(code => controls.keys[code] === action).map(Number).sort((a, b) => a - b);
            return `<tr><td>${rrEscapeHtml(tt(label))}</td><td>${codes.map(code => chip(DatabaseControlsEditor.keyName(code), `data-kind="key" data-code="${code}"`)).join('')}${listening('key', action) ? `<span class="rr-controls-listen">${rrEscapeHtml(tt('Press a key…'))}</span>` : add(`data-kind="key" data-action="${action}"`)}</td></tr>`;
        };
        const padRow = ([action, label]) => {
            const buttons = Object.keys(controls.gamepad).filter(b => controls.gamepad[b] === action).map(Number).sort((a, b) => a - b);
            return `<tr><td>${rrEscapeHtml(tt(label))}</td><td>${buttons.map(b => chip(DatabaseControlsEditor.buttonName(b), `data-kind="pad" data-code="${b}"`)).join('')}${listening('pad', action) ? `<span class="rr-controls-listen">${rrEscapeHtml(tt('Press a gamepad button…'))}</span>` : add(`data-kind="pad" data-action="${action}"`)}</td></tr>`;
        };
        // An Action battle's rows: their own bindings; a key that does something else outside the battle says what.
        const elsewhere = (map, labels, code) => {
            const action = map[code];
            if (!action) return '';
            const known = labels.find(([name]) => name === action);
            return ` title="${rrEscapeHtml(tt('Elsewhere: {what}').replace('{what}', known ? tt(known[1]) : action))}"`;
        };
        const sharedChip = (label, data, hint) => `<span class="rr-controls-chip${hint ? ' rr-controls-shared' : ''}"${hint}>${rrEscapeHtml(label)}<button type="button" class="rr-controls-remove" ${data} title="${rrEscapeHtml(tt('Remove'))}" aria-label="${rrEscapeHtml(tt('Remove'))}">×</button></span>`;
        const battleLabel = (action, label) => tt(label).replace('{n}', action.replace('hotbar', ''));
        const battleKeyRow = ([action, label]) => {
            const codes = Object.keys(controls.actionKeys).filter(code => controls.actionKeys[code] === action).map(Number).sort((a, b) => a - b);
            return `<tr><td>${rrEscapeHtml(battleLabel(action, label))}</td><td>${codes.map(code => sharedChip(DatabaseControlsEditor.keyName(code), `data-kind="key-action" data-code="${code}"`, elsewhere(controls.keys, DatabaseControlsEditor.ACTIONS, code))).join('')}${listening('key-action', action) ? `<span class="rr-controls-listen">${rrEscapeHtml(tt('Press a key…'))}</span>` : add(`data-kind="key-action" data-action="${action}"`)}</td></tr>`;
        };
        const battlePadRow = ([action, label]) => {
            const buttons = Object.keys(controls.actionButtons).filter(b => controls.actionButtons[b] === action).map(Number).sort((a, b) => a - b);
            return `<tr><td>${rrEscapeHtml(battleLabel(action, label))}</td><td>${buttons.map(b => sharedChip(DatabaseControlsEditor.buttonName(b), `data-kind="pad-action" data-code="${b}"`, elsewhere(controls.gamepad, DatabaseControlsEditor.PAD_ACTIONS, b))).join('')}${listening('pad-action', action) ? `<span class="rr-controls-listen">${rrEscapeHtml(tt('Press a gamepad button…'))}</span>` : add(`data-kind="pad-action" data-action="${action}"`)}</td></tr>`;
        };
        const tacticalKeyRow = ([action, label]) => {
            const codes = Object.keys(controls.tacticalKeys).filter(code => controls.tacticalKeys[code] === action).map(Number).sort((a, b) => a - b);
            return `<tr><td>${rrEscapeHtml(tt(label))}</td><td>${codes.map(code => sharedChip(DatabaseControlsEditor.keyName(code), `data-kind="key-tactical" data-code="${code}"`, elsewhere(controls.keys, DatabaseControlsEditor.ACTIONS, code))).join('')}${listening('key-tactical', action) ? `<span class="rr-controls-listen">${rrEscapeHtml(tt('Press a key…'))}</span>` : add(`data-kind="key-tactical" data-action="${action}"`)}</td></tr>`;
        };
        const tacticalPadRow = ([action, label]) => {
            const buttons = Object.keys(controls.tacticalButtons).filter(b => controls.tacticalButtons[b] === action).map(Number).sort((a, b) => a - b);
            return `<tr><td>${rrEscapeHtml(tt(label))}</td><td>${buttons.map(b => sharedChip(DatabaseControlsEditor.buttonName(b), `data-kind="pad-tactical" data-code="${b}"`, elsewhere(controls.gamepad, DatabaseControlsEditor.PAD_ACTIONS, b))).join('')}${listening('pad-tactical', action) ? `<span class="rr-controls-listen">${rrEscapeHtml(tt('Press a gamepad button…'))}</span>` : add(`data-kind="pad-tactical" data-action="${action}"`)}</td></tr>`;
        };
        const subhead = text => `<tr class="rr-controls-subhead"><th colspan="2">${rrEscapeHtml(tt(text))}</th></tr>`;
        const jumpRow = (kind, list, name) => `<tr class="rr-controls-jump"><td>${rrEscapeHtml(tt('Jump (3D maps)'))}</td><td>${list.map(code => chip(name(code), `data-kind="${kind}-jump" data-code="${code}"`)).join('')}${listening(kind + '-jump', 'jump') ? `<span class="rr-controls-listen">${rrEscapeHtml(tt(kind === 'key' ? 'Press a key…' : 'Press a gamepad button…'))}</span>` : add(`data-kind="${kind}-jump" data-action="jump"`)}</td></tr>`;
        const crouchRow = (kind, list, name) => `<tr class="rr-controls-jump"><td>${rrEscapeHtml(tt('Crouch (3D maps)'))}</td><td>${list.map(code => chip(name(code), `data-kind="${kind}-crouch" data-code="${code}"`)).join('')}${listening(kind + '-crouch', 'crouch') ? `<span class="rr-controls-listen">${rrEscapeHtml(tt(kind === 'key' ? 'Press a key…' : 'Press a gamepad button…'))}</span>` : add(`data-kind="${kind}-crouch" data-action="crouch"`)}</td></tr>`;
        container.innerHTML = `
            <div class="rr-controls">
                ${this._moved ? `<div class="rr-controls-moved" role="status">${rrEscapeHtml(tt('{key} was {from}. It is now {to}.').replace('{key}', this._moved.key).replace('{from}', this._moved.from).replace('{to}', this._moved.to))}</div>` : ''}
                <div class="database-section rr-controls-card">
                    <div class="database-section-header" data-section-key="keyboard">${rrEscapeHtml(tt('Keyboard'))}</div>
                    <div class="database-section-content">
                        <table class="rr-controls-table"><tbody>${DatabaseControlsEditor.ACTIONS.map(keyRow).join('')}${jumpRow('key', controls.jumpKeys, DatabaseControlsEditor.keyName)}${crouchRow('key', controls.crouchKeys, DatabaseControlsEditor.keyName)}</tbody></table>
                        <div class="rr-controls-note">${rrEscapeHtml(tt('Jump keys jump only on 3D maps; everywhere else they keep what they do above (Space confirms in menus).') + ' ' + tt('Crouch keys likewise crouch only on 3D maps, where crouching is on.'))}</div>
                    </div>
                </div>
                <div class="database-section rr-controls-card">
                    <div class="database-section-header" data-section-key="gamepad">${rrEscapeHtml(tt('Gamepad'))}</div>
                    <div class="database-section-content">
                        <table class="rr-controls-table"><tbody>${DatabaseControlsEditor.PAD_ACTIONS.map(padRow).join('')}${jumpRow('pad', controls.jumpButtons, DatabaseControlsEditor.buttonName)}${crouchRow('pad', controls.crouchButtons, DatabaseControlsEditor.buttonName)}</tbody></table>
                        <button type="button" class="rr-btn-secondary rr-controls-reset">${rrEscapeHtml(tt('Reset keys and buttons to the defaults'))}</button>
                    </div>
                </div>
                <div class="database-section rr-controls-card">
                    <div class="database-section-header" data-section-key="action-battles">${rrEscapeHtml(tt('Action and First Person Battles'))}</div>
                    <div class="database-section-content">
                        <table class="rr-controls-table"><tbody>${subhead('Keyboard')}${DatabaseControlsEditor.BATTLE_ACTIONS.map(battleKeyRow).join('')}${subhead('Gamepad')}${DatabaseControlsEditor.BATTLE_PAD_ACTIONS.map(battlePadRow).join('')}</tbody></table>
                        <div class="rr-controls-note">${rrEscapeHtml(tt('While an Action battle runs, these keys and buttons do this in place of what they do elsewhere. The left and right mouse buttons attack and aim as well.'))}</div>
                        <div class="rr-controls-form rr-controls-look">
                            <label>${rrEscapeHtml(tt('Look speed'))}</label><div><input type="number" class="database-field-value rr-controls-look-speed" min="${DatabaseControlsEditor.LOOK_SPEED.min}" max="${DatabaseControlsEditor.LOOK_SPEED.max}" step="${DatabaseControlsEditor.LOOK_SPEED.step}" value="${controls.lookSensitivity}"> <span class="rr-controls-unit">×</span></div>
                            <label class="rr-controls-check"><input type="checkbox" class="rr-controls-look-invert"${controls.lookInvert ? ' checked' : ''}> ${rrEscapeHtml(tt('Invert look'))}</label>
                            <label class="rr-controls-check" title="${rrEscapeHtml(tt('The mouse wheel, or the + and - keys, move the third person camera nearer or further away. The choice is kept with the player’s options.'))}"><input type="checkbox" class="rr-controls-view-zoom"${controls.viewZoom ? ' checked' : ''}> ${rrEscapeHtml(tt('Players can zoom the third person view'))}</label>
                        </div>
                    </div>
                </div>
                <div class="database-section rr-controls-card rr-controls-tactical">
                    <div class="database-section-header" data-section-key="tactical-battles">${rrEscapeHtml(tt('Tactical Battles'))}</div>
                    <div class="database-section-content">
                        <table class="rr-controls-table"><tbody>${subhead('Keyboard')}${DatabaseControlsEditor.TACTICAL_ACTIONS.map(tacticalKeyRow).join('')}${subhead('Gamepad')}${DatabaseControlsEditor.TACTICAL_ACTIONS.map(tacticalPadRow).join('')}</tbody></table>
                        <div class="rr-controls-note">${rrEscapeHtml(tt('While a Tactical battle runs, these keys and buttons do this in place of what they do elsewhere.'))}</div>
                    </div>
                </div>
            </div>`;
        this.bind();
    }


    /** The Physics and Swimming cards of 3D maps, as HTML: game rules, shown in System 2. */
    physicsCards() {
        const tt = text => this._t(text);
        const controls = this.controls(), physics = this.physics();
        const commonEvents = [[0, tt('(none)')]].concat((this.databaseManager.data.commonEvents || []).filter(Boolean).map(e => [e.id, `${String(e.id).padStart(4, '0')}: ${e.name || ''}`]));
        // The variable the game sets to the tiles fallen before that common event runs (`reactorPhysics.fallVariable`).
        // One the project no longer has stays listed by number, so opening the page does not change it.
        const fallVariable = DatabaseControlsEditor.fallVariableOf(this.system().reactorPhysics);
        const names = (this.system().variables || []);
        const variables = [[0, tt('(none)')]].concat(Array.from({ length: Math.max(names.length - 1, fallVariable, 0) }, (_, index) => [index + 1, `${String(index + 1).padStart(4, '0')}: ${names[index + 1] || ''}`]));
        const presetValue = DatabaseControlsEditor.GRAVITY_PRESETS.some(([v]) => Number(v) === Number(physics.gravity)) ? String(DatabaseControlsEditor.GRAVITY_PRESETS.find(([v]) => Number(v) === Number(physics.gravity))[0]) : 'custom';
        return `
                <div class="database-section rr-controls-card">
                    <div class="database-section-header" data-section-key="physics-3d-maps">${rrEscapeHtml(tt('Physics (3D maps)'))}</div>
                    <div class="database-section-content rr-controls-form">
                        <label class="rr-controls-check"><input type="checkbox" class="rr-controls-jumpon"${controls.jump ? ' checked' : ''}> ${rrEscapeHtml(tt('Players can jump'))}</label>
                        <label>${rrEscapeHtml(tt('Jump height'))}</label><div><input type="number" class="database-field-value rr-controls-num" data-field="jumpHeight" min="0" max="20" step="0.05" value="${physics.jumpHeight}"> <span class="rr-controls-unit">${rrEscapeHtml(tt('tiles'))}</span></div>
                        <label class="rr-controls-check"><input type="checkbox" class="rr-controls-crouchon"${physics.crouch !== false ? ' checked' : ''}> ${rrEscapeHtml(tt('Players can crouch'))}</label>
                        <label>${rrEscapeHtml(tt('Speed crouched'))}</label><div><input type="number" class="database-field-value rr-controls-num" data-field="crouchSpeed" min="10" max="100" step="5" value="${physics.crouchSpeed}"> <span class="rr-controls-unit">${rrEscapeHtml(tt('% of walking'))}</span></div>
                        <label>${rrEscapeHtml(tt('Crouch key'))}</label><select class="database-field-value rr-controls-crouchmode" title="${rrEscapeHtml(tt(physics.crouchToggle ? 'Press to go down, press again to stand' : 'Hold to stay down'))}"><option value="hold"${physics.crouchToggle ? '' : ' selected'} title="${rrEscapeHtml(tt('Hold to stay down'))}">${rrEscapeHtml(tt('Hold'))}</option><option value="toggle"${physics.crouchToggle ? ' selected' : ''} title="${rrEscapeHtml(tt('Press to go down, press again to stand'))}">${rrEscapeHtml(tt('Toggle'))}</option></select>
                        <label class="rr-controls-check"><input type="checkbox" class="rr-controls-mantle"${physics.mantle !== false ? ' checked' : ''}> ${rrEscapeHtml(tt('Climb onto ledges within reach'))}</label>
                        <label>${rrEscapeHtml(tt('Reach above a jump'))}</label><div><input type="number" class="database-field-value rr-controls-num" data-field="mantleReach" min="0" max="20" step="0.25" value="${physics.mantleReach}"> <span class="rr-controls-unit">${rrEscapeHtml(tt('tiles'))}</span></div>
                        <label class="rr-controls-check"><input type="checkbox" class="rr-controls-stepup"${physics.stepUp !== false ? ' checked' : ''}> ${rrEscapeHtml(tt('Climb low ledges by walking into them'))}</label>
                        <label>${rrEscapeHtml(tt('Height climbed by walking'))}</label><div><input type="number" class="database-field-value rr-controls-num" data-field="stepUpReach" min="0" max="20" step="0.25" value="${physics.stepUpReach}"> <span class="rr-controls-unit">${rrEscapeHtml(tt('tiles'))}</span></div>
                        <label>${rrEscapeHtml(tt('Gravity'))}</label><div class="rr-controls-inline"><select class="database-field-value rr-controls-gravity">${DatabaseControlsEditor.GRAVITY_PRESETS.map(([v, l]) => `<option value="${v}"${presetValue === v ? ' selected' : ''}>${rrEscapeHtml(tt(l))}</option>`).join('')}<option value="custom"${presetValue === 'custom' ? ' selected' : ''}>${rrEscapeHtml(tt('Custom'))}</option></select>
                            <input type="number" class="database-field-value rr-controls-num" data-field="gravity" min="0.01" max="10" step="0.01" value="${physics.gravity}"> <span class="rr-controls-unit">${rrEscapeHtml(tt('× Earth'))}</span></div>
                        <label class="rr-controls-check"><input type="checkbox" class="rr-controls-fall"${physics.fallDamage ? ' checked' : ''}> ${rrEscapeHtml(tt('Long falls hurt'))}</label>
                        <label>${rrEscapeHtml(tt('Safe fall'))}</label><div><input type="number" class="database-field-value rr-controls-num" data-field="fallFrom" min="0" max="200" step="1" value="${physics.fallFrom}"> <span class="rr-controls-unit">${rrEscapeHtml(tt('tiles'))}</span></div>
                        <label>${rrEscapeHtml(tt('Damage per tile beyond'))}</label><div><input type="number" class="database-field-value rr-controls-num" data-field="fallPercent" min="0" max="100" step="1" value="${physics.fallPercent}"> <span class="rr-controls-unit">${rrEscapeHtml(tt('% of max HP'))}</span></div>
                        <label>${rrEscapeHtml(tt('Landing sound'))}</label><div class="rr-controls-inline"><button type="button" class="rr-btn-secondary rr-controls-sound" data-field="landSe" data-title="Landing sound">${rrEscapeHtml(physics.landSe && physics.landSe.name ? physics.landSe.name : tt('(none)'))}</button></div>
                        <label>${rrEscapeHtml(tt('Hard landing sound'))}</label><div class="rr-controls-inline"><button type="button" class="rr-btn-secondary rr-controls-sound" data-field="hardLandSe" data-title="Hard landing sound">${rrEscapeHtml(physics.hardLandSe && physics.hardLandSe.name ? physics.hardLandSe.name : tt('(none)'))}</button></div>
                        <label class="rr-controls-check"><input type="checkbox" class="rr-controls-ragdoll"${physics.ragdoll !== false ? ' checked' : ''}> ${rrEscapeHtml(tt('Go limp on a fatal fall'))}</label>
                        <label>${rrEscapeHtml(tt('Or run a common event'))}</label><select class="database-field-value rr-controls-event">${commonEvents.map(([id, name]) => `<option value="${id}"${Number(physics.fallCommonEvent) === Number(id) ? ' selected' : ''}>${rrEscapeHtml(name)}</option>`).join('')}</select>
                        <label>${rrEscapeHtml(tt('Store the tiles fallen in variable'))}</label><select class="database-field-value rr-controls-fallvariable" title="${rrEscapeHtml(tt('Set just before the common event runs: the tiles fallen beyond the safe fall.'))}">${variables.map(([id, name]) => `<option value="${id}"${fallVariable === Number(id) ? ' selected' : ''}>${rrEscapeHtml(name)}</option>`).join('')}</select>
                        <label class="rr-controls-check"><input type="checkbox" class="rr-controls-climb"${physics.battleClimb !== false ? ' checked' : ''}> ${rrEscapeHtml(tt('Battlers climb walls without a ladder'))}</label>
                        <label>${rrEscapeHtml(tt('Highest wall climbed'))}</label><div><input type="number" class="database-field-value rr-controls-num" data-field="climbHeight" min="0" max="50" step="0.5" value="${physics.climbHeight}"> <span class="rr-controls-unit">${rrEscapeHtml(tt('tiles'))}</span></div>
                        <label>${rrEscapeHtml(tt('Climb cost'))}</label><div><input type="number" class="database-field-value rr-controls-num" data-field="climbCost" min="0" max="10" step="0.25" value="${physics.climbCost}"> <span class="rr-controls-unit">${rrEscapeHtml(tt('move per tile climbed'))}</span></div>
                        <label>${rrEscapeHtml(tt('Long falls in battles'))}</label><select class="database-field-value rr-controls-battlefall">${DatabaseControlsEditor.BATTLE_FALLS.map(([v, l]) => `<option value="${v}"${(physics.battleFall || 'hurt') === v ? ' selected' : ''}>${rrEscapeHtml(tt(l))}</option>`).join('')}</select>
                        <label>${rrEscapeHtml(tt('Lethal jumps'))}</label><select class="database-field-value rr-controls-lethalfall">${DatabaseControlsEditor.LETHAL_FALLS.map(([v, l]) => `<option value="${v}"${(physics.lethalFall || 'ask') === v ? ' selected' : ''}>${rrEscapeHtml(tt(l))}</option>`).join('')}</select>
                        <div class="rr-controls-note rr-controls-span">${rrEscapeHtml(tt('Gravity 1 is Earth. A map can set its own in Map Properties › Physics (the Moon, a low-gravity station).') + ' ' + tt('A ledge higher than a jump and within the reach is grabbed and climbed: press Jump while walking into it.') + ' ' + tt('A ledge up to the height climbed by walking is climbed or stepped down by walking into it for a moment.'))}</div>
                    </div>
                </div>
                <div class="database-section rr-controls-card">
                    <div class="database-section-header" data-section-key="swimming-3d-maps">${rrEscapeHtml(tt('Swimming (3D maps)'))}</div>
                    <div class="database-section-content rr-controls-form">
                        <label class="rr-controls-check"><input type="checkbox" class="rr-controls-swim"${physics.swim !== false ? ' checked' : ''}> ${rrEscapeHtml(tt('Players can swim in deep water'))}</label>
                        <label>${rrEscapeHtml(tt('Float depth'))}</label><div><input type="number" class="database-field-value rr-controls-num" data-field="swimDepth" min="0.2" max="20" step="0.1" value="${physics.swimDepth}"> <span class="rr-controls-unit">${rrEscapeHtml(tt('tiles under the surface'))}</span></div>
                        <label>${rrEscapeHtml(tt('Splash sound'))}</label><div class="rr-controls-inline"><button type="button" class="rr-btn-secondary rr-controls-sound" data-field="splashSe" data-title="Splash sound">${rrEscapeHtml(physics.splashSe && physics.splashSe.name ? physics.splashSe.name : tt('(none)'))}</button></div>
                        <div class="rr-controls-note rr-controls-span">${rrEscapeHtml(tt('Shallower water is waded; deeper water is swum. Dash dives, Jump rises; at the surface Jump leaps out.'))}</div>
                    </div>
                </div>`;
    }

    /** Shows the Physics and Swimming cards in `host` (System 2's column) and keeps them there as they change. */
    showPhysicsIn(host) {
        this.physicsHost = host;
        this.renderPhysics(true);
    }

    /** Draws the cards again where they were shown, unless that page has gone (`first`: it is being built). */
    renderPhysics(first = false) {
        const host = this.physicsHost;
        if (!host || (!first && !host.isConnected)) return;
        host.innerHTML = this.physicsCards();
        this.bindPhysics(host);
    }

    /** A physics sound (splash, landing, hard landing): any sound effect of the project, or none. */
    pickSound(field, title) {
        const pc = this.projectController;
        const project = pc && (pc.getCurrentProject ? pc.getCurrentProject() : pc.currentProject);
        if (!project?.path || typeof RRAudioPickerModal === 'undefined' || typeof RRAssetFiles === 'undefined') return;
        let files = [];
        try { files = RRAssetFiles.listUnique(require('path').join(project.path, 'audio', 'se'), RRAssetFiles.AUDIO_EXTENSIONS); } catch (error) { console.error('Error reading se folder:', error); return; }
        const current = this.physics()[field] || { name: '', volume: 90, pitch: 100, pan: 0 };
        RRAudioPickerModal.open({
            title: this._t(title),
            folderLabel: 'SE',
            files,
            selected: current.name || '',
            levels: { volume: current.volume, pitch: current.pitch, pan: current.pan },
            loopDefault: false,
            zIndex: 21000,
            onOk: result => {
                const p = this.physics();
                p[field] = result && result.name ? { name: result.name, volume: result.volume, pitch: result.pitch, pan: result.pan } : null;
                this.savePhysics(p);
                this.renderPhysics();
            }
        });
    }

    bind() {
        const root = this.container;
        root.querySelectorAll('.rr-controls-add').forEach(button => button.addEventListener('click', () => this.startCapture(button.dataset.kind, button.dataset.action)));
        root.querySelectorAll('.rr-controls-remove').forEach(button => button.addEventListener('click', () => this.remove(button.dataset.kind, Number(button.dataset.code))));
        root.querySelector('.rr-controls-reset').addEventListener('click', () => {
            const system = this.system();
            this._moved = null;
            const jump = this.controls().jump;
            const kept = {};
            for (const [key, value] of Object.entries(system.reactorControls || {})) if (!DatabaseControlsEditor.MANAGED.includes(key) || DatabaseControlsEditor.LOOK.includes(key)) kept[key] = value;
            if (!jump) kept.jump = false;
            if (Object.keys(kept).length) system.reactorControls = kept; else delete system.reactorControls;
            this.databaseManager.mutationGeneration = (this.databaseManager.mutationGeneration || 0) + 1;
            this.parentEditor?._markDatabaseMutation?.();
            this.render();
        });
        const speed = root.querySelector('.rr-controls-look-speed');
        if (speed) speed.addEventListener('change', () => {
            const c = this.controls();
            // A cleared field keeps the speed it had.
            if (speed.value.trim() !== '' && Number.isFinite(Number(speed.value))) { c.lookSensitivity = DatabaseControlsEditor.lookSpeedOf(speed.value); this.saveControls(c); }
            speed.value = c.lookSensitivity;
        });
        const invert = root.querySelector('.rr-controls-look-invert');
        if (invert) invert.addEventListener('change', () => { const c = this.controls(); c.lookInvert = invert.checked; this.saveControls(c); });
        const zoom = root.querySelector('.rr-controls-view-zoom');
        if (zoom) zoom.addEventListener('change', () => { const c = this.controls(); c.viewZoom = zoom.checked; this.saveControls(c); });
    }

    /** The Physics and Swimming cards' controls, wherever they stand. */
    bindPhysics(root) {
        root.querySelector('.rr-controls-jumpon').addEventListener('change', event => { const c = this.controls(); c.jump = event.target.checked; this.saveControls(c); });
        root.querySelector('.rr-controls-fall').addEventListener('change', event => { const p = this.physics(); p.fallDamage = event.target.checked; this.savePhysics(p); });
        root.querySelector('.rr-controls-swim').addEventListener('change', event => { const p = this.physics(); p.swim = event.target.checked; this.savePhysics(p); });
        root.querySelectorAll('.rr-controls-sound').forEach(button => button.addEventListener('click', () => this.pickSound(button.dataset.field, button.dataset.title)));
        root.querySelector('.rr-controls-ragdoll').addEventListener('change', event => { const p = this.physics(); p.ragdoll = event.target.checked; this.savePhysics(p); });
        root.querySelector('.rr-controls-mantle').addEventListener('change', event => { const p = this.physics(); p.mantle = event.target.checked; this.savePhysics(p); });
        root.querySelector('.rr-controls-crouchon').addEventListener('change', event => { const p = this.physics(); p.crouch = event.target.checked; this.savePhysics(p); });
        root.querySelector('.rr-controls-crouchmode').addEventListener('change', event => { const p = this.physics(); p.crouchToggle = event.target.value === 'toggle'; this.savePhysics(p); });
        root.querySelector('.rr-controls-stepup').addEventListener('change', event => { const p = this.physics(); p.stepUp = event.target.checked; this.savePhysics(p); });
        root.querySelector('.rr-controls-climb').addEventListener('change', event => { const p = this.physics(); p.battleClimb = event.target.checked; this.savePhysics(p); });
        root.querySelector('.rr-controls-battlefall').addEventListener('change', event => { const p = this.physics(); p.battleFall = event.target.value; this.savePhysics(p); });
        root.querySelector('.rr-controls-lethalfall').addEventListener('change', event => { const p = this.physics(); p.lethalFall = event.target.value; this.savePhysics(p); });
        root.querySelector('.rr-controls-event').addEventListener('change', event => { const p = this.physics(); p.fallCommonEvent = Math.max(0, Number(event.target.value) || 0); this.savePhysics(p); });
        root.querySelector('.rr-controls-fallvariable')?.addEventListener('change', event => { this.savePhysics(DatabaseControlsEditor.setFallVariable(this.physics(), event.target.value)); });
        root.querySelector('.rr-controls-gravity').addEventListener('change', event => {
            if (event.target.value === 'custom') return;
            const p = this.physics(); p.gravity = Number(event.target.value); this.savePhysics(p);
            root.querySelector('.rr-controls-num[data-field="gravity"]').value = p.gravity;
        });
        root.querySelectorAll('.rr-controls-num').forEach(input => input.addEventListener('change', () => {
            const p = this.physics();
            const n = Number(input.value);
            // A cleared field keeps the value it had (Number('') is 0: no jumping, the least gravity).
            if (input.value.trim() === '' || !Number.isFinite(n)) { input.value = p[input.dataset.field] ?? ''; return; }
            p[input.dataset.field] = Math.max(Number(input.min), Math.min(Number(input.max), n));
            this.savePhysics(p);
            if (input.dataset.field === 'gravity') this.renderPhysics();
        }));
    }

    remove(kind, code) {
        const c = this.controls();
        this._moved = null;
        if (kind === 'key') delete c.keys[code];
        else if (kind === 'pad') delete c.gamepad[code];
        else if (kind === 'key-action') delete c.actionKeys[code];
        else if (kind === 'pad-action') delete c.actionButtons[code];
        else if (kind === 'key-tactical') { delete c.tacticalKeys[code]; c.tacticalKeysOwn = true; }
        else if (kind === 'pad-tactical') { delete c.tacticalButtons[code]; c.tacticalButtonsOwn = true; }
        else if (kind === 'key-jump') c.jumpKeys = c.jumpKeys.filter(k => k !== code);
        else if (kind === 'pad-jump') c.jumpButtons = c.jumpButtons.filter(k => k !== code);
        else if (kind === 'key-crouch') c.crouchKeys = c.crouchKeys.filter(k => k !== code);
        else if (kind === 'pad-crouch') c.crouchButtons = c.crouchButtons.filter(k => k !== code);
        this.saveControls(c);
        this.render();
    }

    /** Listen for the next key (or gamepad button) and give it to an action. */
    startCapture(kind, action) {
        this.stopCapture();
        this._capture = { kind, action };
        this.render();
        if (kind.startsWith('key')) document.addEventListener('keydown', this._onCaptureKey, true);
        else this._padTimer = setInterval(() => this.pollPad(), 50);
        document.addEventListener('pointerdown', this._onCaptureAway, true);
    }

    stopCapture() {
        document.removeEventListener('keydown', this._onCaptureKey, true);
        document.removeEventListener('pointerdown', this._onCaptureAway, true);
        clearInterval(this._padTimer);
        this._padTimer = null;
        this._capture = null;
    }

    captureKey(event) {
        if (!this._capture) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        // keyCode is what Input.keyMapper is keyed by; `code` stands in when a keyboard layer leaves it 0.
        const byCode = { Space: 32, Enter: 13, Escape: 27, Tab: 9, ShiftLeft: 16, ShiftRight: 16, ControlLeft: 17, ControlRight: 17, AltLeft: 18, AltRight: 18,
            ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, PageUp: 33, PageDown: 34, Insert: 45, Delete: 46, Home: 36, End: 35, Backspace: 8 };
        let code = event.keyCode || byCode[event.code] || 0;
        if (!code && /^Key[A-Z]$/.test(event.code || '')) code = event.code.charCodeAt(3);
        if (!code && /^Digit[0-9]$/.test(event.code || '')) code = 48 + Number(event.code.slice(5));
        if (!code) return;
        // Escape stops listening; only Cancel / Menu, whose key it is, takes it.
        if (code === 27 && !(this._capture.kind === 'key' && this._capture.action === 'escape')) { this.stopCapture(); this.render(); return; }
        this.assign(this._capture.kind, this._capture.action, code);
    }

    pollPad() {
        if (!this._capture || !navigator.getGamepads) return;
        for (const pad of navigator.getGamepads()) {
            if (!pad) continue;
            const index = pad.buttons.findIndex(b => b && b.pressed);
            if (index >= 0) { this.assign(this._capture.kind, this._capture.action, index); return; }
        }
    }

    /** A key or button goes to one action (it leaves any other); a jump key keeps its other action. */
    /** The binding `code` leaves when it goes to `action`, named for the page's note; null when it had none. */
    moved(c, kind, action, code) {
        const tables = {
            key: [c.keys, DatabaseControlsEditor.ACTIONS, DatabaseControlsEditor.keyName],
            pad: [c.gamepad, DatabaseControlsEditor.PAD_ACTIONS, DatabaseControlsEditor.buttonName],
            'key-action': [c.actionKeys, DatabaseControlsEditor.BATTLE_ACTIONS, DatabaseControlsEditor.keyName],
            'pad-action': [c.actionButtons, DatabaseControlsEditor.BATTLE_PAD_ACTIONS, DatabaseControlsEditor.buttonName],
            'key-tactical': [c.tacticalKeys, DatabaseControlsEditor.TACTICAL_ACTIONS, DatabaseControlsEditor.keyName],
            'pad-tactical': [c.tacticalButtons, DatabaseControlsEditor.TACTICAL_ACTIONS, DatabaseControlsEditor.buttonName]
        };
        const table = tables[kind];
        if (!table || !table[0][code] || table[0][code] === action) return null;
        const label = name => {
            const known = table[1].find(([id]) => id === name);
            return known ? this._t(known[1]).replace('{n}', String(name).replace('hotbar', '')) : String(name);
        };
        return { key: table[2](code), from: label(table[0][code]), to: label(action) };
    }

    assign(kind, action, code) {
        const c = this.controls();
        this._moved = this.moved(c, kind, action, Number(code));
        if (kind === 'key') c.keys[code] = action;
        else if (kind === 'pad') c.gamepad[code] = action;
        else if (kind === 'key-action') c.actionKeys[code] = action;
        else if (kind === 'pad-action') c.actionButtons[code] = action;
        else if (kind === 'key-tactical') { c.tacticalKeys[code] = action; c.tacticalKeysOwn = true; }
        else if (kind === 'pad-tactical') { c.tacticalButtons[code] = action; c.tacticalButtonsOwn = true; }
        else if (kind === 'key-jump' && !c.jumpKeys.includes(code)) c.jumpKeys.push(code);
        else if (kind === 'pad-jump' && !c.jumpButtons.includes(code)) c.jumpButtons.push(code);
        else if (kind === 'key-crouch' && !c.crouchKeys.includes(code)) c.crouchKeys.push(code);
        else if (kind === 'pad-crouch' && !c.crouchButtons.includes(code)) c.crouchButtons.push(code);
        this.stopCapture();
        this.saveControls(c);
        this.render();
    }

    detach() { this.stopCapture(); this._moved = null; }
}

if (typeof module !== 'undefined' && module.exports) module.exports = DatabaseControlsEditor;
