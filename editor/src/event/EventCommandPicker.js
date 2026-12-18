/**
 * EventCommandPicker - Modal for selecting event commands
 */
class EventCommandPicker {
    constructor() {
        this.modal = null;
        this.callback = null;
        this.currentTab = 0;

        // Define all command categories and their commands
        this.commandData = {
            tab1: {
                name: 'Message & Flow',
                columns: [
                    {
                        sections: [
                            {
                                title: 'Message',
                                commands: [
                                    { name: 'Show Text', code: 101 },
                                    { name: 'Show Choices', code: 102 },
                                    { name: 'Input Number', code: 103 },
                                    { name: 'Select Item', code: 104 },
                                    { name: 'Show Scrolling Text', code: 105 }
                                ]
                            },
                            {
                                title: 'Game Progression',
                                commands: [
                                    { name: 'Control Switches', code: 121 },
                                    { name: 'Control Variables', code: 122 },
                                    { name: 'Control Self Switch', code: 123 },
                                    { name: 'Control Timer', code: 124 }
                                ]
                            },
                            {
                                title: 'Flow Control',
                                commands: [
                                    { name: 'Conditional Branch', code: 111 },
                                    { name: 'Once', code: 111, reactor: 'Once' },
                                    { name: 'Loop', code: 112 },
                                    { name: 'Break Loop', code: 113 },
                                    { name: 'Exit Event Processing', code: 115 },
                                    { name: 'Common Event', code: 117 },
                                    { name: 'Label', code: 118 },
                                    { name: 'Jump to Label', code: 119 },
                                    { name: 'Comment', code: 108 }
                                ]
                            }
                        ]
                    },
                    {
                        sections: [
                            {
                                title: 'Party',
                                commands: [
                                    { name: 'Change Gold', code: 125 },
                                    { name: 'Change Items', code: 126 },
                                    { name: 'Change Weapons', code: 127 },
                                    { name: 'Change Armors', code: 128 },
                                    { name: 'Change Party Members', code: 129 }
                                ]
                            },
                            {
                                title: 'Actor',
                                commands: [
                                    { name: 'Change HP', code: 311 },
                                    { name: 'Change MP', code: 312 },
                                    { name: 'Change TP', code: 326 },
                                    { name: 'Change State', code: 313 },
                                    { name: 'Recover All', code: 314 },
                                    { name: 'Change EXP', code: 315 },
                                    { name: 'Change Level', code: 316 },
                                    { name: 'Change Parameter', code: 317 },
                                    { name: 'Change Skill', code: 318 },
                                    { name: 'Change Equipment', code: 319 },
                                    { name: 'Change Name', code: 320 },
                                    { name: 'Change Class', code: 321 },
                                    { name: 'Change Nickname', code: 324 },
                                    { name: 'Change Profile', code: 325 }
                                ]
                            }
                        ]
                    }
                ]
            },
            tab2: {
                name: 'Map & Screen',
                columns: [
                    {
                        sections: [
                            {
                                title: 'Movement',
                                commands: [
                                    { name: 'Transfer Player', code: 201 },
                                    { name: 'Set Vehicle Location', code: 202 },
                                    { name: 'Set Event Location', code: 203 },
                                    { name: 'Scroll Map', code: 204 },
                                    { name: 'Set Movement Route', code: 205 },
                                    { name: 'Get on/off Vehicle', code: 206 }
                                ]
                            },
                            {
                                title: 'Character',
                                commands: [
                                    { name: 'Change Transparency', code: 211 },
                                    { name: 'Change Player Followers', code: 216 },
                                    { name: 'Gather Followers', code: 217 },
                                    { name: 'Show Animation', code: 212 },
                                    { name: 'Show Balloon Icon', code: 213 },
                                    { name: 'Erase Event', code: 214 }
                                ]
                            },
                            {
                                title: 'Picture',
                                commands: [
                                    { name: 'Show Picture', code: 231 },
                                    { name: 'Move Picture', code: 232 },
                                    { name: 'Rotate Picture', code: 233 },
                                    { name: 'Tint Picture', code: 234 },
                                    { name: 'Erase Picture', code: 235 }
                                ]
                            }
                        ]
                    },
                    {
                        sections: [
                            {
                                title: 'Timing',
                                commands: [
                                    { name: 'Wait', code: 230 }
                                ]
                            },
                            {
                                title: 'Screen',
                                commands: [
                                    { name: 'Fadeout Screen', code: 221 },
                                    { name: 'Fadein Screen', code: 222 },
                                    { name: 'Tint Screen', code: 223 },
                                    { name: 'Flash Screen', code: 224 },
                                    { name: 'Shake Screen', code: 225 },
                                    { name: 'Set Weather Effect', code: 236 }
                                ]
                            },
                            {
                                title: 'Audio & Video',
                                commands: [
                                    { name: 'Play BGM', code: 241 },
                                    { name: 'Fadeout BGM', code: 242 },
                                    { name: 'Save BGM', code: 243 },
                                    { name: 'Replay BGM', code: 244 },
                                    { name: 'Play BGS', code: 245 },
                                    { name: 'Fadeout BGS', code: 246 },
                                    { name: 'Play ME', code: 249 },
                                    { name: 'Play SE', code: 250 },
                                    { name: 'Stop SE', code: 251 },
                                    { name: 'Play Movie', code: 261 }
                                ]
                            }
                        ]
                    }
                ]
            },
            tab3: {
                name: 'Battle & System',
                columns: [
                    {
                        sections: [
                            {
                                title: 'Scene Control',
                                commands: [
                                    { name: 'Battle Processing', code: 301 },
                                    { name: 'Start Battle on Map', code: 357, reactor: 'StartMapBattle', feature: 'mapBattles' },
                                    { name: 'Shop Processing', code: 302 },
                                    { name: 'Name Input Processing', code: 303 },
                                    { name: 'Open Menu Screen', code: 351 },
                                    { name: 'Open Save Screen', code: 352 },
                                    { name: 'Game Over', code: 353 },
                                    { name: 'Return to Title Screen', code: 354 }
                                ]
                            },
                            {
                                title: 'System Settings',
                                commands: [
                                    { name: 'Change Battle BGM', code: 132 },
                                    { name: 'Change Victory ME', code: 133 },
                                    { name: 'Change Save Access', code: 134 },
                                    { name: 'Change Menu Access', code: 135 },
                                    { name: 'Change Encounter', code: 136 },
                                    { name: 'Change Formation Access', code: 137 },
                                    { name: 'Change Window Color', code: 138 },
                                    { name: 'Change Defeat ME', code: 139 },
                                    { name: 'Change Vehicle BGM', code: 140 },
                                    { name: 'Change Actor Images', code: 322 },
                                    { name: 'Change Vehicle Image', code: 323 }
                                ]
                            }
                        ]
                    },
                    {
                        sections: [
                            {
                                title: 'Map',
                                commands: [
                                    { name: 'Change Map Name Display', code: 281 },
                                    { name: 'Change Tileset', code: 282 },
                                    { name: 'Change Battle Background', code: 283 },
                                    { name: 'Change Parallax', code: 284 },
                                    { name: 'Get Location Info', code: 285 }
                                ]
                            },
                            {
                                title: 'Battle',
                                commands: [
                                    { name: 'Change Enemy HP', code: 331 },
                                    { name: 'Change Enemy MP', code: 332 },
                                    { name: 'Change Enemy TP', code: 342 },
                                    { name: 'Change Enemy State', code: 333 },
                                    { name: 'Enemy Recover All', code: 334 },
                                    { name: 'Enemy Appear', code: 335 },
                                    { name: 'Enemy Transform', code: 336 },
                                    { name: 'Change Enemy Equipment', code: 357, reactor: 'ChangeEnemyEquipment', feature: 'enemyEquipment' },
                                    { name: 'Change Enemy Items', code: 357, reactor: 'ChangeEnemyItems', feature: 'enemyItems' },
                                    { name: 'Show Battle Animation', code: 337 },
                                    { name: 'Force Action', code: 339 },
                                    { name: 'Abort Battle', code: 340 }
                                ]
                            },
                            {
                                title: 'Advanced',
                                commands: [
                                    { name: 'Script', code: 355 },
                                    { name: 'Plugin Command', code: 356 }
                                ]
                            }
                        ]
                    }
                ]
            },
            tab4: {
                name: 'Reactor',
                // Two columns of 16 commands under 4 headings each, so the tab fits without a scrollbar like the others.
                columns: [
                    {
                        sections: [
                            {
                                title: '3D',
                                commands: [
                                    { name: 'Play Model Animation', code: 357, reactor: 'PlayModelAnimation' },
                                    { name: 'Set Model Animation Speed', code: 357, reactor: 'SetModelAnimationSpeed' },
                                    { name: 'Play 3D Effect', code: 357, reactor: 'PlayModelEffect' },
                                    { name: 'Speak 3D Dialogue', code: 357, reactor: 'SpeakModel3D' },
                                    { name: 'Change 3D Camera', code: 357, reactor: 'ChangeCamera3D' },
                                    { name: 'Transform 3D Model', code: 357, reactor: 'TransformModel3D' }
                                ]
                            },
                            {
                                title: 'Party Followers',
                                commands: [
                                    { name: 'Change Follower Formation', code: 357, reactor: 'ChangeFollowerFormation' },
                                    { name: 'Follower Orders', code: 357, reactor: 'FollowerOrders' }
                                ]
                            },
                            {
                                title: 'User Interfaces',
                                commands: [
                                    { name: 'Call User Interface', code: 357, reactor: 'CallUserInterface' }
                                ]
                            },
                            {
                                // Not 3D-specific: waits, and later the quest
                                // system's commands, live under Game Flow.
                                title: 'Game Flow',
                                commands: [
                                    { name: 'Scoped Wait', code: 357, reactor: 'ScopedWait' },
                                    { name: 'Quest', code: 357, reactor: 'QuestSet', feature: 'quests' },
                                    { name: 'Quest Objective', code: 357, reactor: 'QuestObjective', feature: 'quests' },
                                    { name: 'Quest Reward', code: 357, reactor: 'QuestReward', feature: 'quests' },
                                    { name: 'Open Quest Log', code: 357, reactor: 'OpenQuestLog', feature: 'quests' },
                                    { name: 'Steam Achievement', code: 357, reactor: 'SteamAchievement' },
                                    { name: 'Character Creation', code: 357, reactor: 'CharacterCreation' }
                                ]
                            }
                        ]
                    },
                    {
                        sections: [
                            {
                                title: 'Vehicles',
                                commands: [
                                    { name: 'Get On Reactor Vehicle', code: 357, reactor: 'GetOnVehicle' },
                                    { name: 'Get Off Reactor Vehicle', code: 357, reactor: 'GetOffVehicle' }
                                ]
                            },
                            {
                                title: 'Lighting',
                                commands: [
                                    { name: 'Switch Light', code: 357, reactor: 'LightSwitch' },
                                    { name: 'Transform Light', code: 357, reactor: 'TransformLight' },
                                    { name: 'Change Ambient Light', code: 357, reactor: 'AmbientLight' }
                                ]
                            },
                            {
                                title: 'Media Surfaces',
                                commands: [
                                    { name: 'Show Media Surface', code: 357, reactor: 'ShowVideoSurface' },
                                    { name: 'Transform Media Surface', code: 357, reactor: 'TransformVideoSurface' },
                                    { name: 'Stop Media Surface', code: 357, reactor: 'StopVideoSurface' }
                                ]
                            },
                            {
                                title: 'Battles on the Map',
                                commands: [
                                    { name: 'Start Battle on Map', code: 357, reactor: 'StartMapBattle', feature: 'mapBattles' },
                                    { name: 'Spawn Unit', code: 357, reactor: 'SpawnUnit', feature: 'mapBattles' },
                                    { name: 'Change Unit Side', code: 357, reactor: 'ChangeUnitSide', feature: 'mapBattles' },
                                    { name: 'Remove Unit', code: 357, reactor: 'RemoveUnit', feature: 'mapBattles' },
                                    { name: 'End Battle on Map', code: 357, reactor: 'EndMapBattle', feature: 'mapBattles' },
                                    { name: 'Change Battle Goal', code: 357, reactor: 'ChangeBattleGoal', feature: 'mapBattles' },
                                    { name: 'Change Battle Mode', code: 357, reactor: 'ChangeBattleMode', feature: 'mapBattles' },
                                    { name: 'Set Terrain Cost', code: 357, reactor: 'SetTerrainCost', feature: 'mapBattles' }
                                ]
                            }
                        ]
                    }
                ]
            }
        };
    }

