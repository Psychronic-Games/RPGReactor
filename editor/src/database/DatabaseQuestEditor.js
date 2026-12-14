/**
 * DatabaseQuestEditor - Database > Quests.
 *
 * A quest is a record in data/ReactorQuests.json (Reactor's own file, beside the
 * MZ database): who gives it and where, a description, objectives and
 * rewards that can start hidden, and the rules that make it appear and
 * complete. The runtime (reactor_quests.js) reads this shape as it is.
 */
class DatabaseQuestEditor {
    /**
     * How many Quest Objective / Quest Reward commands name one of `places` (1-based rows of `list`:
     * 'objectives' or 'rewards') of quest `questId`: in the Database's common events and troops, and in
     * `map` (the open map) when given. Commands that say "All" are not counted.
     */
    static rowReferences(databaseManager, map, questId, list, places) {
        const name = list === 'rewards' ? 'QuestReward' : 'QuestObjective', key = list === 'rewards' ? 'reward' : 'objective';
        const wanted = new Set(places.map(Number));
        let count = 0;
        const scan = commands => {
            for (const command of Array.isArray(commands) ? commands : []) {
                if (!command || command.code !== 357) continue;
                const p = command.parameters || [], args = p[3] && typeof p[3] === 'object' ? p[3] : {};
                if (p[0] === 'RPGReactor' && p[1] === name && String(args.questId) === String(questId) && wanted.has(Number(args[key]))) count++;
            }
        };
        const data = databaseManager && databaseManager.data ? databaseManager.data : {};
        for (const event of data.commonEvents || []) if (event) scan(event.list);
        for (const troop of data.troops || []) for (const page of (troop && troop.pages) || []) scan(page && page.list);
        for (const event of (map && map.events) || []) for (const page of (event && event.pages) || []) scan(page && page.list);
        return count;
    }

    /**
     * The attribute that hides a form column. .db-col sets its own display, which
     * outranks the [hidden] attribute, so a bare `hidden` left the column showing.
     */
    static HIDDEN = 'hidden style="display:none;"';

    constructor(databaseManager, projectManager, commonUI, parentEditor) {
        this.databaseManager = databaseManager;
        this.projectManager = projectManager;
        this.commonUI = commonUI;
        this.parentEditor = parentEditor;
        this._pickers = null;
    }

    _t(text, params) {
        let value = window.I18n ? window.I18n.tText(text) : text;
        for (const [key, replacement] of Object.entries(params || {})) value = value.split(`{${key}}`).join(String(replacement));
        return value;
    }

    _project() {
        const own = this.projectManager && this.projectManager.getCurrentProject
            ? this.projectManager.getCurrentProject() : (this.projectManager && this.projectManager.currentProject);
        return own || (this.parentEditor && this.parentEditor.currentProject) || null;
    }

    /** A record with every field the runtime may read, old or new. */
    static normalize(quest) {
        if (!quest) return quest;
        quest.name = quest.name || '';
        quest.key = quest.key || '';
        quest.category = quest.category || '';
        quest.iconIndex = Number(quest.iconIndex) || 0;
        quest.difficulty = quest.difficulty || '';
        quest.from = quest.from || '';
        quest.location = quest.location || '';
        quest.description = quest.description || '';
        quest.objectives = Array.isArray(quest.objectives) ? quest.objectives : [];
        quest.rewards = Array.isArray(quest.rewards) ? quest.rewards : [];
        quest.subtext = quest.subtext || '';
        quest.quotes = quest.quotes || '';
        quest.activation = Object.assign({ type: 'command', switchId: 0, variableId: 0, operator: '>=', value: 0 }, quest.activation || {});
        quest.completion = Object.assign({ type: 'command', switchId: 0 }, quest.completion || {});
        if (quest.rewardOnComplete === undefined) quest.rewardOnComplete = true;
        quest.note = quest.note || '';
        return quest;
    }

    /** The project's quest log settings, stored on System.json. */
    settings(forWriting = true) {
        const system = this.databaseManager.getSystem() || {};
        // Only read (drawing the page): the defaults are not written into System.json, or opening the page was a
        // change (Cancel asked to discard it, OK rewrote System.json).
        if (!forWriting && (!system.reactorQuests || typeof system.reactorQuests !== 'object')) return { menuCommand: true, commandName: 'Quests' };
        if (!system.reactorQuests || typeof system.reactorQuests !== 'object') system.reactorQuests = {};
        const stored = system.reactorQuests;
        if (stored.menuCommand === undefined) stored.menuCommand = true;
        if (!stored.commandName) stored.commandName = 'Quests';
        return stored;
    }

    switchName(id) {
        const list = (this.databaseManager.getSystem() || {}).switches || [];
        return id > 0 ? `#${String(id).padStart(4, '0')}${list[id] ? ' ' + list[id] : ''}` : this._t('(none)');
    }

    variableName(id) {
        const list = (this.databaseManager.getSystem() || {}).variables || [];
        return id > 0 ? `#${String(id).padStart(4, '0')}${list[id] ? ' ' + list[id] : ''}` : this._t('(none)');
    }

    iconHtml(index) {
        const codes = window.RRIconCodes;
        if (!codes || !(index > 0)) return `<span style="display:inline-block;width:32px;height:32px;border:1px dashed var(--color-border);border-radius:3px;"></span>`;
        return `<span class="rr-icon-code" style="${rrEscapeHtml(codes.cellCss(index, codes.iconSetUrl(), 32))}"></span>`;
    }

    /** Lines an objective or reward box opens at: every line of its text, up to eight. */
    rowsFor(text) {
        return Math.max(1, Math.min(8, String(text == null ? '' : text).split('\n').length));
    }

    /**
     * The quest log the game uses, as the Quest Log section shows it, and the
     * lines that say what saving will do about it. "visustella" only when that
     * plugin is in the project; an unset choice reads as Reactor's own log but
     * changes nothing in the plugin list until one is made.
     */
    questLogState(settings) {
        const project = this._project();
        const importer = typeof QuestImporter !== 'undefined' ? QuestImporter : null;
        const systems = project && project.path && importer && importer.installedSystems ? importer.installedSystems(project.path) : [];
        const plugin = systems.find(entry => entry.source === 'visustella') || null;
        const pluginLabel = plugin ? this._t(plugin.label) : '';
        const log = settings.log === 'visustella' && plugin ? 'visustella' : 'reactor';
        const notes = [];
        if (log === 'visustella') {
            notes.push(this._t('Saving writes these quests into {source} and turns it on. The game opens its quest log, and quest event commands and rules update it.', { source: pluginLabel }));
        } else if (plugin && plugin.enabled) {
            notes.push(settings.log === 'reactor'
                ? this._t('Saving turns {source} off in the Plugin Manager, so the game has one quest log.', { source: pluginLabel })
                : this._t('{source} is also enabled. It runs its own quest log, with its own quests and progress: these quests do not appear in it, and its plugin commands do not change them.', { source: pluginLabel }));
        }
        for (const entry of systems) {
            if (entry.source === 'visustella' || !entry.enabled) continue;
            notes.push(this._t('{source} is also enabled. It runs its own quest log, with its own quests and progress: these quests do not appear in it, and its plugin commands do not change them.', { source: this._t(entry.label) }));
        }
        return { log, plugin, pluginLabel, notes };
    }

