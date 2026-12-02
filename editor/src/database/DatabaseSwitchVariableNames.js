/** Project-wide switch and variable labels, edited in the Database session. */
class DatabaseSwitchVariableNames {
    static show(detail, editor, initialKind, initialId) {
        const system = editor.databaseManager.getSystem();
        if (!detail || !system) return;

        const doc = detail.ownerDocument;
        const tt = text => editor._tt(text);
        const make = (tag, className, text = '') => {
            const element = doc.createElement(tag);
            element.className = className;
            element.textContent = text;
            if (tag === 'button') element.type = 'button';
            return element;
        };
        const root = make('div', 'rr-db-switch-variable-names');
        const toolbar = make('div', 'rr-db-names-toolbar');
        const switchTab = make('button', 'rr-btn-secondary', tt('Switches'));
        const variableTab = make('button', 'rr-btn-secondary', tt('Variables'));
        const maximum = make('button', 'rr-btn-secondary', tt('Set Maximum...'));
        toolbar.append(switchTab, variableTab, maximum);

        const search = make('input', 'database-field-value');
        search.type = 'search';
        search.placeholder = tt('Type a number or a name');
        search.setAttribute('aria-label', search.placeholder);
        const list = make('div', 'rr-picker-list rr-accent-scrollbar');
        const field = make('label', 'rr-db-names-field');
        const label = make('span', 'database-field-label');
        const name = make('input', 'database-field-value');
        name.type = 'text';
        name.dir = 'auto';
        name.autocomplete = 'off';
        field.append(label, name);
        root.append(toolbar, search, list, field);
        detail.replaceChildren(root);

        const selected = { switches: 1, variables: 1 };
        let key = initialKind === 'variable' ? 'variables' : 'switches';
        if (Number.isInteger(initialId) && initialId > 0) selected[key] = initialId;
        let selectedRow;
        const names = () => system[key] || [];
        const padId = id => String(id).padStart(4, '0');
        const nameOf = id => names()[id] || '';
        const rowName = value => value || tt('(None)');
        const roving = window.RRKeyboardNavigation?.roving(list, {
            orientation: 'vertical',
            items: () => list.querySelectorAll('.rr-picker-item'),
            isSelected: row => row === selectedRow,
            select: row => {
                row.click();
                row.scrollIntoView({ block: 'nearest' });
            }
        });
        const showSelection = row => {
            selectedRow?.classList.remove('is-selected');
            selectedRow?.setAttribute('aria-pressed', 'false');
            selectedRow = row;
            selectedRow?.classList.add('is-selected');
            selectedRow?.setAttribute('aria-pressed', 'true');
            const id = selected[key];
            label.textContent = id ? `${tt('Name')} ${padId(id)}` : tt('Name');
            name.disabled = !id;
            name.value = nameOf(id);
            roving?.sync();
        };
        const render = () => {
            const count = Math.max(0, names().length - 1);
            const rows = doc.createDocumentFragment();
            let currentRow, firstRow;
            for (let id = 1; id <= count; id++) {
                if (!SwitchVariablePicker.matches(id, nameOf(id), search.value)) continue;
                const row = make('button', 'rr-picker-item');
                row.dataset.id = id;
                row.setAttribute('aria-pressed', 'false');
                const text = make('span', 'rr-picker-name', rowName(nameOf(id)));
                text.dir = 'auto';
                row.append(make('span', 'rr-picker-id', padId(id)), text);
                row.addEventListener('click', () => {
                    selected[key] = id;
                    showSelection(row);
                });
                rows.appendChild(row);
                firstRow ||= row;
                if (id === selected[key]) currentRow = row;
            }
            if (!firstRow) rows.appendChild(make('div', 'rr-picker-empty', tt('No matches')));
            list.replaceChildren(rows);
            currentRow ||= firstRow;
            selected[key] = Number(currentRow?.dataset.id || 0);
            showSelection(currentRow);
            currentRow?.scrollIntoView({ block: 'nearest' });
            switchTab.setAttribute('aria-pressed', String(key === 'switches'));
            variableTab.setAttribute('aria-pressed', String(key === 'variables'));
        };
        for (const [tab, next] of [[switchTab, 'switches'], [variableTab, 'variables']]) {
            tab.addEventListener('click', () => {
                if (key === next) return;
                key = next;
                search.value = '';
                render();
            });
        }
        search.addEventListener('input', render);
        const onResize = event => {
            if (event.detail === key) render();
        };
        window.addEventListener('rr-switch-variable-names-resized', onResize);
        (editor._detailCleanups ||= []).push(() => window.removeEventListener('rr-switch-variable-names-resized', onResize));
        name.addEventListener('input', () => {
            const id = selected[key];
            if (!id || nameOf(id) === name.value) return;
            names()[id] = name.value;
            selectedRow.querySelector('.rr-picker-name').textContent = rowName(name.value);
            editor._markDatabaseMutation();
        });
        maximum.addEventListener('click', async () => {
            const target = key;
            const kind = target === 'switches' ? 'switch' : 'variable';
            const count = () => Math.max(0, (system[target]?.length || 0) - 1);
            const current = count();
            const isCurrent = editor.captureDetailContext();
            const canResize = () => isCurrent() && root.isConnected && !editor._databaseSaveInFlight && count() === current;
            const next = await SwitchVariablePicker.promptMaximum(kind, current, tt);
            if (next === null || next === current || !canResize()) return;
            if (next < current && !await RRDialog.confirm(
                tt('This will remove names above the new maximum.'),
                { title: tt('Set Maximum'), ok: tt('Remove Names'), danger: true }
            )) return;
            if (!canResize()) return;
            system[target] = SwitchVariablePicker.resizeNames(system[target] || [], next);
            selected[target] = Math.min(selected[target] || 1, next);
            editor._markDatabaseMutation();
            if (key === target) {
                search.value = '';
                render();
            }
        });
        render();
        if (initialId && !name.disabled) name.focus({ preventScroll: true });
    }
}