    _t(key, params = {}) {
        return typeof window !== 'undefined' && window.I18n ? window.I18n.t(key, params) : key;
    }

    _text(text) {
        return typeof window !== 'undefined' && window.I18n?.tText ? window.I18n.tText(text) : text;
    }

    _commandName(name) {
        return typeof window !== 'undefined' && window.I18n?.tEventCommandName ? window.I18n.tEventCommandName(name) : name;
    }

    _sectionName(name) {
        return typeof window !== 'undefined' && window.I18n?.tEventSectionName ? window.I18n.tEventSectionName(name) : name;
    }

    /**
     * Show the command picker
     */
    /**
     * `options.context` (or the picker's own `fixedContext`): 'troop' for a troop's battle event, where the commands that act on the map
     * (EventCommandPicker.MAP_ONLY) are not on offer: in a battle they do nothing.
     */
    show(callback, options) {
        this.callback = callback;
        this.context = (options && options.context) === 'troop' || this.fixedContext === 'troop' ? 'troop' : 'map';

        if (!this.modal) {
            this.createModal();
            if (typeof window !== 'undefined') window.addEventListener('rr-language-changed', () => {
                if (this.modal?.style.display === 'flex') this.renderContent();
            });
        }

        this.query = '';
        this.renderContent();
        this.modal.style.display = 'flex';
        const trap = window.RRKeyboardNavigation?.modal(this.modal, {
            onEscape: () => this.close(),
            container: () => this.modal.querySelector('.command-picker-container') || this.modal
        });
        trap?.enter();
        this.modal.querySelector('.command-picker-search')?.focus({ preventScroll: true });
    }