    showQuestDetail(container, quest) {
        const tt = text => this._t(text);
        if (this.parentEditor && typeof this.parentEditor.normalizeOnView === 'function') this.parentEditor.normalizeOnView('quests', quest, DatabaseQuestEditor.normalize);
        else DatabaseQuestEditor.normalize(quest);
        const settings = this.settings(false);
        container.innerHTML = '';
        const wrapper = document.createElement('div');
        wrapper.className = 'database-detail-wrapper db-page';

        // The quest log's own settings and the importer sit above every quest:
        // they are the project's, not this record's.
        const state = this.questLogState(settings);
        const ownMenu = state.log === 'reactor' ? '' : DatabaseQuestEditor.HIDDEN;
        const strip = document.createElement('div');
        strip.className = 'database-section';
        strip.innerHTML = `
            <div class="database-section-header" data-section-key="quest-log">${tt('Quest Log')}</div>
            <div class="database-section-content"><div class="db-form">
                <div class="db-row-cols">
                    <span class="db-col">
                        <label>${tt('Quest log in game')}</label>
                        <select class="database-field-value" data-quest-log>
                            ${this.options([['reactor', tt('Reactor quest log')]].concat(state.plugin ? [['visustella', state.pluginLabel]] : []), state.log)}
                        </select>
                    </span>
                    <span class="db-col" ${ownMenu}>
                        <label>${tt('Show in the main menu')}</label>
                        <input type="checkbox" class="system-checkbox" data-quest-setting="menuCommand" ${settings.menuCommand !== false ? 'checked' : ''}>
                    </span>
                    <span class="db-col" ${ownMenu}>
                        <label>${tt('Menu command name')}</label>
                        <input type="text" class="database-field-value" data-quest-setting="commandName" value="${rrEscapeHtml(settings.commandName)}">
                    </span>
                    <span class="db-col" style="align-self:end;" ${ownMenu}>
                        <button type="button" class="rr-btn-secondary quest-log-settings" title="${rrEscapeHtml(tt('The on-map tracker and the words the quest log uses.'))}">${tt('Tracker and Labels…')}</button>
                    </span>
                    <span class="db-col" style="align-self:end;">
                        <button type="button" class="rr-btn-secondary quest-import" title="${rrEscapeHtml(tt('Read the quests another plugin stores in this project and add them here.'))}">${tt('Import…')}</button>
                    </span>
                </div>
                ${state.notes.map(text => `<div class="quest-other-system" style="grid-column:1 / -1;margin-top:6px;font-size:12px;color:var(--color-text-muted);">${rrEscapeHtml(text)}</div>`).join('')}
            </div></div>`;
        wrapper.appendChild(strip);

        const grid = document.createElement('div');
        grid.className = 'db-page-grid';

        // Every text the log draws goes through drawTextEx, so each of these
        // takes text codes and shows a preview line once it carries one.
        const general = document.createElement('div');
        general.className = 'database-section';
        general.innerHTML = `
            <div class="database-section-header" data-section-key="general">${tt('General')}</div>
            <div class="database-section-content"><div class="db-general-grid">
                <div style="display:flex;flex-direction:column;align-items:center;gap:6px;">
                    <label style="font-size:11px;color:var(--color-text-muted);font-weight:600;">${tt('Icon')}</label>
                    <div class="quest-icon" style="cursor:pointer;" title="${rrEscapeHtml(tt('Click to choose an icon'))}">${this.iconHtml(quest.iconIndex)}</div>
                </div>
                <div class="db-form db-fill">
                    <div class="db-row-cols">
                        <span class="db-col"><label>${tt('Name')}</label><input type="text" class="database-field-value" value="${rrEscapeHtml(quest.name)}" data-field="name" data-quest-id="${quest.id}" data-rr-textcodes="help" data-rr-textcodes-preview></span>
                        <span class="db-col"><label>${tt('Key')}</label><input type="text" class="database-field-value" value="${rrEscapeHtml(quest.key)}" data-field="key" data-quest-id="${quest.id}" placeholder="${rrEscapeHtml(state.log === 'visustella' && typeof QuestImporter !== 'undefined' ? QuestImporter.visustellaKeyOf(quest) : tt('for scripts and imports'))}"></span>
                    </div>
                    <div class="db-row-cols">
                        <span class="db-col"><label>${tt('Category')}</label><input type="text" class="database-field-value" value="${rrEscapeHtml(quest.category)}" data-field="category" data-quest-id="${quest.id}" data-rr-textcodes="help" data-rr-textcodes-preview list="quest-categories-${quest.id}"><datalist id="quest-categories-${quest.id}">${this.categoryOptions()}</datalist></span>
                        <span class="db-col"><label>${tt('Difficulty')}</label><input type="text" class="database-field-value" value="${rrEscapeHtml(quest.difficulty)}" data-field="difficulty" data-quest-id="${quest.id}" data-rr-textcodes="help" data-rr-textcodes-preview></span>
                    </div>
                    <div class="db-row-cols">
                        <span class="db-col"><label>${tt('From')}</label><input type="text" class="database-field-value" value="${rrEscapeHtml(quest.from)}" data-field="from" data-quest-id="${quest.id}" data-rr-textcodes="help" data-rr-textcodes-preview></span>
                        <span class="db-col"><label>${tt('Location')}</label><input type="text" class="database-field-value" value="${rrEscapeHtml(quest.location)}" data-field="location" data-quest-id="${quest.id}" data-rr-textcodes="help" data-rr-textcodes-preview></span>
                    </div>
                </div>
            </div></div>`;
        grid.appendChild(general);

        const rules = document.createElement('div');
        rules.className = 'database-section';
        rules.innerHTML = `
            <div class="database-section-header" data-section-key="rules">${tt('Rules')}</div>
            <div class="database-section-content"><div class="db-form">
                <div class="db-row-cols">
                    <span class="db-col">
                        <label>${tt('Appears')}</label>
                        <select class="database-field-value" data-field="activation.type" data-quest-id="${quest.id}">
                            ${this.options([['command', tt('Only by event command')], ['start', tt('At the start of the game')], ['switch', tt('When a switch is ON')], ['variable', tt('When a variable reaches a value')]], quest.activation.type)}
                        </select>
                    </span>
                    <span class="db-col quest-when-switch" ${quest.activation.type === 'switch' ? '' : DatabaseQuestEditor.HIDDEN}>
                        <label>${tt('Switch')}</label>
                        <button type="button" class="rr-btn-secondary quest-pick" data-pick="switch" data-target="activation.switchId">${rrEscapeHtml(this.switchName(quest.activation.switchId))}</button>
                    </span>
                    <span class="db-col quest-when-variable" ${quest.activation.type === 'variable' ? '' : DatabaseQuestEditor.HIDDEN}>
                        <label>${tt('Variable')}</label>
                        <button type="button" class="rr-btn-secondary quest-pick" data-pick="variable" data-target="activation.variableId">${rrEscapeHtml(this.variableName(quest.activation.variableId))}</button>
                    </span>
                    <span class="db-col quest-when-variable" ${quest.activation.type === 'variable' ? '' : DatabaseQuestEditor.HIDDEN}>
                        <label>${tt('Is')}</label>
                        <select class="database-field-value" data-field="activation.operator" data-quest-id="${quest.id}">
                            ${this.options([['>=', '≥'], ['==', '='], ['<=', '≤'], ['>', '>'], ['<', '<'], ['!=', '≠']], quest.activation.operator)}
                        </select>
                    </span>
                    <span class="db-col quest-when-variable" ${quest.activation.type === 'variable' ? '' : DatabaseQuestEditor.HIDDEN}>
                        <label>${tt('Value')}</label>
                        <input type="number" class="database-field-value" value="${rrEscapeHtml(quest.activation.value)}" data-field="activation.value" data-quest-id="${quest.id}">
                    </span>
                </div>
                <div class="db-row-cols">
                    <span class="db-col">
                        <label>${tt('Completes')}</label>
                        <select class="database-field-value" data-field="completion.type" data-quest-id="${quest.id}">
                            ${this.options([['command', tt('Only by event command')], ['objectives', tt('When every shown objective is complete')], ['switch', tt('When a switch is ON')]], quest.completion.type)}
                        </select>
                    </span>
                    <span class="db-col quest-done-switch" ${quest.completion.type === 'switch' ? '' : DatabaseQuestEditor.HIDDEN}>
                        <label>${tt('Switch')}</label>
                        <button type="button" class="rr-btn-secondary quest-pick" data-pick="switch" data-target="completion.switchId">${rrEscapeHtml(this.switchName(quest.completion.switchId))}</button>
                    </span>
                </div>
                <div class="db-row-cols">
                    <span class="db-col">
                        <label>${tt('Rewards are given')}</label>
                        <select class="database-field-value" data-field="rewardOnComplete" data-quest-id="${quest.id}">
                            ${this.options([['true', tt('When the quest completes')], ['false', tt('Only by event command')]], String(quest.rewardOnComplete !== false))}
                        </select>
                    </span>
                </div>
            </div></div>`;
        grid.appendChild(rules);

        const description = document.createElement('div');
        description.className = 'database-section';
        description.innerHTML = `
            <div class="database-section-header" data-section-key="description">${tt('Description')}</div>
            <div class="database-section-content"><div class="db-form">
                <div class="db-row-cols">
                    <span class="db-col">
                        <label>${tt('Description')}</label>
                        <textarea class="database-field-value" rows="5" data-field="description" data-quest-id="${quest.id}" data-rr-textcodes="help" data-rr-textcodes-preview>${rrEscapeHtml(quest.description)}</textarea>
                        <div data-rr-textcodes-panel="help" style="margin-top:4px;"></div>
                    </span>
                </div>
            </div></div>`;
        grid.appendChild(description);

        grid.appendChild(this.listSection(quest, 'objectives', tt('Objectives'), tt('Add Objective')));
        grid.appendChild(this.listSection(quest, 'rewards', tt('Rewards'), tt('Add Reward')));

        const more = document.createElement('div');
        more.className = 'database-section';
        more.innerHTML = `
            <div class="database-section-header" data-section-key="extra-text">${tt('Extra Text')}</div>
            <div class="database-section-content"><div class="db-form">
                <div class="db-row-cols">
                    <span class="db-col"><label>${tt('Subtext')}</label><textarea class="database-field-value" rows="3" data-field="subtext" data-quest-id="${quest.id}" data-rr-textcodes="help" data-rr-textcodes-preview>${rrEscapeHtml(quest.subtext)}</textarea></span>
                </div>
                <div class="db-row-cols">
                    <span class="db-col"><label>${tt('Quotes')}</label><textarea class="database-field-value" rows="3" data-field="quotes" data-quest-id="${quest.id}" data-rr-textcodes="help" data-rr-textcodes-preview>${rrEscapeHtml(quest.quotes)}</textarea></span>
                </div>
            </div></div>`;
        grid.appendChild(more);

        const note = document.createElement('div');
        note.className = 'database-section';
        note.innerHTML = `
            <div class="database-section-header" data-section-key="note">${tt('Note')}</div>
            <div class="database-section-content"><div class="db-form">
                <div class="db-row-cols">
                    <span class="db-col">
                        <label>${tt('Note')}</label>
                        <textarea class="database-field-value" rows="4" data-field="note" data-quest-id="${quest.id}">${rrEscapeHtml(quest.note)}</textarea>
                    </span>
                </div>
            </div></div>`;
        grid.appendChild(note);

        wrapper.appendChild(grid);
        container.appendChild(wrapper);
        this.attachListeners(container, quest);
    }

