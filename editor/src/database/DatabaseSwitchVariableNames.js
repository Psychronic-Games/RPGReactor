/**
 * The Database's Switches & Variables page: project-wide switch and variable names, edited in the Database session.
 *
 * Switches and Variables are the app's tabs (.rr-plugin-tab), each with its count. On the left the numbers, with a
 * search by number or name and a filter (all, named, unused); on the right the chosen one: its name, and every
 * place it is used (RRSwitchVariableUses: map events, common events, troops), each a link to that place.
 */
class DatabaseSwitchVariableNames {
    static show(detail, editor, initialKind, initialId) {
        const system = editor.databaseManager.getSystem();
        if (!detail || !system) return;

        const doc = detail.ownerDocument;
        const tt = text => editor._tt(text);
        const make = (tag, className, text = '') => {
            const element = doc.createElement(tag);
            if (className) element.className = className;
            if (text) element.textContent = text;
            if (tag === 'button') element.type = 'button';
            return element;
        };
        const svg = paths => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
        const ICON_SEARCH = svg('<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>');
        const ICON_CLEAR = svg('<path d="M6 6l12 12M18 6L6 18"/>');
        const ICON_GO = svg('<path d="M9 6l6 6-6 6"/>');

        const root = make('div', 'rr-db-sv');

        // Tabs, with Set Maximum at the strip's end.
        const tabs = make('div', 'rr-plugin-tabs rr-db-sv-tabs');
        tabs.setAttribute('role', 'tablist');
        const tab = (label) => {
            const button = make('button', 'rr-plugin-tab rr-db-sv-tab');
            button.setAttribute('role', 'tab');
            const count = make('span', 'rr-db-sv-tab-count');
            button.append(make('span', '', label), count);
            button.count = count;
            return button;
        };
        const switchTab = tab(tt('Switches'));
        const variableTab = tab(tt('Variables'));
        const maximum = make('button', 'rr-btn-secondary rr-db-sv-maximum', tt('Set Maximum...'));
        tabs.append(switchTab, variableTab, make('span', 'rr-db-sv-tabs-gap'), maximum);

        // The list pane: search, filter, the numbers.
        const pane = make('div', 'rr-db-sv-pane');
        const searchBox = make('div', 'rr-db-sv-search');
        searchBox.insertAdjacentHTML('beforeend', ICON_SEARCH);
        const search = make('input');
        search.type = 'search';
        search.spellcheck = false;
        search.autocomplete = 'off';
        const clear = make('button', 'rr-db-sv-search-clear');
        clear.innerHTML = ICON_CLEAR;
        clear.title = tt('Clear search');
        clear.setAttribute('aria-label', clear.title);
        searchBox.append(search, clear);
        const filters = make('div', 'rr-db-sv-filters');
        filters.setAttribute('role', 'radiogroup');
        const filterButtons = {};
        for (const [id, label] of [['all', 'All'], ['named', 'Named'], ['unused', 'Unused']]) {
            const button = make('button', 'rr-db-sv-filter', tt(label));
            button.setAttribute('role', 'radio');
            button.dataset.filter = id;
            filterButtons[id] = button;
            filters.append(button);
        }
        const summary = make('span', 'rr-db-sv-summary');
        filters.append(summary);
        const organizeBar = make('div', 'rr-db-sv-organize');
        organizeBar.style.cssText = 'display:flex;gap:6px;align-items:center;padding:0 8px 6px;';
        const folderSelect = make('select', 'rr-db-sv-folder-filter');
        folderSelect.setAttribute('aria-label', tt('Folder'));
        folderSelect.style.cssText = 'flex:1;min-width:0;padding:3px 6px;background-color:var(--color-bg-panel);border:1px solid var(--color-border-input);border-radius:3px;color:var(--color-text);font-size:11px;';
        const sortSelect = make('select', 'rr-db-sv-sort');
        sortSelect.setAttribute('aria-label', tt('Sort:'));
        sortSelect.style.cssText = 'min-width:108px;flex:0 0 auto;padding:3px 6px;background-color:var(--color-bg-panel);border:1px solid var(--color-border-input);border-radius:3px;color:var(--color-text);font-size:11px;';
        for (const [val, label] of [['id', 'By ID'], ['name', 'By Name'], ['folder', 'By Folder']]) {
            const opt = make('option', '', tt(label));
            opt.value = val;
            sortSelect.append(opt);
        }
        organizeBar.append(folderSelect, sortSelect);
        const list = make('div', 'rr-picker-list rr-db-sv-list rr-accent-scrollbar');
        pane.append(searchBox, filters, organizeBar, list);

        // The chosen one.
        const card = make('div', 'rr-db-sv-detail');
        const head = make('div', 'rr-db-sv-head');
        const kicker = make('div', 'rr-db-sv-kicker');
        const number = make('div', 'rr-db-sv-number');
        const title = make('div', 'rr-db-sv-title');
        title.dir = 'auto';
        head.append(kicker, number, title);
        const nameSection = make('div', 'rr-db-sv-section');
        const nameHeader = make('div', 'rr-db-sv-section-header', tt('Name'));
        const name = make('input', 'database-field-value rr-db-sv-name');
        name.type = 'text';
        name.dir = 'auto';
        name.autocomplete = 'off';
        name.setAttribute('aria-label', tt('Name'));
        nameSection.append(nameHeader, name);
        const folderSection = make('div', 'rr-db-sv-section');
        const folderHeader = make('div', 'rr-db-sv-section-header', tt('Folder'));
        const folderAssignSelect = make('select', 'database-field-value rr-db-sv-folder-assign');
        folderAssignSelect.setAttribute('aria-label', tt('Folder'));
        const folderInput = make('input', 'database-field-value rr-db-sv-folder-input');
        folderInput.type = 'text';
        folderInput.dir = 'auto';
        folderInput.autocomplete = 'off';
        folderInput.placeholder = tt('Folder name:');
        folderInput.setAttribute('aria-label', tt('Folder'));
        folderInput.hidden = true;
        folderInput.style.marginTop = '6px';
        const folderDatalist = make('datalist', 'rr-db-sv-folder-list');
        folderDatalist.id = 'rr-db-sv-folder-datalist';
        folderInput.setAttribute('list', folderDatalist.id);
        folderSection.append(folderHeader, folderAssignSelect, folderInput, folderDatalist);
        const usesSection = make('div', 'rr-db-sv-section rr-db-sv-uses-section');
        const usesHeader = make('div', 'rr-db-sv-section-header rr-db-sv-uses-header');
        const usesTitle = make('span', '', tt('Used in'));
        const usesCount = make('span', 'rr-db-sv-uses-count');
        usesHeader.append(usesTitle, usesCount);
        const uses = make('div', 'rr-db-sv-uses rr-accent-scrollbar');
        const usesNote = make('div', 'rr-db-sv-note', tt('Map events, common events and troops are searched. Plugin commands and note boxes are not.'));
        usesSection.append(usesHeader, uses, usesNote);
        card.append(head, nameSection, folderSection, usesSection);

        const body = make('div', 'rr-db-sv-body');
        body.append(pane, card);
        root.append(tabs, body);
        detail.replaceChildren(root);

        const selected = { switches: 1, variables: 1 };
        let key = initialKind === 'variable' ? 'variables' : 'switches';
        let filter = 'all';
        let folderFilter = '';
        let sortBy = 'id';
        const collapsedFolders = new Set();
        if (Number.isInteger(initialId) && initialId > 0) selected[key] = initialId;
        let selectedRow;
        let index = null;
        const kindOf = which => (which === 'switches' ? 'switch' : 'variable');
        const namesOf = which => system[which] || [];
        const names = () => namesOf(key);
        const countOf = which => Math.max(0, namesOf(which).length - 1);
        const padId = (id, width = 4) => String(id).padStart(width, '0');
        const nameOf = id => names()[id] || '';
        const folderOf = (which, id) => editor.databaseManager?.getEntryFolder?.(which, id) || '';
        const useCount = (which, id) => (index ? index.uses(kindOf(which), id).length : 0);
        const syncFolderChoices = () => {
            const count = countOf(key);
            const validIds = [];
            for (let id = 1; id <= count; id++) validIds.push(id);
            const folders = editor.databaseManager?.getSectionFolders?.(key, validIds) || [];
            const prev = folderFilter;
            folderSelect.innerHTML = '';
            const allOpt = make('option', '', tt('All Folders'));
            allOpt.value = '';
            folderSelect.append(allOpt);
            for (const f of folders) {
                const opt = make('option', '', f);
                opt.value = f;
                opt.setAttribute('data-rr-i18n-skip', '');
                folderSelect.append(opt);
            }
            const unassigned = globalThis.RREditorFolders?.UNASSIGNED || '__none__';
            if (folders.length > 0) {
                const noneOpt = make('option', '', tt('Uncategorized'));
                noneOpt.value = unassigned;
                folderSelect.append(noneOpt);
            }
            const valid = new Set(['', ...folders, ...(folders.length > 0 ? [unassigned] : [])]);
            folderFilter = valid.has(prev) ? prev : '';
            folderSelect.value = folderFilter;
            folderDatalist.innerHTML = '';
            folderAssignSelect.innerHTML = '';
            const assignNone = make('option', '', tt('Uncategorized'));
            assignNone.value = '';
            folderAssignSelect.append(assignNone);
            for (const f of folders) {
                const opt = make('option');
                opt.value = f;
                folderDatalist.append(opt);
                const assignOpt = make('option', '', f);
                assignOpt.value = f;
                assignOpt.setAttribute('data-rr-i18n-skip', '');
                folderAssignSelect.append(assignOpt);
            }
            const assignNew = make('option', '', `+ ${tt('New folder…')}`);
            assignNew.value = '__new__';
            folderAssignSelect.append(assignNew);
        };
        const shows = (which, id) => {
            const label = namesOf(which)[id] || '';
            const entryFolder = folderOf(which, id);
            const q = (search.value || '').trim().toLowerCase();
            if (q && !SwitchVariablePicker.matches(id, label, search.value) && !entryFolder.toLowerCase().includes(q)) return false;
            if (filter === 'named') { if (!label.trim()) return false; }
            if (filter === 'unused') { if (!index || useCount(which, id) !== 0) return false; }
            if (which === key && folderFilter) {
                const unassigned = globalThis.RREditorFolders?.UNASSIGNED || '__none__';
                if (folderFilter === unassigned) return !entryFolder;
                return entryFolder === folderFilter;
            }
            return true;
        };
        const matchCount = which => {
            let n = 0;
            for (let id = 1, count = countOf(which); id <= count; id++) if (shows(which, id)) n++;
            return n;
        };
        const roving = window.RRKeyboardNavigation?.roving(list, {
            orientation: 'vertical',
            items: () => list.querySelectorAll('.rr-picker-item'),
            isSelected: row => row === selectedRow,
            select: row => {
                row.click();
                row.scrollIntoView({ block: 'nearest' });
            }
        });

        const commandName = code => {
            const text = RRSwitchVariableUses.COMMAND_NAMES[code] || `#${code}`;
            return window.I18n?.tEventCommandName ? window.I18n.tEventCommandName(text) : tt(text);
        };
        const describe = use => {
            const page = use.page != null ? ` · ${tt('Page')} ${use.page + 1}` : '';
            let place;
            if (use.area === 'map') place = `${use.mapName || `${tt('Map')} ${padId(use.mapId, 3)}`} › ${padId(use.eventId, 3)} ${use.eventName}`;
            else if (use.area === 'commonEvent') place = `${tt('Common Event')} ${padId(use.id)} ${use.name}`;
            else place = `${tt('Troop')} ${padId(use.id)} ${use.name}`;
            let what;
            if (use.what === 'condition') what = tt('Page condition') + page;
            else if (use.what === 'trigger') what = tt('Trigger switch');
            else if (use.what === 'route') what = tt('Move Route') + page;
            else what = `${commandName(use.code)}${page} · ${tt('Line')} ${use.command + 1}`;
            return { place: place.trim(), what };
        };
        const targetOf = use => {
            if (use.area === 'map') return { kind: 'mapEvent', mapId: use.mapId, eventId: use.eventId, page: use.page, command: use.what === 'command' ? use.command : null };
            if (use.area === 'commonEvent') return { kind: 'commonEvent', id: use.id, command: use.what === 'command' ? use.command : null };
            return { kind: 'database', type: 'troops', id: use.id };
        };
        const showUses = () => {
            const id = selected[key];
            if (!id) {
                uses.replaceChildren();
                usesCount.textContent = '';
                return;
            }
            if (!index) {
                usesCount.textContent = '';
                uses.replaceChildren(make('div', 'rr-db-sv-empty', tt('Reading the maps')));
                return;
            }
            const found = index.uses(kindOf(key), id);
            usesCount.textContent = String(found.length);
            if (!found.length) {
                uses.replaceChildren(make('div', 'rr-db-sv-empty', tt('Not used in any map event, common event or troop.')));
                return;
            }
            const rows = doc.createDocumentFragment();
            for (const use of found) {
                const { place, what } = describe(use);
                const row = make('button', 'rr-db-sv-use');
                const text = make('span', 'rr-db-sv-use-text');
                const placeEl = make('span', 'rr-db-sv-use-place', place);
                placeEl.dir = 'auto';
                text.append(placeEl, make('span', 'rr-db-sv-use-what', what));
                row.append(make('span', `rr-db-sv-use-area is-${use.area}`, tt(use.area === 'map' ? 'Map' : use.area === 'commonEvent' ? 'Common' : 'Troop')), text);
                row.insertAdjacentHTML('beforeend', ICON_GO);
                row.title = tt('Go there');
                row.addEventListener('click', () => {
                    const go = window.RRGlobalSearch?.navigate;
                    if (go && window.rrGlobalSearch) go(window.rrGlobalSearch, targetOf(use));
                });
                rows.appendChild(row);
            }
            uses.replaceChildren(rows);
        };
        const showSelection = row => {
            selectedRow?.classList.remove('is-selected');
            selectedRow?.setAttribute('aria-pressed', 'false');
            selectedRow = row;
            selectedRow?.classList.add('is-selected');
            selectedRow?.setAttribute('aria-pressed', 'true');
            const id = selected[key];
            kicker.textContent = tt(key === 'switches' ? 'Switch' : 'Variable');
            number.textContent = id ? padId(id) : '';
            title.textContent = id ? (nameOf(id) || tt('(None)')) : tt('No matches');
            title.classList.toggle('is-unnamed', !id || !nameOf(id));
            name.disabled = !id;
            name.value = nameOf(id);
            const curFolder = id ? folderOf(key, id) : '';
            folderAssignSelect.disabled = !id;
            folderAssignSelect.value = curFolder;
            folderInput.disabled = !id;
            folderInput.value = curFolder;
            folderInput.hidden = true;
            card.classList.toggle('is-empty', !id);
            showUses();
            roving?.sync();
        };
        const setUseChip = (row, id) => {
            const chip = row.querySelector('.rr-db-sv-row-uses');
            const n = useCount(key, id);
            chip.textContent = index && n ? String(n) : '';
            chip.title = index && n ? `${tt('Used in')}: ${n}` : '';
        };
        const updateCounts = () => {
            const searching = !!search.value.trim() || filter !== 'all' || !!folderFilter;
            for (const [button, which] of [[switchTab, 'switches'], [variableTab, 'variables']]) {
                button.count.textContent = String(searching ? matchCount(which) : countOf(which));
                const active = which === key;
                button.classList.toggle('is-active', active);
                button.setAttribute('aria-selected', String(active));
                button.tabIndex = active ? 0 : -1;
            }
            const count = countOf(key);
            let named = 0;
            for (let id = 1; id <= count; id++) if ((names()[id] || '').trim()) named++;
            summary.textContent = `${tt('Named')}: ${named} / ${count}`;
            for (const [id, button] of Object.entries(filterButtons)) {
                button.classList.toggle('is-active', id === filter);
                button.setAttribute('aria-checked', String(id === filter));
            }
            filterButtons.unused.disabled = !index;
            filterButtons.unused.title = index ? '' : tt('Reading the maps');
            search.placeholder = tt(key === 'switches' ? 'Search switches by number or name' : 'Search variables by number or name');
            search.setAttribute('aria-label', search.placeholder);
            clear.hidden = !search.value;
        };
        const render = () => {
            syncFolderChoices();
            const count = countOf(key);
            const matchedIds = [];
            for (let id = 1; id <= count; id++) {
                if (shows(key, id)) matchedIds.push(id);
            }
            const organized = globalThis.RREditorFolders
                ? globalThis.RREditorFolders.groupAndSort(matchedIds, {
                    getId: id => id,
                    getName: id => nameOf(id),
                    getFolder: id => folderOf(key, id),
                    sortBy,
                    folderFilter
                })
                : { items: matchedIds, groups: null };

            const rows = doc.createDocumentFragment();
            let currentRow, firstRow;
            const buildRow = id => {
                const label = nameOf(id);
                const entryFolder = folderOf(key, id);
                const row = make('button', 'rr-picker-item rr-db-sv-row');
                row.dataset.id = id;
                if (entryFolder) row.dataset.folder = entryFolder;
                row.setAttribute('aria-pressed', 'false');
                const text = make('span', `rr-picker-name${label ? '' : ' is-unnamed'}`, label || tt('(None)'));
                text.dir = 'auto';
                row.append(make('span', 'rr-picker-id', padId(id)), text);
                if (entryFolder && sortBy !== 'folder') {
                    const tag = make('span', 'rr-db-sv-folder-tag', entryFolder);
                    tag.setAttribute('data-rr-i18n-skip', '');
                    tag.style.cssText = 'font-size:10px;padding:1px 5px;border-radius:3px;background:var(--color-bg-menubar);color:var(--color-text-muted);max-width:84px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
                    row.append(tag);
                }
                row.append(make('span', 'rr-db-sv-row-uses'));
                setUseChip(row, id);
                row.addEventListener('click', () => {
                    selected[key] = id;
                    showSelection(row);
                });
                firstRow ||= row;
                if (id === selected[key]) currentRow = row;
                return row;
            };

            if (organized.groups && !folderFilter) {
                for (const group of organized.groups) {
                    const gKey = `${key}:${group.folder || '__none__'}`;
                    const collapsed = collapsedFolders.has(gKey);
                    const header = make('div', 'rr-db-sv-folder-header', `${collapsed ? '▸' : '▾'} ${group.folder || tt('Uncategorized')} (${group.items.length})`);
                    header.dataset.folder = group.folder || '__none__';
                    header.setAttribute('data-rr-i18n-skip', '');
                    header.style.cssText = 'padding:4px 8px;font-size:11px;font-weight:600;color:var(--color-text-muted);background:var(--color-bg-menubar);border-bottom:1px solid var(--color-border);cursor:pointer;user-select:none;';
                    header.addEventListener('click', () => {
                        if (collapsedFolders.has(gKey)) collapsedFolders.delete(gKey);
                        else collapsedFolders.add(gKey);
                        render();
                    });
                    rows.appendChild(header);
                    if (!collapsed) {
                        for (const id of group.items) rows.appendChild(buildRow(id));
                    }
                }
            } else {
                for (const id of organized.items) rows.appendChild(buildRow(id));
            }
            if (matchedIds.length === 0) rows.appendChild(make('div', 'rr-picker-empty', tt('No matches')));
            list.replaceChildren(rows);
            const matchedSet = new Set(matchedIds);
            if (!currentRow && (!selected[key] || !matchedSet.has(selected[key]))) {
                currentRow = firstRow;
                selected[key] = Number(currentRow?.dataset.id || matchedIds[0] || 0);
            }
            showSelection(currentRow);
            currentRow?.scrollIntoView({ block: 'nearest' });
            updateCounts();
        };

        folderSelect.addEventListener('change', () => {
            folderFilter = folderSelect.value;
            render();
        });
        sortSelect.addEventListener('change', () => {
            sortBy = sortSelect.value;
            render();
        });
        folderAssignSelect.addEventListener('change', () => {
            const id = selected[key];
            if (!id || !editor.databaseManager?.setEntryFolder) return;
            if (folderAssignSelect.value === '__new__') {
                folderInput.hidden = false;
                folderInput.value = '';
                folderInput.focus();
                return;
            }
            folderInput.hidden = true;
            folderInput.value = folderAssignSelect.value;
            editor.databaseManager.setEntryFolder(key, id, folderAssignSelect.value);
            editor._markDatabaseMutation?.();
            render();
        });
        folderInput.addEventListener('change', () => {
            const id = selected[key];
            if (!id || !editor.databaseManager?.setEntryFolder) return;
            editor.databaseManager.setEntryFolder(key, id, folderInput.value);
            editor._markDatabaseMutation?.();
            render();
        });

        for (const [button, next] of [[switchTab, 'switches'], [variableTab, 'variables']]) {
            // The search stays: its count on each tab says where else it matches.
            button.addEventListener('click', () => {
                if (key === next) return;
                key = next;
                render();
            });
        }
        tabs.addEventListener('keydown', event => {
            if (event.target !== switchTab && event.target !== variableTab) return;
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const next = event.target === switchTab ? variableTab : switchTab;
            next.click();
            next.focus();
        });
        for (const button of Object.values(filterButtons)) {
            button.addEventListener('click', () => {
                if (filter === button.dataset.filter) return;
                filter = button.dataset.filter;
                render();
            });
        }
        search.addEventListener('input', render);
        search.addEventListener('keydown', event => {
            if (event.key === 'Escape' && search.value) {
                event.preventDefault();
                event.stopPropagation();
                search.value = '';
                render();
            } else if (event.key === 'ArrowDown') {
                event.preventDefault();
                (selectedRow || list.querySelector('.rr-picker-item'))?.focus();
            }
        });
        clear.addEventListener('click', () => {
            search.value = '';
            render();
            search.focus();
        });
        const onResize = event => {
            if (event.detail === key) render();
        };
        window.addEventListener('rr-switch-variable-names-resized', onResize);
        (editor._detailCleanups ||= []).push(() => window.removeEventListener('rr-switch-variable-names-resized', onResize));
        name.addEventListener('input', () => {
            const id = selected[key];
            if (!id || nameOf(id) === name.value) return;
            names()[id] = name.value;
            const text = selectedRow?.querySelector('.rr-picker-name');
            if (text) {
                text.textContent = name.value || tt('(None)');
                text.classList.toggle('is-unnamed', !name.value);
            }
            title.textContent = name.value || tt('(None)');
            title.classList.toggle('is-unnamed', !name.value);
            editor._markDatabaseMutation();
            updateCounts();
        });
        maximum.addEventListener('click', async () => {
            const target = key;
            const kind = kindOf(target);
            const count = () => Math.max(0, (system[target]?.length || 0) - 1);
            const current = count();
            const isCurrent = editor.captureDetailContext();
            const canResize = () => isCurrent() && root.isConnected && !editor._databaseSaveInFlight && count() === current;
            const next = await SwitchVariablePicker.promptMaximum(kind, current, tt);
            if (next === null || next === current || !canResize()) return;
            // The numbers above the new maximum that events still use are counted: the game ignores a
            // switch or variable past the maximum, so those events would quietly stop working.
            let inUse = 0;
            if (next < current && index) for (let id = next + 1; id <= current; id++) if (index.uses(kind, id).length) inUse++;
            if (next < current && !await RRDialog.confirm(
                tt('This will remove names above the new maximum.') + (inUse
                    ? '\n\n' + (window.I18n ? window.I18n.formatText('{count} of the numbers above it are used in events. The game ignores a number past the maximum.', { count: inUse })
                        : `${inUse} of the numbers above it are used in events. The game ignores a number past the maximum.`)
                    : ''),
                { title: tt('Set Maximum'), ok: tt('Remove Names'), danger: true }
            )) return;
            if (!canResize()) return;
            system[target] = SwitchVariablePicker.resizeNames(system[target] || [], next);
            if (next < current) editor.databaseManager?.pruneSectionFolders?.(target, next);
            selected[target] = Math.min(selected[target] || 1, next);
            editor._markDatabaseMutation();
            if (key === target) render();
        });
        render();
        if (initialId && !name.disabled) name.focus({ preventScroll: true });

        // Where each is used: read once as the page opens, a few maps per frame; the list's counts and the
        // chosen one's places fill in when it is done.
        if (typeof RRSwitchVariableUses !== 'undefined') {
            const reactor = window.reactor;
            const pc = reactor?.projectController;
            const project = pc?.getCurrentProject ? pc.getCurrentProject() : null;
            const eventManager = reactor?.eventManager || pc?.eventManager;
            RRSwitchVariableUses.collect({
                db: editor.databaseManager,
                projectPath: project?.path,
                currentMap: eventManager?.currentMap,
                cancelled: () => !root.isConnected
            }).then(found => {
                if (!root.isConnected) return;
                index = found;
                for (const row of list.querySelectorAll('.rr-db-sv-row')) setUseChip(row, Number(row.dataset.id));
                showUses();
                updateCounts();
            });
        }
    }
}