    /**
     * Create modal structure
     */
    createModal() {
        this.modal = document.createElement('div');
        this.modal.className = 'event-command-picker-modal';
        this.modal.style.cssText = `
            display: none;
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background-color: rgba(0, 0, 0, 0.7);
            z-index: 10003;
            justify-content: center;
            align-items: center;
        `;

        const container = document.createElement('div');
        container.className = 'command-picker-container';
        container.style.cssText = `
            background-color: var(--color-bg-panel);
            border: 1px solid var(--color-border);
            border-radius: 6px;
            width: min(850px, calc(100vw - 24px));
            height: 90vh;
            max-height: 900px;
            display: flex;
            flex-direction: column;
            box-shadow: 0 4px 20px rgba(0, 0, 0, 0.5);
        `;

        this.modal.appendChild(container);

        // A click on the backdrop does not close the dialog: an accidental
        // click beside it must never cost in-progress work. Close deliberately.

        document.body.appendChild(this.modal);
    }

    /**
     * Render modal content
     */
    renderContent() {
        const container = this.modal.querySelector('.command-picker-container');
        container.innerHTML = '';

        // Header
        const header = document.createElement('div');
        // The dialog's frame in the theme (owner, 2026-11-22): the header's accent strip, tabs like the Plugin Manager's
        // and the Character Builder's, a themed search and scrollbar, each section a card under an accent header.
        header.className = 'rr-modal-header ecp-head';
        header.innerHTML = `
            <div class="rr-modal-title">${this._t('event.selectCommand')}</div>
            <button class="rr-modal-close close-btn" type="button">×</button>
        `;
        container.appendChild(header);

        header.querySelector('.close-btn').addEventListener('click', () => this.close());

        // Tabs
        const tabBar = document.createElement('div');
        tabBar.className = 'rr-plugin-tabs ecp-tabs';
        tabBar.setAttribute('role', 'tablist');

        const tabs = ['tab1', 'tab2', 'tab3', 'tab4'];
        tabs.forEach((tabKey, index) => {
            const tab = document.createElement('button');
            tab.type = 'button';
            tab.className = 'rr-plugin-tab' + (index === this.currentTab && !this.query ? ' is-active' : '');
            tab.setAttribute('role', 'tab');
            tab.setAttribute('aria-selected', String(index === this.currentTab && !this.query));
            tab.textContent = this._sectionName(this.commandData[tabKey].name);

            tab.dataset.commandTab = String(index);
            tab.addEventListener('click', () => {
                this.currentTab = index;
                // A search shows every tab's matches: choosing a tab leaves the search for that tab's own list.
                this.query = '';
                this.renderContent();
                // The redraw replaced the tab that held the focus: the new one takes it, so Escape and Tab still answer.
                this.modal.querySelector(`[data-command-tab="${index}"]`)?.focus({ preventScroll: true });
            });

            tabBar.appendChild(tab);
        });

        // Find a command by name across every tab: the list has grown past a glance.
        const search = document.createElement('input');
        search.type = 'search';
        search.className = 'command-picker-search ecp-search';
        search.placeholder = this._text('Search commands');
        search.setAttribute('aria-label', this._text('Search commands'));
        search.value = this.query || '';
        search.addEventListener('input', () => {
            this.query = search.value;
            this._fillCommands(contentArea);
            // A search shows every tab's matches: no tab is the one shown while it lasts.
            tabBar.querySelectorAll('.rr-plugin-tab').forEach(tab => {
                const on = !this.query && Number(tab.dataset.commandTab) === this.currentTab;
                tab.classList.toggle('is-active', on);
                tab.setAttribute('aria-selected', String(on));
            });
        });
        search.addEventListener('keydown', e => {
            if (e.key !== 'Enter') return;
            const first = contentArea.querySelector('[data-command-pick]');
            if (first) { e.preventDefault(); first.click(); }
        });
        // In a box of its own with a magnifier, set off from the tab bar it sits in.
        const searchBox = document.createElement('label');
        searchBox.className = 'ecp-search-box';
        searchBox.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><line x1="16.5" y1="16.5" x2="21" y2="21"></line></svg>';
        searchBox.appendChild(search);
        tabBar.appendChild(searchBox);

        container.appendChild(tabBar);

        // Content area with columns
        const contentArea = document.createElement('div');
        contentArea.className = 'ecp-content rr-accent-scrollbar';

        this._fillCommands(contentArea);

        container.appendChild(contentArea);

        // Footer
        const footer = document.createElement('div');
        footer.className = 'rr-modal-footer ecp-foot';
        footer.innerHTML = `
            <button class="cancel-btn rr-btn-secondary">${this._t('common.cancel')}</button>
        `;
        container.appendChild(footer);

        footer.querySelector('.cancel-btn').addEventListener('click', () => this.close());
    }