    options(pairs, current) {
        return pairs.map(([value, label]) => `<option value="${rrEscapeHtml(value)}"${String(value) === String(current) ? ' selected' : ''}>${rrEscapeHtml(label)}</option>`).join('');
    }

    categoryOptions() {
        const seen = new Set();
        for (const quest of this.databaseManager.getQuests()) {
            const name = String((quest && quest.category) || '').trim();
            if (name) seen.add(name);
        }
        return Array.from(seen).map(name => `<option value="${rrEscapeHtml(name)}"></option>`).join('');
    }

    /**
     * Objectives and rewards: a row each, in the order the player sees them.
     * The text is a box rather than a one-line input: a text input strips
     * line breaks from its value, and an imported objective often has them,
     * so the first edit of such a row used to write the breaks away.
     */
    listSection(quest, kind, title, addLabel) {
        const tt = text => this._t(text);
        const section = document.createElement('div');
        section.className = 'database-section';
        section.dataset.questList = kind;
        const rows = (quest[kind] || []).map((entry, index) => `
            <div class="quest-row" data-index="${index}" style="display:grid;grid-template-columns:22px minmax(0,1fr) auto 120px auto auto;gap:8px;align-items:center;">
                <span style="color:var(--color-text-muted);font-size:11px;text-align:right;">${index + 1}.</span>
                <div style="display:flex;flex-direction:column;gap:2px;min-width:0;">
                    <textarea class="database-field-value quest-row-text" rows="${this.rowsFor(entry && entry.text)}" style="width:100%;min-width:0;resize:vertical;" data-list="${kind}" data-index="${index}" data-prop="text" data-rr-textcodes="help" data-rr-textcodes-preview${kind === 'rewards' ? ` placeholder="${rrEscapeHtml(tt('Blank: the log names what it gives'))}"` : ''}>${rrEscapeHtml(entry && entry.text ? entry.text : '')}</textarea>
                    ${kind === 'rewards' ? this.rewardGiveRow(entry || {}, index) : ''}
                </div>
                <label style="display:flex;align-items:center;gap:4px;font-size:11px;white-space:nowrap;color:var(--color-text-muted);" title="${rrEscapeHtml(tt('Not shown until an event command or a switch reveals it.'))}">
                    <input type="checkbox" class="system-checkbox" ${entry && entry.hidden ? 'checked' : ''} data-list="${kind}" data-index="${index}" data-prop="hidden">${tt('Hidden at first')}
                </label>
                ${kind === 'objectives' ? `<button type="button" class="rr-btn-secondary quest-pick" data-pick="switch" data-target="objectives.${index}.switchId" style="font-size:11px;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${rrEscapeHtml(tt('Completes on its own when this switch turns ON.'))}">${rrEscapeHtml(entry && entry.switchId > 0 ? this.switchName(entry.switchId) : tt('Switch…'))}</button>` : '<span></span>'}
                <span style="display:flex;gap:2px;">
                    <button type="button" class="rr-btn-secondary quest-move" data-list="${kind}" data-index="${index}" data-dir="-1" title="${rrEscapeHtml(tt('Move up'))}">▲</button>
                    <button type="button" class="rr-btn-secondary quest-move" data-list="${kind}" data-index="${index}" data-dir="1" title="${rrEscapeHtml(tt('Move down'))}">▼</button>
                </span>
                <button type="button" class="rr-btn-secondary quest-remove" data-list="${kind}" data-index="${index}" title="${rrEscapeHtml(tt('Remove'))}">✕</button>
            </div>`).join('');
        section.innerHTML = `
            <div class="database-section-header" data-section-key="${kind}" style="display:flex;align-items:center;gap:8px;"><span style="flex:1;">${title}</span>
                <button type="button" class="rr-btn-secondary quest-add" data-list="${kind}">${addLabel}</button></div>
            <div class="database-section-content"><div class="quest-list" style="display:flex;flex-direction:column;gap:6px;padding:4px 0;">${rows || `<div style="color:var(--color-text-muted);font-size:12px;">${kind === 'objectives' ? tt('No objectives yet. A quest with none completes only by event command.') : tt('No rewards listed.')}</div>`}</div></div>`;
        return section;
    }

