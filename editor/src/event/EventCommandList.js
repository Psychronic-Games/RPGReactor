// Event command codes that take no parameters — editing them via double-click
// is meaningless, so editCommand returns early instead of showing a placeholder alert.
const NO_PARAM_EVENT_CODES = new Set([
    109, // Skip
    115, // Exit Event Processing
    206, // Get on/off Vehicle
    214, // Erase Event
    217, // Gather Followers
    243, // Save BGM
    244, // Replay BGM
    340, // Abort Battle
    351, // Open Menu Screen
    352, // Open Save Screen
    353, // Game Over
    354  // Return to Title Screen
]);

/**
 * Every command whose dialog is "open it with the command, take one command
 * back" -- one editor, one command in, one command out, no continuation lines
 * and no branch structure. Data rather than a chain of `if (code === N)`,
 * because two hosts dispatch these: the map event list in this file, and
 * DatabaseTroopEditor for a troop page's battle events. Keeping two chains in
 * step by hand did not work -- Force Action reached the troop editor and the
 * eight commands beside it did not, so a troop page offered them in the picker
 * and then showed a raw JSON textarea of their parameters instead of a dialog.
 *
 * The value names the editor property on an EventCommandList instance. A third
 * element, where present, is the options argument that dialog takes.
 */
const SIMPLE_COMMAND_EDITORS = {
    103: ['inputNumberEditor'],
    104: ['selectItemEditor'],
    113: ['breakLoopEditor'],
    117: ['commonEventEditor'],
    118: ['labelEditor'],
    119: ['jumpToLabelEditor'],
    121: ['switchesEditor'],
    122: ['variablesEditor'],
    123: ['controlSelfSwitchEditor'],
    124: ['controlTimerEditor'],
    125: ['goldEditor'],
    126: ['changeItemsEditor'],
    127: ['changeWeaponsEditor'],
    128: ['changeArmorsEditor'],
    129: ['changePartyMemberEditor'],
    134: ['toggleCommandEditor', { code: 134, title: 'Change Save Access', option0: 'Disable', option1: 'Enable' }],
    135: ['toggleCommandEditor', { code: 135, title: 'Change Menu Access', option0: 'Disable', option1: 'Enable' }],
    136: ['toggleCommandEditor', { code: 136, title: 'Change Encounter', option0: 'Disable', option1: 'Enable' }],
    137: ['toggleCommandEditor', { code: 137, title: 'Change Formation Access', option0: 'Disable', option1: 'Enable' }],
    138: ['changeWindowColorEditor'],
    140: ['changeVehicleBGMEditor'],
    201: ['transferPlayerEditor'],
    202: ['setVehicleLocationEditor'],
    203: ['setEventLocationEditor'],
    204: ['scrollMapEditor'],
    211: ['changeTransparencyEditor'],
    212: ['showAnimationEditor'],
    216: ['toggleCommandEditor', { code: 216, title: 'Change Player Followers', option0: 'Show', option1: 'Hide' }],
    221: ['fadeScreenEditor', { code: 221 }],
    222: ['fadeScreenEditor', { code: 222 }],
    223: ['tintScreenEditor'],
    224: ['flashScreenEditor'],
    225: ['shakeScreenEditor'],
    230: ['waitEditor'],
    231: ['showPictureEditor'],
    233: ['rotatePictureEditor'],
    234: ['tintPictureEditor'],
    235: ['erasePictureEditor'],
    236: ['setWeatherEffectEditor'],
    261: ['playMovieEditor'],
    281: ['toggleCommandEditor', { code: 281, title: 'Change Map Name Display', option0: 'Enable', option1: 'Disable' }],
    282: ['changeTilesetEditor'],
    283: ['changeBattleBackgroundEditor'],
    284: ['changeParallaxEditor'],
    285: ['getLocationInfoEditor'],
    301: ['battleProcessingEditor'],
    303: ['nameInputProcessingEditor'],
    311: ['changeHPEditor'],
    312: ['changeMPEditor'],
    313: ['changeStateEditor'],
    314: ['recoverAllEditor'],
    315: ['changeEXPEditor'],
    316: ['changeLevelEditor'],
    317: ['changeParameterEditor'],
    318: ['changeSkillEditor'],
    319: ['changeEquipmentEditor'],
    320: ['changeNameEditor'],
    321: ['changeClassEditor'],
    322: ['changeActorImagesEditor'],
    323: ['changeVehicleImageEditor'],
    324: ['changeNicknameEditor'],
    325: ['changeProfileEditor'],
    326: ['changeTPEditor'],
    331: ['changeEnemyHPEditor'],
    332: ['changeEnemyMPEditor'],
    333: ['changeEnemyStateEditor'],
    334: ['enemyRecoverAllEditor'],
    335: ['enemyAppearEditor'],
    336: ['enemyTransformEditor'],
    337: ['showBattleAnimationEditor'],
    339: ['forceActionEditor'],
    342: ['changeEnemyTPEditor']
};

// Undo and redo states per command array; see EventCommandList.trackHistory.
const COMMAND_LIST_HISTORY = new WeakMap();

/**
 * EventCommandList - Manages the interactive command list
 */
class EventCommandList {
    constructor(eventEditor) {
        this.eventEditor = eventEditor;
        this.commandPicker = new EventCommandPicker();
        this.playModelAnimationEditor = new PlayModelAnimationEditor();
        this.callUserInterfaceEditor = new CallUserInterfaceEditor();
        this.vehicleCommandEditor = typeof VehicleCommandEditor !== 'undefined' ? new VehicleCommandEditor(eventEditor.databaseManager,
            () => ({ event: eventEditor.currentEvent || null, map: (eventEditor._currentMap ? eventEditor._currentMap() : null) || (typeof window !== 'undefined' ? window.reactor?.eventManager?.currentMap : null) || null })) : null;
        this.questCommandEditor = typeof QuestCommandEditor !== 'undefined'
            ? new QuestCommandEditor(eventEditor.databaseManager) : null;
        this.steamCommandEditor = typeof SteamCommandEditor !== 'undefined'
            ? new SteamCommandEditor(eventEditor.databaseManager) : null;
        this.fightCommandEditor = typeof FightCommandEditor !== 'undefined'
            ? new FightCommandEditor(eventEditor.databaseManager) : null;
        // Party Followers: Change Follower Formation, Follower Orders.
        this.characterCommandEditor = typeof CharacterCommandEditor !== 'undefined' ? new CharacterCommandEditor(eventEditor) : null;
        this.followerCommandEditor = typeof FollowerCommandEditor !== 'undefined'
            ? new FollowerCommandEditor(eventEditor.databaseManager, eventEditor.projectController) : null;
        this.camera3DEditor = typeof Camera3DEditor !== 'undefined' ? new Camera3DEditor() : null;
        this.transformModel3DEditor = typeof TransformModel3DEditor !== 'undefined' ? new TransformModel3DEditor() : null;
        this.lightCommandEditor = typeof LightCommandEditor !== 'undefined' ? new LightCommandEditor() : null;
        this.enemyEquipmentCommandEditor = typeof EnemyEquipmentCommandEditor !== 'undefined'
            ? new EnemyEquipmentCommandEditor(eventEditor.databaseManager) : null;
        this.enemyItemsCommandEditor = typeof EnemyItemsCommandEditor !== 'undefined'
            ? new EnemyItemsCommandEditor(eventEditor.databaseManager) : null;
        this.waitForModel3DEditor = typeof WaitForModel3DEditor !== 'undefined' ? new WaitForModel3DEditor() : null;
        this.playModelEffectEditor = typeof PlayModelEffectEditor !== 'undefined' ? new PlayModelEffectEditor() : null;
        this.speakModel3DEditor = typeof SpeakModel3DEditor !== 'undefined' ? new SpeakModel3DEditor() : null;
        this.videoSurfaceEditor = typeof MediaSurfaceEditor !== 'undefined'
            ? new MediaSurfaceEditor(eventEditor.databaseManager, eventEditor.projectController) : null;
        this.selectedIndices = [];
        this.clipboard = null;
        this.currentPage = null;
        this.currentPageIndex = null;
        this.expandedPluginCommands = new Set(); // Track which plugin commands are expanded (by index)
        // Collapsed block structures, keyed on the opening command OBJECT rather
        // than its index: inserting or deleting commands elsewhere in the list
        // shifts every index after it, but the object survives the splice, so a
        // collapsed branch stays collapsed and no unrelated branch inherits it.
        this.collapsedBlocks = new WeakSet();

        // Command editors
        this.audioEditor = new AudioCommandEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.messageEditor = new MessageCommandEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.choicesEditor = new ShowChoicesCommandEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.waitEditor = new WaitCommandEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.switchesEditor = new ControlSwitchesEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.variablesEditor = new ControlVariablesEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.goldEditor = new ChangeGoldEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.transferPlayerEditor = new TransferPlayerEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.commentEditor = new CommentEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.conditionalBranchEditor = new ConditionalBranchEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.scrollMapEditor = new ScrollMapEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.balloonIconEditor = new ShowBalloonIconEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.setEventLocationEditor = new SetEventLocationEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeItemsEditor = new ChangeItemsEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changePartyMemberEditor = new ChangePartyMemberEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.scriptEditor = new ScriptEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeWeaponsEditor = new ChangeWeaponsEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeArmorsEditor = new ChangeArmorsEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.controlSelfSwitchEditor = new ControlSelfSwitchEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.controlTimerEditor = new ControlTimerEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.setMovementRouteEditor = new SetMovementRouteEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeTransparencyEditor = new ChangeTransparencyEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.showAnimationEditor = new ShowAnimationEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.fadeScreenEditor = new FadeScreenEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.showPictureEditor = new ShowPictureEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.erasePictureEditor = new ErasePictureEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.loopEditor = new LoopEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.breakLoopEditor = new BreakLoopEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.pluginCommandEditor = new PluginCommandEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );

        // Toggle command editor (shared for codes 134-137, 216, 281)
        this.toggleCommandEditor = new ToggleCommandEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.inputNumberEditor = new InputNumberEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.selectItemEditor = new SelectItemEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.showScrollingTextEditor = new ShowScrollingTextEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.commonEventEditor = new CommonEventEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.labelEditor = new LabelEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.jumpToLabelEditor = new JumpToLabelEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeWindowColorEditor = new ChangeWindowColorEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeVehicleBGMEditor = new ChangeVehicleBGMEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.setVehicleLocationEditor = new SetVehicleLocationEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.tintScreenEditor = new TintScreenEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.flashScreenEditor = new FlashScreenEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.shakeScreenEditor = new ShakeScreenEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.movePictureEditor = new MovePictureEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.rotatePictureEditor = new RotatePictureEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.tintPictureEditor = new TintPictureEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.setWeatherEffectEditor = new SetWeatherEffectEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.playMovieEditor = new PlayMovieEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeTilesetEditor = new ChangeTilesetEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeBattleBackgroundEditor = new ChangeBattleBackgroundEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeParallaxEditor = new ChangeParallaxEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.getLocationInfoEditor = new GetLocationInfoEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.nameInputProcessingEditor = new NameInputProcessingEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.battleProcessingEditor = new BattleProcessingEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.shopProcessingEditor = new ShopProcessingEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeHPEditor = new ChangeHPEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeMPEditor = new ChangeMPEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeTPEditor = new ChangeTPEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeStateEditor = new ChangeStateEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.recoverAllEditor = new RecoverAllEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeEXPEditor = new ChangeEXPEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeLevelEditor = new ChangeLevelEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeParameterEditor = new ChangeParameterEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeSkillEditor = new ChangeSkillEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeEquipmentEditor = new ChangeEquipmentEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeNameEditor = new ChangeNameEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeClassEditor = new ChangeClassEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeActorImagesEditor = new ChangeActorImagesEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeVehicleImageEditor = new ChangeVehicleImageEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeNicknameEditor = new ChangeNicknameEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeProfileEditor = new ChangeProfileEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeEnemyHPEditor = new ChangeEnemyHPEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeEnemyMPEditor = new ChangeEnemyMPEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeEnemyTPEditor = new ChangeEnemyTPEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.changeEnemyStateEditor = new ChangeEnemyStateEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.enemyRecoverAllEditor = new EnemyRecoverAllEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.enemyAppearEditor = new EnemyAppearEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.enemyTransformEditor = new EnemyTransformEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.showBattleAnimationEditor = new ShowBattleAnimationEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );
        this.forceActionEditor = new ForceActionEditor(
            eventEditor.databaseManager,
            eventEditor.projectController
        );

        // Set up keyboard shortcuts
        this.setupKeyboardShortcuts();
        if (typeof window !== 'undefined') window.addEventListener('rr-language-changed', () => {
            if (this.currentPage) this.refreshCommandList(this.currentPage, this.currentPageIndex);
        });
    }

    /** The dialog for a Reactor plugin command, by its command name. */
    _reactorCommandEditor(name) {
        if (typeof VehicleCommandEditor !== 'undefined' && VehicleCommandEditor.supports(name)) return this.vehicleCommandEditor;
        if (typeof MediaSurfaceEditor !== 'undefined'
            && typeof MediaSurfaceEditor.supports === 'function'
            && MediaSurfaceEditor.supports(name)) {
            return this.videoSurfaceEditor;
        }
        if (name === 'PlayModelAnimation' || name === 'SetModelAnimationSpeed') return this.playModelAnimationEditor;
        if (name === 'ChangeCamera3D') return this.camera3DEditor;
        if (name === 'TransformModel3D') return this.transformModel3DEditor;
        if (typeof LightCommandEditor !== 'undefined' && LightCommandEditor.supports(name)) return this.lightCommandEditor;
        if (typeof EnemyEquipmentCommandEditor !== 'undefined' && EnemyEquipmentCommandEditor.supports(name)) return this.enemyEquipmentCommandEditor;
        if (typeof EnemyItemsCommandEditor !== 'undefined' && EnemyItemsCommandEditor.supports(name)) return this.enemyItemsCommandEditor;
        if (name === 'WaitForModelAnimation' || name === 'ScopedWait') return this.waitForModel3DEditor;
        if (name === 'PlayModelEffect') return this.playModelEffectEditor;
        if (name === 'SpeakModel3D') return this.speakModel3DEditor;
        if (name === 'CallUserInterface') return this.callUserInterfaceEditor;
        if (typeof QuestCommandEditor !== 'undefined' && QuestCommandEditor.supports(name)) return this.questCommandEditor;
        if (typeof SteamCommandEditor !== 'undefined' && SteamCommandEditor.supports(name)) return this.steamCommandEditor;
        if (typeof FightCommandEditor !== 'undefined' && FightCommandEditor.supports(name)) return this.fightCommandEditor;
        if (typeof FollowerCommandEditor !== 'undefined' && FollowerCommandEditor.supports(name)) return this.followerCommandEditor;
        if (typeof CharacterCommandEditor !== 'undefined' && CharacterCommandEditor.supports(name)) return this.characterCommandEditor;
        return null;
    }

    _videoSurfaceContext(page = this.currentPage, pageIndex = this.currentPageIndex, commandIndex = null, editing = false) {
        return {
            type: 'map',
            editing,
            event: this.eventEditor?.currentEvent || this.eventEditor?.sourceEvent || null,
            page,
            pageIndex,
            commandIndex,
            currentMap: this.eventEditor?.mapManager?.currentMap
                || this.eventEditor?.projectController?.eventManager?.currentMap || null
        };
    }

    _t(key, params = {}) {
        return typeof window !== 'undefined' && window.I18n ? window.I18n.t(key, params) : key;
    }

    _commandName(name) {
        return typeof window !== 'undefined' && window.I18n?.tEventCommandName ? window.I18n.tEventCommandName(name) : name;
    }

    /**
     * Set up keyboard shortcuts (Ctrl+C, Ctrl+X, Ctrl+V)
     */
    setupKeyboardShortcuts() {
        document.addEventListener('keydown', (e) => {
            if (e.defaultPrevented) return;
            // Only handle if we have a current page (command list is active)
            if (!this.currentPage) return;

            const eventEditorModal = document.getElementById('event-editor-modal');
            if (!eventEditorModal || eventEditorModal.style.display === 'none') return;

            const commandListRoot = this._commandListRoot;
            if (!commandListRoot?.isConnected || !commandListRoot.contains(e.target)) return;
            // A dialog over the editor (a command's own, the picker) has the keys, even with the focus left on the list.
            if (EventCommandList.coveredByDialog(eventEditorModal)) return;

            // Don't intercept when user is typing in an input, textarea, or contenteditable
            const tag = e.target.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable) return;

            // Check for Ctrl/Cmd key
            const isCtrl = e.ctrlKey || e.metaKey;

            const stepped = EventCommandList.historyKey(e, this.currentPage.list);
            if (stepped !== null) {
                e.preventDefault();
                if (stepped) {
                    this.selectedIndices = [];
                    this.refreshCommandList(this.currentPage, this.currentPageIndex);
                }
            } else if (isCtrl && e.key.toLowerCase() === 'a') {
                e.preventDefault();
                this.selectedIndices = this.currentPage.list
                    .map((command, index) => command?.code !== 0 ? index : -1)
                    .filter(index => index >= 0);
                this.updateSelectionStyles(this.currentPage);
            } else if (isCtrl && String(e.key).toLowerCase() === 'c') {
                // Copy
                e.preventDefault();
                this.copyCommands(this.currentPage, this.currentPageIndex);
            } else if (isCtrl && String(e.key).toLowerCase() === 'x') {
                // Cut
                e.preventDefault();
                this.cutCommands(this.currentPage, this.currentPageIndex);
            } else if (isCtrl && String(e.key).toLowerCase() === 'v') {
                // Paste
                e.preventDefault();
                this.pasteCommands(this.currentPage, this.currentPageIndex);
            } else if (e.key === 'Delete' && this.selectedIndices.length > 0) {
                // Delete key (no confirmation)
                e.preventDefault();
                this.deleteCommands(this.currentPage, this.currentPageIndex);
            } else if (e.key === 'Enter' && !isCtrl && !e.shiftKey && !e.altKey && this.selectedIndices.length === 1) {
                // Enter edits the selected command; on an empty row it adds one there.
                e.preventDefault();
                const selected = this.selectedIndices[0];
                if (this.currentPage.list[selected]?.code === 0) this.newCommand(this.currentPage, this.currentPageIndex);
                else this.editCommand(selected, this.currentPage, this.currentPageIndex);
            }
        });
    }

    /**
     * Whether something lies over the Event Editor: what is under the middle of the window it is in
     * (the editor window, or its own window) is not part of it.
     */
    static coveredByDialog(editorModal) {
        if (!editorModal) return false;
        const doc = editorModal.ownerDocument || (typeof document !== 'undefined' ? document : null);
        const view = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);
        if (!doc || !view || typeof doc.elementFromPoint !== 'function' || !(view.innerWidth > 0)) return false;
        const top = doc.elementFromPoint(view.innerWidth / 2, view.innerHeight / 2);
        return !!top && !editorModal.contains(top);
    }

    /**
     * Render the command list for a page
     */
    // Commands that open a nested body, mapped to the code that closes it.
    // Conditional Branch/Else, Show Choices/When, and Loop are the structures
    // that make a long common event unreadable.
    static get BLOCK_STRUCTURES() {
        return { 111: 412, 102: 404, 112: 413 };
    }

    /**
     * Index of the command that closes the block opened at `openerIndex`, or -1.
     * Matched on indent rather than by counting openers, so it agrees with the
     * indent-aware structure parsing the editor already relies on.
     */
    static findBlockEndIndex(list, openerIndex) {
        const opener = list && list[openerIndex];
        if (!opener) return -1;
        const endCode = EventCommandList.BLOCK_STRUCTURES[opener.code];
        if (!endCode) return -1;
        const indent = opener.indent || 0;
        for (let i = openerIndex + 1; i < list.length; i++) {
            const command = list[i];
            if (!command) continue;
            if ((command.indent || 0) < indent) break;
            if (command.code === endCode && (command.indent || 0) === indent) return i;
        }
        return -1;
    }

    /** Whether rows of `code` are drawn one step further in than their indent: a command's follow-on and branch rows. */
    static isContinuationRow(code) {
        return code === 401 || (code >= 402 && code <= 405) || code === 408 || (code >= 411 && code <= 413)
            || code === 505 || code === 605 || code === 655 || code === 657 || (code >= 601 && code <= 604);
    }

    /** The indent `command` is drawn at. */
    static visualIndent(command) {
        return (command.indent || 0) + (EventCommandList.isContinuationRow(command.code) ? 1 : 0);
    }

    /**
     * Where each list draws its rails, in px from a row's padding edge: `base` is where an
     * indent-0 row's name starts, `step` the width of one indent, `gap` the space below a row.
     */
    static get RAIL_GEOMETRY() {
        return {
            map: { base: 88, step: 24, gap: 2 },
            database: { base: 58, step: 20, gap: 1 }
        };
    }

    /**
     * The tree guides beside each row of `list`, one entry per row (null for none):
     *   through  rails passing this row, as [{ level, color }]
     *   opens    the rail this header starts below itself
     *   branch   the rail this row branches off (Else, When, If Win)
     *   closes   the rail this row ends (the structure's End / Repeat Above)
     * Rails sit at the header's indent, so a branch row shows which structure it belongs to
     * and every row between two of them is the body of the branch above it.
     */
    static railsFor(list) {
        if (!Array.isArray(list)) return [];
        const rows = new Array(list.length).fill(null);
        const row = i => rows[i] || (rows[i] = { through: [], opens: null, branch: null, closes: null });
        for (let i = 0; i < list.length; i++) {
            const shape = EventCommandList.branchShape(list[i]);
            if (!shape) continue;
            const range = EventCommandList.structureRange(list, i);
            if (!range || range.end <= EventCommandList.headerEnd(list, i)) continue;
            const level = list[i].indent || 0;
            const rail = { level, color: EventCommandList.railColor(list[i]) };
            row(i).opens = rail;
            for (let j = i + 1; j < range.end; j++) {
                const command = list[j];
                if ((command.indent || 0) === level && shape.markers.includes(command.code)) row(j).branch = rail;
                else row(j).through.push(rail);
            }
            row(range.end).closes = rail;
        }
        return rows;
    }

    /** A structure's rail color: its header command's. */
    static railColor(header) {
        const code = EventCommandList.isMapBattleStart(header) ? 301 : header.code;
        const color = { 102: 'var(--color-syntax-type)', 301: 'var(--color-syntax-function)' }[code] || 'var(--color-syntax-string)';
        return `color-mix(in srgb, ${color} 70%, transparent)`;
    }

    /** Draw one row's rails (an entry of railsFor) into `div`, a positioned row. */
    static drawRails(div, rail, geometry) {
        if (!rail) return;
        const doc = div.ownerDocument || document;
        const x = level => geometry.base + level * geometry.step + 7;
        const piece = (css) => {
            const span = doc.createElement('span');
            span.className = 'command-rail';
            span.style.cssText = `position: absolute; pointer-events: none; ${css}`;
            div.appendChild(span);
        };
        const vertical = (r, top, bottom) => piece(`left: ${x(r.level)}px; top: ${top}; bottom: ${bottom}; border-left: 1px solid ${r.color};`);
        const tick = r => piece(`left: ${x(r.level)}px; top: 50%; width: ${geometry.step - 11}px; border-top: 1px solid ${r.color};`);
        for (const r of rail.through) vertical(r, '0', `-${geometry.gap}px`);
        if (rail.opens) vertical(rail.opens, 'calc(50% + 8px)', `-${geometry.gap}px`);
        if (rail.branch) { vertical(rail.branch, '0', `-${geometry.gap}px`); tick(rail.branch); }
        if (rail.closes) { vertical(rail.closes, '0', '50%'); tick(rail.closes); }
    }

    /** Identifies the page whose folds are being remembered. */
    collapseScope() {
        const editor = this.eventEditor || {};
        const controller = editor.projectController || {};
        const project = (controller.getCurrentProject
            ? controller.getCurrentProject()
            : controller.currentProject) || {};
        const event = editor.currentEvent || {};
        return {
            projectPath: project.path || '',
            kind: 'map',
            mapId: controller.tilemapManager?.currentMap?.id ?? '',
            eventId: event.id ?? '',
            pageIndex: this.currentPageIndex ?? 0
        };
    }

    /**
     * Restore folds saved in a previous session. Done once per page rather than
     * per render: the live state is the WeakSet, which tracks command objects
     * through edits, while the stored keys are positional and only accurate as
     * of the last save.
     */
    hydrateCollapsedBlocks(page) {
        if (typeof EventCollapsePreferences === 'undefined' || !page || !Array.isArray(page.list)) return;
        const scope = this.collapseScope();
        const scopeId = EventCollapsePreferences.scopeId(scope);
        if (!scopeId) return;
        if (this._collapseScopeId === scopeId && this._collapseHydratedList === page.list) return;

        this._collapseScopeId = scopeId;
        this._collapseHydratedList = page.list;
        this.collapsedBlocks = new WeakSet();

        const stored = new Set(EventCollapsePreferences.load(scope));
        if (stored.size === 0) return;
        page.list.forEach((command, index) => {
            if (!this.isBlockOpener(command)) return;
            // A key that no longer matches the command at that index is stale;
            // ignoring it leaves the block expanded, which is the safe default.
            if (stored.has(EventCollapsePreferences.blockId(index, command))) {
                this.collapsedBlocks.add(command);
            }
        });
    }

    /** Write the current folds back, using each block's position right now. */
    persistCollapsedBlocks(page) {
        if (typeof EventCollapsePreferences === 'undefined' || !page || !Array.isArray(page.list)) return;
        const scope = this.collapseScope();
        if (!EventCollapsePreferences.scopeId(scope)) return;
        const ids = [];
        page.list.forEach((command, index) => {
            if (this.isBlockCollapsed(command)) {
                ids.push(EventCollapsePreferences.blockId(index, command));
            }
        });
        EventCollapsePreferences.save(scope, ids);
    }

    isBlockOpener(command) {
        return !!(command && EventCommandList.BLOCK_STRUCTURES[command.code]);
    }

    /**
     * How many 657 Plugin Args rows the plugin command at `index` owns.
     * Zero for a 356, for a 357 written without them, and for anything else.
     */
    static pluginArgsRowCount(list, index) {
        if (list?.[index]?.code !== 357) return 0;
        const range = EventCommandList.contiguousBlockRange(list, index, 357, 657);
        return range ? range.end - range.start : 0;
    }

    /**
     * Index of the plugin command that owns the 657 row at `index`, or -1.
     * Shared with the troop and common-event lists, which render their own
     * rows but must agree with this one on which command an argument belongs to.
     */
    static pluginArgsOwnerIndex(list, index) {
        if (list?.[index]?.code !== 657) return -1;
        const range = EventCommandList.contiguousBlockRange(list, index, 357, 657);
        return range ? range.start : -1;
    }

    /** True when the 657 row at `index` belongs to an expanded plugin command. */
    isPluginArgsExpanded(list, index) {
        const owner = EventCommandList.pluginArgsOwnerIndex(list, index);
        return owner >= 0 && this.expandedPluginCommands.has(owner);
    }

    isBlockCollapsed(command) {
        return this.isBlockOpener(command) && this.collapsedBlocks.has(command);
    }

    toggleBlockCollapsed(command) {
        if (!this.isBlockOpener(command)) return;
        if (this.collapsedBlocks.has(command)) {
            this.collapsedBlocks.delete(command);
        } else {
            this.collapsedBlocks.add(command);
        }
    }

    /**
     * Rows hidden by a collapsed ancestor. Scanning outermost-first means an
     * inner block nested inside a collapsed one is skipped wholesale, so its own
     * collapsed state is preserved for when the outer one reopens.
     */
    collapsedHiddenIndices(list) {
        const hidden = new Set();
        if (!Array.isArray(list)) return hidden;
        for (let i = 0; i < list.length; i++) {
            if (hidden.has(i)) continue;
            const command = list[i];
            if (!this.isBlockCollapsed(command)) continue;
            const end = EventCommandList.findBlockEndIndex(list, i);
            if (end < 0) continue;
            for (let j = i + 1; j <= end; j++) hidden.add(j);
        }
        return hidden;
    }

    /** How many rows a collapsed block is hiding, for the summary badge. */
    collapsedBlockSize(list, openerIndex) {
        const end = EventCommandList.findBlockEndIndex(list, openerIndex);
        return end < 0 ? 0 : end - openerIndex;
    }

    renderCommandList(container, page, pageIndex) {
        // A selection belongs to the page it was made on: another page or event starts with none (a row 10 kept
        // for a 3-row page made Paste throw, and an index still in range acted on an unrelated row). The same page
        // drawn again keeps it, within its rows.
        if (this._selectionPage !== page) { this.selectedIndices = []; this._selectionPage = page; }
        else this.selectedIndices = this.selectedIndices.filter(index => index >= 0 && index < (page.list || []).length);
        // Store current page for keyboard shortcuts
        this.currentPage = page;
        this.currentPageIndex = pageIndex;
        this._commandListRoot = container;
        container.tabIndex = 0;
        container.onclick = event => {
            if (!event.target.closest('input, textarea, select, button, [contenteditable]')) {
                container.focus({ preventScroll: true });
            }
        };
        container.oncontextmenu = () => container.focus({ preventScroll: true });

        container.innerHTML = '';

        // A list that arrives without its End gets one.
        if (!Array.isArray(page.list)) page.list = [];
        EventCommandList.ensureTerminator(page.list);
        EventCommandList.trackHistory(page.list);

        // Optional List / Nodes view switcher when the visual node editor is loaded.
        if (typeof globalThis.RREventNodeEditorView !== 'undefined') {
            if (!this._viewMode) {
                this._viewMode = globalThis.RREventNodeEditorView.loadViewMode();
            }
            const doc = container.ownerDocument || document;
            const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
            const modeBar = doc.createElement('div');
            modeBar.className = 'rr-event-view-toggle';
            modeBar.style.cssText = 'display:flex;align-items:center;gap:4px;padding:4px 6px;border-bottom:1px solid var(--color-border);background:var(--color-bg-menubar);';
            for (const [id, label] of [['list', 'List View'], ['nodes', 'Node Editor']]) {
                const btn = doc.createElement('button');
                btn.type = 'button';
                btn.className = `rr-btn-secondary rr-event-view-btn${this._viewMode === id ? ' active' : ''}`;
                btn.dataset.viewMode = id;
                btn.textContent = tt(label);
                btn.style.cssText = `padding:2px 10px;font-size:11px;${this._viewMode === id ? 'border-color:var(--color-accent-bright);font-weight:600;' : ''}`;
                btn.addEventListener('click', () => {
                    if (this._viewMode === id) return;
                    this._viewMode = globalThis.RREventNodeEditorView.saveViewMode(id);
                    this.refreshCommandList(page, pageIndex);
                });
                modeBar.appendChild(btn);
            }
            container.appendChild(modeBar);

            if (this._viewMode === 'nodes') {
                globalThis.RREventNodeEditorView.render(container, this, page, pageIndex, { doc });
                return;
            }
        }

        // Create command list container
        const listContainer = document.createElement('div');
        listContainer.className = 'command-list-container';
        listContainer.style.cssText = 'font-family: monospace; font-size: 12px;';

        this.hydrateCollapsedBlocks(page);
        // Plugin-command expansion is keyed by position, so it only means
        // anything for the list it was recorded against. Dropping it when the
        // list changes stops a stale index expanding an unrelated command on
        // the next page. Toggling does not replace page.list, so a fold
        // survives its own refresh.
        if (this._expandedPluginList !== page.list) {
            this._expandedPluginList = page.list;
            this.expandedPluginCommands.clear();
        }
        const hiddenByCollapse = this.collapsedHiddenIndices(page.list);
        this._rails = EventCommandList.railsFor(page.list);

        page.list.forEach((command, index) => {
            if (hiddenByCollapse.has(index)) return;
            const commandDiv = this.createCommandItem(command, index, page, pageIndex);
            if (commandDiv) { // Only append if not null (hidden commands return null)
                listContainer.appendChild(commandDiv);
            }
        });

        container.appendChild(listContainer);

        EventCommandList.enableDragReorder(container, {
            rowSelector: '.command-item',
            indexKey: 'index',
            indentBase: 91,
            indentStep: 24,
            list: () => page.list,
            scroller: () => container.closest('.event-contents-area'),
            dragIndices: pressed => {
                // A drag from an unselected row moves that row; from a
                // selected one, the whole selection.
                if (!this._isIndexSelected(page, pressed)) {
                    this.selectSingle(EventCommandList.ownerIndex(page.list, pressed));
                    this.updateSelectionStyles(page);
                }
                return this.expandSelection(page);
            },
            commit: moved => {
                this.selectedIndices = Array.from({ length: moved.count }, (_value, i) => moved.start + i);
                this.refreshCommandList(page, pageIndex);
            }
        });
    }

    /**
     * Create a single command item
     */
    createCommandItem(command, index, page, pageIndex) {
        // Hide 505 continuation entries that are just the end marker (move code 0)
        if (command.code === 505 && command.parameters[0] && command.parameters[0].code === 0) {
            return null;
        }

        // Hide 657 Plugin Args rows unless their plugin command is expanded.
        // They used to render unconditionally AND be duplicated by the parent's
        // ▶/▼, which showed every argument twice; the toggle is now the single
        // control for them.
        if (command.code === 657 && !this.isPluginArgsExpanded(page.list, index)) {
            return null;
        }

        const div = document.createElement('div');
        div.className = 'command-item';
        div.dataset.index = index;

        // Check if this command or its parent is selected
        let isSelected = this.selectedIndices.includes(index);

        // A row that belongs to a command is selected with it.
        if (!isSelected) {
            isSelected = this.selectedIndices.includes(EventCommandList.ownerIndex(page.list, index));
        }

        div.style.cssText = `
            padding: 6px 8px;
            margin-bottom: 2px;
            background: ${isSelected ? 'var(--color-bg-selected)' : 'var(--color-bg-list-item)'};
            ${isSelected ? EventCommandList.SELECTED_INK : ''}
            border-left: 3px solid ${this.getCommandColor(command.code)};
            position: relative;
            font-size: 12px;
            cursor: pointer;
            user-select: none;
            transition: background-color 0.15s;
        `;

        const indentPadding = EventCommandList.visualIndent(command) * EventCommandList.RAIL_GEOMETRY.map.step;

        // Get command info
        const commandInfo = this.getCommandInfo(command, page, index);

        // Build the HTML
        const contentDiv = document.createElement('div');
        contentDiv.style.cssText = 'display: flex; gap: 12px; align-items: center;';

        // Line number
        const lineNum = document.createElement('span');
        lineNum.style.cssText = 'color: var(--rr-command-ink, var(--color-text-dim)); min-width: 40px;';
        lineNum.textContent = String(index + 1).padStart(3, '0');
        contentDiv.appendChild(lineNum);

        // Expand/collapse button for plugin commands
        const isPluginCommand = command.code === 356 || command.code === 357;
        // Rows the toggle hides. Authored 657 lines are preferred over the raw
        // parameters[3] object because they carry the plugin's own @arg labels
        // ("Round Count = 1") rather than its internal keys ("RoundCount:num").
        const pluginArgRows = isPluginCommand
            ? EventCommandList.pluginArgsRowCount(page.list, index)
            : 0;
        if (isPluginCommand) {
            const params = command.parameters || [];
            const args = params[3] || {};
            // A Reactor command with a dialog of its own says what it does in its line; its raw arguments are not listed.
            const ownDialog = command.code === 357 && params[0] === 'RPGReactor' && !!this._reactorCommandEditor(params[1]);
            const hasArgs = !ownDialog && (pluginArgRows > 0 || Object.keys(args).length > 0);

            if (hasArgs) {
                const isExpanded = this.expandedPluginCommands.has(index);
                const expandBtn = document.createElement('span');
                expandBtn.style.cssText = `
                    color: var(--color-text-muted);
                    cursor: pointer;
                    user-select: none;
                    min-width: 16px;
                    text-align: center;
                `;
                expandBtn.textContent = isExpanded ? '▼' : '▶';
                expandBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (this.expandedPluginCommands.has(index)) {
                        this.expandedPluginCommands.delete(index);
                    } else {
                        this.expandedPluginCommands.add(index);
                    }
                    this.refreshCommandList(page, pageIndex);
                });
                contentDiv.appendChild(expandBtn);
            } else {
                // Add spacer if no args
                const spacer = document.createElement('span');
                spacer.style.cssText = 'min-width: 16px;';
                contentDiv.appendChild(spacer);
            }
        }

        // Collapse toggle for block structures, in the same slot and with the
        // same affordance as the plugin-command expander above.
        const blockEndIndex = this.isBlockOpener(command)
            ? EventCommandList.findBlockEndIndex(page.list, index)
            : -1;
        if (blockEndIndex >= 0) {
            const collapsed = this.isBlockCollapsed(command);
            const collapseBtn = document.createElement('span');
            collapseBtn.className = 'command-collapse-toggle';
            collapseBtn.dataset.collapsed = collapsed ? 'true' : 'false';
            collapseBtn.style.cssText = `
                color: var(--color-text-muted);
                cursor: pointer;
                user-select: none;
                min-width: 16px;
                text-align: center;
            `;
            collapseBtn.textContent = collapsed ? '▶' : '▼';
            collapseBtn.title = this._t(collapsed ? 'event.expandBlock' : 'event.collapseBlock');
            collapseBtn.addEventListener('click', (e) => {
                // Without this the row's own click handler would also select or
                // open the command being folded.
                e.stopPropagation();
                this.toggleBlockCollapsed(command);
                this.persistCollapsedBlocks(page);
                this.refreshCommandList(page, pageIndex);
            });
            contentDiv.appendChild(collapseBtn);
        } else if (!isPluginCommand) {
            const spacer = document.createElement('span');
            spacer.style.cssText = 'min-width: 16px;';
            contentDiv.appendChild(spacer);
        }

        // Face icon (if present)
        let faceCanvas = null;
        if (commandInfo.faceIcon) {
            faceCanvas = this.createFaceIcon(commandInfo.faceIcon);
            if (faceCanvas) {
                // The face is indented with its command, clear of the rails beside it.
                faceCanvas.style.marginLeft = `${indentPadding}px`;
                contentDiv.appendChild(faceCanvas);
            }
        }

        // Command name
        const nameSpan = document.createElement('span');
        nameSpan.style.cssText = `color: var(--rr-command-ink, ${commandInfo.color}); font-weight: 600; min-width: 100px; padding-left: ${faceCanvas ? 0 : indentPadding}px;`;
        nameSpan.textContent = commandInfo.name;
        contentDiv.appendChild(nameSpan);

        // Description
        const descSpan = document.createElement('span');
        descSpan.style.cssText = 'color: var(--color-text); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';

        if (command.code === 401 || command.code === 408) {
            // For text/comment lines, render with HTML to support color codes
            descSpan.innerHTML = this.convertTextCodesToHTML(commandInfo.description);
        } else {
            descSpan.textContent = commandInfo.description;
        }

        contentDiv.appendChild(descSpan);

        // Say how much a folded block is hiding, so a collapsed branch is never
        // mistaken for an empty one.
        if (blockEndIndex >= 0 && this.isBlockCollapsed(command)) {
            const hiddenCount = this.collapsedBlockSize(page.list, index);
            const badge = document.createElement('span');
            badge.className = 'command-collapse-badge';
            badge.style.cssText = `
                color: var(--color-text-muted);
                background: var(--color-bg-panel);
                border: 1px solid var(--color-border);
                border-radius: 10px;
                padding: 0 8px;
                font-size: 11px;
                white-space: nowrap;
                flex: 0 0 auto;
            `;
            badge.textContent = this._t('event.collapsedLines', { count: hiddenCount });
            contentDiv.appendChild(badge);
        }

        div.appendChild(contentDiv);
        const rail = this._rails?.[index];
        if (rail) {
            // A folded block's own rail would run into the rows it hides.
            const shown = rail.opens && blockEndIndex >= 0 && this.isBlockCollapsed(command) ? { ...rail, opens: null } : rail;
            EventCommandList.drawRails(div, shown, EventCommandList.RAIL_GEOMETRY.map);
        }

        // Nested argument display, for expanded plugin commands that have no
        // authored 657 rows to show instead — a 356, or 357 data written
        // without them. When they exist they are the display, so rendering
        // parameters[3] here as well would list every argument twice.
        if (isPluginCommand && pluginArgRows === 0 && this.expandedPluginCommands.has(index)) {
            const params = command.parameters || [];
            const args = params[3] || {};

            for (const [key, value] of Object.entries(args)) {
                if (value !== undefined && value !== null && value !== '') {
                    const argDiv = document.createElement('div');
                    argDiv.style.cssText = `
                        padding: 4px 12px 4px ${indentPadding + 80}px;
                        color: var(--color-text-muted);
                        font-size: 12px;
                        display: flex;
                        gap: 8px;
                    `;

                    const keySpan = document.createElement('span');
                    keySpan.style.cssText = 'color: var(--color-syntax-keyword); min-width: 120px;';
                    keySpan.textContent = key + ':';

                    const valueSpan = document.createElement('span');
                    valueSpan.style.cssText = 'color: var(--color-syntax-string); flex: 1; word-break: break-word;';

                    // Format value based on type
                    let displayValue = String(value);
                    if (typeof value === 'boolean') {
                        valueSpan.style.color = 'var(--color-syntax-type)';
                    } else if (typeof value === 'number') {
                        valueSpan.style.color = 'var(--color-syntax-type)';
                    }
                    valueSpan.textContent = displayValue;

                    argDiv.appendChild(keySpan);
                    argDiv.appendChild(valueSpan);
                    div.appendChild(argDiv);
                }
            }
        }

        // Click to select
        div.addEventListener('click', (e) => {
            // Continuation rows select their authored parent.
            const targetIndex = EventCommandList.ownerIndex(page.list, index);

            if (e.ctrlKey || e.metaKey) {
                // Multi-select
                this.toggleSelection(targetIndex);
            } else if (e.shiftKey && this.selectedIndices.length > 0) {
                // Range select
                this.selectRange(this.selectedIndices[0], targetIndex);
            } else {
                // Single select
                this.selectSingle(targetIndex);
            }
            // Restyle in place — a full refresh rebuilds the entire list DOM
            // (and re-decodes face thumbnails) just to move the highlight.
            this.updateSelectionStyles(page);
        });

        // Double-click to edit
        div.addEventListener('dblclick', () => {
            // Continuation rows edit their authored parent.
            const targetIndex = EventCommandList.ownerIndex(page.list, index);
            // An empty row (the End of the list or of a branch) takes a new command there.
            if (page.list[targetIndex]?.code === 0) {
                this.selectSingle(targetIndex);
                this.updateSelectionStyles(page);
                this.newCommand(page, pageIndex);
                return;
            }
            this.editCommand(targetIndex, page, pageIndex);
        });

        // Hover effect. Selection changes without a rebuild, so read the
        // CURRENT state instead of the value captured at render time.
        const isRowSelected = () => this._isIndexSelected(page, index);
        div.addEventListener('mouseenter', () => {
            if (!isRowSelected()) {
                div.style.backgroundColor = 'var(--color-bg-input)';
            }
        });

        div.addEventListener('mouseleave', () => {
            div.style.backgroundColor = isRowSelected()
                ? 'var(--color-bg-selected)'
                : 'var(--color-bg-list-item)';
        });

        // Right-click context menu
        div.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            if (!isRowSelected()) {
                // Continuation rows select their authored parent, exactly as
                // a left click does. Selecting the raw 401/408/657 here sent
                // the menu's Edit to a code no editor owns - the placeholder
                // alert - while left-click-then-right-click worked.
                this.selectSingle(EventCommandList.ownerIndex(page.list, index));
                this.updateSelectionStyles(page);
            }
            this.showContextMenu(e.clientX, e.clientY, page, pageIndex);
        });

        return div;
    }

    _isIndexSelected(page, index) {
        const command = page.list[index];
        if (!command) return false;
        if (this.selectedIndices.includes(index)) return true;
        return this.selectedIndices.includes(EventCommandList.ownerIndex(page.list, index));
    }

    /**
     * Restyle the selection highlight on the existing rows.
     */
    updateSelectionStyles(page) {
        const root = this._commandListRoot || document;
        const rows = root.querySelectorAll('.command-list-container .command-item');
        rows.forEach(div => {
            const index = parseInt(div.dataset.index, 10);
            const selected = this._isIndexSelected(page, index);
            div.style.backgroundColor = selected ? 'var(--color-bg-selected)' : 'var(--color-bg-list-item)';
            if (selected) div.style.setProperty('--rr-command-ink', 'var(--color-text-strong)');
            else div.style.removeProperty('--rr-command-ink');
        });
        const cards = root.querySelectorAll('.rr-event-node');
        cards.forEach(card => {
            if (card.dataset.nodeId === 'start' || card.dataset.nodeId === 'end') return;
            const index = parseInt(card.dataset.index, 10);
            const selected = this._isIndexSelected(page, index);
            card.classList.toggle('is-selected', selected);
            card.style.border = selected ? '2px solid var(--color-accent-bright)' : '1px solid var(--color-border)';
        });
    }

    /**
     * A selected row's line number and command name take the row's strong text color: the dim
     * number and the syntax colors are too faint on the selection fill. Read by the troop and
     * common event lists too.
     */
    static get SELECTED_INK() {
        return '--rr-command-ink: var(--color-text-strong);';
    }

    /**
     * The current project's decoded windowskin, or null while it loads.
     * Rendering a command row cannot await, so this never blocks.
     */
    /**
     * RRWindowskin, however this file was loaded.
     *
     * This class is required directly by tests with no `window`, where a bare
     * `window.RRWindowskin` is a ReferenceError rather than undefined - and
     * simply giving up there would drop every `\C[n]` to one colour instead of
     * the stock palette, which is worse than the table this replaced.
     */
    static windowskins() {
        if (typeof RRWindowskin !== 'undefined') return RRWindowskin;
        if (typeof window !== 'undefined' && window.RRWindowskin) return window.RRWindowskin;
        if (typeof require === 'function') return require('../utils/Windowskin.js');
        return null;
    }

    projectWindowskin() {
        const skins = EventCommandList.windowskins();
        if (!skins || typeof skins.peek !== 'function') return null;
        const controller = this.eventEditor && this.eventEditor.projectController;
        const project = controller && controller.getCurrentProject
            ? controller.getCurrentProject()
            : null;
        if (!project || !project.path) return null;

        const record = skins.peek(typeof require === 'function'
            ? require('path').join(project.path, 'img', 'system', 'Window.png')
            : `${project.path}/img/system/Window.png`);

        // The first list render happens before the sheet has decoded, so it
        // draws the fallback palette. Redraw once, when the real one arrives -
        // otherwise the wrong colours stay on screen until the author happens
        // to do something that rebuilds the list.
        if (!record && !this._awaitingWindowskin && typeof document !== 'undefined') {
            this._awaitingWindowskin = true;
            document.addEventListener('rr-windowskin-loaded', () => {
                this._awaitingWindowskin = false;
                // A list that borrows this one as its formatter (troops, common events) redraws itself.
                if (typeof this.onWindowskinLoaded === 'function') {
                    this.onWindowskinLoaded();
                } else if (this.currentPage) {
                    this.refreshCommandList(this.currentPage, this.currentPageIndex);
                }
            }, { once: true });
        }

        return record;
    }

    /**
     * Convert RPG Maker text codes to HTML for preview
     * @param {string} text - The text with codes like \C[6]
     * @returns {string} - HTML string with color spans
     */
    convertTextCodesToHTML(text) {
        if (!text) return '';

        // `\C[n]` is not a fixed palette - it samples a pixel from the
        // project's own windowskin, so a custom skin has entirely different
        // colours. This used to be a hardcoded table that also substituted
        // editor CSS variables for six entries, which meant the list drew
        // colours the game would never produce. RRWindowskin reads the real
        // sheet; until it has decoded, textColor falls back to the stock
        // palette, and the next render picks up the real one.
        const skins = EventCommandList.windowskins();
        const skin = this.projectWindowskin();
        const colorAt = index => (skins
            ? skins.textColor(skin, index)
            : 'var(--color-text-strong)');

        const escapeHtml = typeof globalThis.rrEscapeHtml === 'function'
            ? globalThis.rrEscapeHtml
            : require('../utils/HtmlEscape.js');
        let html = escapeHtml(text);

        // Color 0 is the normal text color: the skin's own on a dark list; light themes set
        // --rr-message-normal-color, since the stock skin's white vanishes on a light row.
        const normal = `color: var(--rr-message-normal-color, ${colorAt(0)})`;

        // Replace \C[n] or \c[n] with color spans
        html = html.replace(/\\[Cc]\[(\d+)\]/g, (match, colorIndex) => {
            const index = parseInt(colorIndex, 10);
            return index === 0 ? `</span><span style="${normal}">`
                : `</span><span class="rr-message-code-color" style="color: ${colorAt(index)}">`;
        });

        // Wrap in initial color span
        html = `<span style="${normal}">${html}</span>`;

        // Clean up any empty spans
        html = html.replace(/<span[^>]*><\/span>/g, '');

        return html;
    }

    /**
     * Find the parent command index for continuation lines (401, 405, 408)
     * @param {number} index - The index of the continuation line
     * @param {object} page - The current page
     * @returns {number} - The index of the parent command (101 or 108)
     */
    findParentCommandIndex(index, page) {
        if (page.list[index]?.code === 657) {
            return EventCommandList.contiguousBlockRange(page.list, index, 357, 657)?.start ?? index;
        }
        // Walk backwards to find the parent command
        for (let i = index - 1; i >= 0; i--) {
            const code = page.list[i].code;
            // For 401 lines, parent is 101
            if (page.list[index].code === 401 && code === 101) {
                return i;
            }
            // For 408 lines, parent is 108
            if (page.list[index].code === 408 && code === 108) {
                return i;
            }
            if (page.list[index].code === 405 && code === 105) {
                return i;
            }
            // Stop if we hit a non-continuation command
            if (page.list[index].code === 401 && code !== 401) {
                break;
            }
            if (page.list[index].code === 408 && code !== 408) {
                break;
            }
            if (page.list[index].code === 405 && code !== 405) {
                break;
            }
        }
        // Fallback to original index if no parent found
        return index;
    }

    /**
     * Create a small face icon canvas
     */
    createFaceIcon(faceData) {
        const { faceName, faceIndex } = faceData;
        if (!faceName) return null;

        const currentProject = this.eventEditor.projectController.getCurrentProject ?
            this.eventEditor.projectController.getCurrentProject() :
            this.eventEditor.projectController.currentProject;

        if (!currentProject) return null;

        const canvas = document.createElement('canvas');
        canvas.width = 32;
        canvas.height = 32;
        canvas.style.cssText = `
            border: 1px solid var(--color-border-input);
            image-rendering: pixelated;
            image-rendering: -moz-crisp-edges;
            image-rendering: crisp-edges;
        `;

        const ctx = canvas.getContext('2d');
        const path = require('path');
        const src = RRAssetFiles.imageUrlFor(
            path.join(currentProject.path, 'img', 'faces'), faceName);

        // One decoded sheet per face file — a fresh Image() per row
        // re-fetched and re-decoded the same PNG for every message row.
        if (!this._faceSheetCache) this._faceSheetCache = new Map();
        let faceSheet = this._faceSheetCache.get(src);
        if (!faceSheet) {
            faceSheet = new Image();
            faceSheet.src = src;
            this._faceSheetCache.set(src, faceSheet);
        }

        const draw = () => {
            // (A face set with frames, "Name[4F]": each face is that many frames wide; its first is shown.)
            const col = RRFaceSheet.columnOf(faceIndex, src);
            const row = Math.floor(faceIndex / 4);

            // Draw scaled down version (144x144 -> 32x32)
            ctx.drawImage(
                faceSheet,
                col * RRFaceSheet.FACE_SIZE, row * RRFaceSheet.FACE_SIZE,
                RRFaceSheet.FACE_SIZE, RRFaceSheet.FACE_SIZE,
                0, 0,
                32, 32
            );
        };
        const drawError = () => {
            // Draw a placeholder if image fails to load
            ctx.fillStyle = ThemeColors.resolve('--color-border-subtle', '#333333');
            ctx.fillRect(0, 0, 32, 32);
            ctx.fillStyle = '#666';
            ctx.fillText('?', 12, 20);
        };

        if (faceSheet.complete) {
            if (faceSheet.naturalWidth) draw(); else drawError();
        } else {
            faceSheet.addEventListener('load', draw, { once: true });
            faceSheet.addEventListener('error', drawError, { once: true });
        }

        return canvas;
    }

    /**
     * Get color for command based on code
     */
    getCommandColor(code) {
        if (code === 0) return 'var(--color-text-dim)';
        if (code >= 100 && code < 200) return 'var(--color-syntax-type)'; // Messages/Dialogs
        if (code >= 200 && code < 300) return 'var(--color-syntax-function)'; // Game Progression
        if (code >= 300 && code < 400) return 'var(--color-syntax-string)'; // Flow Control
        if (code === 401) return 'var(--color-syntax-comment)'; // Text continuation
        if (code >= 400 && code < 500) return 'var(--color-syntax-comment)'; // Continuation
        return 'var(--color-link)'; // Other
    }

    /**
     * Get human-readable info for a command
     */
    getCommandInfo(command, page, index) {
        const code = command.code;
        const params = command.parameters || [];
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;

        // Static name table, built once — this literal used to be allocated
        // for every rendered row.
        let commandNames = EventCommandList._commandNameTable;
        if (!commandNames) commandNames = EventCommandList._commandNameTable = {
            0: { name: 'End', color: 'var(--color-text-dim)' },
            101: { name: 'Show Text', color: 'var(--color-syntax-type)' },
            102: { name: 'Show Choices', color: 'var(--color-syntax-type)' },
            103: { name: 'Input Number', color: 'var(--color-syntax-type)' },
            104: { name: 'Select Item', color: 'var(--color-syntax-type)' },
            105: { name: 'Show Scrolling Text', color: 'var(--color-syntax-type)' },
            108: { name: 'Comment', color: 'var(--color-syntax-string)' },
            109: { name: 'Skip', color: 'var(--color-syntax-string)' },
            111: { name: 'Conditional Branch', color: 'var(--color-syntax-string)' },
            112: { name: 'Loop', color: 'var(--color-syntax-string)' },
            113: { name: 'Break Loop', color: 'var(--color-syntax-string)' },
            115: { name: 'Exit Event', color: 'var(--color-syntax-string)' },
            117: { name: 'Common Event', color: 'var(--color-syntax-function)' },
            118: { name: 'Label', color: 'var(--color-syntax-string)' },
            119: { name: 'Jump to Label', color: 'var(--color-syntax-string)' },
            121: { name: 'Control Switches', color: 'var(--color-syntax-function)' },
            122: { name: 'Control Variables', color: 'var(--color-syntax-function)' },
            123: { name: 'Control Self Switch', color: 'var(--color-syntax-function)' },
            124: { name: 'Control Timer', color: 'var(--color-syntax-function)' },
            125: { name: 'Change Gold', color: 'var(--color-syntax-function)' },
            126: { name: 'Change Items', color: 'var(--color-syntax-function)' },
            127: { name: 'Change Weapons', color: 'var(--color-syntax-function)' },
            128: { name: 'Change Armors', color: 'var(--color-syntax-function)' },
            129: { name: 'Change Party Member', color: 'var(--color-syntax-function)' },
            132: { name: 'Change Battle BGM', color: 'var(--color-syntax-function)' },
            133: { name: 'Change Victory ME', color: 'var(--color-syntax-function)' },
            134: { name: 'Change Save Access', color: 'var(--color-syntax-function)' },
            135: { name: 'Change Menu Access', color: 'var(--color-syntax-function)' },
            136: { name: 'Change Encounter', color: 'var(--color-syntax-function)' },
            137: { name: 'Change Formation Access', color: 'var(--color-syntax-function)' },
            138: { name: 'Change Window Color', color: 'var(--color-syntax-function)' },
            139: { name: 'Change Defeat ME', color: 'var(--color-syntax-function)' },
            140: { name: 'Change Vehicle BGM', color: 'var(--color-syntax-function)' },
            201: { name: 'Transfer Player', color: 'var(--color-syntax-function)' },
            202: { name: 'Set Vehicle Location', color: 'var(--color-syntax-function)' },
            203: { name: 'Set Event Location', color: 'var(--color-syntax-function)' },
            204: { name: 'Scroll Map', color: 'var(--color-syntax-function)' },
            205: { name: 'Set Movement Route', color: 'var(--color-syntax-function)' },
            206: { name: 'Get on/off Vehicle', color: 'var(--color-syntax-function)' },
            211: { name: 'Change Transparency', color: 'var(--color-syntax-type)' },
            212: { name: 'Show Animation', color: 'var(--color-syntax-type)' },
            213: { name: 'Show Balloon Icon', color: 'var(--color-syntax-type)' },
            214: { name: 'Erase Event', color: 'var(--color-syntax-function)' },
            216: { name: 'Change Player Followers', color: 'var(--color-syntax-function)' },
            217: { name: 'Gather Followers', color: 'var(--color-syntax-function)' },
            221: { name: 'Fadeout Screen', color: 'var(--color-syntax-type)' },
            222: { name: 'Fadein Screen', color: 'var(--color-syntax-type)' },
            223: { name: 'Tint Screen', color: 'var(--color-syntax-type)' },
            224: { name: 'Flash Screen', color: 'var(--color-syntax-type)' },
            225: { name: 'Shake Screen', color: 'var(--color-syntax-type)' },
            230: { name: 'Wait', color: 'var(--color-syntax-string)' },
            231: { name: 'Show Picture', color: 'var(--color-syntax-type)' },
            232: { name: 'Move Picture', color: 'var(--color-syntax-type)' },
            233: { name: 'Rotate Picture', color: 'var(--color-syntax-type)' },
            234: { name: 'Tint Picture', color: 'var(--color-syntax-type)' },
            235: { name: 'Erase Picture', color: 'var(--color-syntax-type)' },
            236: { name: 'Set Weather Effect', color: 'var(--color-syntax-type)' },
            241: { name: 'Play BGM', color: 'var(--color-syntax-type)' },
            242: { name: 'Fadeout BGM', color: 'var(--color-syntax-type)' },
            243: { name: 'Save BGM', color: 'var(--color-syntax-type)' },
            244: { name: 'Replay BGM', color: 'var(--color-syntax-type)' },
            245: { name: 'Play BGS', color: 'var(--color-syntax-type)' },
            246: { name: 'Fadeout BGS', color: 'var(--color-syntax-type)' },
            249: { name: 'Play ME', color: 'var(--color-syntax-type)' },
            250: { name: 'Play SE', color: 'var(--color-syntax-type)' },
            251: { name: 'Stop SE', color: 'var(--color-syntax-type)' },
            261: { name: 'Play Movie', color: 'var(--color-syntax-type)' },
            281: { name: 'Change Map Name Display', color: 'var(--color-syntax-function)' },
            282: { name: 'Change Tileset', color: 'var(--color-syntax-function)' },
            283: { name: 'Change Battle Background', color: 'var(--color-syntax-function)' },
            284: { name: 'Change Parallax', color: 'var(--color-syntax-function)' },
            285: { name: 'Get Location Info', color: 'var(--color-syntax-function)' },
            301: { name: 'Battle Processing', color: 'var(--color-syntax-function)' },
            302: { name: 'Shop Processing', color: 'var(--color-syntax-function)' },
            303: { name: 'Name Input Processing', color: 'var(--color-syntax-function)' },
            311: { name: 'Change HP', color: 'var(--color-syntax-function)' },
            312: { name: 'Change MP', color: 'var(--color-syntax-function)' },
            313: { name: 'Change State', color: 'var(--color-syntax-function)' },
            314: { name: 'Recover All', color: 'var(--color-syntax-function)' },
            315: { name: 'Change EXP', color: 'var(--color-syntax-function)' },
            316: { name: 'Change Level', color: 'var(--color-syntax-function)' },
            317: { name: 'Change Parameter', color: 'var(--color-syntax-function)' },
            318: { name: 'Change Skill', color: 'var(--color-syntax-function)' },
            319: { name: 'Change Equipment', color: 'var(--color-syntax-function)' },
            320: { name: 'Change Name', color: 'var(--color-syntax-function)' },
            321: { name: 'Change Class', color: 'var(--color-syntax-function)' },
            322: { name: 'Change Actor Images', color: 'var(--color-syntax-function)' },
            323: { name: 'Change Vehicle Image', color: 'var(--color-syntax-function)' },
            324: { name: 'Change Nickname', color: 'var(--color-syntax-function)' },
            325: { name: 'Change Profile', color: 'var(--color-syntax-function)' },
            326: { name: 'Change TP', color: 'var(--color-syntax-function)' },
            331: { name: 'Change Enemy HP', color: 'var(--color-syntax-function)' },
            332: { name: 'Change Enemy MP', color: 'var(--color-syntax-function)' },
            333: { name: 'Change Enemy State', color: 'var(--color-syntax-function)' },
            334: { name: 'Enemy Recover All', color: 'var(--color-syntax-function)' },
            335: { name: 'Enemy Appear', color: 'var(--color-syntax-function)' },
            336: { name: 'Enemy Transform', color: 'var(--color-syntax-function)' },
            337: { name: 'Show Battle Animation', color: 'var(--color-syntax-function)' },
            339: { name: 'Force Action', color: 'var(--color-syntax-function)' },
            340: { name: 'Abort Battle', color: 'var(--color-syntax-function)' },
            342: { name: 'Change Enemy TP', color: 'var(--color-syntax-function)' },
            351: { name: 'Open Menu Screen', color: 'var(--color-syntax-function)' },
            352: { name: 'Open Save Screen', color: 'var(--color-syntax-function)' },
            353: { name: 'Game Over', color: 'var(--color-syntax-function)' },
            354: { name: 'Return to Title Screen', color: 'var(--color-syntax-function)' },
            355: { name: 'Script', color: 'var(--color-syntax-keyword)' },
            356: { name: 'Plugin Command', color: 'var(--color-syntax-keyword)' },
            357: { name: 'Plugin Command', color: 'var(--color-syntax-keyword)' },
            401: { name: 'Text', color: 'var(--color-syntax-comment)' },
            402: { name: 'When', color: 'var(--color-syntax-string)' },
            403: { name: 'When Cancel', color: 'var(--color-syntax-string)' },
            404: { name: 'End', color: 'var(--color-syntax-comment)' },
            405: { name: 'Scrolling Text', color: 'var(--color-syntax-comment)' },
            408: { name: 'Comment', color: 'var(--color-syntax-string)' },
            411: { name: 'Else', color: 'var(--color-syntax-comment)' },
            412: { name: 'End', color: 'var(--color-syntax-comment)' },
            413: { name: 'Repeat Above', color: 'var(--color-syntax-comment)' },
            505: { name: 'Move Route', color: 'var(--color-syntax-comment)' },
            601: { name: 'If Win', color: 'var(--color-syntax-string)' },
            602: { name: 'If Escape', color: 'var(--color-syntax-string)' },
            603: { name: 'If Lose', color: 'var(--color-syntax-string)' },
            604: { name: 'End', color: 'var(--color-syntax-comment)' },
            605: { name: 'Shop Good', color: 'var(--color-syntax-comment)' },
            655: { name: 'Script', color: 'var(--color-syntax-comment)' },
            657: { name: 'Plugin Args', color: 'var(--color-syntax-comment)' }
        };

        const rawInfo = commandNames[code];
        const info = rawInfo
            ? { ...rawInfo, name: rawInfo.name === 'Skip' ? tt('Skip') : this._commandName(rawInfo.name) }
            : { name: `${tt('Unknown')} (${code})`, color: '#f88' };

        let description = '';
        let faceIcon = null;

        switch (code) {
            case 101: {
                // Show Text - display face info and speaker name
                const faceName = params[0] || '';
                const faceIndex = params[1] || 0;
                const speakerName = params[4] || '';
                // A message's own face choice (reactorFace beside the parameters): said only when the command carries one.
                const faceChoice = command.reactorFace === 'auto' ? tt('Automatic') : command.reactorFace === 'none' ? tt('None') : '';

                if (faceName) {
                    description = `${tt('Face:')} ${faceName} [${faceIndex}]`;
                    if (speakerName) {
                        description += ` - ${speakerName}`;
                    }
                    // Create face icon data for rendering
                    faceIcon = { faceName, faceIndex };
                } else if (faceChoice) {
                    description = `${tt('Face:')} ${faceChoice}` + (speakerName ? ` - ${speakerName}` : '');
                } else if (speakerName) {
                    description = speakerName;
                } else {
                    description = tt('(No face or speaker)');
                }
                break;
            }
            case 108:
                // Comment - show first line only
                description = params[0] || '';
                break;
            case 111: {
                // Conditional Branch - show condition details
                const condType = params[0] ?? 0;

                if (condType === 0) { // Switch
                    const switchId = params[1] ?? 1;
                    const value = params[2] === 0 ? tt('ON') : tt('OFF');
                    description = `${tt('Switch')} ${this._fmtSwitch(switchId)} ${tt('is')} ${value}`;
                } else if (condType === 1) { // Variable
                    const varId = params[1] ?? 1;
                    const compNames = ['==', '>=', '<=', '>', '<', '!='];
                    const comp = compNames[params[4] ?? 0] || '?';
                    const value = params[3] ?? 0;
                    const rhs = params[2] === 1 ? this._fmtVarBracket(value) : String(value);
                    description = `${tt('Variable')} ${this._fmtVar(varId)} ${comp} ${rhs}`;
                } else if (condType === 2) { // Self Switch
                    const ch = params[1] ?? 'A';
                    const value = params[2] === 0 ? tt('ON') : tt('OFF');
                    description = `${tt('Self Switch')} ${ch} ${tt('is')} ${value}`;
                } else if (condType === 3) { // Timer
                    const seconds = params[1] ?? 0;
                    const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
                    description = `${tt('Timer')} ${params[2] === 1 ? '<=' : '>='} ${time}`;
                } else if (condType === 4) { // Actor
                    const actor = this._fmtDatabaseEntry('getActor', params[1] ?? 1, tt('Actor'));
                    const actorConditions = ['In the Party', 'Name', 'Class', 'Skill', 'Weapon', 'Armor', 'State'];
                    const subtype = params[2] ?? 0;
                    if (subtype === 0) {
                        description = `${actor} ${tt('In the Party')}`;
                    } else if (subtype === 1) {
                        description = `${actor} ${tt('Name')} = ${params[3] ?? ''}`;
                    } else {
                        const getters = ['', '', 'getClass', 'getSkill', 'getWeapon', 'getArmor', 'getState'];
                        const valueTypes = ['', '', tt('Class'), tt('Skill'), tt('Weapon'), tt('Armor'), tt('State')];
                        const value = this._fmtDatabaseEntry(getters[subtype], params[3] ?? 0, valueTypes[subtype]);
                        description = `${actor} ${tt(actorConditions[subtype] || 'Unknown condition')}: ${value}`;
                    }
                } else if (condType === 5) { // Enemy
                    const enemy = `${tt('Enemy')} #${(params[1] ?? 0) + 1}`;
                    if ((params[2] ?? 0) === 0) {
                        description = `${enemy} ${tt('Appeared')}`;
                    } else {
                        description = `${enemy} ${tt('State')}: ${this._fmtDatabaseEntry('getState', params[3] ?? 1, tt('State'))}`;
                    }
                } else if (condType === 6) { // Character
                    const characterId = params[1] ?? -1;
                    const character = characterId === -1 ? tt('Player') :
                        characterId === 0 ? tt('This Event') : this._fmtEvent(characterId);
                    const directions = { 2: 'Down', 4: 'Left', 6: 'Right', 8: 'Up' };
                    description = `${character} ${tt('Direction')}: ${tt(directions[params[2]] || 'Unknown')}`;
                } else if (condType === 7) { // Gold
                    const amount = params[1] ?? 0;
                    const compNames = ['>=', '<=', '<'];
                    const comp = compNames[params[2] ?? 0] || '?';
                    description = `${tt('Gold')} ${comp} ${amount}`;
                } else if (condType === 8) { // Item
                    description = `${tt('Item')}: ${this._fmtDatabaseEntry('getItem', params[1] ?? 1, tt('Item'))}`;
                } else if (condType === 9 || condType === 10) { // Weapon / Armor
                    const isWeapon = condType === 9;
                    const type = isWeapon ? 'Weapon' : 'Armor';
                    const getter = isWeapon ? 'getWeapon' : 'getArmor';
                    description = `${tt(type)}: ${this._fmtDatabaseEntry(getter, params[1] ?? 1, tt(type))}`;
                    if (params[2]) description += ` (${tt('Include Equipped')})`;
                } else if (condType === 11) { // Button
                    const buttonNames = {
                        ok: 'OK', cancel: 'Cancel', shift: 'Shift', down: 'Down', left: 'Left',
                        right: 'Right', up: 'Up', pageup: 'Page Up', pagedown: 'Page Down'
                    };
                    const buttonModes = ['Pressed', 'Triggered', 'Repeated'];
                    const mode = params[2] ?? 0;
                    description = `${tt('Button')} ${tt(buttonNames[params[1]] || params[1] || 'OK')} ${tt('is')} ${tt(buttonModes[mode] || 'Pressed')}`;
                } else if (condType === 12) { // Script
                    const generated = EventCommandList.generatedCommand(command, 'inputCondition');
                    let capacity = null;
                    let varText = null;
                    let once = null;
                    // The row that ends a made loop (a number of times, while a variable, a range) reads as what the loop does.
                    const LoopClass = EventCommandList.loopEditorClass();
                    const i18n = typeof window !== 'undefined' ? window.I18n : null;
                    const loopText = generated || !LoopClass ? null : LoopClass.guardText(command,
                        id => this._fmtVarBracket(id),
                        (text, values) => (i18n && i18n.formatText ? i18n.formatText(text, values)
                            : text.replace(/\{(\w+)\}/g, (token, key) => (key in values ? String(values[key]) : token))));
                    if (loopText) {
                        description = loopText;
                    } else if (generated) {
                        const data = generated.data;
                        if (data.type === 'keyboard') {
                            description = `${tt('Keyboard Extended')}: ${tt(data.button)} ${tt(data.mode)}`;
                        } else if (data.type === 'mouse') {
                            const buttons = ['Left', 'Middle', 'Right'];
                            description = `${tt('Mouse Button')}: ${tt(buttons[data.button] || 'Unknown')} ${tt(data.mode)}`;
                        } else if (data.type === 'wheel') {
                            description = `${tt('Mouse Wheel')}: ${tt(data.direction)}`;
                        } else if (data.type === 'pointer') {
                            const rhs = data.valueType === 'variable'
                                ? this._fmtVarBracket(data.value) : String(data.value);
                            description = `${tt('Pointer Position')} ${data.axis.toUpperCase()} ${data.comparison} ${rhs}`;
                        }
                    } else if ((capacity = EventCommandList.generatedCommand(command, 'itemCapacityCondition'))) {
                        const data = capacity.data;
                        const getter = { item: 'getItem', weapon: 'getWeapon', armor: 'getArmor' }[data.type];
                        const label = data.type === 'weapon' ? tt('Can Receive Weapon')
                            : data.type === 'armor' ? tt('Can Receive Armor') : tt('Can Receive Item');
                        const typeName = data.type === 'weapon' ? tt('Weapon')
                            : data.type === 'armor' ? tt('Armor') : tt('Item');
                        description = `${label}: ${this._fmtDatabaseEntry(getter, data.id, typeName)} × ${data.amount}`;
                    } else if ((varText = EventCommandList.generatedCommand(command, 'variableTextCondition'))) {
                        const data = varText.data;
                        const opLabels = {
                            equal: '==',
                            notEqual: '!=',
                            contains: tt('Contains'),
                            startsWith: tt('Starts With'),
                            endsWith: tt('Ends With')
                        };
                        const suffix = data.ignoreCase ? ` (${tt('Ignore Case')})` : '';
                        description = `${tt('Variable')} ${this._fmtVar(data.variableId)} ${opLabels[data.operator] || data.operator} ${JSON.stringify(data.value)}${suffix}`;
                    } else if ((once = EventCommandList.generatedCommand(command, 'onceCondition'))) {
                        info.name = this._commandName('Once');
                        const scopeLabel = once.data.scope === 'global' ? tt('Global') : tt('This Event');
                        description = `${scopeLabel}: ${once.data.key}`;
                    } else {
                        const s = String(params[1] ?? '');
                        description = `${tt('Script:')} ${s.substring(0, 150)}${s.length > 150 ? '...' : ''}`;
                    }
                } else if (condType === 13) { // Vehicle
                    const vehicles = ['Boat', 'Ship', 'Airship'];
                    description = `${tt('Vehicle')}: ${tt(vehicles[params[1] ?? 0] || 'Unknown')}`;
                } else {
                    description = `${tt('Unknown condition')} (${condType})`;
                }
                break;
            }
            case 401:
                description = params[0] || '';
                break;
            case 408:
                // Comment continuation - show text
                description = params[0] || '';
                break;
            case 657:
                // Plugin Args continuation - already a formatted "Name = value"
                // line. Without this it fell to the JSON.stringify default and
                // rendered as ["Round Count = 1"].
                description = params[0] || '';
                break;
            case 402: {
                // When [Choice N] — the marker stores the choice text, so show
                // that rather than a bare ordinal. Markers written before the
                // text was recorded fall back to the index.
                const choiceIndex = params[0];
                const choiceText = typeof params[1] === 'string' ? params[1].trim() : '';
                description = choiceText || `${tt('Choice')} ${choiceIndex + 1}`;
                break;
            }
            case 403:
                // When Cancel
                description = '';
                break;
            case 230: {
                // Wait
                const frames = params[0] ?? 60;
                if (params[1] != null) {
                    const maxFrames = params[1];
                    description = `${frames}–${maxFrames} ${tt('frames')} (${(frames / 60).toFixed(2)}–${(maxFrames / 60).toFixed(2)}s)`;
                } else {
                    const seconds = (frames / 60).toFixed(2);
                    description = `${frames} ${tt('frames')} (${seconds}s)`;
                }
                break;
            }
            case 121: {
                // Control Switches
                const start = params[0];
                const end = params[1];
                const value = params[2] === 0 ? tt('ON') : tt('OFF');
                if (start === end) {
                    description = `${this._fmtSwitch(start)} = ${value}`;
                } else {
                    description = `${this._fmtSwitch(start)}..${this._fmtSwitch(end)} = ${value}`;
                }
                break;
            }
            case 122: {
                // Control Variables
                const start = params[0];
                const end = params[1];
                const operationType = params[2]; // 0=Set, 1=Add, 2=Sub, 3=Mul, 4=Div, 5=Mod
                const operandType = params[3]; // 0=Constant, 1=Variable, 2=Random, 3=Game Data, 4=Script

                const operations = ['=', '+=', '-=', '*=', '/=', '%='];
                const opSymbol = operations[operationType] || '=';

                let valueStr = '';
                if (operandType === 0) {
                    // Constant
                    valueStr = String(params[4]);
                } else if (operandType === 1) {
                    // Variable
                    valueStr = this._fmtVarBracket(params[4]);
                } else if (operandType === 2) {
                    // Random: params[4]=min, params[5]=max
                    const min = params[4] || 0;
                    const max = params[5] || 0;
                    valueStr = `${tt('Random')}(${min}..${max})`;
                } else if (operandType === 3) {
                    // Game Data: params[4]=type, params[5]=param1, params[6]=param2
                    valueStr = this._fmtGameDataOperand(params[4], params[5], params[6]);
                } else if (operandType === 4) {
                    // Script: params[4]=script string
                    const generated = EventCommandList.generatedCommand(command, 'control-variables-expression');
                    const textOperand = generated ? null : EventCommandList.generatedCommand(command, 'control-variables-text');
                    if (generated) {
                        const source = value => value.type === 'variable'
                            ? this._fmtVarBracket(value.id) : String(value.value);
                        const labels = {
                            add: '+', subtract: '-', multiply: '*', divide: '/', modulo: '%',
                            power: 'Power', minimum: 'Minimum', maximum: 'Maximum', atan2: 'Atan2',
                            random: 'Random', bitwiseAnd: '&', bitwiseOr: '|', bitwiseXor: '^',
                            leftShift: '<<', rightShift: '>>', absolute: 'Absolute',
                            squareRoot: 'Square Root', sineDegrees: 'Sine', cosineDegrees: 'Cosine'
                        };
                        const data = generated.data;
                        const unary = !data.right;
                        valueStr = unary
                            ? `${tt(labels[data.operator] || data.operator)}(${source(data.left)})`
                            : `${source(data.left)} ${tt(labels[data.operator] || data.operator)} ${source(data.right)}`;
                        // A formula saved with a multiplier shows it (1 is not worth a mention).
                        if (typeof data.scale === 'number' && data.scale !== 1) {
                            valueStr = `${unary ? valueStr : `(${valueStr})`} × ${data.scale}`;
                        }
                    } else if (textOperand) {
                        valueStr = JSON.stringify(textOperand.data.text);
                    } else {
                        const scriptText = String(params[4] || '');
                        const trimmed = scriptText.substring(0, 150);
                        valueStr = `${tt('Script:')} ${trimmed}${scriptText.length > 150 ? '...' : ''}`;
                    }
                }

                if (start === end) {
                    description = `${this._fmtVar(start)} ${opSymbol} ${valueStr}`;
                } else {
                    description = `${this._fmtVar(start)}..${this._fmtVar(end)} ${opSymbol} ${valueStr}`;
                }
                break;
            }
            case 123:
                description = `${params[0]} = ${params[1] === 0 ? tt('ON') : tt('OFF')}`;
                break;
            case 125: {
                // Change Gold: [operation, operandType, operand] (MZ order)
                const operation = params[0] === 0 ? '+' : '-';
                const operandType = params[1] || 0;
                const operand = params[2] || 0;
                if (operandType === 1) {
                    // Variable
                    description = `${operation}${this._fmtVarBracket(operand)} ${tt('gold')}`;
                } else if (operandType === 2) {
                    // Random between two ends (params[3] the top)
                    description = `${operation}${operand}–${params[3] || 0} ${tt('gold')}`;
                } else {
                    // Constant
                    description = `${operation}${operand} ${tt('gold')}`;
                }
                break;
            }
            case 126: {
                // Change Items
                const itemId = params[0] || 1;
                const operation = params[1] === 0 ? '+' : '-';
                const operandType = params[2] || 0;
                const operand = params[3] ?? 1;

                // Get item name from database
                let itemName = `${tt('Item')} ${itemId.toString().padStart(3, '0')}`;
                if (this.eventEditor.databaseManager && this.eventEditor.databaseManager.data && this.eventEditor.databaseManager.data.items) {
                    const item = this.eventEditor.databaseManager.data.items[itemId];
                    if (item && item.name) {
                        itemName = item.name;
                    }
                }

                if (operandType === 1) {
                    // Variable
                    description = `${itemName} ${operation}${this._fmtVarBracket(operand)}`;
                } else if (operandType === 2) {
                    description = `${itemName} ${operation}${operand}–${params[4] || 1}`;
                } else {
                    // Constant
                    description = `${itemName} ${operation}${operand}`;
                }
                break;
            }
            case 127: {
                // Change Weapons
                const weaponId = params[0] || 1;
                const operation = params[1] === 0 ? '+' : '-';
                const operandType = params[2] || 0;
                const operand = params[3] ?? 1;
                const includeEquipment = !!params[4];

                // Get weapon name from database
                let weaponName = `${tt('Weapon')} ${weaponId.toString().padStart(3, '0')}`;
                if (this.eventEditor.databaseManager && this.eventEditor.databaseManager.data && this.eventEditor.databaseManager.data.weapons) {
                    const weapon = this.eventEditor.databaseManager.data.weapons[weaponId];
                    if (weapon && weapon.name) {
                        weaponName = weapon.name;
                    }
                }

                if (operandType === 1) {
                    // Variable
                    description = `${weaponName} ${operation}${this._fmtVarBracket(operand)}`;
                } else if (operandType === 2) {
                    description = `${weaponName} ${operation}${operand}–${params[5] || 1}`;
                } else {
                    // Constant
                    description = `${weaponName} ${operation}${operand}`;
                }
                if (operation === '-' && !includeEquipment) {
                    description += ` (${tt('Exclude equipped')})`;
                }
                break;
            }
            case 128: {
                // Change Armors
                const armorId = params[0] || 1;
                const operation = params[1] === 0 ? '+' : '-';
                const operandType = params[2] || 0;
                const operand = params[3] ?? 1;
                const includeEquipment = !!params[4];

                // Get armor name from database
                let armorName = `${tt('Armor')} ${armorId.toString().padStart(3, '0')}`;
                if (this.eventEditor.databaseManager && this.eventEditor.databaseManager.data && this.eventEditor.databaseManager.data.armors) {
                    const armor = this.eventEditor.databaseManager.data.armors[armorId];
                    if (armor && armor.name) {
                        armorName = armor.name;
                    }
                }

                if (operandType === 1) {
                    // Variable
                    description = `${armorName} ${operation}${this._fmtVarBracket(operand)}`;
                } else if (operandType === 2) {
                    description = `${armorName} ${operation}${operand}–${params[5] || 1}`;
                } else {
                    // Constant
                    description = `${armorName} ${operation}${operand}`;
                }
                if (operation === '-' && !includeEquipment) {
                    description += ` (${tt('Exclude equipped')})`;
                }
                break;
            }
            case 129: {
                // Change Party Member
                const actorId = params[0] || 1;
                const operation = params[1] || 0;
                const initialize = params[2] !== undefined ? params[2] : true;

                // Get actor name from database
                let actorName = `${tt('Actor')} ${actorId.toString().padStart(3, '0')}`;
                if (this.eventEditor.databaseManager && this.eventEditor.databaseManager.data && this.eventEditor.databaseManager.data.actors) {
                    const actor = this.eventEditor.databaseManager.data.actors[actorId];
                    if (actor && actor.name) {
                        actorName = actor.name;
                    }
                }

                if (operation === 0) {
                    // Add
                    description = `${tt('Add')} ${actorName}`;
                    if (initialize) {
                        description += ` (${tt('Initialize')})`;
                    }
                } else {
                    // Remove
                    description = `${tt('Remove')} ${actorName}`;
                }
                break;
            }
            case 201: {
                // Transfer Player
                // Standard format: [designation, mapId, x, y, direction, fadeType]
                // designation: 0 = direct, 1 = variables
                const designation = params[0] || 0;
                const mapId = params[1] || 1;
                const x = params[2] !== undefined ? params[2] : 0;
                const y = params[3] !== undefined ? params[3] : 0;
                // (A diagonal is kept after the fade: `{ rrDir8 }`.)
                const diagonal6 = params[6] && typeof params[6] === 'object' && [1, 3, 7, 9].includes(Number(params[6].rrDir8)) ? Number(params[6].rrDir8) : 0;
                const direction = diagonal6 || params[4] || 0;
                const fadeType = params[5] || 0;

                const directionNames = { 0: 'Retain', 2: 'Down', 4: 'Left', 6: 'Right', 8: 'Up', 1: 'Lower Left', 3: 'Lower Right', 7: 'Upper Left', 9: 'Upper Right' };
                const fadeNames = { 0: 'Black', 1: 'White', 2: 'None' };

                // Get map name from database
                let mapName = `Map${mapId.toString().padStart(3, '0')}`;
                if (this.eventEditor.databaseManager && this.eventEditor.databaseManager.data && this.eventEditor.databaseManager.data.mapInfos) {
                    const mapInfo = this.eventEditor.databaseManager.data.mapInfos[mapId];
                    if (mapInfo && mapInfo.name) {
                        mapName = mapInfo.name;
                    }
                }

                if (designation === 0) {
                    description = `${mapName} (${x}, ${y})`;
                } else {
                    description = `${this._fmtVarBracket(mapId)}, ${this._fmtVarBracket(x)}, ${this._fmtVarBracket(y)}`;
                }
                if (direction !== 0) {
                    description += `, ${tt(directionNames[direction] || '')}`;
                }
                if (fadeType !== 0) {
                    description += `, ${tt('Fade:')} ${tt(fadeNames[fadeType] || '')}`;
                }
                break;
            }
            case 203: {
                // Set Event Location
                const characterId = params[0] !== undefined ? params[0] : -1;
                // (A diagonal is kept after the direction: `{ rrDir8 }`.)
                const diagonal5 = params[5] && typeof params[5] === 'object' && [1, 3, 7, 9].includes(Number(params[5].rrDir8)) ? Number(params[5].rrDir8) : 0;
                const type = params[1] || 0;

                let charName = '';
                if (characterId === -1) {
                    charName = tt('Player');
                } else if (characterId === 0) {
                    charName = tt('This Event');
                } else {
                    charName = this._fmtEvent(characterId);
                }

                if (type === 0) {
                    // Direct designation
                    const x = params[2] || 0;
                    const y = params[3] || 0;
                    const direction = diagonal5 || params[4] || 0;
                    const directionNames = { 0: '', 2: ' ▼', 4: ' ◄', 6: ' ►', 8: ' ▲', 1: ' ◣', 3: ' ◢', 7: ' ◤', 9: ' ◥' };
                    description = `${charName} → (${x}, ${y})${directionNames[direction]}`;
                } else if (type === 1) {
                    // Variable designation
                    const xVar = params[2] || 1;
                    const yVar = params[3] || 1;
                    const direction = diagonal5 || params[4] || 0;
                    const directionNames = { 0: '', 2: ' ▼', 4: ' ◄', 6: ' ►', 8: ' ▲', 1: ' ◣', 3: ' ◢', 7: ' ◤', 9: ' ◥' };
                    description = `${charName} → (${this._fmtVarBracket(xVar)}, ${this._fmtVarBracket(yVar)})${directionNames[direction]}`;
                } else if (type === 2) {
                    // Exchange with event: params[2] is the event swapped with (0 = this event), as the interpreter reads it.
                    const other = Number(params[2]) || 0;
                    description = `${charName} ⇄ ${other === 0 ? tt('This Event') : this._fmtEvent(other)}`;
                }
                break;
            }
            case 204: {
                // Scroll Map
                const direction = params[0] || 2;
                const distance = params[1] || 1;
                const speed = params[2] || 4;

                const directionNames = { 2: 'Down', 4: 'Left', 6: 'Right', 8: 'Up' };
                description = `${tt(directionNames[direction] || '')} ${distance} ${tt('tiles')} (${tt('Speed:')} ${speed})`;
                break;
            }
            case 205: {
                // Set Movement Route
                const charId = params[0] != null ? params[0] : -1;
                const route = params[1];
                let charName = tt('Player');
                if (charId === 0) charName = tt('This Event');
                else if (charId > 0) charName = this._fmtEvent(charId);
                // A follower of the party, by its place in the line.
                if (typeof FollowerCommandEditor !== 'undefined' && FollowerCommandEditor.placeOfCharacterId(charId) > 0) {
                    charName = FollowerCommandEditor.routeTargetName(charId, FollowerCommandEditor.context().count);
                }
                const cmdCount = route && route.list ? route.list.filter(c => c.code !== 0).length : 0;
                description = `${charName} (${cmdCount} ${tt(cmdCount !== 1 ? 'commands' : 'command')})`;
                break;
            }
            case 213: {
                // Show Balloon Icon
                const characterId = params[0] !== undefined ? params[0] : -1;
                const balloonId = params[1] || 1;
                const waitForCompletion = !!params[2];

                const balloonNames = [
                    'Exclamation', 'Question', 'Music Note', 'Heart', 'Anger',
                    'Sweat', 'Cobweb', 'Silence¦status', 'Light Bulb', 'Zzz',
                    'User-defined 1', 'User-defined 2', 'User-defined 3',
                    'User-defined 4', 'User-defined 5'
                ];

                let charName = '';
                if (characterId === -1) {
                    charName = tt('Player');
                } else if (characterId === 0) {
                    charName = tt('This Event');
                } else {
                    charName = this._fmtEvent(characterId);
                }

                const balloonName = tt(balloonNames[balloonId - 1] || 'Unknown');
                description = `${charName}: ${balloonName}`;
                if (waitForCompletion) {
                    description += ` (${tt('Wait')})`;
                }
                break;
            }
            case 505: // Movement route commands
                if (params[0] && params[0].code !== undefined) {
                    const moveCommandNames = {
                        1: 'Move Down',
                        2: 'Move Left',
                        3: 'Move Right',
                        4: 'Move Up',
                        5: 'Move Lower Left',
                        6: 'Move Lower Right',
                        7: 'Move Upper Left',
                        8: 'Move Upper Right',
                        9: 'Move at Random',
                        10: 'Move toward Player',
                        11: 'Move away from Player',
                        12: 'Step Forward',
                        13: 'Step Backward',
                        14: 'Jump',
                        15: 'Wait',
                        16: 'Turn Down',
                        17: 'Turn Left',
                        18: 'Turn Right',
                        19: 'Turn Up',
                        20: 'Turn 90° Right',
                        21: 'Turn 90° Left',
                        22: 'Turn 180°',
                        23: 'Turn 90° Right or Left',
                        24: 'Turn at Random',
                        25: 'Turn toward Player',
                        26: 'Turn away from Player',
                        27: 'Switch ON',
                        28: 'Switch OFF',
                        29: 'Change Speed',
                        30: 'Change Frequency',
                        31: 'Walk Animation ON',
                        32: 'Walk Animation OFF',
                        33: 'Step Animation ON',
                        34: 'Step Animation OFF',
                        35: 'Direction Fix ON',
                        36: 'Direction Fix OFF',
                        37: 'Through ON',
                        38: 'Through OFF',
                        39: 'Transparent ON',
                        40: 'Transparent OFF',
                        41: 'Change Image',
                        42: 'Change Opacity',
                        43: 'Change Blend Mode',
                        44: 'Play SE',
                        45: 'Script'
                    };
                    const moveName = moveCommandNames[params[0].code] ? tt(moveCommandNames[params[0].code]) : `${tt('Move Code')} ${params[0].code}`;
                    description = moveName;
                    const mp = params[0].parameters;
                    if (mp && mp.length > 0) {
                        const mc = params[0].code;
                        if (mc === 14) description += `: ${mp[0]}, ${mp[1]}`;
                        else if (mc === 15) description += `: ${mp[0]} ${tt('frames')}`;
                        else if (mc === 27 || mc === 28) description += `: [${mp[0]}]`;
                        else if (mc === 29) { const spdName = ({1:'x8 Slower',2:'x4 Slower',3:'x2 Slower',4:'Normal',5:'x2 Faster',6:'x4 Faster'})[mp[0]]; description += `: ${spdName ? tt(spdName) : mp[0]}`; }
                        else if (mc === 30) { const freqName = ({1:'Lowest',2:'Lower',3:'Normal',4:'Higher',5:'Highest'})[mp[0]]; description += `: ${freqName ? tt(freqName) : mp[0]}`; }
                        else if (mc === 41) description += `: ${mp[0] || tt('(none)')} [${mp[1]}]`;
                        else if (mc === 42) description += `: ${mp[0]}`;
                        else if (mc === 43) { const blendName = ({0:'Normal',1:'Additive',2:'Multiply',3:'Screen'})[mp[0]]; description += `: ${blendName ? tt(blendName) : mp[0]}`; }
                        else if (mc === 44) description += mp[0] && mp[0].name ? `: ${mp[0].name}` : '';
                        else if (mc === 45) {
                            // A Reactor route step rides a Script entry; it
                            // says what it does, not the marker that does it.
                            const step = typeof SetMovementRouteEditor !== 'undefined' && SetMovementRouteEditor.parseRouteCommand
                                ? SetMovementRouteEditor.parseRouteCommand(params[0]) : null;
                            if (step) {
                                // "Rise", "Mirror ON", "Rotate: 90°", "Move to (14, 9)"...
                                description = SetMovementRouteEditor.stepText(step, tt);
                            } else {
                                description += `: ${String(mp[0] || '').substring(0, 30)}`;
                            }
                        }
                    }
                }
                break;
            case 241: // Play BGM
            case 245: // Play BGS
            case 249: // Play ME
            case 250: // Play SE
                if (params[0] && params[0].name) {
                    description = `${params[0].name} (${tt('Vol:')} ${params[0].volume}, ${tt('Pitch:')} ${params[0].pitch}%, ${tt('Pan:')} ${params[0].pan})`;
                } else {
                    description = tt('(None)');
                }
                break;
            case 242: // Fadeout BGM
            case 246: // Fadeout BGS
                description = `${params[0] ?? 1}s`;
                break;
            case 251: // Stop SE
                description = '';
                break;
            case 355: {
                const eventCall = EventCommandList.generatedCommand(command, 'eventCall');
                const picture = EventCommandList.generatedCommand(command, 'picture');
                if (eventCall) {
                    info.name = this._commandName('Common Event');
                    const data = eventCall.data;
                    if (data.target === 'commonEvent') {
                        description = `${tt('Common Event')}: ${this._fmtVarBracket(data.variableId)}`;
                    } else if (data.designation === 'direct') {
                        description = `${tt('Current Map Event Page')}: #${data.eventId}, ${tt('Page')} ${data.pageNumber}`;
                    } else {
                        description = `${tt('Current Map Event Page')}: ${this._fmtVarBracket(data.eventVariableId)}, ${tt('Page')} ${this._fmtVarBracket(data.pageVariableId)}`;
                    }
                    break;
                }
                if (picture) {
                    const data = picture.data;
                    const ref = value => value.source === 'variable'
                        ? this._fmtVarBracket(value.value) : `#${value.value}`;
                    if (data.operation === 'show') {
                        info.name = this._commandName('Show Picture');
                        description = `${ref(data.pictureId)}: ${data.name || tt('(None)')}`;
                    } else if (data.operation === 'move') {
                        info.name = this._commandName('Move Picture');
                        const duration = data.duration.source === 'variable'
                            ? this._fmtVarBracket(data.duration.value)
                            : `${data.duration.value} ${tt('frames')}`;
                        description = `${ref(data.pictureId)}, ${tt('Duration:')} ${duration}`;
                    } else {
                        info.name = this._commandName('Erase Picture');
                        description = data.mode === 'all' ? tt('All') : data.mode === 'range'
                            ? `${ref(data.pictureId)}..${ref(data.endPictureId)}` : ref(data.pictureId);
                    }
                    break;
                }
                // Script: its first line; each further line is its own 655 row.
                const scriptLine = params[0] || '';
                description = scriptLine.substring(0, 200);
                if (scriptLine.length > 200) description += '...';
                break;
            }
            case 356:
            case 357: {
                // Plugin Command (356 = MV, 357 = MZ)
                const pluginName = params[0] || '';
                // 357 stores the command's display label in params[2]; prefer it
                // over the internal command name, which is what the plugin's own
                // documentation and the engine's editor both show.
                const label = code === 357 && typeof params[2] === 'string' ? params[2].trim() : '';
                const commandName = label || params[1] || '';
                if (code === 357 && pluginName === 'RPGReactor' && commandName) {
                    // Reactor's own commands are listed by what they do, not
                    // as an anonymous plugin call. The internal name maps to
                    // the CURRENT display name, so a command saved before a
                    // rename (Video Surface → Media Surface) reads like one
                    // inserted today.
                    const canonical = typeof MediaSurfaceEditor !== 'undefined' && params[1]
                        ? MediaSurfaceEditor.OPERATIONS?.[params[1]] : null;
                    info.name = this._commandName(canonical || commandName);
                    description = '';
                    // The lighting commands say what they do in one line
                    // ("#alarm → off"), instead of the raw argument dump.
                    if (typeof LightCommandEditor !== 'undefined' && LightCommandEditor.supports(params[1])) {
                        description = LightCommandEditor.summary(params[1], params[3]);
                        break;
                    }
                    if (typeof EnemyEquipmentCommandEditor !== 'undefined' && EnemyEquipmentCommandEditor.supports(params[1])) {
                        description = EnemyEquipmentCommandEditor.summary(params[3], this.eventEditor?.databaseManager);
                        break;
                    }
                    if (typeof EnemyItemsCommandEditor !== 'undefined' && EnemyItemsCommandEditor.supports(params[1])) {
                        description = EnemyItemsCommandEditor.summary(params[3], this.eventEditor?.databaseManager);
                        break;
                    }
                    // So do the on-map battle commands ("Enemy 0002: Bat at (12, 8)").
                    if (typeof FightCommandEditor !== 'undefined' && FightCommandEditor.supports(params[1])) {
                        info.name = this._commandName(FightCommandEditor.LABELS[params[1]]);
                        description = FightCommandEditor.summary(params[1], params[3]);
                        break;
                    }
                    if (typeof VehicleCommandEditor !== 'undefined' && VehicleCommandEditor.supports(params[1])) {
                        info.name = window.I18n ? window.I18n.t(params[1] === 'GetOnVehicle' ? 'vehicle.getOn' : 'vehicle.getOff') : VehicleCommandEditor.LABELS[params[1]];
                        description = VehicleCommandEditor.summary(params[1], params[3]);
                        break;
                    }
                    // And the quest commands ("Quest: Discover: Herb Hunt").
                    if (typeof QuestCommandEditor !== 'undefined' && QuestCommandEditor.supports(params[1])) {
                        info.name = this._commandName(QuestCommandEditor.LABELS[params[1]]);
                        description = QuestCommandEditor.summary(params[1], params[3], this.questCommandEditor);
                        break;
                    }
                    // The game's Steam achievements ("Steam Achievement: Unlock: FIRST_WIN").
                    if (typeof SteamCommandEditor !== 'undefined' && SteamCommandEditor.supports(params[1])) {
                        info.name = this._commandName(SteamCommandEditor.LABELS[params[1]]);
                        description = SteamCommandEditor.summary(params[1], params[3], this.steamCommandEditor);
                        break;
                    }
                    if (typeof CharacterCommandEditor !== 'undefined' && CharacterCommandEditor.supports(params[1])) {
                        info.name = this._commandName(CharacterCommandEditor.LABELS[params[1]]);
                        description = '';
                        break;
                    }
                    // And the Party Followers commands ("Followers walk in a wedge, 2 tiles apart").
                    if (typeof FollowerCommandEditor !== 'undefined' && FollowerCommandEditor.supports(params[1])) {
                        info.name = this._commandName(FollowerCommandEditor.LABELS[params[1]]);
                        description = FollowerCommandEditor.summary(params[1], params[3]);
                        break;
                    }
                    // The 3D, wait, interface and media surface commands say what they do too, where they
                    // listed their stored settings ("target=0, animation=Wave, wait=true").
                    const told = EventCommandList.reactorSummary(params[1], params[3], {
                        tt,
                        key: name => (typeof window !== 'undefined' && window.I18n ? window.I18n.t(name) : name),
                        switchName: id => this._fmtSwitch(id),
                        variableName: id => this._fmtVar(id),
                        events: (typeof window !== 'undefined' && window.reactor?.eventManager?.currentMap?.events) || [],
                        interfaces: this.eventEditor?.databaseManager?.getUserInterfaces ? this.eventEditor.databaseManager.getUserInterfaces() : []
                    });
                    if (told !== null) {
                        description = told;
                        break;
                    }
                } else if (pluginName && commandName) {
                    description = `${pluginName}: ${commandName}`;
                } else if (pluginName) {
                    description = pluginName;
                } else {
                    description = tt('(not configured)');
                }
                // 357: append args object (params[3]) inline so callers see
                // "FollowerControl: setFollowerControl  (memberIndex=1, action=Move Down)"
                if (code === 357 && params[3] && typeof params[3] === 'object') {
                    const argEntries = Object.entries(params[3])
                        .filter(([k, v]) => v !== undefined && v !== null && v !== '')
                        .map(([k, v]) => {
                            // An object or a list of them (a media surface's corners) as its JSON.
                            let sv = String(v);
                            if (v && typeof v === 'object') { try { sv = JSON.stringify(v); } catch (_) { /* kept as text */ } }
                            return `${k}=${sv.length > 30 ? sv.substring(0, 27) + '...' : sv}`;
                        });
                    if (argEntries.length > 0) {
                        description += `  (${argEntries.join(', ')})`;
                    }
                }
                break;
            }
            case 655: {
                // Script continuation line
                const scriptLine = params[0] || '';
                description = scriptLine.substring(0, 200);
                if (scriptLine.length > 200) {
                    description += '...';
                }
                break;
            }
            case 103: {
                // Input Number
                const varId = params[0] || 1;
                const maxDigits = params[1] || 1;
                description = `${tt('Variable')} ${this._fmtVar(varId)}, ${maxDigits} ${tt('digits')}`;
                break;
            }
            case 104: {
                // Select Item
                const varId = params[0] || 1;
                const itemTypes = { 1: 'Regular Item', 2: 'Key Item', 3: 'Hidden Item A', 4: 'Hidden Item B' };
                description = `${tt('Variable')} ${this._fmtVar(varId)}, ${tt(itemTypes[params[1]] || 'Key Item')}`;
                break;
            }
            case 105: {
                // Show Scrolling Text
                const speed = params[0] || 2;
                const noFastFwd = params[1] ? ` (${tt('No Fast Forward')})` : '';
                description = `${tt('Speed:')} ${speed}${noFastFwd}`;
                break;
            }
            case 117: {
                // Common Event
                const ceId = params[0] || 1;
                let ceName = `${tt('Common Event')} ${ceId.toString().padStart(4, '0')}`;
                if (this.eventEditor.databaseManager && this.eventEditor.databaseManager.data && this.eventEditor.databaseManager.data.commonEvents) {
                    const ce = this.eventEditor.databaseManager.data.commonEvents[ceId];
                    if (ce && ce.name) ceName = ce.name;
                }
                description = `#${ceId.toString().padStart(4, '0')}: ${ceName}`;
                break;
            }
            case 118:
                description = params[0] || '';
                break;
            case 119:
                description = params[0] || '';
                break;
            case 132:
            case 133: {
                const audio = params[0] || {};
                description = audio.name || tt('(None)');
                // Change Battle BGM naming a library sequence reads as that sequence.
                const sequence = typeof audio.sequence === 'string' ? /^library:(\d+)$/.exec(audio.sequence) : null;
                if (sequence) {
                    const entry = this.eventEditor?.databaseManager?.getMusicSequence?.(Number(sequence[1]));
                    description = `${tt('Music sequence')}: ${entry ? entry.name : tt('(missing)')}`;
                }
                break;
            }
            case 134: description = params[0] === 0 ? tt('Disable') : tt('Enable'); break;
            case 135: description = params[0] === 0 ? tt('Disable') : tt('Enable'); break;
            case 136: description = params[0] === 0 ? tt('Disable') : tt('Enable'); break;
            case 137: description = params[0] === 0 ? tt('Disable') : tt('Enable'); break;
            case 138: {
                const tone = params[0] || [0,0,0,0];
                description = `(${tone[0]}, ${tone[1]}, ${tone[2]})`;
                break;
            }
            case 139: {
                const audio = params[0] || {};
                description = audio.name || tt('(None)');
                break;
            }
            case 140: {
                const vehicles = ['Boat', 'Ship', 'Airship'];
                const audio = params[1] || {};
                description = `${tt(vehicles[params[0]] || 'Unknown')}: ${audio.name || tt('(None)')}`;
                break;
            }
            case 202: {
                const vehicle = typeof SetVehicleLocationEditor !== 'undefined'
                    ? SetVehicleLocationEditor.vehicleName(params[0], this.eventEditor?.databaseManager, tt) : tt(['Boat', 'Ship', 'Airship'][params[0]] || 'Unknown');
                // By variables, the three are variables' numbers, not a place.
                description = params[1] ? `${vehicle} → (${this._fmtVarBracket(params[2])}, ${this._fmtVarBracket(params[3])}, ${this._fmtVarBracket(params[4])})`
                    : `${vehicle} → (${params[2]}, ${params[3]}, ${params[4]})`;
                break;
            }
            case 216: description = params[0] === 0 ? tt('Show') : tt('Hide'); break;
            case 223: {
                const tone = params[0] || [0,0,0,0];
                const dur = params[1] ?? 60;
                description = `(${tone[0]}, ${tone[1]}, ${tone[2]}, ${tone[3]}) ${dur} ${tt('frames')}`;
                break;
            }
            case 224: {
                const color = params[0] || [255,255,255,190];
                const dur = params[1] || 8;
                description = `(${color[0]}, ${color[1]}, ${color[2]}, ${color[3]}) ${dur} ${tt('frames')}`;
                break;
            }
            case 225: {
                description = `${tt('Power:')} ${params[0] || 5}, ${tt('Speed:')} ${params[1] || 5}, ${params[2] ?? 60} ${tt('frames')}`;
                break;
            }
            case 232: {
                // A position by variables names its variables: their ids read as pixels.
                const place = params[3] === 1
                    ? `(${this._fmtVarBracket(params[4])}, ${this._fmtVarBracket(params[5])})`
                    : `(${params[4] || 0}, ${params[5] || 0})`;
                description = `#${params[0] || 1} ${place} ${params[10] ?? 60} ${tt('frames')}`;
                break;
            }
            case 233: {
                description = `#${params[0] || 1} ${tt('Speed:')} ${params[1] || 0}`;
                break;
            }
            case 234: {
                const tone = params[1] || [0,0,0,0];
                description = `#${params[0] || 1} (${tone[0]}, ${tone[1]}, ${tone[2]}, ${tone[3]}) ${params[2] ?? 60} ${tt('frames')}`;
                break;
            }
            case 236: {
                const types = { none: 'None', rain: 'Rain', storm: 'Storm', snow: 'Snow' };
                description = `${types[params[0]] ? tt(types[params[0]]) : params[0]}, ${tt('Power:')} ${params[1] ?? 5}, ${params[2] ?? 60} ${tt('frames')}`;
                break;
            }
            case 261:
                description = params[0] || '';
                break;
            case 281: description = params[0] === 0 ? tt('Enable') : tt('Disable'); break;
            case 282: {
                const tsId = params[0] || 1;
                let tsName = `${tt('Tileset')} ${tsId}`;
                if (this.eventEditor.databaseManager && this.eventEditor.databaseManager.data && this.eventEditor.databaseManager.data.tilesets) {
                    const ts = this.eventEditor.databaseManager.data.tilesets[tsId];
                    if (ts && ts.name) tsName = ts.name;
                }
                description = tsName;
                break;
            }
            case 283:
                description = `${params[0] || ''}, ${params[1] || ''}`;
                break;
            case 284:
                description = params[0] || tt('(None)');
                break;
            case 285: {
                const infoTypes = ['Terrain Tag', 'Event ID', 'Tile ID (Layer 1)', 'Tile ID (Layer 2)', 'Tile ID (Layer 3)', 'Tile ID (Layer 4)', 'Region ID'];
                description = `${this._fmtVar(params[0] || 1)} = ${tt(infoTypes[params[1]] || 'Unknown')}`;
                // Where it looks: a tile, the tile two variables hold, or the tile a character stands on.
                const designation = params[2] || 0;
                if (designation === 2) {
                    const characterId = Number(params[3]) || 0;
                    description += `, ${characterId < 0 ? tt('Player') : characterId === 0 ? tt('This Event') : this._fmtEvent(characterId)}`;
                } else if (designation === 1) {
                    description += `, ${this._fmtVarBracket(params[3] || 1)}, ${this._fmtVarBracket(params[4] || 1)}`;
                } else {
                    description += ` (${params[3] || 0}, ${params[4] || 0})`;
                }
                break;
            }
            case 301: {
                const desig = params[0] || 0;
                if (desig === 2) {
                    description = tt('Random Encounter');
                } else {
                    const troopId = params[1] || 1;
                    let troopName = `${tt('Troop')} ${troopId}`;
                    if (desig === 0 && this.eventEditor.databaseManager && this.eventEditor.databaseManager.data && this.eventEditor.databaseManager.data.troops) {
                        const t = this.eventEditor.databaseManager.data.troops[troopId];
                        if (t && t.name) troopName = t.name;
                    }
                    description = desig === 1 ? `${tt('Variable')} ${this._fmtVar(troopId)}` : troopName;
                }
                if (params[2]) description += ` (${tt('Can Escape')})`;
                if (params[3]) description += ` (${tt('Can Lose')})`;
                break;
            }
            case 302: {
                const types = ['Item', 'Weapon', 'Armor'];
                const itemType = tt(types[params[0]] || 'Item');
                const itemId = params[1] || 1;
                description = `${itemType} #${itemId.toString().padStart(4, '0')}`;
                if (params[4]) description += ` (${tt('Purchase Only')})`;
                break;
            }
            case 303: {
                const actorId = params[0] || 1;
                let actorName = `${tt('Actor')} ${actorId}`;
                if (this.eventEditor.databaseManager && this.eventEditor.databaseManager.data && this.eventEditor.databaseManager.data.actors) {
                    const a = this.eventEditor.databaseManager.data.actors[actorId];
                    if (a && a.name) actorName = a.name;
                }
                description = `${actorName}, ${tt('Max')} ${params[1] || 8} ${tt('chars')}`;
                break;
            }
            case 311: case 312: case 326: {
                // Change HP/MP/TP
                const op = params[2] === 0 ? '+' : '-';
                const opType = params[3] || 0;
                const val = params[4] || 0;
                const maxSlot = command.code === 311 ? 6 : 5;
                const valStr = opType === 1
                    ? this._fmtVarBracket(val)
                    : opType === 2
                        ? `${val}–${params[maxSlot] || 0}`
                        : val;
                description = `${this._fmtActorTarget(params[0], params[1])}, ${op}${valStr}`;
                if (command.code === 311 && params[5]) description += ` (${tt('Allow Death')})`;
                break;
            }
            case 313: {
                const op = params[2] === 0 ? tt('Add') : tt('Remove');
                const stId = params[3] || 1;
                let stName = `${tt('State')} ${stId}`;
                if (this.eventEditor.databaseManager && this.eventEditor.databaseManager.data && this.eventEditor.databaseManager.data.states) {
                    const s = this.eventEditor.databaseManager.data.states[stId];
                    if (s && s.name) stName = s.name;
                }
                description = `${this._fmtActorTarget(params[0], params[1])}, ${op} ${stName}`;
                break;
            }
            case 314:
                description = this._fmtActorTarget(params[0], params[1]);
                break;
            case 315: case 316: {
                const op = params[2] === 0 ? '+' : '-';
                const opType = params[3] || 0;
                const val = params[4] || 0;
                const valStr = opType === 1
                    ? this._fmtVarBracket(val)
                    : opType === 2
                        ? `${val}–${params[6] || 0}`
                        : val;
                description = `${this._fmtActorTarget(params[0], params[1])}, ${op}${valStr}`;
                if (params[5]) description += ` (${tt('Show')})`;
                break;
            }
            case 317: {
                const paramNames = [...globalThis.rrParamNames(tt), tt('Max TP')];
                const pName = paramNames[params[2]] || tt('Unknown');
                const op = params[3] === 0 ? '+' : '-';
                const val = params[4] === 1
                    ? `{${params[5] || 0}}`
                    : params[4] === 2
                        ? `${params[5] || 0}–${params[6] || 0}`
                        : (params[5] || 0);
                description = `${this._fmtActorTarget(params[0], params[1])}, ${pName} ${op}${val}`;
                break;
            }
            case 318: {
                const op = params[2] === 0 ? tt('Learn') : tt('Forget');
                const skId = params[3] || 1;
                let skName = `${tt('Skill')} ${skId}`;
                if (this.eventEditor.databaseManager && this.eventEditor.databaseManager.data && this.eventEditor.databaseManager.data.skills) {
                    const s = this.eventEditor.databaseManager.data.skills[skId];
                    if (s && s.name) skName = s.name;
                }
                description = `${this._fmtActorTarget(params[0], params[1])}, ${op} ${skName}`;
                break;
            }
            case 319: {
                // [actor, equipment type id (1 = Weapon), item id]: weapons for type 1 (and for a dual
                // wielder's type 2, as the game reads it), armors otherwise.
                const databaseManager = this.eventEditor?.databaseManager;
                const editorClass = typeof ChangeEquipmentEditor !== 'undefined' ? ChangeEquipmentEditor : null;
                const offHand = !!editorClass && params[1] === 2 && editorClass.dualWields(databaseManager, params[0] || 1);
                const type = editorClass ? editorClass.equipTypes(databaseManager, params[1], offHand ? (params[0] || 1) : 0).find(entry => entry.value === params[1]) : null;
                const items = params[1] === 1 || offHand ? databaseManager?.data?.weapons : databaseManager?.data?.armors;
                const item = params[2] ? items?.[params[2]] : null;
                description = `${this._fmtActorTarget(0, params[0] || 1)}, ${type ? type.label : `#${params[1] || 0}`} = ${params[2] ? (item?.name || `#${params[2]}`) : tt('None')}`;
                break;
            }
            case 320: case 324:
                description = `${this._fmtActorTarget(0, params[0] || 1)}, ${params[1] || ''}`;
                break;
            case 321: {
                let clsName = `${tt('Class')} ${params[1] || 1}`;
                if (this.eventEditor.databaseManager && this.eventEditor.databaseManager.data && this.eventEditor.databaseManager.data.classes) {
                    const c = this.eventEditor.databaseManager.data.classes[params[1]];
                    if (c && c.name) clsName = c.name;
                }
                description = `${this._fmtActorTarget(0, params[0] || 1)}, ${clsName}`;
                break;
            }
            case 322:
                description = `${this._fmtActorTarget(0, params[0] || 1)}, ${tt('Character:')} ${params[1] || tt('(None)')}`;
                break;
            case 323: {
                const vehicles = ['Boat', 'Ship', 'Airship'];
                description = `${tt(vehicles[params[0]] || 'Unknown')}: ${params[1] || tt('(None)')}`;
                break;
            }
            case 325:
                description = `${this._fmtActorTarget(0, params[0] || 1)}, ${(params[1] || '').substring(0, 40)}`;
                break;
            case 331: case 332: case 342: {
                const idx = params[0] || 0;
                const op = params[1] === 0 ? '+' : '-';
                const maxSlot = command.code === 331 ? 5 : 4;
                const val = params[2] === 1
                    ? this._fmtVarBracket(params[3] || 0)
                    : params[2] === 2
                        ? `${params[3] || 0}–${params[maxSlot] || 0}`
                        : (params[3] || 0);
                description = `${idx === -1 ? tt('Entire Troop') : `#${idx + 1}`} ${op}${val}`;
                break;
            }
            case 333: {
                const idx = params[0] || 0;
                const op = params[1] === 0 ? tt('Add') : tt('Remove');
                const stId = params[2] || 1;
                description = `${idx === -1 ? tt('Entire Troop') : `#${idx + 1}`} ${op} ${tt('State')} ${stId}`;
                break;
            }
            case 334: case 335: {
                const idx = params[0];
                description = idx === -1 ? tt('Entire Troop') : `#${(idx || 0) + 1}`;
                break;
            }
            case 336: {
                const idx = params[0] || 0;
                const newId = params[1] || 1;
                let eName = `${tt('Enemy')} ${newId}`;
                if (this.eventEditor.databaseManager && this.eventEditor.databaseManager.data && this.eventEditor.databaseManager.data.enemies) {
                    const e = this.eventEditor.databaseManager.data.enemies[newId];
                    if (e && e.name) eName = e.name;
                }
                description = `#${idx + 1} → ${eName}`;
                break;
            }
            case 337: {
                const idx = params[0];
                const animId = params[1] || 1;
                description = `${idx === -1 || params[2] ? tt('All') : '#' + (idx + 1)} ${tt('Anim')} ${this._fmtAnim(animId)}`;
                break;
            }
            case 339: {
                const bType = params[0] === 0 ? tt('Enemy') : tt('Actor');
                const bId = params[1] || 0;
                const skId = params[2] || 1;
                let skName = `${tt('Skill')} #${skId}`;
                try {
                    const sk = this.eventEditor.databaseManager.data.skills[skId];
                    if (sk && sk.name) skName = sk.name;
                } catch (e) { /* */ }
                description = `${bType} #${bId + (params[0] === 0 ? 1 : 0)} ${tt('uses')} ${skName}`;
                break;
            }
            case 405:
                description = params[0] || '';
                break;
            case 102: {
                // Show Choices
                const choices = params[0] || [];
                if (choices.length > 0) {
                    description = choices.join(', ');
                    if (description.length > 150) description = description.substring(0, 147) + '...';
                }
                break;
            }
            case 124: {
                // Control Timer
                const timerOp = params[0] || 0;
                if (timerOp === 0) {
                    const seconds = params[1] || 0;
                    const min = Math.floor(seconds / 60);
                    const sec = seconds % 60;
                    description = `${tt('Start')} ${min}:${sec.toString().padStart(2, '0')}`;
                } else {
                    description = tt('Stop');
                }
                break;
            }
            case 211:
                // Change Transparency
                description = params[0] === 0 ? tt('ON') : tt('OFF');
                break;
            case 212: {
                // Show Animation
                const charId = params[0] !== undefined ? params[0] : -1;
                const animId = params[1] || 1;
                const wait = params[2];
                let charName = tt('Player');
                if (charId === 0) charName = tt('This Event');
                else if (charId > 0) charName = this._fmtEvent(charId);
                description = `${charName}, ${tt('Anim')} ${this._fmtAnim(animId)}`;
                const layer = typeof ShowAnimationEditor !== 'undefined' ? ShowAnimationEditor.layerName(params[3], tt) : '';
                if (layer) description += `, ${layer}`;
                if (wait) description += ` (${tt('Wait')})`;
                break;
            }
            case 231: {
                // Show Picture
                const picNum = params[0] || 1;
                const picName = params[1] || '';
                description = `#${picNum}: ${picName || tt('(None)')}`;
                break;
            }
            case 235:
                // Erase Picture
                description = `#${params[0] || 1}`;
                break;
            case 605: {
                const types = ['Item', 'Weapon', 'Armor'];
                description = `${tt(types[params[0]] || 'Item')} #${(params[1] || 1).toString().padStart(4, '0')}`;
                break;
            }
            default:
                if (params.length > 0 && code !== 0) {
                    description = JSON.stringify(params).substring(0, 60);
                }
        }

        return {
            name: info.name,
            color: info.color,
            description: description,
            faceIcon: faceIcon
        };
    }

    // ------------------------------------------------------------------
    //  Name-lookup helpers for display text
    // ------------------------------------------------------------------

    _lookupSwitchName(id) {
        try {
            const sys = this.eventEditor.databaseManager.getSystem();
            if (sys && sys.switches && sys.switches[id]) {
                const n = sys.switches[id].trim();
                if (n) return n;
            }
        } catch (e) { /* */ }
        return '';
    }

    _lookupVariableName(id) {
        try {
            const sys = this.eventEditor.databaseManager.getSystem();
            if (sys && sys.variables && sys.variables[id]) {
                const n = sys.variables[id].trim();
                if (n) return n;
            }
        } catch (e) { /* */ }
        return '';
    }

    _lookupEventName(id) {
        try {
            const events = this.eventEditor.projectController.eventManager.currentMap.events;
            if (events && Array.isArray(events)) {
                const ev = events.find(e => e && e.id === id);
                if (ev && ev.name) return ev.name;
            }
        } catch (e) { /* */ }
        return '';
    }

    _lookupAnimationName(id) {
        try {
            const anims = this.eventEditor.databaseManager.data.animations;
            if (anims && anims[id] && anims[id].name) {
                return anims[id].name.trim();
            }
        } catch (e) { /* */ }
        return '';
    }

    /** Format a switch reference: #0001 SwitchName */
    _fmtSwitch(id) {
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const num = `#${id.toString().padStart(4, '0')}`;
        const name = this._lookupSwitchName(id);
        return `${num} ${name || `${tt('Switch')} ${id.toString().padStart(4, '0')}`}`;
    }

    /** Format a variable reference: #0001 VarName */
    _fmtVar(id) {
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const num = `#${id.toString().padStart(4, '0')}`;
        const name = this._lookupVariableName(id);
        return `${num} ${name || `${tt('Variable')} ${id.toString().padStart(4, '0')}`}`;
    }

    /** Format a Game Data operand: type+param1+param2 → readable string */
    _fmtGameDataOperand(type, param1, param2) {
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        type = type || 0;
        param1 = param1 || 0;
        param2 = param2 || 0;
        const data = this.eventEditor.databaseManager && this.eventEditor.databaseManager.data;
        switch (type) {
            case 0: { // Item count
                let name = `${tt('Item')} ${param1}`;
                if (data && data.items && data.items[param1] && data.items[param1].name) name = data.items[param1].name;
                return `${tt('Item Count:')} ${name}`;
            }
            case 1: { // Weapon count
                let name = `${tt('Weapon')} ${param1}`;
                if (data && data.weapons && data.weapons[param1] && data.weapons[param1].name) name = data.weapons[param1].name;
                return `${tt('Weapon Count:')} ${name}`;
            }
            case 2: { // Armor count
                let name = `${tt('Armor')} ${param1}`;
                if (data && data.armors && data.armors[param1] && data.armors[param1].name) name = data.armors[param1].name;
                return `${tt('Armor Count:')} ${name}`;
            }
            case 3: { // Actor param
                let name = `${tt('Actor')} ${param1}`;
                if (data && data.actors && data.actors[param1] && data.actors[param1].name) name = data.actors[param1].name;
                const paramNames = [...['Level', 'EXP', 'HP', 'MP'].map(tt), ...globalThis.rrParamNames(tt), tt('TP')];
                return `${name}.${paramNames[param2] || tt('Param')}`;
            }
            case 4: { // Enemy param (param1 = troop member index)
                const paramNames = [...['HP', 'MP'].map(tt), ...globalThis.rrParamNames(tt), tt('TP')];
                return `${tt('Troop')} #${param1 + 1}.${paramNames[param2] || tt('Param')}`;
            }
            case 5: { // Character (param1 = char id, param2 = prop)
                let charName = '';
                if (param1 === -1) charName = tt('Player');
                else if (param1 === 0) charName = tt('This Event');
                else charName = this._fmtEvent(param1);
                const propNames = ['Map X', 'Map Y', 'Direction', 'Screen X', 'Screen Y'];
                return `${charName}.${tt(propNames[param2] || 'prop')}`;
            }
            case 6: // Party member (param1 = member index)
                return `${tt('Party Member')} #${param1 + 1} ${tt('Actor ID')}`;
            case 7: { // Other
                const otherNames = ['Map ID', 'Party Size', 'Gold', 'Steps', 'Play Time', 'Timer', 'Save Count', 'Battle Count', 'Win Count', 'Escape Count'];
                return tt(otherNames[param1] || 'Other');
            }
            case 8: { // Last action
                const lastNames = ['Last Used Skill ID', 'Last Used Item ID', 'Last Actor ID to Act',
                    'Last Enemy Index to Act', 'Last Target Actor ID', 'Last Target Enemy Index'];
                return tt(lastNames[param1] || 'Game Data');
            }
            default:
                return tt('Game Data');
        }
    }

    /** Format a compact variable operand: V[0001 VarName] */
    /** Who an Actor command is for: the whole party, one actor by name, or the actor a variable names. */
    _fmtActorTarget(designation, id) {
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        if (designation === 1) return this._fmtVarBracket(id || 0);
        if (!id) return tt('Entire Party');
        const actor = this.eventEditor?.databaseManager?.data?.actors?.[id];
        return actor?.name || `${tt('Actor')} ${id}`;
    }

    _fmtVarBracket(id) {
        const num = id.toString().padStart(4, '0');
        const name = this._lookupVariableName(id);
        return name ? `V[${num} ${name}]` : `V[${num}]`;
    }

    /** Format an event reference: Event 001: Name  (or just Event 001) */
    _fmtEvent(id) {
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const num = `${tt('Event')} ${id.toString().padStart(3, '0')}`;
        const name = this._lookupEventName(id);
        return name ? `${num}: ${name}` : num;
    }

    /** Format a named database entry while retaining a visible missing ID. */
    _fmtDatabaseEntry(getterName, id, typeName) {
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        try {
            const manager = this.eventEditor && this.eventEditor.databaseManager;
            const getter = manager && manager[getterName];
            const entry = typeof getter === 'function' ? getter.call(manager, id) : null;
            if (entry && entry.name) return `#${id} ${entry.name}`;
        } catch (e) { /* */ }
        return `${typeName} #${id} (${tt('Missing')})`;
    }

    /** Format an animation reference: #1 AnimName */
    _fmtAnim(id) {
        const num = `#${id}`;
        const name = this._lookupAnimationName(id);
        return name ? `${num} ${name}` : num;
    }

    /**
     * Selection management
     */
    selectSingle(index) {
        this.selectedIndices = [index];
    }

    toggleSelection(index) {
        const idx = this.selectedIndices.indexOf(index);
        if (idx > -1) {
            this.selectedIndices.splice(idx, 1);
        } else {
            this.selectedIndices.push(index);
        }
    }

    selectRange(start, end) {
        const min = Math.min(start, end);
        const max = Math.max(start, end);
        this.selectedIndices = [];
        for (let i = min; i <= max; i++) {
            this.selectedIndices.push(i);
        }
    }

    selectAll(page) {
        this.selectedIndices = [];
        for (let i = 0; i < page.list.length; i++) {
            if (page.list[i]?.code !== 0) this.selectedIndices.push(i);
        }
    }

    /**
     * Show context menu
     */
    showContextMenu(x, y, page, pageIndex) {
        // Remove existing menu
        const existing = document.querySelector('.command-context-menu');
        if (existing) existing.remove();

        const menu = document.createElement('div');
        menu.className = 'command-context-menu';
        menu.style.cssText = `
            position: fixed;
            left: ${x}px;
            top: ${y}px;
            background-color: var(--color-bg-list-item);
            border: 1px solid var(--color-border);
            border-radius: 4px;
            padding: 4px;
            z-index: 10004;
            min-width: 180px;
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.5);
        `;

        const menuItems = [
            { label: 'New', action: () => this.newCommand(page, pageIndex) },
            { label: 'Edit', action: () => this.editCommand(this.selectedIndices[0], page, pageIndex), disabled: this.selectedIndices.length !== 1 },
            { label: '—', divider: true },
            { label: 'Cut', action: () => this.cutCommands(page, pageIndex) },
            { label: 'Copy', action: () => this.copyCommands(page, pageIndex) },
            { label: 'Paste', action: () => this.pasteCommands(page, pageIndex), disabled: false },
            { label: 'Delete', action: () => this.deleteCommands(page, pageIndex) },
            { label: '—', divider: true },
            { label: 'Select All', action: () => { this.selectAll(page); this.refreshCommandList(page, pageIndex); } },
            { label: '—', divider: true },
            { label: 'Copy As Text', action: () => this.copyAsText(page) },
            { label: 'Copy As HTML', action: () => this.copyAsHTML(page) }
        ];
        // The switches and variables the command names: each opens the Database's Switches & Variables page on it
        // (its name, and every other place it is used).
        const goTo = this.selectedIndices.length === 1 ? EventCommandList.switchVariableLinks(page?.list?.[this.selectedIndices[0]]) : [];
        if (goTo.length) {
            menuItems.push({ label: '—', divider: true });
            for (const link of goTo) menuItems.push({ label: link.label, raw: true, action: () => window.reactor?.openDatabase?.('switchVariableNames', { select: link.id, nameKind: link.kind }) });
        }

        menuItems.forEach(item => {
            if (item.divider) {
                const divider = document.createElement('div');
                divider.style.cssText = 'height: 1px; background-color: var(--color-border); margin: 4px 0;';
                menu.appendChild(divider);
            } else {
                const menuItem = document.createElement('div');
                menuItem.textContent = item.raw || !window.I18n ? item.label : window.I18n.tText(item.label);
                menuItem.style.cssText = `
                    padding: 6px 12px;
                    cursor: ${item.disabled ? 'not-allowed' : 'pointer'};
                    color: ${item.disabled ? 'var(--color-text-dim)' : 'var(--color-text)'};
                    font-size: 12px;
                    border-radius: 2px;
                    transition: background-color 0.15s;
                `;

                if (!item.disabled) {
                    menuItem.addEventListener('mouseenter', () => {
                        menuItem.style.backgroundColor = 'var(--color-bg-hover)';
                    });

                    menuItem.addEventListener('mouseleave', () => {
                        menuItem.style.backgroundColor = 'transparent';
                    });

                    menuItem.addEventListener('click', () => {
                        item.action();
                        menu.remove();
                    });
                }

                menu.appendChild(menuItem);
            }
        });

        document.body.appendChild(menu);
        EventCommandList.keepMenuOnScreen(menu, x, y);

        // Close menu on click outside
        const closeMenu = (e) => {
            if (!menu.contains(e.target)) {
                menu.remove();
                document.removeEventListener('click', closeMenu);
            }
        };
        setTimeout(() => document.addEventListener('click', closeMenu), 100);
    }

    /**
     * "Go to Switch 0001: Door Open" for each switch and variable one command names (RRSwitchVariableUses.commandRefs),
     * the first six; a Control Switches range names its first and last.
     */
    static switchVariableLinks(command) {
        const uses = typeof window !== 'undefined' ? window.RRSwitchVariableUses : null;
        if (!command || !uses) return [];
        const p = command.parameters || [];
        let refs = uses.commandRefs(command.code, p);
        if ((command.code === 121 || command.code === 122) && p[0] !== p[1]) {
            const kind = command.code === 121 ? 'switch' : 'variable';
            refs = [[kind, Math.min(p[0], p[1])], [kind, Math.max(p[0], p[1])]];
            if (command.code === 122 && p[3] === 1) refs.push(['variable', p[4]]);
            refs = refs.filter(([, id]) => Number.isInteger(id) && id > 0);
        }
        const system = window.reactor?.databaseManager?.getSystem?.() || {};
        const tt = text => (window.I18n ? window.I18n.tText(text) : text);
        const seen = new Set(), out = [];
        for (const [kind, id] of refs) {
            if (seen.has(`${kind}${id}`) || out.length >= 6) continue;
            seen.add(`${kind}${id}`);
            const name = (kind === 'switch' ? system.switches : system.variables)?.[id] || '';
            out.push({ kind, id, label: `${tt(kind === 'switch' ? 'Go to Switch' : 'Go to Variable')} ${String(id).padStart(4, '0')}${name ? `: ${name}` : ''}` });
        }
        return out;
    }

    /** At the pointer, kept inside the window: a row near the bottom still reaches Paste and Delete. */
    static keepMenuOnScreen(menu, x, y) {
        const w = menu.offsetWidth, h = menu.offsetHeight;
        const view = menu.ownerDocument?.defaultView || window;
        menu.style.left = `${Math.max(4, Math.min(x, view.innerWidth - w - 4))}px`;
        menu.style.top = `${Math.max(4, Math.min(y, view.innerHeight - h - 4))}px`;
    }

    /**
     * Shift a freshly built (or pasted) command block so its first command
     * sits at baseIndent, preserving the block's internal structure. MZ's
     * interpreter routes branches by indent: a command inserted at indent 0
     * inside an indent-1 branch body terminates skipBranch early and runs
     * the rest of the branch even when the branch is inactive.
     */
    _rebaseInsertIndent(commands, baseIndent) {
        return EventCommandList.rebaseInsertIndent(commands, baseIndent);
    }

    static rebaseInsertIndent(commands, baseIndent) {
        if (!commands || commands.length === 0) return commands;
        const delta = baseIndent - (commands[0].indent || 0);
        if (delta !== 0) {
            for (const cmd of commands) {
                cmd.indent = Math.max(0, (cmd.indent || 0) + delta);
            }
        }
        return commands;
    }

    static commandBlock(value) {
        if (!value) return [];
        return Array.isArray(value) ? value : [value];
    }

    /** Locate a parent and its immediately trailing continuation rows. */
    static contiguousBlockRange(list, index, parentCode, continuationCode) {
        if (!Array.isArray(list) || !list[index]) return null;
        let start = index;
        if (list[start].code === continuationCode) {
            while (start > 0 && list[start - 1]?.code === continuationCode) start--;
            if (start === 0 || list[start - 1]?.code !== parentCode) return null;
            start--;
        } else if (list[start].code !== parentCode) {
            return null;
        }
        let end = start;
        while (end + 1 < list.length && list[end + 1]?.code === continuationCode) end++;
        return { start, end };
    }

    /** Replace a contiguous parent/continuation block in one splice. */
    static replaceContiguousBlock(list, index, replacement, parentCode, continuationCode) {
        const range = this.contiguousBlockRange(list, index, parentCode, continuationCode);
        if (!range) return null;
        const commands = this.commandBlock(replacement);
        this.rebaseInsertIndent(commands, list[range.start].indent || 0);
        list.splice(range.start, range.end - range.start + 1, ...commands);
        return { start: range.start, commands };
    }

    static insertionIndent(list, insertIndex) {
        const previous = list?.[insertIndex - 1];
        const next = list?.[insertIndex];
        if (previous && previous.code !== 0) {
            // (Battle Processing opens a body only when it has branch rows: with Can Escape and Can Lose off it has
            // none, and what was added after it, and all that followed, was stored one level too deep.)
            const opensBody = [102, 111, 112, 301, 402, 403, 411, 601, 602, 603].includes(previous.code)
                && (previous.code !== 301 || [601, 602, 603].includes(next?.code));
            return Math.max(0, (previous.indent || 0) + (opensBody ? 1 : 0));
        }
        if (next && next.code !== 0) {
            const followsBody = [404, 412, 413, 604].includes(next.code);
            return Math.max(0, (next.indent || 0) + (followsBody ? 1 : 0));
        }
        return 0;
    }

    /**
     * One readable line for a Reactor command that has its own dialog but no summary of its own: the 3D model
     * commands, Scoped Wait, Call User Interface and the media surface commands. Null for any other command.
     * `context`: `{ tt(text), key(i18nKey), switchName(id), variableName(id), events, interfaces }`.
     */
    static reactorSummary(name, args, context = {}) {
        const a = args && typeof args === 'object' ? args : {};
        const tt = context.tt || (text => text);
        const key = context.key || (text => text);
        const has = value => value !== undefined && value !== null && value !== '';
        const on = value => String(value) === 'true';
        const num = value => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
        const plain = text => String(text).replace(/\s*\(.*\)\s*$/, '').replace(/[:：]\s*$/, '');
        const who = value => {
            const id = String(has(value) ? value : '0');
            if (id === '0') return tt('This Event');
            if (id === '-1') return tt('Player');
            if (id === 'all') return tt('Everything');
            const event = (context.events || []).find(entry => entry && String(entry.id) === id);
            if (event) return 'EV' + String(event.id).padStart(3, '0') + (event.name ? ': ' + event.name : '');
            return `${tt('Target')} ${id}`;
        };
        const waits = value => (on(value) ? ` (${tt('Wait')})` : '');
        const over = value => (num(value) > 0 ? ` · ${num(value)} ${tt('frames')}` : '');
        switch (name) {
            case 'PlayModelAnimation':
                return `${who(a.target)} → ${has(a.animation) ? a.animation : tt('Stop')}${has(a.animation) ? waits(a.wait) : ''}`;
            case 'SetModelAnimationSpeed':
                return `${who(a.target)} → ${num(has(a.speed) ? a.speed : 100)}%`;
            case 'PlayModelEffect':
                return `${who(a.target)} → ${has(a.effect) ? a.effect : '?'}`;
            case 'SpeakModel3D': {
                if (a.operation === 'stop') return `${who(a.target)} → ${tt('Stop')}`;
                const clip = String(a.audio || '').split('/').pop();
                const line = has(a.subtitle) ? '"' + String(a.subtitle).trim().replace(/\s*\n\s*/g, ' / ') + '"' : '';
                return `${who(a.target)} → ${[clip, line].filter(Boolean).join(' ') || '?'}${waits(a.wait)}`;
            }
            case 'ChangeCamera3D': {
                const modes = ['fixed', 'topDown', 'isometric', 'thirdPerson', 'firstPerson'];
                const mode = modes.find(entry => entry.toLowerCase() === String(a.mode || '').toLowerCase().replace(/[\s_-]/g, '')) || 'fixed';
                const parts = [key('cam3d.mode.' + mode)];
                for (const [field, unit] of [['pitch', '°'], ['yaw', '°'], ['distance', ''], ['fov', '°']]) {
                    if (has(a[field])) parts.push(`${plain(key('cam3d.' + field))} ${num(a[field])}${unit}`);
                }
                const focus = String(a.focus || 'auto');
                if (focus === 'event') parts.push(who(a.eventId));
                else if (focus !== 'auto') parts.push(key('cam3d.focus.' + focus));
                // How it gets there, when it is not the plain ease (a command saved before 2026-12-13 has none).
                if (a.move === 'cut') return parts.join(', ') + ', ' + tt('Cut') + waits(a.wait);
                if (a.move === 'sweep') parts.push(tt('Sweep'));
                if (a.move === 'orbit') parts.push(`${tt('Circle around')} ${Number(a.spin) < 0 ? tt('To the left') : tt('To the right')}`);
                return parts.join(', ') + over(a.duration) + waits(a.wait);
            }
            case 'TransformModel3D': {
                const parts = [];
                const signed = value => (num(value) >= 0 ? '+' : '') + num(value);
                if (num(a.offsetX) || num(a.offsetY) || num(a.offsetZ)) parts.push(`(${signed(a.offsetX)}, ${signed(a.offsetY)}, ${signed(a.offsetZ)})`);
                if (num(a.yaw) || num(a.pitch) || num(a.roll)) parts.push(`${tt('Rotate')} ${num(a.yaw)}°, ${num(a.pitch)}°, ${num(a.roll)}°`);
                const scale = ['scaleX', 'scaleY', 'scaleZ'].map(field => (has(a[field]) ? num(a[field]) : 1));
                if (scale.some(value => value !== 1)) {
                    parts.push(`${tt('Scale')} ×${scale.every(value => value === scale[0]) ? scale[0] : scale.join(', ')}`);
                }
                return `${who(a.target)} → ${parts.length ? parts.join(', ') : tt('Reset')}${over(a.duration)}${waits(a.wait)}`;
            }
            case 'ScopedWait':
            case 'WaitForModelAnimation': {
                const scope = who(has(a.target) ? a.target : 'all');
                const mode = String(a.mode || 'actions');
                if (mode === 'duration') return `${scope}: ${Math.max(1, Math.round(num(has(a.duration) ? a.duration : 60)))} ${tt('frames')}`;
                if (mode === 'switch') {
                    const id = Math.max(1, Math.round(num(a.switchId) || 1));
                    return `${scope}: ${tt('Switch')} ${context.switchName ? context.switchName(id) : id} = ${String(a.switchValue) === 'false' || String(a.switchValue) === 'off' ? 'OFF' : 'ON'}`;
                }
                if (mode === 'variable') {
                    const id = Math.max(1, Math.round(num(a.variableId) || 1));
                    return `${scope}: ${tt('Variable')} ${context.variableName ? context.variableName(id) : id} ${a.op || '>='} ${num(a.value)}`;
                }
                return `${scope}: ${tt('Last action')}`;
            }
            case 'CallUserInterface': {
                const id = Math.round(num(a.interfaceId));
                const entry = (Array.isArray(context.interfaces) ? context.interfaces : []).find(item => item && Number(item.id) === id);
                return String(id).padStart(4, '0') + (entry && entry.name ? ': ' + entry.name : '');
            }
            case 'ShowVideoSurface':
            case 'TransformVideoSurface':
            case 'StopVideoSurface': {
                const first = (...keys) => { for (const k of keys) if (has(a[k])) return a[k]; return ''; };
                const id = `#${Math.max(1, Math.round(num(first('id', 'surfaceId', 'videoId')) || 1))}`;
                if (name === 'StopVideoSurface') return id;
                const parts = [];
                const movie = String(first('movie', 'file', 'filename')).split('/').pop();
                if (movie) parts.push(movie);
                const target = String(first('target', 'bindTo'));
                if (target === 'event') parts.push(who(first('eventId', 'event')));
                else if (target === 'thisEvent') parts.push(tt('This Event'));
                else if (target === 'player') parts.push(tt('Player'));
                if (name === 'TransformVideoSurface') {
                    for (const field of ['x', 'y', 'z', 'width', 'height', 'opacity', 'volume', 'playbackRate', 'rotationX', 'rotationY', 'rotationZ', 'scaleX', 'scaleY', 'layer']) {
                        if (has(a[field]) && typeof a[field] !== 'object') parts.push(`${field} ${a[field]}`);
                    }
                }
                return id + (parts.length ? ': ' + parts.join(', ') : '') + (name === 'ShowVideoSurface' ? waits(a.wait) : '');
            }
            default:
                return null;
        }
    }

    /** Whether the row at `index` is the exit check of a made loop (the row under its Loop row): it belongs to the loop, and is not edited as a condition. */
    static isMadeLoopCheck(list, index) {
        const LoopClass = EventCommandList.loopEditorClass();
        if (!LoopClass || list?.[index]?.code !== 111 || list?.[index - 1]?.code !== 112) return false;
        try { return LoopClass.guardText(list[index], id => String(id), text => text) !== null; } catch (_error) { return false; }
    }

    /**
     * Put an edited Conditional Branch (`commands`, from its dialog) in place of the one at `index`: each body
     * goes back under its marker, and an Else that was unticked takes its commands with it. An Else added to a
     * branch whose first body ends in its empty row gets one too; the bodies already there are never given or
     * cost one. One function for the map event, common event and troop page editors.
     */
    static replaceConditionalBranch(list, index, commands) {
        const header = list[index];
        const { branches, endIndex } = EventCommandList.collectBranchStructure(list, index, [411], 412, true);
        const thenBody = branches[0].body;
        const elseBranch = branches.find(branch => branch.marker && branch.marker.code === 411);
        const elseBody = elseBranch ? elseBranch.body : null;
        const bodyIndent = (header.indent || 0) + 1;
        list.splice(index, endIndex - index + 1);
        EventCommandList.rebaseInsertIndent(commands, header.indent || 0);
        let insertPos = index;
        for (const cmd of commands) {
            list.splice(insertPos++, 0, cmd);
            const body = cmd.code === 111 ? thenBody : cmd.code === 411 ? elseBody : null;
            if (body) for (const nested of body) list.splice(insertPos++, 0, nested);
            const thenLast = thenBody[thenBody.length - 1];
            if (cmd.code === 411 && !elseBranch && thenLast && thenLast.code === 0 && (thenLast.indent || 0) === bodyIndent) {
                list.splice(insertPos++, 0, { code: 0, indent: bodyIndent, parameters: [] });
            }
        }
    }

    /**
     * Asked before an edit of the Conditional Branch at `index` is stored: Else unticked while it holds
     * commands takes them with it, so the author says whether they go, as Show Choices and Battle Processing
     * ask. Resolves true when the edit may be stored.
     */
    static confirmLostElse(list, index, commands) {
        const { branches } = EventCommandList.collectBranchStructure(list, index, [411], 412, true);
        const elseBranch = branches.find(branch => branch.marker && branch.marker.code === 411);
        const held = elseBranch ? elseBranch.body.filter(row => row.code !== 0).length : 0;
        const base = commands.length ? (commands[0].indent || 0) : 0;
        if (!held || commands.some(row => row.code === 411 && (row.indent || 0) === base)) return Promise.resolve(true);
        if (typeof RRDialog === 'undefined') return Promise.resolve(false);
        const i18n = typeof window !== 'undefined' ? window.I18n : null;
        const t = (text, params) => (i18n ? (params ? i18n.formatText(text, params) : i18n.tText(text))
            : String(text).replace(/\{(\w+)\}/g, (token, key) => (params && key in params ? String(params[key]) : token)));
        const name = text => (i18n && i18n.tEventCommandName ? i18n.tEventCommandName(text) : text);
        return RRDialog.confirm(EventCommandList.lostBranchWords([{ code: 411 }], () => name('Else'), t),
            { title: name('Conditional Branch'), ok: t('Delete'), danger: true });
    }

    /**
     * Where New and Paste put commands: above the first selected row, as in RPG Maker (owner, 2026-12-13: they went
     * below it), and above the whole command when that row is one of its own lines (a Show Text's second line).
     * With nothing selected, before the list's End. Then made safe (`safeInsertionIndex`): above a branch's closing
     * row it goes at the end of that branch's body.
     */
    static insertAboveIndex(list, selected) {
        const rows = (selected || []).filter(index => Number.isInteger(index) && index >= 0 && index < (list?.length || 0));
        const index = rows.length ? EventCommandList.ownerIndex(list, Math.min(...rows)) : (list?.length || 1) - 1;
        return EventCommandList.safeInsertionIndex(list, index);
    }

    /** The selection after `count` rows went in at `insertIndex`: the same rows, moved down; none, the list's End. */
    static selectionAfterInsert(selected, insertIndex, count) {
        if (!selected || !selected.length) return [insertIndex + count];
        return selected.map(index => index >= insertIndex ? index + count : index);
    }

    static safeInsertionIndex(list, insertIndex) {
        // The list's End stays last, and a body's own terminator stays the
        // last row of its body.
        if (list?.length && list[list.length - 1]?.code === 0) {
            insertIndex = Math.min(insertIndex, list.length - 1);
        }
        insertIndex = Math.max(0, insertIndex);
        if (insertIndex > 0 && list?.[insertIndex - 1]?.code === 0) insertIndex--;
        // Not between a command and the rows that belong to it.
        for (const [parent, continuationCode] of Object.entries(EventCommandList.ROW_OWNERS)) {
            const parentCode = Number(parent);
            if (list?.[insertIndex]?.code !== continuationCode) continue;
            const range = this.contiguousBlockRange(list, insertIndex, parentCode, continuationCode);
            if (range) insertIndex = range.end + 1;
        }
        // Not among the rows a made loop is built from. Between the Loop row and the end of its exit
        // check (the check, its Break Loop, its End) a row ran before the check on every pass, one
        // time too many, or never; between the counter's first value and the Loop row, or after the
        // counter's step, the loop no longer opened as the kind it was made as.
        const loopMode = index => {
            if (list?.[index]?.code !== 111 || list?.[index + 1]?.code !== 113 || list?.[index + 2]?.code !== 412) return null;
            const LoopClass = this.loopEditorClass();
            try {
                const marker = LoopClass ? LoopClass.codec().parseCommand(list[index], 'loop-control') : null;
                return marker && marker.data && marker.data.mode && marker.data.mode !== 'forever' ? String(marker.data.mode) : null;
            } catch (_error) {
                return null;
            }
        };
        const counted = mode => mode === 'repeatCount' || mode === 'variableRange';
        for (const guard of [insertIndex, insertIndex - 1, insertIndex - 2]) {
            if (guard >= 1 && list?.[guard - 1]?.code === 112 && loopMode(guard)) { insertIndex = guard + 3; break; }
        }
        if (list?.[insertIndex]?.code === 112 && list?.[insertIndex - 1]?.code === 122 && counted(loopMode(insertIndex + 1))) insertIndex--;
        if (list?.[insertIndex - 1]?.code === 122) {
            const close = list?.[insertIndex]?.code === 413 ? insertIndex : (list?.[insertIndex]?.code === 0 && list?.[insertIndex + 1]?.code === 413 ? insertIndex + 1 : -1);
            if (close > 0) {
                for (let open = insertIndex - 2; open >= 0; open--) {
                    if (list[open]?.code !== 112 || (list[open].indent || 0) !== (list[close].indent || 0)) continue;
                    if (counted(loopMode(open + 1)) && (list[insertIndex - 1].indent || 0) === (list[open].indent || 0) + 1) insertIndex--;
                    break;
                }
            }
        }
        const next = list?.[insertIndex];
        const previous = list?.[insertIndex - 1];
        const branchMarkers = [402, 403, 601, 602, 603];
        const battleStart = EventCommandList.isMapBattleStart(previous?.code === 657
            ? list[EventCommandList.pluginArgsOwnerIndex(list, insertIndex - 1)] : previous);
        if (([102, 301].includes(previous?.code) || battleStart) && branchMarkers.includes(next?.code)) return insertIndex + 1;
        return insertIndex;
    }

    /**
     * A list ends with one code-0 command at indent 0. Adds it when it is
     * missing; returns whether the list changed.
     */
    static ensureTerminator(list) {
        if (!Array.isArray(list)) return false;
        const last = list[list.length - 1];
        if (last && last.code === 0) {
            if (!last.indent) return false;
            last.indent = 0;
            return true;
        }
        list.push({ code: 0, indent: 0, parameters: [] });
        return true;
    }

    /**
     * Drop code-0 rows that terminate nothing. A body's terminator sits one
     * level under the marker that follows it; the list's End is the last row.
     */
    static removeStrayTerminators(list) {
        if (!Array.isArray(list)) return false;
        const closers = [402, 403, 404, 411, 412, 413, 601, 602, 603, 604];
        let removed = false;
        for (let i = list.length - 2; i >= 0; i--) {
            const command = list[i];
            if (!command || command.code !== 0) continue;
            const indent = command.indent || 0;
            const next = list[i + 1];
            if (indent > 0 && next && closers.includes(next.code) && (next.indent || 0) === indent - 1) continue;
            list.splice(i, 1);
            removed = true;
        }
        return removed;
    }

    /**
     * Remove the commands at `indices`. The one door for Delete and Cut in
     * every command list: the End is never removed, and the list is left
     * terminated with no orphaned body terminators.
     */
    static removeCommands(list, indices) {
        if (!Array.isArray(list)) return list;
        const last = list.length - 1;
        Array.from(new Set(indices)).sort((a, b) => b - a).forEach(index => {
            if (index < 0 || index >= list.length) return;
            if (index === last && list[index]?.code === 0) return;
            list.splice(index, 1);
        });
        EventCommandList.removeStrayTerminators(list);
        EventCommandList.ensureTerminator(list);
        return list;
    }

    /**
     * Copies of clipboard commands fit to insert: an End copied along with
     * its neighbours is left out, body terminators inside a copied block stay.
     */
    static pasteableCommands(commands) {
        const copies = (commands || []).map(command => JSON.parse(JSON.stringify(command)));
        const depths = copies.filter(command => command.code !== 0).map(command => command.indent || 0);
        if (depths.length === 0) return [];
        const top = Math.min(...depths);
        const kept = copies.filter(command => command.code !== 0 || (command.indent || 0) > top);
        // Commands copied from different depths each start at the first
        // one's depth: a command may sit deeper than the one before it only
        // inside the body that one opens.
        const opens = [102, 111, 112, 301, 402, 403, 411, 601, 602, 603];
        const base = kept[0].indent || 0;
        let delta = 0;
        let previous = null;
        for (const command of kept) {
            let indent = (command.indent || 0) + delta;
            const limit = previous ? previous.indent + (opens.includes(previous.code) ? 1 : 0) : base;
            if (indent < base || indent > limit) {
                delta = base - (command.indent || 0);
                indent = base;
            }
            command.indent = indent;
            previous = command;
        }
        return kept;
    }

    /** Headers that own a body, with their branch markers and end marker. */
    static get BRANCH_STRUCTURES() {
        return {
            102: { markers: [402, 403], end: 404, headerOwnsBody: false },
            111: { markers: [411], end: 412, headerOwnsBody: true },
            112: { markers: [], end: 413, headerOwnsBody: true },
            301: { markers: [601, 602, 603], end: 604, headerOwnsBody: false }
        };
    }

    /** Whether `command` is Start Battle on Map, the Reactor command that carries Battle Processing's branch rows. */
    static isMapBattleStart(command) {
        return !!command && command.code === 357 && Array.isArray(command.parameters)
            && command.parameters[0] === 'RPGReactor' && command.parameters[1] === 'StartMapBattle';
    }

    /** Whether `command` owns If Win / If Escape / If Lose rows: Battle Processing or Start Battle on Map. */
    static isBattleStart(command) {
        return !!command && (command.code === 301 || EventCommandList.isMapBattleStart(command));
    }

    /** The branch shape a header command owns: the table's entry for its code; Start Battle on Map has Battle Processing's. */
    static branchShape(command) {
        if (!command) return null;
        if (EventCommandList.isMapBattleStart(command)) return EventCommandList.BRANCH_STRUCTURES[301];
        return EventCommandList.BRANCH_STRUCTURES[command.code] || null;
    }

    /** The last row of the header at `headerIndex` itself: a plugin command's argument rows come before its branch rows. */
    static headerEnd(list, headerIndex) {
        if (list?.[headerIndex]?.code !== 357) return headerIndex;
        const rows = EventCommandList.contiguousBlockRange(list, headerIndex, 357, 657);
        return rows ? rows.end : headerIndex;
    }

    /**
     * { start, end } of everything the header at `headerIndex` owns. A
     * structure that lost its end marker stops at its last own row, so
     * nothing after it is taken along.
     */
    static structureRange(list, headerIndex) {
        const shape = EventCommandList.branchShape(list?.[headerIndex]);
        if (!shape) return null;
        const { endIndex } = EventCommandList.collectBranchStructure(
            list, EventCommandList.headerEnd(list, headerIndex), shape.markers, shape.end, shape.headerOwnsBody);
        return { start: headerIndex, end: endIndex };
    }

    /**
     * The branch rows under the battle start (Battle Processing or Start Battle on Map) at `index`, by their code:
     * `Map(code -> { marker, body })`, each body ending in its terminator.
     * Two rows of one code (a hand-made list) are read as one branch.
     */
    static battleBranches(list, index) {
        const shape = EventCommandList.BRANCH_STRUCTURES[301];
        const indent = list[index].indent || 0;
        const { branches, endIndex } = EventCommandList.collectBranchStructure(
            list, EventCommandList.headerEnd(list, index), shape.markers, shape.end, shape.headerOwnsBody);
        const isTerminator = command => !!command && command.code === 0 && (command.indent || 0) === indent + 1;
        const byCode = new Map();
        for (const branch of branches) {
            const body = branch.body.filter(command => !isTerminator(command));
            const known = byCode.get(branch.marker.code);
            if (known) known.body.push(...body);
            else byCode.set(branch.marker.code, { marker: branch.marker, body });
        }
        for (const branch of byCode.values()) branch.body.push({ code: 0, indent: indent + 1, parameters: [] });
        return { byCode, endIndex, indent };
    }

    /**
     * The branches an edit of the battle start at `index` would take
     * with their commands: those `block` no longer has that hold any.
     * `[{ code, count }]` in the order If Win (601), If Escape (602), If Lose
     * (603); `count` is the commands under the row, nested ones included.
     */
    static lostBattleBranches(list, index, block) {
        if (!EventCommandList.isBattleStart(list?.[index])) return [];
        const shape = EventCommandList.BRANCH_STRUCTURES[301];
        const commands = EventCommandList.commandBlock(block);
        const base = commands.length ? (commands[0].indent || 0) : 0;
        const stays = new Set(commands.filter(command => shape.markers.includes(command.code) && (command.indent || 0) === base).map(command => command.code));
        const { byCode } = EventCommandList.battleBranches(list, index);
        const lost = [];
        for (const code of shape.markers) {
            const branch = byCode.get(code);
            const count = branch ? branch.body.filter(command => command.code !== 0).length : 0;
            if (count > 0 && !stays.has(code)) lost.push({ code, count });
        }
        return lost;
    }

    /** The question asked before branches go with their commands. `name(code)` names a branch row, `t(text, params)` translates. */
    static lostBranchWords(lost, name, t) {
        return t('The commands under {branches} will be deleted.', { branches: lost.map(branch => name(branch.code)).join(', ') });
    }

    /**
     * Asked before an edit of the battle start at `index` is stored:
     * when `block` takes a branch that holds commands, the author says
     * whether they go. Resolves true when the edit may be stored.
     */
    confirmLostBranches(list, index, block) {
        const lost = EventCommandList.lostBattleBranches(list, index, block);
        if (lost.length === 0) return Promise.resolve(true);
        if (typeof RRDialog === 'undefined') return Promise.resolve(false);
        const i18n = typeof window !== 'undefined' ? window.I18n : null;
        const t = (text, params) => (i18n ? (params ? i18n.formatText(text, params) : i18n.tText(text))
            : String(text).replace(/\{(\w+)\}/g, (token, key) => (params && key in params ? String(params[key]) : token)));
        const rows = { 601: 'If Win', 602: 'If Escape', 603: 'If Lose' };
        return RRDialog.confirm(EventCommandList.lostBranchWords(lost, code => this._commandName(rows[code]), t),
            { title: this._commandName(list[index].code === 301 ? 'Battle Processing' : 'Start Battle on Map'), ok: t('Delete'), danger: true });
    }

    /**
     * The branches an edit of the Show Choices at `index` would take with
     * their commands: choices past the new count (bodies follow choice order)
     * and When Cancel when `commands` no longer has it.
     * `[{ code, label, count }]`, `label` the choice's text (402 only).
     */
    /**
     * Which old choice each choice of an edited Show Choices keeps the commands of: `-1` for none. A choice
     * keeps the body of the old choice with its own text; one whose text is new takes the old choice in its
     * place when that is free, else the first one left. By place alone, clearing a middle choice handed its
     * commands to the next choice and deleted that one's own.
     */
    static matchChoiceBodies(oldTexts, newTexts) {
        const used = oldTexts.map(() => false);
        const match = newTexts.map(() => -1);
        newTexts.forEach((text, i) => {
            const j = oldTexts.findIndex((old, k) => !used[k] && old === text);
            if (j >= 0) { used[j] = true; match[i] = j; }
        });
        newTexts.forEach((_text, i) => {
            if (match[i] >= 0) return;
            const j = i < oldTexts.length && !used[i] ? i : used.indexOf(false);
            if (j >= 0) { used[j] = true; match[i] = j; }
        });
        return match;
    }

    static lostChoiceBranches(list, index, commands) {
        if (list?.[index]?.code !== 102) return [];
        const { branches } = EventCommandList.collectBranchStructure(list, index, [402, 403], 404, false);
        const block = EventCommandList.commandBlock(commands);
        const base = block.length ? (block[0].indent || 0) : 0;
        const text = command => String(command.parameters?.[1] ?? '');
        const kept = new Set(EventCommandList.matchChoiceBodies(
            branches.filter(branch => branch.marker.code === 402).map(branch => text(branch.marker)),
            block.filter(command => command.code === 402 && (command.indent || 0) === base).map(text)));
        const cancelNow = block.some(command => command.code === 403 && (command.indent || 0) === base);
        const lost = [];
        let choice = 0;
        for (const branch of branches) {
            const count = branch.body.filter(command => command.code !== 0).length;
            if (branch.marker.code === 402) {
                if (!kept.has(choice++) && count > 0) lost.push({ code: 402, label: String(branch.marker.parameters?.[1] ?? ''), count });
            } else if (branch.marker.code === 403 && !cancelNow && count > 0) {
                lost.push({ code: 403, label: '', count });
            }
        }
        return lost;
    }

    /** Asked before an edit of the Show Choices at `index` is stored, when a branch it drops holds commands. */
    confirmLostChoices(list, index, commands) {
        const lost = EventCommandList.lostChoiceBranches(list, index, commands);
        if (lost.length === 0) return Promise.resolve(true);
        if (typeof RRDialog === 'undefined') return Promise.resolve(false);
        const i18n = typeof window !== 'undefined' ? window.I18n : null;
        const t = (text, params) => (i18n ? (params ? i18n.formatText(text, params) : i18n.tText(text))
            : String(text).replace(/\{(\w+)\}/g, (token, key) => (params && key in params ? String(params[key]) : token)));
        const name = branch => (branch.code === 403 ? this._commandName('When Cancel') : `${this._commandName('When')} [${branch.label}]`);
        return RRDialog.confirm(t('The commands under {branches} will be deleted.', { branches: lost.map(name).join(', ') }),
            { title: this._commandName('Show Choices'), ok: t('Delete'), danger: true });
    }

    /**
     * Replace the battle start at `index`, with its argument rows and
     * its branch rows, by `block`: the command, then the branch rows it has
     * now. A branch that stays keeps its body. A branch `block` no longer has
     * goes when it is empty; one that holds commands stays where it is, with
     * them, unless `options.drop` says they go with it. Nothing that ran only
     * after one result is ever left to run after every result.
     * Returns `{ start, commands, kept }`, `kept` the codes of the branches that stayed for their commands.
     */
    static replaceBattleStart(list, index, block, options = {}) {
        const commands = EventCommandList.commandBlock(block).slice();
        if (commands.length === 0 || !EventCommandList.isBattleStart(list?.[index])) return null;
        const shape = EventCommandList.BRANCH_STRUCTURES[301];
        const { byCode, endIndex, indent } = EventCommandList.battleBranches(list, index);
        EventCommandList.rebaseInsertIndent(commands, indent);
        const atDepth = command => (command.indent || 0) === indent;
        // The block as the command (with any rows of its own), its branch rows with the bodies it brings, and its end row.
        const header = [], brought = new Map();
        let endRow = null, open = null;
        for (const command of commands) {
            if (atDepth(command) && shape.markers.includes(command.code)) { open = { marker: command, body: [] }; brought.set(command.code, open); }
            else if (atDepth(command) && command.code === shape.end) { endRow = command; open = null; }
            else if (open) open.body.push(command);
            else if (!endRow) header.push(command);
        }
        const holds = branch => !!branch && branch.body.some(command => command.code !== 0);
        const next = header.slice(), kept = [];
        let rows = 0;
        for (const code of shape.markers) {
            const now = brought.get(code), before = byCode.get(code);
            if (!now && !(holds(before) && !options.drop)) continue;
            if (!now) kept.push(code);
            next.push(now ? now.marker : before.marker);
            // What was under the row stays under it; a row that had nothing takes what the block brings.
            const body = holds(before) ? before.body : (now ? now.body.slice() : []);
            const last = body[body.length - 1];
            if (!(last && last.code === 0 && (last.indent || 0) === indent + 1)) body.push({ code: 0, indent: indent + 1, parameters: [] });
            next.push(...body);
            rows++;
        }
        if (rows > 0) next.push(endRow || { code: shape.end, indent, parameters: [] });
        list.splice(index, endIndex - index + 1, ...next);
        return { start: index, commands: next, kept };
    }

    /** Commands whose following rows belong to them: parent code -> row code. */
    static get ROW_OWNERS() {
        return { 101: 401, 105: 405, 108: 408, 205: 505, 302: 605, 355: 655, 357: 657 };
    }

    /**
     * The command a row belongs to: a Show Text line's 101, a Move Route
     * step's 205. Any other index is its own owner.
     */
    static ownerIndex(list, index) {
        const family = EventCommandList.rowFamily(list?.[index]?.code);
        if (!family || list[index].code !== family[1]) return index;
        return EventCommandList.contiguousBlockRange(list, index, family[0], family[1])?.start ?? index;
    }

    /** [parentCode, rowCode] of the family `code` belongs to, as parent or row. */
    static rowFamily(code) {
        const owners = EventCommandList.ROW_OWNERS;
        if (owners[code]) return [code, owners[code]];
        const parent = Object.keys(owners).find(key => owners[key] === code);
        return parent ? [Number(parent), code] : null;
    }

    /**
     * The legal insertion index nearest to `gap`: not after the End, not
     * between a command and its own rows, not after a body's terminator.
     */
    static dropIndex(list, gap) {
        gap = Math.max(0, Math.min(gap, list.length));
        const family = EventCommandList.rowFamily(list[gap]?.code);
        if (family && list[gap].code === family[1]) {
            const range = EventCommandList.contiguousBlockRange(list, gap, family[0], family[1]);
            if (range) {
                gap = gap - range.start <= range.end + 1 - gap ? range.start : range.end + 1;
            } else {
                while (list[gap]?.code === family[1]) gap++;
            }
        }
        return EventCommandList.safeInsertionIndex(list, gap);
    }

    /**
     * Where the commands at `indices` (whole blocks, as expandSelection gives
     * them) land when dropped on the gap before row `gap`. Returns null when
     * the drop is inside the dragged commands or leaves the order as it is;
     * otherwise { runs, rest, insertAt, indent, before }: `before` is the row
     * of the list as it stands that the commands land in front of.
     */
    static planMove(list, indices, gap) {
        if (!Array.isArray(list) || !indices) return null;
        const last = list.length - 1;
        const moved = Array.from(new Set(indices))
            .filter(index => index >= 0 && index <= last && !(index === last && list[index]?.code === 0))
            .sort((a, b) => a - b);
        if (moved.length === 0) return null;
        const runs = [];
        for (const index of moved) {
            const run = runs[runs.length - 1];
            if (run && run.end === index - 1) run.end = index;
            else runs.push({ start: index, end: index });
        }
        if (runs.some(run => gap > run.start && gap <= run.end)) return null;

        const taken = new Set(moved);
        const rest = [];
        const restIndex = [];
        list.forEach((command, index) => {
            if (taken.has(index)) return;
            rest.push(command);
            restIndex.push(index);
        });
        const insertAt = EventCommandList.dropIndex(rest, gap - moved.filter(index => index < gap).length);
        const before = insertAt < restIndex.length ? restIndex[insertAt] : list.length;
        if (runs.length === 1 && before === runs[0].end + 1) return null;
        return { runs, rest, insertAt, indent: EventCommandList.insertionIndent(rest, insertAt), before };
    }

    /**
     * Move the commands at `indices` to the gap before row `gap`, in place.
     * Each run of neighbours takes the indent of where it lands and keeps its
     * inner structure. Returns { start, count } of the moved commands, or null.
     */
    static moveCommands(list, indices, gap) {
        const plan = EventCommandList.planMove(list, indices, gap);
        if (!plan) return null;
        const commands = [];
        for (const run of plan.runs) {
            const block = list.slice(run.start, run.end + 1);
            EventCommandList.rebaseInsertIndent(block, plan.indent);
            commands.push(...block);
        }
        list.splice(0, list.length, ...plan.rest);
        list.splice(plan.insertAt, 0, ...commands);
        EventCommandList.ensureTerminator(list);
        return { start: plan.insertAt, count: commands.length };
    }

    // ---- History ---------------------------------------------------------

    static _historyOf(list) {
        let history = COMMAND_LIST_HISTORY.get(list);
        if (!history) {
            history = { current: null, undo: [], redo: [] };
            COMMAND_LIST_HISTORY.set(list, history);
        }
        return history;
    }

    /**
     * Note the state a list is shown in. A state that differs from the last
     * one noted becomes an undo step, whichever command changed it.
     */
    static trackHistory(list) {
        if (!Array.isArray(list)) return;
        const history = EventCommandList._historyOf(list);
        const json = JSON.stringify(list);
        if (history.current && history.current.json === json) return;
        if (history.current) {
            history.undo.push(history.current);
            if (history.undo.length > 50) history.undo.shift();
            history.redo.length = 0;
        }
        history.current = { json, commands: list.slice() };
    }

    // Restored in place, into the same command objects: folds and anything
    // else keyed on a command keep pointing at it.
    static _applyHistory(list, state) {
        const data = JSON.parse(state.json);
        list.length = 0;
        data.forEach((values, index) => {
            const command = state.commands[index];
            for (const key of Object.keys(command)) delete command[key];
            list.push(Object.assign(command, values));
        });
    }

    static _stepHistory(list, from, to) {
        if (!Array.isArray(list)) return false;
        EventCommandList.trackHistory(list);
        const history = EventCommandList._historyOf(list);
        if (history[from].length === 0) return false;
        history[to].push(history.current);
        history.current = history[from].pop();
        EventCommandList._applyHistory(list, history.current);
        return true;
    }

    /** Take the list back one change. Returns whether anything changed. */
    static undoList(list) {
        return EventCommandList._stepHistory(list, 'undo', 'redo');
    }

    static redoList(list) {
        return EventCommandList._stepHistory(list, 'redo', 'undo');
    }

    /** Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y on a command list. Returns whether the key was one of them and changed the list. */
    static historyKey(event, list) {
        if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
        const key = String(event.key).toLowerCase();
        if (key === 'z' && !event.shiftKey) return EventCommandList.undoList(list);
        if (key === 'y' || (key === 'z' && event.shiftKey)) return EventCommandList.redoList(list);
        return null;
    }

    // ---- Drag to reorder -------------------------------------------------

    /**
     * Let the rows of `container` be dragged to a new place. Shared by the
     * map event, common event and troop page lists. options:
     *   rowSelector, indexKey   the row elements and their dataset index key
     *   indentBase, indentStep  where a command name starts, in px per indent
     *   list()                  the command array
     *   scroller()              the element that scrolls the rows (optional)
     *   dragIndices(index)      the commands a drag from that row moves
     *                           (the host selects the row first if needed)
     *   commit(moved)           show the moved list; moved is { start, count }
     */
    static enableDragReorder(container, options) {
        if (!container || typeof container.addEventListener !== 'function') return;
        // Rows are rebuilt on every render; the latest closures win.
        container._rrDragReorder = options;
        if (container._rrDragReorderBound) return;
        container._rrDragReorderBound = true;
        container.addEventListener('mousedown', event => EventCommandList._dragPress(container, event));
        // The click that ends a drag belongs to the drag, not to the row under it.
        container.addEventListener('click', event => {
            if (!container._rrDragJustEnded) return;
            event.stopPropagation();
            event.preventDefault();
        }, true);
    }

    static _dragPress(container, event) {
        const options = container._rrDragReorder;
        // Shift and Ctrl presses are selection gestures.
        if (!options || event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey) return;
        const row = event.target.closest?.(options.rowSelector);
        if (!row || !container.contains(row)) return;
        if (event.target.closest('input, textarea, select, button, [contenteditable], .command-collapse-toggle, .plugin-args-toggle')) return;
        const pressed = Number(row.dataset[options.indexKey]);
        const pressedCommand = options.list()?.[pressed];
        if (!pressedCommand || pressedCommand.code === 0) return;

        const doc = container.ownerDocument;
        const view = doc.defaultView;
        const state = { x: event.clientX, y: event.clientY, dragging: false, indices: null, plan: null, gap: -1, line: null, frame: 0 };
        const startX = event.clientX, startY = event.clientY;
        const rows = () => Array.from(container.querySelectorAll(options.rowSelector))
            .filter(element => element.dataset[options.indexKey] !== undefined && element.offsetParent !== null);
        const scroller = () => options.scroller?.() || container;

        const update = () => {
            const list = options.list();
            const elements = rows();
            let gap = list.length;
            for (const element of elements) {
                const rect = element.getBoundingClientRect();
                if (state.y < rect.top + rect.height / 2) {
                    gap = Number(element.dataset[options.indexKey]);
                    break;
                }
            }
            state.gap = gap;
            state.plan = EventCommandList.planMove(list, state.indices, gap);
            const target = state.plan && elements.find(element => Number(element.dataset[options.indexKey]) >= state.plan.before);
            if (!target) {
                state.plan = null;
                state.line.style.display = 'none';
                return;
            }
            const bounds = container.getBoundingClientRect();
            const clip = scroller().getBoundingClientRect();
            const top = target.getBoundingClientRect().top - 2;
            const left = bounds.left + options.indentBase + state.plan.indent * options.indentStep;
            const visible = top >= clip.top - 2 && top <= clip.bottom;
            state.line.style.display = visible ? 'block' : 'none';
            state.line.style.top = `${Math.round(top)}px`;
            state.line.style.left = `${Math.round(left)}px`;
            state.line.style.width = `${Math.max(24, Math.round(bounds.right - left - 6))}px`;
        };

        // Near the top or bottom edge the list scrolls under the pointer.
        const autoScroll = () => {
            state.frame = view.requestAnimationFrame(autoScroll);
            const element = scroller();
            const clip = element.getBoundingClientRect();
            const edge = 36;
            let step = 0;
            if (state.y < clip.top + edge) step = -Math.ceil((clip.top + edge - state.y) / 3);
            else if (state.y > clip.bottom - edge) step = Math.ceil((state.y - (clip.bottom - edge)) / 3);
            if (!step) return;
            const before = element.scrollTop;
            element.scrollTop = before + Math.max(-24, Math.min(24, step));
            if (element.scrollTop !== before) update();
        };

        const begin = () => {
            state.indices = options.dragIndices(pressed) || [];
            if (state.indices.length === 0) return false;
            state.dragging = true;
            view.getSelection?.()?.removeAllRanges();
            const dragged = new Set(state.indices);
            for (const element of rows()) {
                if (dragged.has(Number(element.dataset[options.indexKey]))) element.classList.add('command-dragging');
            }
            doc.body.classList.add('rr-command-drag-active');
            state.line = doc.createElement('div');
            state.line.className = 'command-drop-line';
            doc.body.appendChild(state.line);
            state.frame = view.requestAnimationFrame(autoScroll);
            return true;
        };

        const finish = commit => {
            doc.removeEventListener('mousemove', onMove, true);
            doc.removeEventListener('mouseup', onUp, true);
            doc.removeEventListener('keydown', onKey, true);
            view.removeEventListener('blur', onBlur);
            if (!state.dragging) return;
            view.cancelAnimationFrame(state.frame);
            state.line.remove();
            doc.body.classList.remove('rr-command-drag-active');
            container.querySelectorAll('.command-dragging').forEach(element => element.classList.remove('command-dragging'));
            container._rrDragJustEnded = true;
            view.setTimeout(() => { container._rrDragJustEnded = false; }, 0);
            const moved = commit && state.plan
                ? EventCommandList.moveCommands(options.list(), state.indices, state.gap)
                : null;
            if (moved) options.commit(moved);
        };
        const onMove = moveEvent => {
            state.x = moveEvent.clientX;
            state.y = moveEvent.clientY;
            if (!state.dragging) {
                if (Math.hypot(state.x - startX, state.y - startY) < 5) return;
                if (!begin()) { finish(false); return; }
            }
            moveEvent.preventDefault();
            update();
        };
        const onUp = () => finish(true);
        const onBlur = () => finish(false);
        const onKey = keyEvent => {
            if (!state.dragging) return;
            // Every key belongs to the drag while it lasts; Escape ends it.
            keyEvent.preventDefault();
            keyEvent.stopPropagation();
            if (keyEvent.key === 'Escape') finish(false);
        };
        doc.addEventListener('mousemove', onMove, true);
        doc.addEventListener('mouseup', onUp, true);
        doc.addEventListener('keydown', onKey, true);
        view.addEventListener('blur', onBlur);
    }

    static generatedCommand(command, expectedKind) {
        let Codec = typeof ReactorEventCommandCodec !== 'undefined' ? ReactorEventCommandCodec : null;
        if (!Codec && typeof require === 'function') {
            try { Codec = require('./commands/ReactorEventCommandCodec.js'); } catch (_error) { return null; }
        }
        try {
            const parsed = Codec ? Codec.parseCommand(command, expectedKind) : null;
            return parsed && this.isGeneratedDataValid(expectedKind, parsed.data) &&
                this.isGeneratedBodyValid(expectedKind, parsed) ? parsed : null;
        } catch (_error) {
            return null;
        }
    }

    static isGeneratedBodyValid(kind, parsed) {
        if (kind === 'picture') {
            let Codec = typeof ReactorEventCommandCodec !== 'undefined' ? ReactorEventCommandCodec : null;
            if (!Codec && typeof require === 'function') Codec = require('./commands/ReactorEventCommandCodec.js');
            return !!Codec && parsed.body === Codec.createPictureBody(parsed.data);
        }
        if (kind === 'control-variables-expression') {
            const Editor = typeof ControlVariablesEditor !== 'undefined'
                ? ControlVariablesEditor : require('./commands/ControlVariablesEditor.js');
            return parsed.body === Editor.compileAdvancedExpressionBody(parsed.data);
        }
        if (kind === 'control-variables-text') {
            const Editor = typeof ControlVariablesEditor !== 'undefined'
                ? ControlVariablesEditor : require('./commands/ControlVariablesEditor.js');
            return parsed.body === Editor.compileTextBody(parsed.data.text);
        }
        if (kind === 'eventCall') {
            const Editor = typeof CommonEventEditor !== 'undefined'
                ? CommonEventEditor : require('./commands/CommonEventEditor.js');
            const editor = new Editor(null, null);
            return parsed.body === editor._eventCallBody(parsed.data) || parsed.body === editor._eventCallBody(parsed.data, true);
        }
        if (kind === 'inputCondition') {
            const Editor = typeof ConditionalBranchEditor !== 'undefined'
                ? ConditionalBranchEditor : require('./commands/ConditionalBranchEditor.js');
            return parsed.body === new Editor(null, null)._advancedInputExpression(parsed.data);
        }
        if (kind === 'itemCapacityCondition') {
            const Editor = typeof ConditionalBranchEditor !== 'undefined'
                ? ConditionalBranchEditor : require('./commands/ConditionalBranchEditor.js');
            return parsed.body === Editor.itemCapacityExpression(parsed.data);
        }
        if (kind === 'variableTextCondition') {
            const Editor = typeof ConditionalBranchEditor !== 'undefined'
                ? ConditionalBranchEditor : require('./commands/ConditionalBranchEditor.js');
            return parsed.body === Editor.variableTextExpression(parsed.data);
        }
        if (kind === 'onceCondition') {
            const Editor = typeof ConditionalBranchEditor !== 'undefined'
                ? ConditionalBranchEditor : require('./commands/ConditionalBranchEditor.js');
            return parsed.body === Editor.onceExpression(parsed.data);
        }
        return true;
    }

    static isGeneratedDataValid(kind, data) {
        if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
        const hasKeys = keys => Object.keys(data).length === keys.length &&
            keys.every(key => Object.prototype.hasOwnProperty.call(data, key));
        const positiveInteger = value => Number.isInteger(value) && value > 0;
        const finite = value => typeof value === 'number' && Number.isFinite(value);
        const source = value => value && typeof value === 'object' && !Array.isArray(value) &&
            ((value.type === 'constant' && Object.keys(value).length === 2 && finite(value.value)) ||
             (value.type === 'variable' && Object.keys(value).length === 2 && positiveInteger(value.id)));
        const ref = (value, allowDirectZero = false) => value && typeof value === 'object' &&
            !Array.isArray(value) && Object.keys(value).length === 2 &&
            ['direct', 'variable'].includes(value.source) && Number.isInteger(value.value) &&
            value.value >= (allowDirectZero && value.source === 'direct' ? 0 : 1);
        const position = value => value && typeof value === 'object' && !Array.isArray(value) &&
            Object.keys(value).length === 3 && ['direct', 'variable'].includes(value.source) &&
            Number.isInteger(value.x) && Number.isInteger(value.y);

        if (kind === 'inputCondition') {
            if (data.type === 'keyboard') {
                return hasKeys(['type', 'button', 'mode']) &&
                    ['ok', 'cancel', 'shift', 'down', 'left', 'right', 'up', 'pageup', 'pagedown'].includes(data.button) &&
                    ['released', 'held'].includes(data.mode);
            }
            if (data.type === 'mouse') {
                return hasKeys(['type', 'button', 'mode']) && [0, 1, 2].includes(data.button) &&
                    ['pressed', 'triggered', 'released', 'held'].includes(data.mode);
            }
            if (data.type === 'wheel') {
                return hasKeys(['type', 'direction']) && ['up', 'down', 'left', 'right'].includes(data.direction);
            }
            return data.type === 'pointer' && hasKeys(['type', 'axis', 'comparison', 'valueType', 'value']) &&
                ['x', 'y'].includes(data.axis) && ['==', '!=', '>=', '<=', '>', '<'].includes(data.comparison) &&
                ['constant', 'variable'].includes(data.valueType) && finite(data.value) &&
                (data.valueType !== 'variable' || positiveInteger(data.value));
        }

        if (kind === 'itemCapacityCondition') {
            return hasKeys(['type', 'id', 'amount']) && ['item', 'weapon', 'armor'].includes(data.type) &&
                positiveInteger(data.id) && positiveInteger(data.amount);
        }

        if (kind === 'variableTextCondition') {
            return hasKeys(['variableId', 'operator', 'value', 'ignoreCase']) &&
                positiveInteger(data.variableId) &&
                ['equal', 'notEqual', 'contains', 'startsWith', 'endsWith'].includes(data.operator) &&
                typeof data.value === 'string' && typeof data.ignoreCase === 'boolean';
        }

        if (kind === 'control-variables-text') {
            return hasKeys(['text']) && typeof data.text === 'string';
        }

        if (kind === 'onceCondition') {
            return hasKeys(['scope', 'key']) && ['event', 'global'].includes(data.scope) &&
                typeof data.key === 'string' && data.key.length >= 1 && data.key.length <= 64 &&
                data.key.trim() === data.key && !/[\x00-\x1f\x7f]/.test(data.key);
        }

        if (kind === 'control-variables-expression') {
            const unary = ['absolute', 'squareRoot', 'sineDegrees', 'cosineDegrees'];
            const binary = ['add', 'subtract', 'multiply', 'divide', 'modulo', 'power', 'minimum',
                'maximum', 'atan2', 'random', 'bitwiseAnd', 'bitwiseOr', 'bitwiseXor', 'leftShift', 'rightShift'];
            // The formulas that give fractions may carry a multiplier and a
            // rounding choice, always together (ControlVariablesEditor writes them).
            const extra = [];
            if (Object.prototype.hasOwnProperty.call(data, 'scale') ||
                Object.prototype.hasOwnProperty.call(data, 'round')) {
                if (!['divide', 'atan2', 'squareRoot', 'sineDegrees', 'cosineDegrees'].includes(data.operator) ||
                    !finite(data.scale) || !['nearest', 'down', 'up'].includes(data.round)) return false;
                extra.push('scale', 'round');
            }
            if (unary.includes(data.operator)) return hasKeys(['operator', 'left', ...extra]) && source(data.left);
            return binary.includes(data.operator) && hasKeys(['operator', 'left', 'right', ...extra]) &&
                source(data.left) && source(data.right);
        }

        if (kind === 'eventCall') {
            if (data.target === 'commonEvent') {
                return hasKeys(['target', 'designation', 'variableId']) &&
                    data.designation === 'variable' && positiveInteger(data.variableId);
            }
            if (data.target !== 'mapEventPage') return false;
            if (data.designation === 'direct') {
                return hasKeys(['target', 'designation', 'eventId', 'pageNumber']) &&
                    positiveInteger(data.eventId) && positiveInteger(data.pageNumber);
            }
            return data.designation === 'variable' &&
                hasKeys(['target', 'designation', 'eventVariableId', 'pageVariableId']) &&
                positiveInteger(data.eventVariableId) && positiveInteger(data.pageVariableId);
        }

        if (kind === 'picture') {
            if (data.operation === 'show') {
                const anchor = data.anchor;
                const wave = data.wave;
                return hasKeys(['operation', 'pictureId', 'name', 'origin', 'position', 'scaleX', 'scaleY',
                    'opacity', 'blend', 'angle', 'anchor', 'wave']) && ref(data.pictureId) &&
                    typeof data.name === 'string' && [0, 1].includes(data.origin) && position(data.position) &&
                    finite(data.scaleX) && finite(data.scaleY) && finite(data.opacity) &&
                    (data.blend === 'overlay' || [0, 1, 2, 3].includes(data.blend)) &&
                    (data.angle === null || finite(data.angle)) &&
                    (anchor === null || (Object.keys(anchor).length === 2 && finite(anchor.x) && finite(anchor.y))) &&
                    (wave === null || (Object.keys(wave).length === 4 && finite(wave.amplitudeX) &&
                        finite(wave.amplitudeY) && finite(wave.period) && wave.period > 0 && finite(wave.phase)));
            }
            if (data.operation === 'move') {
                const angle = data.angle;
                const anchor = data.anchor;
                const wave = data.wave;
                return hasKeys(['operation', 'pictureId', 'origin', 'position', 'scaleX', 'scaleY', 'opacity',
                    'blend', 'duration', 'wait', 'easing', 'angle', 'anchor', 'wave']) && ref(data.pictureId) &&
                    ref(data.duration, true) && [0, 1].includes(data.origin) && position(data.position) &&
                    finite(data.scaleX) && finite(data.scaleY) && finite(data.opacity) &&
                    (data.blend === 'overlay' || [0, 1, 2, 3].includes(data.blend)) &&
                    typeof data.wait === 'boolean' && [0, 1, 2, 3].includes(data.easing) &&
                    angle && Object.keys(angle).length === 2 && ['keep', 'set', 'tween'].includes(angle.mode) && finite(angle.value) &&
                    anchor && Object.keys(anchor).length === 3 && ['keep', 'off', 'replace'].includes(anchor.mode) &&
                    finite(anchor.x) && finite(anchor.y) && wave && Object.keys(wave).length === 5 &&
                    ['keep', 'off', 'replace'].includes(wave.mode) && finite(wave.amplitudeX) &&
                    finite(wave.amplitudeY) && finite(wave.period) && wave.period > 0 && finite(wave.phase);
            }
            return data.operation === 'erase' && hasKeys(['operation', 'mode', 'pictureId', 'endPictureId']) &&
                ['one', 'range', 'all'].includes(data.mode) && ref(data.pictureId) && ref(data.endPictureId);
        }

        return true;
    }

    static loopEditorClass() {
        if (typeof LoopEditor !== 'undefined') return LoopEditor;
        if (typeof require === 'function') return require('./commands/LoopEditor.js');
        return null;
    }

    /**
     * Reading and writing a run of Show Text boxes, shared with the common
     * event and troop editors so the 101/401 walk exists once rather than in
     * every host that can hold an event command.
     */
    static messageBoxes() {
        if (typeof RRMessageBoxes !== 'undefined') return RRMessageBoxes;
        if (typeof window !== 'undefined' && window.RRMessageBoxes) return window.RRMessageBoxes;
        if (typeof require === 'function') return require('../utils/MessageBoxes.js');
        return null;
    }

    static generatedLoopRangeContaining(list, index) {
        const LoopClass = this.loopEditorClass();
        if (!LoopClass || !Array.isArray(list)) return null;
        for (let loopIndex = 0; loopIndex < list.length; loopIndex++) {
            if (list[loopIndex]?.code !== 112) continue;
            const range = LoopClass.findBlockRange(list, loopIndex);
            if (!range || range.start !== loopIndex) continue;
            // A "while a variable" loop has no counter row before it: its exit check, Break Loop and End
            // are its scaffold all the same, and deleting the check alone left a loop that never ends.
            if (index >= range.start && index <= range.end) {
                try {
                    const made = LoopClass.parse(list.slice(range.start, range.end + 1));
                    if (made?.generated && made.config?.mode === 'whileVariable'
                        && [range.start, range.start + 1, range.start + 2, range.start + 3, range.end].includes(index)) {
                        return { start: range.start, end: range.end };
                    }
                } catch (_error) {
                    // Not a made loop: an ordinary structure.
                }
            }
            if (range.start === 0) continue;
            const start = range.start - 1;
            if (index < start || index > range.end) continue;
            try {
                const parsed = LoopClass.parse(list.slice(start, range.end + 1));
                if (parsed?.generated &&
                    ['repeatCount', 'variableRange'].includes(parsed.config?.mode)) {
                    const scaffold = new Set([
                        start,
                        range.start,
                        range.start + 1,
                        range.start + 2,
                        range.start + 3,
                        range.end - 1,
                        range.end
                    ]);
                    if (scaffold.has(index)) return { start, end: range.end };
                }
            } catch (_error) {
                // A malformed or non-generated loop remains an ordinary structure.
            }
        }
        return null;
    }

    static pictureEditorFor(command, editors) {
        const parsed = this.generatedCommand(command, 'picture');
        if (!parsed) return null;
        let Codec = typeof ReactorEventCommandCodec !== 'undefined' ? ReactorEventCommandCodec : null;
        if (!Codec && typeof require === 'function') {
            try { Codec = require('./commands/ReactorEventCommandCodec.js'); } catch (_error) { return null; }
        }
        try {
            if (!Codec || parsed.body !== Codec.createPictureBody(parsed.data)) return null;
        } catch (_error) {
            return null;
        }
        if (parsed.data.operation === 'show') return editors.show;
        if (parsed.data.operation === 'move') return editors.move;
        if (parsed.data.operation === 'erase') return editors.erase;
        return null;
    }

    /**
     * The dialog for a one-command-in, one-command-out event command, as
     * { editor, options }, or null. The one lookup both this list and
     * DatabaseTroopEditor dispatch through -- see SIMPLE_COMMAND_EDITORS.
     */
    static simpleCommandEditor(code) {
        const entry = SIMPLE_COMMAND_EDITORS[code];
        return entry ? { editor: entry[0], options: entry[1] } : null;
    }

    /** True for a command with nothing to configure, which inserts as it is. */
    static isNoParamCommand(code) {
        return NO_PARAM_EVENT_CODES.has(code);
    }

    /**
     * Command operations
     */
    newCommand(page, pageIndex) {
        this.commandPicker.show((command) => {
            // Above the selection, as in RPG Maker (owner, 2026-12-13); the selection stays on the row it was on.
            const insertIndex = EventCommandList.insertAboveIndex(page.list, this.selectedIndices);
            const baseIndent = EventCommandList.insertionIndent(page.list, insertIndex);
            const kept = [...this.selectedIndices], lengthBefore = page.list.length;
            const keepSelection = () => EventCommandList.selectionAfterInsert(kept, insertIndex, page.list.length - lengthBefore);

            const code = command.code;

            // Battle Processing brings its branch rows when it can be escaped or lost.
            if (code === 301) {
                this.battleProcessingEditor.show(null, (edited) => {
                    if (!edited) return;
                    const block = this._rebaseInsertIndent(BattleProcessingEditor.block(edited), baseIndent);
                    page.list.splice(insertIndex, 0, ...block);
                    this.selectedIndices = keepSelection();
                    this.refreshCommandList(page, pageIndex);
                });
                return;
            }

            // A command whose dialog takes one command and hands one back, and a
            // command with nothing to configure, are each fully described by a
            // table above -- SIMPLE_COMMAND_EDITORS and NO_PARAM_EVENT_CODES.
            const simple = EventCommandList.simpleCommandEditor(code);
            if (simple) {
                this[simple.editor].show(null, (edited) => {
                    if (!edited) return;
                    page.list.splice(insertIndex, 0, this._rebaseInsertIndent([edited], baseIndent)[0]);
                    this.selectedIndices = keepSelection();
                    this.refreshCommandList(page, pageIndex);
                }, simple.options);
                return;
            }
            // Skip (109) is in that set but the picker never offers it.
            if (code !== 109 && EventCommandList.isNoParamCommand(code)) {
                page.list.splice(insertIndex, 0, { code, indent: baseIndent, parameters: [] });
                this.selectedIndices = keepSelection();
                this.refreshCommandList(page, pageIndex);
                return;
            }

            // For message commands, open the editor immediately
            if (code === 101) {
                this.messageEditor.show(null, (commands) => {
                    if (commands && commands.length > 0) {
                        // Insert all message commands (101 + 401s)
                        this._rebaseInsertIndent(commands, baseIndent);
                        commands.forEach((cmd, i) => {
                            page.list.splice(insertIndex + i, 0, cmd);
                        });
                        this.selectedIndices = keepSelection();
                        this.refreshCommandList(page, pageIndex);
                    }
                });
                return;
            }

            // For show choices commands, open the editor immediately
            if (code === 102) {
                this.choicesEditor.show(null, (commands) => {
                    if (commands && commands.length > 0) {
                        // Insert all choice commands (102 + 402s + 403 + 404)
                        this._rebaseInsertIndent(commands, baseIndent);
                        commands.forEach((cmd, i) => {
                            page.list.splice(insertIndex + i, 0, cmd);
                        });
                        this.selectedIndices = keepSelection();
                        this.refreshCommandList(page, pageIndex);
                    }
                });
                return;
            }

            // For comment commands, open the editor immediately
            if (code === 108) {
                this.commentEditor.show(null, null, null, (commands) => {
                    if (commands && commands.length > 0) {
                        // Insert all comment commands (108 + 408s)
                        this._rebaseInsertIndent(commands, baseIndent);
                        commands.forEach((cmd, i) => {
                            page.list.splice(insertIndex + i, 0, cmd);
                        });
                        this.selectedIndices = keepSelection();
                        this.refreshCommandList(page, pageIndex);
                    }
                });
                return;
            }

            // For conditional branch commands, open the editor immediately
            if (code === 111) {
                const pages = this.eventEditor?.currentEvent?.pages;
                const existingCommands = Array.isArray(pages)
                    ? pages.flatMap(p => (p && Array.isArray(p.list) ? p.list : []))
                    : page.list;
                const branchOptions = command.reactor === 'Once'
                    ? { initialConditionType: 19, defaultOnceScope: 'event', existingCommands, createElse: false }
                    : { existingCommands };
                this.conditionalBranchEditor.show(null, (commands) => {
                    if (commands && commands.length > 0) {
                        // Insert all branch commands (111 + 411 + 412)
                        this._rebaseInsertIndent(commands, baseIndent);
                        commands.forEach((cmd, i) => {
                            page.list.splice(insertIndex + i, 0, cmd);
                        });
                        this.selectedIndices = keepSelection();
                        this.refreshCommandList(page, pageIndex);
                    }
                }, branchOptions);
                return;
            }

            // Loop uses the stock RPG Maker Loop/Repeat Above structure directly.
            if (code === 112 || code === 413) {
                this.loopEditor.show(null, (commands) => {
                    if (commands && commands.length > 0) {
                        this._rebaseInsertIndent(commands, baseIndent);
                        commands.forEach((cmd, i) => page.list.splice(insertIndex + i, 0, cmd));
                        this.selectedIndices = keepSelection();
                        this.refreshCommandList(page, pageIndex);
                    }
                });
                return;
            }

            // For set movement route commands, open the editor immediately
            if (code === 205) {
                this.setMovementRouteEditor.show(null, (command) => {
                    if (command) {
                        // Insert the 205 header command
                        page.list.splice(insertIndex, 0, this._rebaseInsertIndent([command], baseIndent)[0]);
                        // Insert 505 continuation entries for each move step (skip end marker code 0)
                        const moveList = command.parameters[1].list;
                        let inserted = 0;
                        for (let i = 0; i < moveList.length; i++) {
                            if (moveList[i].code === 0) continue; // skip end marker
                            page.list.splice(insertIndex + 1 + inserted, 0, {
                                code: 505,
                                indent: command.indent || 0,
                                parameters: [moveList[i]]
                            });
                            inserted++;
                        }
                        this.selectedIndices = keepSelection();
                        this.refreshCommandList(page, pageIndex);
                    }
                });
                return;
            }

            // For show balloon icon commands, open the editor immediately
            if (code === 213) {
                const eventData = this.eventEditor ? this.eventEditor.currentEvent : null;
                this.balloonIconEditor.show(null, (command) => {
                    if (command) {
                        page.list.splice(insertIndex, 0, this._rebaseInsertIndent([command], baseIndent)[0]);
                        this.selectedIndices = keepSelection();
                        this.refreshCommandList(page, pageIndex);
                    }
                }, eventData);
                return;
            }

            // For move picture commands, open the editor immediately
            if (code === 232) {
                this.movePictureEditor.show(null, (editedCommand) => {
                    if (editedCommand) {
                        page.list.splice(insertIndex, 0,
                            this._rebaseInsertIndent([editedCommand], baseIndent)[0]);
                        this.selectedIndices = keepSelection();
                        this.refreshCommandList(page, pageIndex);
                    }
                }, { commands: page.list, index: insertIndex });
                return;
            }

            // Reactor's own commands ride the plugin-command encoding but
            // get their purpose-built dialogs.
            const reactorEditor = this._reactorCommandEditor(command.reactor);
            if (reactorEditor) {
                // The camera's preview plays from the camera before it, and knows which event is "This event".
                if (reactorEditor === this.camera3DEditor) this.camera3DEditor.listContext = { list: page.list, index: insertIndex, eventId: this.eventEditor && this.eventEditor.currentEvent ? this.eventEditor.currentEvent.id : 0 };
                reactorEditor.show(null, (built) => {
                    // One command, or a command with the rows that belong to it.
                    const commands = EventCommandList.commandBlock(built);
                    if (commands.length > 0) {
                        this._rebaseInsertIndent(commands, baseIndent);
                        page.list.splice(insertIndex, 0, ...commands);
                        this.selectedIndices = keepSelection();
                        this.refreshCommandList(page, pageIndex);
                    }
                }, command.reactor, reactorEditor === this.videoSurfaceEditor
                    ? this._videoSurfaceContext(page, pageIndex, insertIndex) : undefined);
                return;
            }

            // For plugin command, open the editor immediately
            if (code === 356 || code === 357) {
                this.pluginCommandEditor.show(null, (built) => {
                    const commands = EventCommandList.commandBlock(built);
                    if (commands.length > 0) {
                        this._rebaseInsertIndent(commands, baseIndent);
                        page.list.splice(insertIndex, 0, ...commands);
                        this.selectedIndices = keepSelection();
                        // Expand plugin commands by default
                        this.expandedPluginCommands.add(insertIndex);
                        this.refreshCommandList(page, pageIndex);
                    }
                });
                return;
            }

            // For script commands, open the editor immediately
            if (code === 355) {
                this.scriptEditor.show(null, null, null, (commands) => {
                    if (commands && commands.length > 0) {
                        // Insert all script commands (355 + 655s)
                        this._rebaseInsertIndent(commands, baseIndent);
                        commands.forEach((cmd, i) => {
                            page.list.splice(insertIndex + i, 0, cmd);
                        });
                        this.selectedIndices = keepSelection();
                        this.refreshCommandList(page, pageIndex);
                    }
                });
                return;
            }

            // For audio commands, open the editor immediately
            if ([132, 133, 139, 241, 242, 245, 246, 249, 250, 251].includes(code)) {
                this.audioEditor.show(null, code, (editedCommand) => {
                    if (editedCommand) {
                        // The editor builds new audio commands at indent 0. Left
                        // unrebased inside a branch body the runtime's
                        // skipBranch — `while (next.indent > this._indent)` —
                        // stops on it, so the command and everything after it in
                        // the body run even when the condition is false.
                        page.list.splice(insertIndex, 0,
                            this._rebaseInsertIndent([editedCommand], baseIndent)[0]);
                        this.selectedIndices = keepSelection();
                        this.refreshCommandList(page, pageIndex);
                    }
                });
                return;
            }

            // Show Scrolling Text
            if (code === 105) {
                this.showScrollingTextEditor.show(null, (commands) => {
                    if (commands && commands.length > 0) {
                        this._rebaseInsertIndent(commands, baseIndent);
                        commands.forEach((cmd, i) => {
                            page.list.splice(insertIndex + i, 0, cmd);
                        });
                        this.selectedIndices = keepSelection();
                        this.refreshCommandList(page, pageIndex);
                    }
                });
                return;
            }

            // Shop Processing (multi-command)
            if (code === 302) {
                this.shopProcessingEditor.show(null, (commands) => {
                    if (commands && commands.length > 0) {
                        this._rebaseInsertIndent(commands, baseIndent);
                        commands.forEach((cmd, i) => {
                            page.list.splice(insertIndex + i, 0, cmd);
                        });
                        this.selectedIndices = keepSelection();
                        this.refreshCommandList(page, pageIndex);
                    }
                });
                return;
            }

            // For other commands, insert with default parameters
            const newCommand = {
                code: command.code,
                indent: baseIndent,
                parameters: []
            };

            page.list.splice(insertIndex, 0, newCommand);
            this.selectedIndices = keepSelection();
            this.refreshCommandList(page, pageIndex);
        });
    }

    /**
     * Collect the branch structure that a header command (Show Choices 102,
     * Conditional Branch 111) owns, starting at headerIndex. The structure's
     * own markers sit at the header's indent; anything deeper is body
     * content and is captured verbatim, so nested If/Choices structures ride
     * along inside the bodies untouched.
     *
     * Returns { branches, endIndex, terminated }:
     * - branches: [{ marker, body }] in document order. Empty bodies are
     *   kept as placeholders so branch N's body can never shift into branch
     *   N-1. When headerOwnsBody is true the first entry has marker null —
     *   the body that directly follows the header (an If's "then" body).
     * - endIndex: index of the end marker, or of the last command that still
     *   belongs to the structure when the end marker is missing.
     * - terminated: whether the end marker was actually found. Callers must
     *   not splice past endIndex when this is false.
     */
    /**
     * Put an edited Show Choices (`commands`, from its dialog) in place of the
     * one at `index`. Choice bodies stay in choice order; the cancel body
     * stays bound to the When Cancel marker, so a changed choice count cannot
     * move it into a choice. A kept body brings its own terminator, so the
     * dialog's empty one after that marker is dropped.
     */
    static replaceChoiceStructure(list, index, commands) {
        const header = list[index];
        const { branches, endIndex } = EventCommandList.collectBranchStructure(list, index, [402, 403], 404, false);
        const choiceBodies = [];
        const oldTexts = [];
        let cancelBody = null;
        for (const branch of branches) {
            if (branch.marker.code === 403) cancelBody = branch.body;
            else { choiceBodies.push(branch.body); oldTexts.push(String(branch.marker.parameters?.[1] ?? '')); }
        }
        const baseIndent = commands.length ? (commands[0].indent || 0) : 0;
        const keeps = EventCommandList.matchChoiceBodies(oldTexts,
            commands.filter(cmd => cmd.code === 402 && (cmd.indent || 0) === baseIndent).map(cmd => String(cmd.parameters?.[1] ?? '')));
        let choiceNumber = 0;
        list.splice(index, endIndex - index + 1);
        EventCommandList.rebaseInsertIndent(commands, header.indent || 0);
        const bodyIndent = (header.indent || 0) + 1;
        let insertPos = index;
        let keptTerminator = false;
        for (const cmd of commands) {
            if (cmd.code === 0 && keptTerminator) { keptTerminator = false; continue; }
            keptTerminator = false;
            list.splice(insertPos++, 0, cmd);
            let body = null;
            if (cmd.code === 402 && (cmd.indent || 0) === (header.indent || 0)) body = choiceBodies[keeps[choiceNumber++]] || null;
            else if (cmd.code === 403) body = cancelBody;
            if (body && body.length) {
                for (const nested of body) list.splice(insertPos++, 0, nested);
                const last = body[body.length - 1];
                keptTerminator = last.code === 0 && (last.indent || 0) === bodyIndent;
            }
        }
        return list;
    }

    static collectBranchStructure(list, headerIndex, markerCodes, endCode, headerOwnsBody) {
        const baseIndent = list[headerIndex].indent || 0;
        const branches = [];
        let current = null;
        if (headerOwnsBody) {
            current = { marker: null, body: [] };
            branches.push(current);
        }
        let endIndex = headerIndex;
        let terminated = false;
        for (let i = headerIndex + 1; i < list.length; i++) {
            const cmd = list[i];
            const indent = cmd.indent || 0;
            if (indent <= baseIndent) {
                if (indent === baseIndent && cmd.code === endCode) {
                    endIndex = i;
                    terminated = true;
                    break;
                }
                if (indent === baseIndent && markerCodes.includes(cmd.code)) {
                    current = { marker: cmd, body: [] };
                    branches.push(current);
                    endIndex = i;
                    continue;
                }
                // A foreign command at (or above) the header's level before
                // the end marker: the structure is truncated. Stop without
                // consuming it.
                break;
            }
            if (!current) break;
            current.body.push(cmd);
            endIndex = i;
        }
        return { branches, endIndex, terminated };
    }

    editCommand(index, page, pageIndex) {
        let command = page.list[index];
        if (!command || command.code === 0) return;

        if (command.code === 657) {
            const range = EventCommandList.contiguousBlockRange(page.list, index, 357, 657);
            if (!range) return;
            index = range.start;
            command = page.list[index];
        }

        // A continuation row edits its authored parent. Callers remap too,
        // but editCommand is the single door every path goes through, so a
        // bare 401/405/408 index handed straight in still opens the right
        // editor instead of the placeholder alert.
        if (command.code === 401 || command.code === 405 || command.code === 408) {
            index = this.findParentCommandIndex(index, page);
            command = page.list[index];
            if (!command) return;
        }

        const code = command.code;
        const rebaseReplacement = commands => this._rebaseInsertIndent(commands, command.indent || 0);
        const replaceSingle = editedCommand => {
            if (editedCommand) rebaseReplacement([editedCommand]);
            page.list[index] = editedCommand;
        };

        // Commands with no editable parameters — double-clicking is a no-op.
        // Insertion happens through the picker with `parameters: []`; there's
        // nothing to change after the fact, so don't fall through to the
        // "will be implemented" placeholder alert.
        if (NO_PARAM_EVENT_CODES.has(code)) return;

        // Battle Processing: its branch rows follow Can Escape and Can Lose;
        // a row that holds commands goes only once the author says so.
        if (code === 301) {
            this.battleProcessingEditor.show(command, (edited) => {
                if (!edited) return;
                EventCommandList.replaceBattleStart(page.list, index, BattleProcessingEditor.block(edited), { drop: true });
                this.refreshCommandList(page, pageIndex);
            }, undefined, { beforeStore: edited => this.confirmLostBranches(page.list, index, BattleProcessingEditor.block(edited)) });
            return;
        }

        // See SIMPLE_COMMAND_EDITORS: one editor, one command in, one back.
        const simple = EventCommandList.simpleCommandEditor(code);
        if (simple) {
            this[simple.editor].show(command, (edited) => {
                if (!edited) return;
                replaceSingle(edited);
                this.refreshCommandList(page, pageIndex);
            }, simple.options);
            return;
        }

        // Message commands (Show Text)
        if (code === 101) {
            // The whole run of consecutive boxes, not just this one. Each 101
            // carries its own face, name, background and position, so the
            // editor gets every header and hands back a replacement for the
            // entire run - which is what lets one dialog edit a conversation.
            const boxes = EventCommandList.messageBoxes();
            const run = boxes.collectRun(page.list, index);

            this.messageEditor.show({ boxes: run.boxes, activeIndex: run.activeIndex }, (commands) => {
                if (!commands || !commands.length) return;
                rebaseReplacement(commands);

                page.list.splice(run.startIndex, run.count);
                commands.forEach((cmd, i) => {
                    page.list.splice(run.startIndex + i, 0, cmd);
                });

                this.selectedIndices = [run.startIndex];
                this.refreshCommandList(page, pageIndex);
            });
            return;
        }

        // Show Choices command
        if (code === 102) {
            this.choicesEditor.show(command, (commands) => {
                if (commands && commands.length > 0) {
                    EventCommandList.replaceChoiceStructure(page.list, index, commands);
                    this.refreshCommandList(page, pageIndex);
                }
            }, { beforeStore: commands => this.confirmLostChoices(page.list, index, commands) });
            return;
        }

        // Comment command
        if (code === 108) {
            this.commentEditor.show(command, page.list, index, (commands) => {
                if (commands && commands.length > 0) {
                    rebaseReplacement(commands);
                    // Remove the comment command and all its 408 continuation lines
                    let removeCount = 1; // Start with the 108 command itself
                    for (let i = index + 1; i < page.list.length; i++) {
                        if (page.list[i].code === 408) {
                            removeCount++;
                        } else {
                            break;
                        }
                    }

                    // Remove old commands
                    page.list.splice(index, removeCount);

                    // Insert new commands
                    commands.forEach((cmd, i) => {
                        page.list.splice(index + i, 0, cmd);
                    });

                    this.refreshCommandList(page, pageIndex);
                }
            });
            return;
        }

        // Conditional Branch command
        if (code === 111) {
            // The row that ends a made loop belongs to its Loop (the row
            // above it): editing it as a condition would break the loop.
            if (EventCommandList.isMadeLoopCheck(page.list, index)) {
                this.editCommand(index - 1, page, pageIndex);
                return;
            }
            // Parse the structure up front: the "then" body follows the
            // header itself, the "else" body stays bound to its 411 marker.
            // The parse also tells the editor whether an Else branch exists
            // so its checkbox can reflect (and preserve) the current shape.
            // The modal is app-modal, so the list can't change underneath it.
            const { branches, endIndex } = EventCommandList.collectBranchStructure(
                page.list, index, [411], 412, true);
            const elseBranch = branches.find(b => b.marker && b.marker.code === 411);

            this.conditionalBranchEditor.show(command, (commands) => {
                if (commands && commands.length > 0) {
                    EventCommandList.replaceConditionalBranch(page.list, index, commands);
                    this.refreshCommandList(page, pageIndex);
                }
            }, {
                hasElse: !!elseBranch,
                beforeStore: commands => EventCommandList.confirmLostElse(page.list, index, commands)
            });
            return;
        }

        // Loop/Repeat Above commands
        if (code === 112 || code === 413) {
            const LoopClass = EventCommandList.loopEditorClass();
            const range = LoopClass.findBlockRange(page.list, index);
            if (!range) return;
            let start = range.start;
            let block = page.list.slice(start, range.end + 1);
            if (start > 0) {
                const candidate = page.list.slice(start - 1, range.end + 1);
                const parsed = LoopClass.parse(candidate);
                if (parsed && parsed.generated) {
                    start--;
                    block = candidate;
                }
            }
            this.loopEditor.show(block, (editedCommands) => {
                if (editedCommands && editedCommands.length > 0) {
                    rebaseReplacement(editedCommands);
                    page.list.splice(start, range.end - start + 1, ...editedCommands);
                    this.selectedIndices = [start + (editedCommands[0].code === 122 ? 1 : 0)];
                    this.refreshCommandList(page, pageIndex);
                }
            });
            return;
        }

        // Set Movement Route command
        if (code === 205) {
            this.setMovementRouteEditor.show(command, (editedCommand) => {
                if (editedCommand) {
                    // Replace the 205 header command
                    replaceSingle(editedCommand);
                    // Remove old 505 continuation entries
                    let removeCount = 0;
                    let scan = index + 1;
                    while (scan < page.list.length && page.list[scan].code === 505) {
                        removeCount++;
                        scan++;
                    }
                    if (removeCount > 0) {
                        page.list.splice(index + 1, removeCount);
                    }
                    // Insert new 505 entries from the updated moveRoute (skip end marker code 0)
                    const moveList = editedCommand.parameters[1].list;
                    let inserted = 0;
                    for (let i = 0; i < moveList.length; i++) {
                        if (moveList[i].code === 0) continue; // skip end marker
                        page.list.splice(index + 1 + inserted, 0, {
                            code: 505,
                            indent: editedCommand.indent || 0,
                            parameters: [moveList[i]]
                        });
                        inserted++;
                    }
                    this.refreshCommandList(page, pageIndex);
                }
            });
            return;
        }

        // Show Balloon Icon command
        if (code === 213) {
            const eventData = this.eventEditor ? this.eventEditor.currentEvent : null;
            this.balloonIconEditor.show(command, (editedCommand) => {
                if (editedCommand) {
                    replaceSingle(editedCommand);
                    this.refreshCommandList(page, pageIndex);
                }
            }, eventData);
            return;
        }

        // Plugin Command
        const reactorEditor = code === 357 && command.parameters && command.parameters[0] === 'RPGReactor'
            ? this._reactorCommandEditor(command.parameters[1]) : null;
        if (reactorEditor) {
            const battleStart = EventCommandList.isMapBattleStart(command);
            // Branch rows go with their commands only once the author has said so.
            let drop = false;
            const context = battleStart
                ? { beforeStore: async block => (drop = await this.confirmLostBranches(page.list, index, block)) }
                : (reactorEditor === this.videoSurfaceEditor ? this._videoSurfaceContext(page, pageIndex, index, true) : undefined);
            if (reactorEditor === this.camera3DEditor) this.camera3DEditor.listContext = { list: page.list, index, eventId: this.eventEditor && this.eventEditor.currentEvent ? this.eventEditor.currentEvent.id : 0 };
            reactorEditor.show(command, (editedCommand) => {
                if (EventCommandList.commandBlock(editedCommand).length > 0) {
                    if (battleStart) {
                        EventCommandList.replaceBattleStart(page.list, index, editedCommand, { drop });
                    } else {
                        EventCommandList.replaceContiguousBlock(
                            page.list, index, editedCommand, 357, 657);
                    }
                    this.refreshCommandList(page, pageIndex);
                }
            }, undefined, context);
            return;
        }
        if (code === 356 || code === 357) {
            const range = code === 357
                ? EventCommandList.contiguousBlockRange(page.list, index, 357, 657)
                : { start: index, end: index };
            const continuationCommands = range
                ? page.list.slice(range.start + 1, range.end + 1) : [];
            this.pluginCommandEditor.show(command, (commands) => {
                if (EventCommandList.commandBlock(commands).length > 0) {
                    EventCommandList.replaceContiguousBlock(
                        page.list, index, commands, code, 657);
                    this.refreshCommandList(page, pageIndex);
                }
            }, { continuationCommands });
            return;
        }

        // Script command
        if (code === 355) {
            const eventCall = EventCommandList.generatedCommand(command, 'eventCall');
            if (eventCall) {
                this.commonEventEditor.show(command, (editedCommand) => {
                    if (editedCommand) {
                        replaceSingle(editedCommand);
                        this.refreshCommandList(page, pageIndex);
                    }
                });
                return;
            }
            const pictureEditor = EventCommandList.pictureEditorFor(command, {
                show: this.showPictureEditor,
                move: this.movePictureEditor,
                erase: this.erasePictureEditor
            });
            if (pictureEditor) {
                const context = pictureEditor === this.movePictureEditor ? { commands: page.list, index } : undefined;
                pictureEditor.show(command, (editedCommand) => {
                    if (editedCommand) {
                        replaceSingle(editedCommand);
                        this.refreshCommandList(page, pageIndex);
                    }
                }, context);
                return;
            }
            this.scriptEditor.show(command, page.list, index, (commands) => {
                if (commands && commands.length > 0) {
                    rebaseReplacement(commands);
                    // Remove the script command and all its 655 continuation lines
                    let removeCount = 1; // Start with the 355 command itself
                    for (let i = index + 1; i < page.list.length; i++) {
                        if (page.list[i].code === 655) {
                            removeCount++;
                        } else {
                            break;
                        }
                    }

                    // Remove old commands
                    page.list.splice(index, removeCount);

                    // Insert new commands
                    commands.forEach((cmd, i) => {
                        page.list.splice(index + i, 0, cmd);
                    });

                    this.refreshCommandList(page, pageIndex);
                }
            });
            return;
        }

        // Audio commands
        if ([132, 133, 139, 241, 242, 245, 246, 249, 250, 251].includes(code)) {
            this.audioEditor.show(command, code, (editedCommand) => {
                replaceSingle(editedCommand);
                this.refreshCommandList(page, pageIndex);
            });
            return;
        }

        // Show Scrolling Text command
        if (code === 105) {
            const textLines = [];
            for (let i = index + 1; i < page.list.length; i++) {
                if (page.list[i].code === 405) {
                    textLines.push(page.list[i].parameters[0] || '');
                } else {
                    break;
                }
            }
            this.showScrollingTextEditor.show(command, (commands) => {
                if (commands && commands.length > 0) {
                    rebaseReplacement(commands);
                    let removeCount = 1;
                    for (let i = index + 1; i < page.list.length; i++) {
                        if (page.list[i].code === 405) {
                            removeCount++;
                        } else {
                            break;
                        }
                    }
                    page.list.splice(index, removeCount);
                    commands.forEach((cmd, i) => {
                        page.list.splice(index + i, 0, cmd);
                    });
                    this.refreshCommandList(page, pageIndex);
                }
            }, textLines);
            return;
        }

        // Move Picture command
        if (code === 232) {
            this.movePictureEditor.show(command, (editedCommand) => {
                if (editedCommand) {
                    replaceSingle(editedCommand);
                    this.refreshCommandList(page, pageIndex);
                }
            }, { commands: page.list, index });
            return;
        }

        // Shop Processing command (multi-command)
        if (code === 302) {
            this.shopProcessingEditor.show(command, (commands) => {
                if (commands && commands.length > 0) {
                    rebaseReplacement(commands);
                    let removeCount = 1;
                    for (let i = index + 1; i < page.list.length; i++) {
                        if (page.list[i].code === 605) {
                            removeCount++;
                        } else {
                            break;
                        }
                    }
                    page.list.splice(index, removeCount);
                    commands.forEach((cmd, i) => {
                        page.list.splice(index + i, 0, cmd);
                    });
                    this.refreshCommandList(page, pageIndex);
                }
            }, page.list, index);
            return;
        }

        // A branch row (When…, When Cancel, Else, If Win/Escape/Lose, End) edits the command it belongs to: its
        // header, the nearest one before it at the same indent.
        const headerCode = { 402: 102, 403: 102, 404: 102, 411: 111, 412: 111, 601: 301, 602: 301, 603: 301, 604: 301 }[command.code];
        if (headerCode) {
            for (let i = index - 1; i >= 0; i--) {
                const row = page.list[i];
                // If Win, If Escape, If Lose and their End also belong to Start Battle on Map.
                const owner = row && row.indent === command.indent
                    && (row.code === headerCode || (headerCode === 301 && EventCommandList.isMapBattleStart(row)));
                if (owner) { this.editCommand(i, page, pageIndex); return; }
                if (row && row.indent < command.indent) break;
            }
            return;
        }

        // For other commands, show placeholder
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const commandName = this.getCommandInfo(command).name;
        RRDialog.alert(`${tt('Edit command dialog for')} "${commandName}" ${tt('will be implemented for each command type.')}`, { title: commandName });
    }

    /**
     * Expand selection to include all related commands (continuation lines, branches, etc.)
     * @param {object} page - The current page
     * @returns {number[]} - Expanded indices
     */
    expandSelection(page) {
        const expanded = new Set();

        const addStructure = headerIndex => {
            const range = EventCommandList.structureRange(page.list, headerIndex);
            if (!range) return;
            for (let i = range.start; i <= range.end; i++) expanded.add(i);
        };
        // A marker selects the structure it belongs to; one whose header is
        // gone, or closed before it, goes on its own.
        const addOwner = (headerIndex, markerIndex) => {
            const range = headerIndex >= 0 ? EventCommandList.structureRange(page.list, headerIndex) : null;
            if (range && markerIndex <= range.end) addStructure(headerIndex);
            else expanded.add(markerIndex);
        };

        this.selectedIndices.forEach(index => {
            // The End and a body's terminator are not commands: selected on
            // their own they copy, cut and delete nothing.
            if (page.list[index]?.code === 0) return;
            const generatedLoop = EventCommandList.generatedLoopRangeContaining(page.list, index);
            if (generatedLoop) {
                for (let i = generatedLoop.start; i <= generatedLoop.end; i++) expanded.add(i);
                return;
            }
            const command = page.list[index];
            if (!command) return;
            const code = command.code;

            // For Show Text (101), include all 401 continuation lines
            if (code === 101) {
                expanded.add(index);
                for (let i = index + 1; i < page.list.length; i++) {
                    if (page.list[i].code === 401) {
                        expanded.add(i);
                    } else {
                        break;
                    }
                }
            }
            // For Comment (108), include all 408 continuation lines
            else if (code === 108) {
                expanded.add(index);
                for (let i = index + 1; i < page.list.length; i++) {
                    if (page.list[i].code === 408) {
                        expanded.add(i);
                    } else {
                        break;
                    }
                }
            }
            // Script and MZ plugin commands own immediately trailing rows.
            else if (code === 355 || code === 655 || code === 357 || code === 657) {
                const parentCode = code === 355 || code === 655 ? 355 : 357;
                const continuationCode = parentCode === 355 ? 655 : 657;
                const range = EventCommandList.contiguousBlockRange(
                    page.list, index, parentCode, continuationCode);
                if (range) {
                    for (let i = range.start; i <= range.end; i++) expanded.add(i);
                } else {
                    expanded.add(index);
                }
                // A Start Battle on Map goes with its branch rows.
                if (EventCommandList.isMapBattleStart(page.list[range ? range.start : index])) addStructure(range ? range.start : index);
            }
            // For Show Choices (102), include entire branch structure. The
            // End marker must sit at the header's indent — a nested choice
            // structure inside a branch body ends with its own deeper 404.
            else if (code === 102) {
                addStructure(index);
            }
            // For continuation lines, include parent AND all siblings
            else if (code === 401) {
                const parentIndex = this.findParentCommandIndex(index, page);
                expanded.add(parentIndex);
                // Add all 401 lines following the parent
                for (let i = parentIndex + 1; i < page.list.length; i++) {
                    if (page.list[i].code === 401) {
                        expanded.add(i);
                    } else {
                        break;
                    }
                }
            }
            else if (code === 408) {
                const parentIndex = this.findParentCommandIndex(index, page);
                expanded.add(parentIndex);
                // Add all 408 lines following the parent
                for (let i = parentIndex + 1; i < page.list.length; i++) {
                    if (page.list[i].code === 408) {
                        expanded.add(i);
                    } else {
                        break;
                    }
                }
            }
            // For Show Scrolling Text (105), include all 405 continuation lines
            else if (code === 105) {
                expanded.add(index);
                for (let i = index + 1; i < page.list.length; i++) {
                    if (page.list[i].code === 405) {
                        expanded.add(i);
                    } else {
                        break;
                    }
                }
            }
            // For Show Scrolling Text continuation (405), include parent and siblings
            else if (code === 405) {
                const parentIndex = this.findParentCommandIndex(index, page);
                expanded.add(parentIndex);
                for (let i = parentIndex + 1; i < page.list.length; i++) {
                    if (page.list[i].code === 405) {
                        expanded.add(i);
                    } else {
                        break;
                    }
                }
            }
            // For Shop Processing continuation (605), include parent and siblings
            else if (code === 605) {
                for (let i = index - 1; i >= 0; i--) {
                    if (page.list[i].code === 302) {
                        expanded.add(i);
                        for (let j = i + 1; j < page.list.length; j++) {
                            if (page.list[j].code === 605) {
                                expanded.add(j);
                            } else {
                                break;
                            }
                        }
                        break;
                    }
                }
            }
            // Block headers own their body markers: select the header's
            // whole structure through its matching end marker at the same
            // indent. An orphaned 413 ("Repeat Above") jumps execution
            // backwards unconditionally; an orphaned 411 swallows its body.
            else if ([111, 112].includes(code)) {
                addStructure(index);
            }
            else if ([411, 412, 413].includes(code)) {
                const headerCode = code === 413 ? 112 : 111;
                const markerIndent = command.indent || 0;
                let header = -1;
                for (let i = index - 1; i >= 0 && header < 0; i--) {
                    if (page.list[i].code === headerCode && (page.list[i].indent || 0) === markerIndent) header = i;
                }
                addOwner(header, index);
            }
            else if (code === 301) {
                // Only a "branch results" battle carries 601-604 markers;
                // a standalone 301 is a regular command.
                addStructure(index);
            }
            else if ([601, 602, 603, 604].includes(code)) {
                const markerIndent = command.indent || 0;
                let header = -1;
                for (let i = index - 1; i >= 0 && header < 0; i--) {
                    const owns = page.list[i].code === 301 || EventCommandList.isMapBattleStart(page.list[i]);
                    if (owns && (page.list[i].indent || 0) === markerIndent) header = i;
                }
                addOwner(header, index);
            }
            // For branch markers inside choices, don't copy individually
            else if ([402, 403, 404].includes(code)) {
                // Find the parent 102: it sits at the marker's own indent.
                // Walking back, only this structure's other markers can
                // appear at that indent (bodies sit deeper) — anything else
                // means the structure is malformed, so leave the row alone
                // rather than grab an unrelated earlier choice block.
                const markerIndent = command.indent || 0;
                let header = -1;
                for (let i = index - 1; i >= 0; i--) {
                    const prev = page.list[i];
                    const prevIndent = prev.indent || 0;
                    if (prevIndent > markerIndent) continue;
                    if (prevIndent < markerIndent) break;
                    if (prev.code === 102) {
                        header = i;
                        break;
                    }
                    if (prev.code !== 402 && prev.code !== 403) break;
                }
                addOwner(header, index);
            }
            else {
                // A regular command, with the rows that belong to it (a
                // Move Route's steps, a shop's goods).
                const family = EventCommandList.rowFamily(code);
                const range = family
                    ? EventCommandList.contiguousBlockRange(page.list, index, family[0], family[1]) : null;
                if (range) {
                    for (let i = range.start; i <= range.end; i++) expanded.add(i);
                } else {
                    expanded.add(index);
                }
            }
        });

        return Array.from(expanded).sort((a, b) => a - b);
    }

    async cutCommands(page, pageIndex) {
        const targetPage = this.currentPage;
        const selected = [...this.selectedIndices];
        const listSnapshot = JSON.stringify(page.list);
        const wrote = await this.copyCommands(page, pageIndex);
        if (!wrote) {
            await RRDialog.alert(window.I18n?.t('db.clipboardWriteFailed') || 'Could not write data to the clipboard.', {
                title: window.I18n ? window.I18n.tText('Cut') : 'Cut',
                kind: 'error'
            });
            return;
        }
        if (this.currentPage !== targetPage || targetPage !== page
            || JSON.stringify(page.list) !== listSnapshot
            || selected.length !== this.selectedIndices.length
            || selected.some((index, i) => index !== this.selectedIndices[i])) return;
        this.deleteCommands(page, pageIndex);
    }

    copyCommands(page, pageIndex) {
        // Expand selection to include related commands
        const expandedIndices = this.expandSelection(page);
        // Nothing but the End selected: leave the clipboard as it is.
        if (expandedIndices.length === 0) return Promise.resolve(true);
        this.clipboard = expandedIndices.map(i => JSON.parse(JSON.stringify(page.list[i])));
        if (typeof ReactorClipboard !== 'undefined') {
            return ReactorClipboard.write('eventCommands', { commands: this.clipboard });
        }
        console.debug('Copied', this.clipboard.length, 'commands:', this.clipboard.map(c => `${c.code}(${c.parameters})`).join(', '));
        return Promise.resolve(true);
    }

    async pasteCommands(page, pageIndex) {
        const targetPage = this.currentPage;
        const selected = [...this.selectedIndices];
        const listSnapshot = JSON.stringify(page.list);
        let commands = null;
        if (typeof ReactorClipboard !== 'undefined') {
            const clipboardData = await ReactorClipboard.read('eventCommands');
            commands = clipboardData?.payload?.commands || null;
        } else {
            commands = this.clipboard;
        }
        if (this.currentPage !== targetPage || (targetPage && targetPage !== page)
            || JSON.stringify(page.list) !== listSnapshot
            || selected.length !== this.selectedIndices.length
            || selected.some((index, i) => index !== this.selectedIndices[i])) return;

        const pasted = EventCommandList.pasteableCommands(commands);
        if (pasted.length === 0) {
            await RRDialog.alert(window.I18n ? window.I18n.tText('No event commands in clipboard to paste.') : 'No event commands in clipboard to paste.', {
                title: window.I18n ? window.I18n.tText('Paste') : 'Paste'
            });
            return;
        }

        EventCommandList.ensureTerminator(page.list);
        // Above the selection, where a new command goes too, in every command list (owner, 2026-12-03: one rule
        // everywhere; 2026-12-13: above, as in RPG Maker, not below). The selection stays on its rows.
        const insertIndex = EventCommandList.insertAboveIndex(page.list, selected);
        this._rebaseInsertIndent(pasted, EventCommandList.insertionIndent(page.list, insertIndex));
        pasted.forEach((cmd, i) => {
            page.list.splice(insertIndex + i, 0, cmd);
        });
        this.selectedIndices = EventCommandList.selectionAfterInsert(selected, insertIndex, pasted.length);

        this.refreshCommandList(page, pageIndex);
    }

    deleteCommands(page, pageIndex) {
        // Expand selection to include related commands. A deleted block
        // takes its bodies' terminators with it; the list keeps its End.
        EventCommandList.removeCommands(page.list, this.expandSelection(page));

        this.selectedIndices = [];
        this.refreshCommandList(page, pageIndex);
    }

    copyAsText(page) {
        const text = page.list.map((cmd, i) => {
            const info = this.getCommandInfo(cmd);
            return `${String(i + 1).padStart(3, '0')}: ${info.name} ${info.description}`;
        }).join('\n');

        navigator.clipboard.writeText(text);
        console.debug('Copied as text');
    }

    copyAsHTML(page) {
        const escapeHtml = typeof globalThis.rrEscapeHtml === 'function'
            ? globalThis.rrEscapeHtml
            : require('../utils/HtmlEscape.js');
        const html = '<pre>' + page.list.map((cmd, i) => {
            const info = this.getCommandInfo(cmd);
            return `<span style="color: ${info.color}">${String(i + 1).padStart(3, '0')}: ${escapeHtml(info.name)}</span> ${escapeHtml(info.description)}`;
        }).join('\n') + '</pre>';

        navigator.clipboard.writeText(html);
        console.debug('Copied as HTML');
    }

    /**
     * Repair orphaned 505 entries - 505 commands not preceded by a 205 parent.
     * Collects consecutive orphaned 505s into a group and synthesizes a 205 parent.
     */
    _repairOrphaned505s(page) {
        if (!page || !page.list) return false;

        let repaired = false;
        let i = 0;

        while (i < page.list.length) {
            const cmd = page.list[i];

            // If we find a valid 205, skip it and clean up any code-0 end marker 505s
            if (cmd.code === 205) {
                i++;
                while (i < page.list.length && page.list[i].code === 505) {
                    // Remove 505s that are just end markers (code 0)
                    if (page.list[i].parameters[0] && page.list[i].parameters[0].code === 0) {
                        page.list.splice(i, 1);
                        repaired = true;
                    } else {
                        i++;
                    }
                }
                continue;
            }

            // If we find a 505 without a preceding 205, it's orphaned
            if (cmd.code === 505) {
                const orphanStart = i;
                const moveCommands = [];

                // Collect all consecutive orphaned 505s
                const orphanCount = (() => {
                    let count = 0;
                    while (i < page.list.length && page.list[i].code === 505) {
                        const moveCmd = page.list[i].parameters[0];
                        if (moveCmd && moveCmd.code !== 0) { // skip end markers
                            moveCommands.push(moveCmd);
                        }
                        count++;
                        i++;
                    }
                    return count;
                })();

                // Ensure the move list ends with an end marker (code 0)
                moveCommands.push({ code: 0 });

                // Synthesize a 205 parent command
                const indent = page.list[orphanStart].indent || 0;
                const synthetic205 = {
                    code: 205,
                    indent: indent,
                    parameters: [-1, {
                        repeat: false,
                        skippable: false,
                        wait: true,
                        list: moveCommands
                    }]
                };

                // Remove the orphaned 505s and replace with 205 + clean 505s
                page.list.splice(orphanStart, orphanCount, synthetic205);
                // Re-insert 505s for actual move commands only (no end marker)
                let ins = 0;
                for (const mc of moveCommands) {
                    if (mc.code === 0) continue;
                    page.list.splice(orphanStart + 1 + ins, 0, {
                        code: 505,
                        indent: indent,
                        parameters: [mc]
                    });
                    ins++;
                }
                // Advance past the inserted 205 + its 505 children
                i = orphanStart + 1 + ins;

                repaired = true;
                console.debug(`Repaired ${moveCommands.length} orphaned 505 entries at index ${orphanStart} by inserting synthetic 205`);
                continue;
            }

            i++;
        }

        return repaired;
    }

    /**
     * Refresh the command list display
     */
    refreshCommandList(page, pageIndex) {
        const restoreFocus = this._commandListRoot?.contains(document.activeElement);
        // Repair any orphaned 505 entries before rendering
        if (page) {
            this._repairOrphaned505s(page);
            // The folds are stored by row number: written again whenever the rows may have moved, or
            // a block folded before an edit above it came back unfolded.
            if (this._collapseHydratedList === page.list) this.persistCollapsedBlocks(page);
        }

        const container = document.querySelector('.event-contents-area');
        if (container) {
            // The rows are rebuilt; the list stays where it was scrolled to.
            const scrollTop = container.scrollTop;
            this.eventEditor.updateContentsColumn();
            container.scrollTop = scrollTop;
            if (restoreFocus) this._commandListRoot?.focus({ preventScroll: true });
        }
    }
}

// Export
if (typeof module !== 'undefined' && module.exports) {
    module.exports = EventCommandList;
}