    /**
     * Reactor commands that only act on the map: the game ignores them while a battle on the battle screen
     * runs (models and the camera of the map, a user interface, the quest log and character creation scenes,
     * a battle on the map, a media surface placed on the map).
     */
    static get MAP_ONLY() {
        return ['PlayModelAnimation', 'SetModelAnimationSpeed', 'PlayModelEffect', 'TransformModel3D', 'ChangeCamera3D',
            'CallUserInterface', 'OpenQuestLog', 'CharacterCreation', 'StartMapBattle', 'ShowVideoSurface', 'TransformVideoSurface'];
    }

    /** Whether a command is on offer here: not a map-only one on a troop page, and its Reactor Feature on. */
    _available(command) {
        if (this.context === 'troop' && command.reactor && EventCommandPicker.MAP_ONLY.includes(command.reactor)) return false;
        // Nor the stock ones with nobody to act on in a battle (a route or a balloon for a map character),
        // or that would start a battle inside the battle.
        if (this.context === 'troop' && !command.reactor && [205, 213, 301].includes(command.code)) return false;
        if (!command.feature || typeof window === 'undefined' || !window.ReactorFeatures) return true;
        const system = window.reactor?.projectController?.databaseManager?.getSystem?.() || {};
        return window.ReactorFeatures.on(command.feature, system);
    }