    /** Every database record of a reward kind as [id, "0001: name"]. */
    rewardTargets(kind) {
        const manager = this.databaseManager;
        const list = kind === 'item' ? manager.getItems() : kind === 'weapon' ? manager.getWeapons()
            : kind === 'armor' ? manager.getArmors() : kind === 'commonEvent' ? manager.getCommonEvents() : [];
        return (list || []).filter(entry => entry && entry.id > 0)
            .map(entry => [String(entry.id), `${String(entry.id).padStart(4, '0')}: ${entry.name || ''}`]);
    }

    /**
     * What a reward gives, under its text: nothing, gold, an item, a weapon,
     * an armor, EXP to the party, or a common event, and how much.
     */
    rewardGiveRow(entry, index) {
        const tt = text => this._t(text);
        const give = entry.give || 'none';
        const needsTarget = ['item', 'weapon', 'armor', 'commonEvent'].includes(give);
        const needsAmount = ['gold', 'item', 'weapon', 'armor', 'exp'].includes(give);
        const targets = needsTarget ? this.rewardTargets(give) : [];
        const current = String(entry.giveId || (targets[0] ? targets[0][0] : ''));
        return `<div style="display:flex;gap:6px;align-items:center;font-size:11px;color:var(--color-text-muted);">
            <span>${tt('Gives')}</span>
            <select class="database-field-value quest-give" data-index="${index}" style="flex:0 0 auto;">
                ${this.options([['none', tt('Nothing')], ['gold', tt('Gold')], ['item', tt('Item')], ['weapon', tt('Weapon')], ['armor', tt('Armor')], ['exp', tt('EXP to the party')], ['commonEvent', tt('Common event')]], give)}
            </select>
            ${needsTarget ? `<select class="database-field-value quest-give-id" data-rr-search="always" data-index="${index}" style="flex:1 1 auto;min-width:0;">${this.options(targets, current)}</select>` : ''}
            ${needsAmount ? `<input type="number" class="database-field-value quest-give-amount" data-index="${index}" value="${rrEscapeHtml(entry.amount != null ? entry.amount : 1)}" style="width:80px;" title="${rrEscapeHtml(tt('Amount'))}">` : ''}
        </div>`;
    }