    /** The commands a search matches, by section across every tab (English and shown names, and section names). */
    matches(query) {
        const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
        if (!words.length) return null;
        const out = [];
        for (const key of ['tab1', 'tab2', 'tab3', 'tab4']) {
            for (const column of this.commandData[key].columns) for (const section of column.sections) {
                const sectionText = (section.title + ' ' + this._sectionName(section.title)).toLowerCase();
                const commands = section.commands.filter(command => this._available(command)).filter(command => {
                    const text = (command.name + ' ' + this._commandName(command.name) + ' ' + sectionText).toLowerCase();
                    return words.every(w => text.includes(w));
                });
                if (commands.length) out.push({ title: section.title, commands });
            }
        }
        return out;
    }

    /** The current tab's columns, or with a search, every matching command grouped by its section. */
    _fillCommands(contentArea) {
        contentArea.innerHTML = '';
        const found = this.matches(this.query);
        const columns = found
            ? [0, 1, 2].map(k => ({ sections: found.filter((_, i) => i % 3 === k) })).filter(c => c.sections.length)
            : this.commandData[['tab1', 'tab2', 'tab3', 'tab4'][this.currentTab]].columns;
        if (found && !found.length) {
            const none = document.createElement('div');
            none.textContent = this._text('No commands match.');
            none.style.cssText = 'color: var(--color-text-muted); font-size: 12px; padding: 8px;';
            contentArea.appendChild(none);
            return;
        }
        columns.forEach(column => {
            const columnDiv = document.createElement('div');
            columnDiv.className = 'ecp-column';
            column.sections.forEach(section => columnDiv.appendChild(this.createSection(section)));
            contentArea.appendChild(columnDiv);
        });
    }

    /**
     * Create a section with commands
     */
    createSection(section) {
        const sectionDiv = document.createElement('div');
        sectionDiv.className = 'lit-section ecp-section';
        // A section with nothing on offer here (every command of it hidden) is not drawn as an empty box.
        if (!section.commands.some(command => this._available(command))) { sectionDiv.style.display = 'none'; return sectionDiv; }

        const title = document.createElement('div');
        title.className = 'lit-section-header';
        title.textContent = this._sectionName(section.title);
        sectionDiv.appendChild(title);
        const body = document.createElement('div');
        body.className = 'lit-section-body ecp-section-body';
        sectionDiv.appendChild(body);

        section.commands.filter(command => this._available(command)).forEach(command => {
            const commandBtn = document.createElement('button');
            commandBtn.type = 'button';
            commandBtn.className = 'ecp-command';
            commandBtn.textContent = this._commandName(command.name);

            commandBtn.dataset.commandPick = String(command.code);
            commandBtn.addEventListener('click', () => {
                if (this.callback) {
                    this.callback(command);
                }
                this.close();
            });

            body.appendChild(commandBtn);
        });

        return sectionDiv;
    }

    /**
     * Close the modal
     */
    close() {
        if (this.modal) {
            this.modal.style.display = 'none';
            this.modal._rrModalKeys?.leave();
        }
    }
}

// Export
if (typeof module !== 'undefined' && module.exports) {
    module.exports = EventCommandPicker;
}