    /**
     * The project's tracker and log labels in one dialog: they belong to the
     * quest log, not to any one quest, so they stay off the quest page.
     */
    showLogSettings(onDone) {
        const tt = text => this._t(text);
        const settings = this.settings();
        const tracker = Object.assign({ enabled: true, autoTrack: true, position: 'topRight', width: 330, maxObjectives: 4, background: 'dim', hideSwitchId: 0 }, settings.tracker || {});
        const labels = Object.assign({}, settings.labels || {});
        document.querySelectorAll('.quest-settings-overlay').forEach(node => node.remove());
        const overlay = document.createElement('div');
        overlay.className = 'rr-modal-overlay quest-settings-overlay';
        overlay.style.cssText = 'position: fixed; inset: 0; background: rgba(0,0,0,0.6); display: flex; align-items: center; justify-content: center; z-index: 10500;';
        const labelRow = (key, fallback) => `<span class="db-col"><label>${tt(fallback)}</label><input type="text" class="database-field-value" data-label="${key}" value="${rrEscapeHtml(labels[key] || '')}" placeholder="${rrEscapeHtml(fallback)}"></span>`;
        overlay.innerHTML = `
            <div class="rr-modal" role="dialog" aria-modal="true" style="width: min(560px, calc(100vw - 24px)); background: var(--color-bg-panel); border: 1px solid var(--color-border-subtle); border-radius: 8px; box-shadow: 0 12px 40px rgba(0,0,0,0.45);">
                <div class="rr-modal-header" style="padding: 14px 18px; border-bottom: 1px solid var(--color-border-subtle); display: flex; align-items: center; justify-content: space-between;">
                    <div class="rr-modal-title" style="font-size: 16px; font-weight: 600;">${rrEscapeHtml(tt('Tracker and Labels'))}</div>
                    <button type="button" class="rr-modal-close" aria-label="${rrEscapeHtml(tt('Cancel'))}" style="background: none; border: none; font-size: 18px; cursor: pointer; color: inherit;">×</button>
                </div>
                <div class="rr-modal-body" style="padding: 14px 18px; display: flex; flex-direction: column; gap: 14px;">
                    <div class="database-section"><div class="database-section-header" data-section-key="on-map-tracker">${tt('On-map tracker')}</div>
                        <div class="database-section-content"><div class="db-form">
                            <div class="db-row-cols">
                                <span class="db-col"><label>${tt('Show the tracked quest on the map')}</label><input type="checkbox" class="system-checkbox" data-tracker="enabled" ${tracker.enabled !== false ? 'checked' : ''}></span>
                                <span class="db-col"><label>${tt('Track a new quest when none is')}</label><input type="checkbox" class="system-checkbox" data-tracker="autoTrack" ${tracker.autoTrack !== false ? 'checked' : ''}></span>
                            </div>
                            <div class="db-row-cols">
                                <span class="db-col"><label>${tt('Corner')}</label><select class="database-field-value" data-tracker="position">${this.options([['topRight', tt('Top right')], ['topLeft', tt('Top left')], ['bottomRight', tt('Bottom right')], ['bottomLeft', tt('Bottom left')]], tracker.position)}</select></span>
                                <span class="db-col"><label>${tt('Background')}</label><select class="database-field-value" data-tracker="background">${this.options([['dim', tt('Dim')], ['window', tt('Window')], ['none', tt('None')]], tracker.background)}</select></span>
                            </div>
                            <div class="db-row-cols">
                                <span class="db-col"><label>${tt('Width')}</label><input type="number" class="database-field-value" data-tracker="width" min="160" max="1280" value="${rrEscapeHtml(tracker.width)}"></span>
                                <span class="db-col"><label>${tt('Objectives shown')}</label><input type="number" class="database-field-value" data-tracker="maxObjectives" min="1" max="12" value="${rrEscapeHtml(tracker.maxObjectives)}"></span>
                                <span class="db-col"><label>${tt('Hidden while switch is ON')}</label><button type="button" class="rr-btn-secondary quest-tracker-switch">${rrEscapeHtml(this.switchName(tracker.hideSwitchId))}</button></span>
                            </div>
                        </div></div>
                    </div>
                    <div class="database-section"><div class="database-section-header" data-section-key="quest-log-labels">${tt('Quest log labels')}</div>
                        <div class="database-section-content"><div class="db-form">
                            <div class="db-row-cols">${labelRow('all', 'All')}${labelRow('objectives', 'Objectives')}${labelRow('rewards', 'Rewards')}</div>
                            <div class="db-row-cols">${labelRow('complete', 'Complete')}${labelRow('failed', 'Failed')}${labelRow('tracked', 'Tracked')}</div>
                        </div></div>
                    </div>
                </div>
                <div class="rr-modal-footer" style="padding: 12px 18px; border-top: 1px solid var(--color-border-subtle); display: flex; justify-content: flex-end; gap: 8px;">
                    <button type="button" class="rr-btn-secondary quest-settings-cancel">${rrEscapeHtml(tt('Cancel'))}</button>
                    <button type="button" class="rr-btn-chip quest-settings-ok" style="padding: 6px 18px; color: var(--color-accent-bright);">${rrEscapeHtml(tt('OK'))}</button>
                </div>
            </div>`;
        const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey, true); };
        const apply = () => {
            overlay.querySelectorAll('[data-tracker]').forEach(field => {
                const key = field.dataset.tracker;
                if (field.type === 'checkbox') tracker[key] = field.checked;
                else if (field.type === 'number') tracker[key] = parseInt(field.value, 10) || 0;
                else tracker[key] = field.value;
            });
            tracker.width = Math.max(160, Math.min(1280, tracker.width || 330));
            tracker.maxObjectives = Math.max(1, Math.min(12, tracker.maxObjectives || 4));
            const nextLabels = {};
            overlay.querySelectorAll('[data-label]').forEach(field => {
                const value = field.value.trim();
                if (value) nextLabels[field.dataset.label] = value;
            });
            settings.tracker = tracker;
            settings.labels = nextLabels;
            // The log's "All" tab has always been stored on its own.
            if (nextLabels.all) settings.allLabel = nextLabels.all; else delete settings.allLabel;
            delete settings.labels.all;
            this.databaseManager.mutationGeneration++;
            close();
            if (onDone) onDone();
        };
        const onKey = event => {
            // A switch picker opened from here closes on its own Escape.
            const nested = event.target && event.target.closest && event.target.closest('.rr-modal-overlay');
            if (nested && nested !== overlay) return;
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
        };
        overlay.querySelector('[data-label="all"]').value = settings.allLabel || '';
        overlay.querySelector('.quest-tracker-switch').addEventListener('click', event => {
            const button = event.currentTarget;
            this.pickSwitchOrVariable('switch', tracker.hideSwitchId, id => {
                tracker.hideSwitchId = id;
                this.setPickLabel(button, this.switchName(id));
            });
        });
        overlay.querySelector('.rr-modal-close').addEventListener('click', close);
        overlay.querySelector('.quest-settings-cancel').addEventListener('click', close);
        overlay.querySelector('.quest-settings-ok').addEventListener('click', apply);
        document.addEventListener('keydown', onKey, true);
        document.body.appendChild(overlay);
        this.commonUI?.databaseEditor?.registerDetailModal(overlay, close);
        return overlay;
    }

    /**
     * Wire the text-code menus, reference panel and previews again after this
     * editor re-renders itself. DatabaseEditorUI decorates once per selection,
     * so a row added, moved or removed here - or a rule changed - came back as
     * plain fields. The detach handle stays on the parent, which owns it.
     */
    decorateTextCodes(container) {
        const parent = this.parentEditor;
        if (typeof window === 'undefined' || !window.RRDatabaseTextCodes || !parent) return;
        if (parent._textCodeDetach) parent._textCodeDetach();
        parent._textCodeDetach = window.RRDatabaseTextCodes.decorate(container, {
            projectPath: () => ((this._project() || {}).path) || '',
            databaseManager: this.databaseManager,
            projectController: { getCurrentProject: () => this._project() }
        });
    }

    attachListeners(container, quest) {
        const rerender = () => {
            this.showQuestDetail(container, this.databaseManager.getQuest(quest.id) || quest);
            this.decorateTextCodes(container);
        };
        container.querySelectorAll('[data-field][data-quest-id]').forEach(field => {
            field.addEventListener('change', event => {
                const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
                this.updateQuestField(quest.id, event.target.dataset.field, value);
                if (event.target.dataset.field === 'activation.type' || event.target.dataset.field === 'completion.type') rerender();
                if (event.target.dataset.field === 'name') this.parentEditor.refreshDatabaseListEntry?.(quest, 'quests');
            });
        });
        container.querySelectorAll('[data-quest-setting]').forEach(field => {
            field.addEventListener('change', event => {
                const settings = this.settings();
                const key = event.target.dataset.questSetting;
                settings[key] = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
                if (key === 'commandName' && !settings.commandName.trim()) settings.commandName = 'Quests';
                this.databaseManager.mutationGeneration++;
            });
        });
        container.querySelectorAll('[data-list][data-prop]').forEach(field => {
            field.addEventListener('change', event => {
                const { list, index, prop } = event.target.dataset;
                const entries = quest[list] || [];
                const entry = entries[Number(index)];
                if (!entry) return;
                entry[prop] = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
                this.databaseManager.updateQuest(quest.id, quest);
            });
        });
        // A row's box grows with its text, so no line hides behind a scrollbar.
        container.querySelectorAll('.quest-row-text').forEach(field => {
            field.addEventListener('input', () => { field.rows = this.rowsFor(field.value); });
        });
        container.querySelectorAll('.quest-add').forEach(button => button.addEventListener('click', () => {
            const kind = button.dataset.list;
            quest[kind] = quest[kind] || [];
            quest[kind].push(kind === 'objectives' ? { text: '', hidden: false, switchId: 0 } : { text: '', hidden: false });
            this.databaseManager.updateQuest(quest.id, quest);
            rerender();
            const last = container.querySelector(`[data-list="${kind}"][data-prop="text"][data-index="${quest[kind].length - 1}"]`);
            if (last) last.focus();
        }));
        // Event commands name an objective or a reward by its place in the list. Before a row that some
        // command names is moved or removed, the author is told: the command would point at another row.
        const rowStillFree = async (list, places) => {
            const found = DatabaseQuestEditor.rowReferences(this.databaseManager, window.reactor?.eventManager?.currentMap, quest.id, list, places);
            if (!found || typeof RRDialog === 'undefined') return true;
            const text = window.I18n ? window.I18n.formatText('{count} event commands name this row by its place in the list (in common events, troops and the open map; other maps are not searched). Moved or removed, they point at a different row.', { count: found })
                : `${found} event commands name this row by its place in the list.`;
            return RRDialog.confirm(text, { title: this._t('Quests'), ok: window.I18n ? window.I18n.t('common.ok') : 'OK', danger: true });
        };
        container.querySelectorAll('.quest-remove').forEach(button => button.addEventListener('click', async () => {
            const { list, index } = button.dataset;
            const places = [];
            for (let place = Number(index) + 1; place <= (quest[list] || []).length; place++) places.push(place);
            if (!(await rowStillFree(list, places)) || !button.isConnected) return;
            (quest[list] || []).splice(Number(index), 1);
            this.databaseManager.updateQuest(quest.id, quest);
            rerender();
        }));
        container.querySelectorAll('.quest-move').forEach(button => button.addEventListener('click', async () => {
            const { list, index, dir } = button.dataset;
            const entries = quest[list] || [];
            const from = Number(index);
            const to = from + Number(dir);
            if (to < 0 || to >= entries.length) return;
            if (!(await rowStillFree(list, [from + 1, to + 1])) || !button.isConnected) return;
            [entries[from], entries[to]] = [entries[to], entries[from]];
            this.databaseManager.updateQuest(quest.id, quest);
            rerender();
        }));
        container.querySelectorAll('.quest-pick').forEach(button => button.addEventListener('click', () => {
            const kind = button.dataset.pick;
            const target = button.dataset.target;
            const current = this.readPath(quest, target);
            this.pickSwitchOrVariable(kind, current, id => {
                this.writePath(quest, target, id);
                this.databaseManager.updateQuest(quest.id, quest);
                this.setPickLabel(button, target.startsWith('objectives.') && !(id > 0) ? this._t('Switch…')
                    : kind === 'switch' ? this.switchName(id) : this.variableName(id));
            });
        }));
        const icon = container.querySelector('.quest-icon');
        if (icon) icon.addEventListener('click', () => {
            if (!this.parentEditor || !this.parentEditor.showIconPicker) return;
            // The picker loads whatever sheet it is handed; without the
            // project's, it reported IconSet.png missing on every project.
            const project = this._project();
            const picker = typeof window !== 'undefined' ? window.RRIconPicker : null;
            const sheet = project && project.path && picker && picker.iconSetPathFor ? picker.iconSetPathFor(project.path) : null;
            this.parentEditor.showIconPicker(quest.iconIndex || 0, index => {
                quest.iconIndex = index;
                this.databaseManager.updateQuest(quest.id, quest);
                icon.innerHTML = this.iconHtml(index);
                this.parentEditor.refreshDatabaseListEntry?.(quest, 'quests');
            }, sheet);
        });
        const logChoice = container.querySelector('[data-quest-log]');
        if (logChoice) logChoice.addEventListener('change', async () => {
            // An import on the way has already re-rendered, on the quest it added.
            if (!(await this.chooseQuestLog(logChoice.value))) rerender();
        });
        container.querySelectorAll('.quest-give').forEach(select => select.addEventListener('change', () => {
            const entry = (quest.rewards || [])[Number(select.dataset.index)];
            if (!entry) return;
            entry.give = select.value;
            const targets = this.rewardTargets(entry.give);
            if (targets.length) entry.giveId = Number(targets[0][0]);
            else delete entry.giveId;
            if (['gold', 'item', 'weapon', 'armor', 'exp'].includes(entry.give)) entry.amount = entry.give === 'gold' ? 100 : entry.give === 'exp' ? 100 : 1;
            else delete entry.amount;
            if (entry.give === 'none') delete entry.give;
            this.databaseManager.updateQuest(quest.id, quest);
            rerender();
        }));
        container.querySelectorAll('.quest-give-id').forEach(select => select.addEventListener('change', () => {
            const entry = (quest.rewards || [])[Number(select.dataset.index)];
            if (!entry) return;
            entry.giveId = Number(select.value) || 0;
            this.databaseManager.updateQuest(quest.id, quest);
        }));
        container.querySelectorAll('.quest-give-amount').forEach(input => input.addEventListener('change', () => {
            const entry = (quest.rewards || [])[Number(input.dataset.index)];
            if (!entry) return;
            // The game gives 1 for an amount of 0 or none (ReactorQuests.rewardAmount), so the page stores and shows 1.
            entry.amount = parseInt(input.value, 10) || 1;
            input.value = String(entry.amount);
            this.databaseManager.updateQuest(quest.id, quest);
        }));
        const settingsButton = container.querySelector('.quest-log-settings');
        if (settingsButton) settingsButton.addEventListener('click', () => this.showLogSettings());
        const importButton = container.querySelector('.quest-import');
        if (importButton) importButton.addEventListener('click', () => this.importQuests());
    }

    readPath(object, path) {
        return path.split('.').reduce((value, part) => (value == null ? undefined : value[part]), object);
    }

    writePath(object, path, value) {
        const parts = path.split('.');
        let target = object;
        for (const part of parts.slice(0, -1)) {
            if (target[part] == null) target[part] = /^\d+$/.test(part) ? [] : {};
            target = target[part];
        }
        target[parts[parts.length - 1]] = value;
    }

    /** A picker button's new label; the language pass would otherwise put back the label it first read. */
    setPickLabel(button, text) {
        button.removeAttribute('data-i18n-text-source');
        button.textContent = text;
    }

    pickSwitchOrVariable(kind, current, callback) {
        if (typeof SwitchVariablePicker === 'undefined') {
            RRDialog.prompt(this._t(kind === 'switch' ? 'Switch number (0 for none)' : 'Variable number (0 for none)'),
                { title: this._t(kind === 'switch' ? 'Switch' : 'Variable'), value: String(current || 0) })
                .then(typed => { if (typed !== null) callback(Math.max(0, parseInt(typed, 10) || 0)); });
            return;
        }
        if (!this._pickers) this._pickers = new SwitchVariablePicker(this.databaseManager, this.projectManager);
        this._pickers.show(kind, current || 1, id => callback(Number(id) || 0));
    }

    updateQuestField(questId, fieldName, value) {
        const quest = this.databaseManager.getQuest(questId);
        if (!quest) return;
        DatabaseQuestEditor.normalize(quest);
        if (fieldName === 'activation.value') value = parseInt(value, 10) || 0;
        if (fieldName === 'key') value = String(value || '').trim();
        if (fieldName === 'rewardOnComplete') value = value === true || value === 'true';
        this.writePath(quest, fieldName, value);
        this.databaseManager.updateQuest(questId, quest);
        return this.readPath(quest, fieldName);
    }

    /** Ask which quest system to read from, then add the quests this database lacks. */
    importQuests() {
        const project = this._project();
        if (!project || !project.path || typeof QuestImporter === 'undefined') return;
        const sources = QuestImporter.available(project.path);
        this.showImportDialog(sources, source => this.importFrom(source));
    }

    /**
     * The source picker: one row per quest system the importer knows, with
     * how many quests it holds here or that it is not in this project. Only
     * a present source can be chosen; the first one with quests is preselected.
     */
    showImportDialog(sources, onImport) {
        const tt = text => this._t(text);
        document.querySelectorAll('.quest-import-overlay').forEach(node => node.remove());
        const overlay = document.createElement('div');
        overlay.className = 'rr-modal-overlay quest-import-overlay';
        overlay.style.cssText = 'position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.6); display: flex; align-items: center; justify-content: center; z-index: 10500;';
        const preselected = sources.find(entry => entry.present && entry.count > 0) || sources.find(entry => entry.present) || null;
        const rows = sources.map(entry => {
            const detail = entry.present
                ? tt('{count} quest(s) found').replace('{count}', String(entry.count))
                : tt('not in this project');
            const disabled = entry.present ? '' : ' disabled';
            const checked = preselected && preselected.source === entry.source ? ' checked' : '';
            return `<label class="quest-import-row" style="display: grid; grid-template-columns: auto 1fr auto; gap: 10px; align-items: center; padding: 8px 10px; border-radius: 6px; cursor: ${entry.present ? 'pointer' : 'default'}; opacity: ${entry.present ? '1' : '0.55'};">
                <input type="radio" name="quest-import-source" value="${rrEscapeHtml(entry.source)}"${checked}${disabled}>
                <span>${rrEscapeHtml(tt(entry.label))}</span>
                <span style="font-size: 12px; opacity: 0.75;">${rrEscapeHtml(detail)}</span>
            </label>`;
        }).join('');
        overlay.innerHTML = `
            <div class="rr-modal" role="dialog" aria-modal="true" style="width: min(440px, calc(100vw - 24px)); background: var(--color-bg-panel); border: 1px solid var(--color-border-subtle); border-radius: 8px; box-shadow: 0 12px 40px rgba(0,0,0,0.45);">
                <div class="rr-modal-header" style="padding: 14px 18px; border-bottom: 1px solid var(--color-border-subtle); display: flex; align-items: center; justify-content: space-between;">
                    <div class="rr-modal-title" style="font-size: 16px; font-weight: 600;">${rrEscapeHtml(tt('Import Quests'))}</div>
                    <button type="button" class="rr-modal-close" aria-label="${rrEscapeHtml(tt('Cancel'))}" style="background: none; border: none; font-size: 18px; cursor: pointer; color: inherit;">×</button>
                </div>
                <div class="rr-modal-body" style="padding: 14px 18px; display: flex; flex-direction: column; gap: 4px;">
                    <div style="font-size: 12px; opacity: 0.8; margin-bottom: 8px;">${rrEscapeHtml(tt('Choose the quest system to read from. Only the quests this database lacks are added, matched by key.'))}</div>
                    ${rows}
                </div>
                <div class="rr-modal-footer" style="padding: 12px 18px; border-top: 1px solid var(--color-border-subtle); display: flex; justify-content: flex-end; gap: 8px;">
                    <button type="button" class="rr-btn-secondary quest-import-cancel">${rrEscapeHtml(tt('Cancel'))}</button>
                    <button type="button" class="rr-btn-chip quest-import-ok" style="padding: 6px 18px; color: var(--color-accent-bright);"${preselected ? '' : ' disabled'}>${rrEscapeHtml(tt('Import'))}</button>
                </div>
            </div>`;
        const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey, true); };
        const chosen = () => {
            const input = overlay.querySelector('input[name="quest-import-source"]:checked');
            return input && !input.disabled ? input.value : null;
        };
        const ok = overlay.querySelector('.quest-import-ok');
        const accept = () => {
            const source = chosen();
            if (!source) return;
            close();
            onImport(source);
        };
        const onKey = event => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
            else if (event.key === 'Enter' && !ok.disabled) { event.preventDefault(); event.stopPropagation(); accept(); }
        };
        overlay.querySelectorAll('input[name="quest-import-source"]').forEach(input => {
            input.addEventListener('change', () => { ok.disabled = !chosen(); });
        });
        overlay.querySelector('.rr-modal-close').addEventListener('click', close);
        overlay.querySelector('.quest-import-cancel').addEventListener('click', close);
        ok.addEventListener('click', accept);
        document.addEventListener('keydown', onKey, true);
        document.body.appendChild(overlay);
        this.commonUI?.databaseEditor?.registerDetailModal(overlay, close);
        const first = overlay.querySelector('input[name="quest-import-source"]:checked') || ok;
        if (first && first.focus) first.focus();
        return overlay;
    }

    /**
     * Read one source's quests and add the ones this database lacks, matched
     * by key. `lead` is said before the question. Resolves true once quests
     * were added and the tab re-opened on the last of them.
     */
    async importFrom(source, lead) {
        const project = this._project();
        if (!project || !project.path || typeof QuestImporter === 'undefined') return false;
        const label = this._t((QuestImporter.SOURCES[source] || {}).label || source);
        const found = QuestImporter.read(project.path, source);
        const say = async message => { await RRDialog.alert(message, { title: this._t('Import Quests') }); return false; };
        if (!found) return say(this._t('{source} is not in this project.', { source: label }));
        if (!found.quests.length) return say(this._t('{source} has no quests to import.', { source: label }));
        const existing = this.databaseManager.getQuests();
        // A quest written to the plugin without a key went under the key made from
        // its id; reading it back is the same quest, not a new one.
        const taken = new Set(existing.flatMap(quest => (quest ? [quest.key, QuestImporter.visustellaKeyOf ? QuestImporter.visustellaKeyOf(quest) : ''] : [])).filter(Boolean));
        const fresh = found.quests.filter(quest => !quest.key || !taken.has(quest.key));
        if (!fresh.length) return say(this._t('Every quest from {source} is already here (matched by key).', { source: label }));
        const skipped = found.quests.length - fresh.length;
        const question = (lead ? lead + ' ' : '')
            + this._t('Import {count} quest(s) from {source}?', { count: fresh.length, source: label })
            + (skipped ? ' ' + this._t('{count} already here will be left alone.', { count: skipped }) : '');
        if (!(await RRDialog.confirm(question, { title: this._t('Import Quests'), ok: this._t('Import') }))) return false;
        // The answer came for the project that was open when it was asked.
        if (this._project() !== project) return false;
        let last = null;
        for (const record of fresh) {
            record.key = QuestImporter.uniqueKey(record.key || record.name, taken);
            taken.add(record.key);
            last = this.databaseManager.addQuest(record);
        }
        if (this.parentEditor && this.parentEditor.openDatabase) {
            this.parentEditor.openDatabase('quests');
            if (last && this.parentEditor.showDatabaseDetail) this.parentEditor.showDatabaseDetail(last, 'quests');
            return true;
        }
        return false;
    }

    /**
     * Make VisuStella's Quest System or Reactor's own log the one the game
     * uses. Nothing reaches the plugin list until the database is saved
     * (DatabaseManager.syncQuestLog). Choosing the plugin first keeps what it
     * already does: a quest it knows at the start of a game appears at the
     * start here, which is how that is written back, and the quests it has
     * that this database lacks are offered for import, since saving replaces
     * its list with these. Resolves true when an import re-rendered the tab.
     */
    async chooseQuestLog(mode) {
        const settings = this.settings();
        settings.log = mode === 'visustella' ? 'visustella' : 'reactor';
        this.databaseManager.mutationGeneration++;
        if (settings.log !== 'visustella') return false;
        const project = this._project();
        if (!project || !project.path || typeof QuestImporter === 'undefined') return false;
        const entry = QuestImporter.visustellaEntry(QuestImporter.readManifest(project.path));
        const known = new Set(QuestImporter.visustellaKnownKeys(entry && entry.parameters).map(key => String(key).toUpperCase().trim()));
        for (const quest of this.databaseManager.getQuests()) {
            DatabaseQuestEditor.normalize(quest);
            if (quest.activation.type === 'command' && known.has(QuestImporter.visustellaKeyOf(quest).toUpperCase())) {
                quest.activation.type = 'start';
                this.databaseManager.updateQuest(quest.id, quest);
            }
        }
        const found = QuestImporter.read(project.path, 'visustella');
        if (!found || !found.quests.length) return false;
        const taken = new Set(this.databaseManager.getQuests().flatMap(quest => (quest ? [quest.key, QuestImporter.visustellaKeyOf(quest)] : [])).filter(Boolean));
        if (!found.quests.some(quest => !quest.key || !taken.has(quest.key))) return false;
        const label = this._t(QuestImporter.SOURCES.visustella.label);
        return this.importFrom('visustella', this._t('Saving will replace the quests in {source} with the ones here.', { source: label }));
    }
}

if (typeof globalThis !== 'undefined') globalThis.DatabaseQuestEditor = DatabaseQuestEditor;
if (typeof module !== 'undefined' && module.exports) module.exports = DatabaseQuestEditor;
