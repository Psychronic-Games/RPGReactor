/**
 * CustomQuickEvents - User-made reusable Quick Event templates with
 * optional {{Placeholder|Default}} parameters and JSON export/import.
 *
 * Stored in localStorage under STORAGE_KEY so templates persist across
 * projects on both desktop (NW.js) and browser builds, and can be exported
 * or imported as portable JSON bundles to share with others.
 */
(function(root) {
    'use strict';

    const STORAGE_KEY = 'rr.customQuickEvents.v1';
    const EXPORT_FORMAT = 'rpg-reactor-quick-events';
    const EXPORT_VERSION = 1;
    const PLACEHOLDER_RE = /\{\{([A-Za-z0-9_ .-]{1,40})(?:\|([^{}]*))?\}\}/g;
    const TEXT_COMMAND_CODES = new Set([101, 102, 108, 320, 324, 325, 401, 402, 405, 408]);
    const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

    function clone(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function tt(text, params) {
        if (typeof window !== 'undefined' && window.I18n) {
            if (params && window.I18n.formatText) return window.I18n.formatText(text, params);
            if (window.I18n.tText) return window.I18n.tText(text);
        }
        if (!params) return text;
        return text.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
    }

    function defaultStorage() {
        try {
            return typeof localStorage !== 'undefined' ? localStorage : null;
        } catch (_e) {
            return null;
        }
    }

    function makeId() {
        return `qe_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    }

    function isValidCommand(cmd) {
        return !!cmd && typeof cmd === 'object' && !Array.isArray(cmd) &&
            Number.isInteger(cmd.code) &&
            Number.isInteger(cmd.indent) && cmd.indent >= 0 &&
            Array.isArray(cmd.parameters);
    }

    function isValidPage(page) {
        return !!page && typeof page === 'object' && !Array.isArray(page) &&
            Array.isArray(page.list) && page.list.length > 0 &&
            page.list.every(isValidCommand);
    }

    function normalizePage(rawPage) {
        const src = clone(rawPage);
        const defaultConditions = {
            actorId: 1, actorValid: false, itemId: 1, itemValid: false,
            selfSwitchCh: 'A', selfSwitchValid: false,
            switch1Id: 1, switch1Valid: false,
            switch2Id: 1, switch2Valid: false,
            variableId: 1, variableValid: false, variableValue: 0
        };
        const defaultImage = { tileId: 0, characterName: '', direction: 2, pattern: 0, characterIndex: 0 };
        const defaultMoveRoute = {
            list: [{ code: 0, indent: null, parameters: [] }],
            repeat: true, skippable: false, wait: false
        };
        const rawRoute = src.moveRoute && typeof src.moveRoute === 'object' && !Array.isArray(src.moveRoute) ? src.moveRoute : {};
        const routeList = Array.isArray(rawRoute.list) && rawRoute.list.length > 0
            ? rawRoute.list
            : defaultMoveRoute.list;
        const list = src.list.slice();
        const last = list[list.length - 1];
        if (!last || last.code !== 0) {
            list.push({ code: 0, indent: 0, parameters: [] });
        }
        return {
            ...src,
            conditions: {
                ...defaultConditions,
                ...(src.conditions && typeof src.conditions === 'object' && !Array.isArray(src.conditions) ? src.conditions : {})
            },
            directionFix: Boolean(src.directionFix),
            image: {
                ...defaultImage,
                ...(src.image && typeof src.image === 'object' && !Array.isArray(src.image) ? src.image : {})
            },
            moveFrequency: Number.isFinite(Number(src.moveFrequency)) ? Number(src.moveFrequency) : 3,
            moveRoute: {
                ...defaultMoveRoute,
                ...rawRoute,
                list: routeList
            },
            moveSpeed: Number.isFinite(Number(src.moveSpeed)) ? Number(src.moveSpeed) : 3,
            moveType: Number.isFinite(Number(src.moveType)) ? Number(src.moveType) : 0,
            priorityType: Number.isFinite(Number(src.priorityType)) ? Number(src.priorityType) : 1,
            stepAnime: Boolean(src.stepAnime),
            through: Boolean(src.through),
            trigger: Number.isFinite(Number(src.trigger)) ? Number(src.trigger) : 0,
            walkAnime: src.walkAnime === undefined ? true : Boolean(src.walkAnime),
            list
        };
    }

    function normalizeTemplate(raw) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
        const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : '';
        if (!name) return null;
        const ev = raw.event;
        if (!ev || typeof ev !== 'object' || Array.isArray(ev)) return null;
        if (!Array.isArray(ev.pages) || ev.pages.length === 0 || !ev.pages.every(isValidPage)) return null;

        const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 64) : makeId();
        const category = typeof raw.category === 'string' ? raw.category.trim().slice(0, 48) : '';
        const description = typeof raw.description === 'string' ? raw.description.trim().slice(0, 240) : '';
        const cleanEvent = {
            name: typeof ev.name === 'string' && ev.name.trim() ? ev.name.trim().slice(0, 80) : name,
            note: typeof ev.note === 'string' ? ev.note : '',
            pages: ev.pages.map(normalizePage)
        };
        return { id, name, category, description, event: cleanEvent };
    }

    function fromEvent(event, meta = {}) {
        if (!event || !Array.isArray(event.pages) || event.pages.length === 0) {
            throw new TypeError('A Quick Event template requires an event with at least one page.');
        }
        const name = typeof meta.name === 'string' && meta.name.trim()
            ? meta.name.trim()
            : (event.name || 'Custom Event');
        const normalized = normalizeTemplate({
            id: meta.id || makeId(),
            name,
            category: meta.category || '',
            description: meta.description || '',
            event: {
                name: event.name || name,
                note: typeof event.note === 'string' ? event.note : '',
                pages: clone(event.pages)
            }
        });
        if (!normalized) {
            throw new TypeError('Event pages or commands are not valid for a Quick Event template.');
        }
        return normalized;
    }

    function scanStringPlaceholders(str, seen, out) {
        if (typeof str !== 'string' || str.indexOf('{{') < 0) return;
        PLACEHOLDER_RE.lastIndex = 0;
        let match;
        while ((match = PLACEHOLDER_RE.exec(str))) {
            const key = match[1].trim();
            if (!key || seen.has(key)) continue;
            seen.add(key);
            out.push({ key, defaultValue: match[2] !== undefined ? match[2] : '' });
        }
    }

    function walkEventStrings(ev, visit) {
        if (typeof ev.name === 'string') ev.name = visit(ev.name);
        if (typeof ev.note === 'string') ev.note = visit(ev.note);
        for (const page of ev.pages || []) {
            for (const cmd of page.list || []) {
                if (!TEXT_COMMAND_CODES.has(cmd.code) || !Array.isArray(cmd.parameters)) continue;
                if (cmd.code === 102 && Array.isArray(cmd.parameters[0])) {
                    cmd.parameters[0] = cmd.parameters[0].map(choice =>
                        typeof choice === 'string' ? visit(choice) : choice);
                } else {
                    for (let i = 0; i < cmd.parameters.length; i++) {
                        if (typeof cmd.parameters[i] === 'string') {
                            cmd.parameters[i] = visit(cmd.parameters[i]);
                        }
                    }
                }
            }
        }
    }

    /** Return unique [{ key, defaultValue }] placeholders declared inside a template. */
    function extractPlaceholders(template) {
        const normalized = normalizeTemplate(template);
        if (!normalized) return [];
        const seen = new Set();
        const out = [];
        walkEventStrings(normalized.event, str => {
            scanStringPlaceholders(str, seen, out);
            return str;
        });
        return out;
    }

    function applyPlaceholders(str, values) {
        if (typeof str !== 'string' || str.indexOf('{{') < 0) return str;
        return str.replace(PLACEHOLDER_RE, (full, rawKey, defVal) => {
            const key = rawKey.trim();
            if (values && Object.prototype.hasOwnProperty.call(values, key)) {
                return String(values[key]);
            }
            return defVal !== undefined ? defVal : full;
        });
    }

    /** Create a concrete map event object placed at (x, y) with the given event ID. */
    function instantiate(template, id, x, y, values = null) {
        const normalized = normalizeTemplate(template);
        if (!normalized) throw new TypeError('Invalid Quick Event template');
        const ev = clone(normalized.event);
        const resolved = values && typeof values === 'object' ? values : null;
        walkEventStrings(ev, str => applyPlaceholders(str, resolved));
        return {
            id: Number(id) || 1,
            name: ev.name || normalized.name,
            note: ev.note || '',
            pages: ev.pages,
            x: Math.floor(Number(x) || 0),
            y: Math.floor(Number(y) || 0)
        };
    }

    function load(storage = defaultStorage()) {
        if (!storage) return [];
        try {
            const raw = storage.getItem(STORAGE_KEY);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return [];
            return parsed.map(normalizeTemplate).filter(Boolean);
        } catch (_e) {
            return [];
        }
    }

    function save(templates, storage = defaultStorage()) {
        if (!storage) return false;
        const clean = (Array.isArray(templates) ? templates : []).map(normalizeTemplate).filter(Boolean);
        try {
            storage.setItem(STORAGE_KEY, JSON.stringify(clean));
            return true;
        } catch (_e) {
            return false;
        }
    }

    function add(template, storage = defaultStorage()) {
        const normalized = normalizeTemplate(template);
        if (!normalized) throw new TypeError('Invalid Quick Event template');
        const list = load(storage);
        while (list.some(item => item.id === normalized.id)) {
            normalized.id = makeId();
        }
        list.push(normalized);
        save(list, storage);
        return normalized;
    }

    function update(id, patch, storage = defaultStorage()) {
        const list = load(storage);
        const index = list.findIndex(item => item.id === id);
        if (index < 0) return null;
        const merged = normalizeTemplate({
            ...list[index],
            ...patch,
            id: list[index].id,
            event: patch && patch.event ? patch.event : list[index].event
        });
        if (!merged) return null;
        list[index] = merged;
        save(list, storage);
        return merged;
    }

    function remove(id, storage = defaultStorage()) {
        const list = load(storage);
        const next = list.filter(item => item.id !== id);
        if (next.length === list.length) return false;
        save(next, storage);
        return true;
    }

    /** The categories in use, each once whatever its capitals, in alphabetical order. */
    function categories(storage = defaultStorage()) {
        const seen = new Map();
        for (const item of load(storage)) {
            const key = (item.category || '').toLowerCase();
            if (key && !seen.has(key)) seen.set(key, item.category);
        }
        return [...seen.values()].sort((a, b) => a.localeCompare(b));
    }

    function exportBundle(templates) {
        const clean = (Array.isArray(templates) ? templates : [templates])
            .map(normalizeTemplate).filter(Boolean);
        return JSON.stringify({
            format: EXPORT_FORMAT,
            version: EXPORT_VERSION,
            exportedAt: new Date().toISOString(),
            templates: clean
        }, null, 2);
    }

    function parseImportJson(jsonText) {
        if (typeof jsonText !== 'string' || !jsonText.trim()) {
            throw new Error('Import file is empty.');
        }
        let parsed;
        try {
            parsed = JSON.parse(jsonText);
        } catch (err) {
            throw new Error(`Invalid JSON: ${err.message}`);
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('Unsupported Quick Event file format.');
        }
        if (parsed.format !== EXPORT_FORMAT) {
            throw new Error('This file is not an RPG Reactor Quick Events file.');
        }
        if (parsed.version !== EXPORT_VERSION) {
            throw new Error(`Unsupported Quick Events format version: ${parsed.version}`);
        }
        const rawList = Array.isArray(parsed.templates)
            ? parsed.templates
            : (parsed.template ? [parsed.template] : null);
        if (!rawList) {
            throw new Error('No Quick Event templates found in file.');
        }
        const templates = rawList.map(normalizeTemplate).filter(Boolean);
        if (templates.length === 0) {
            throw new Error('No valid Quick Event templates found in file.');
        }
        return templates;
    }

    /**
     * Import parsed templates into storage.
     * mode: 'keep' (rename/new id if name collides) | 'replace' (overwrite matching name)
     */
    function importTemplates(incoming, { mode = 'keep', storage = defaultStorage() } = {}) {
        const list = load(storage);
        let added = 0;
        let replaced = 0;
        for (const raw of incoming || []) {
            const tpl = normalizeTemplate(raw);
            if (!tpl) continue;
            const existingIdx = list.findIndex(item => item.name.toLowerCase() === tpl.name.toLowerCase());
            if (existingIdx >= 0 && mode === 'replace') {
                tpl.id = list[existingIdx].id;
                list[existingIdx] = tpl;
                replaced++;
            } else {
                if (existingIdx >= 0) {
                    const base = tpl.name;
                    let suffix = 2;
                    const makeCandidate = n => {
                        const tag = ` (${n})`;
                        return `${base.slice(0, Math.max(1, 80 - tag.length))}${tag}`;
                    };
                    let candidate = makeCandidate(suffix);
                    while (list.some(item => item.name.toLowerCase() === candidate.toLowerCase())) {
                        suffix++;
                        candidate = makeCandidate(suffix);
                    }
                    tpl.name = candidate;
                }
                while (list.some(item => item.id === tpl.id)) {
                    tpl.id = makeId();
                }
                list.push(tpl);
                added++;
            }
        }
        save(list, storage);
        return { added, replaced, total: list.length };
    }

    function downloadJson(filename, jsonText) {
        const blob = new Blob([jsonText], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function pickJsonFile(onText, onError) {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.addEventListener('change', () => {
            const file = input.files && input.files[0];
            if (!file) return;
            if (file.size > MAX_IMPORT_BYTES) {
                if (typeof onError === 'function') onError(new Error('Quick Event file is too large (max 2 MB).'));
                return;
            }
            const reader = new FileReader();
            reader.onload = () => onText(String(reader.result || ''));
            reader.onerror = () => {
                if (typeof onError === 'function') onError(new Error('Failed to read Quick Event file.'));
            };
            reader.readAsText(file);
        });
        input.click();
    }

    function createModalShell(title, width = '520px') {
        const overlay = document.createElement('div');
        overlay.className = 'rr-modal-overlay';
        overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.65);z-index:10020;display:flex;align-items:center;justify-content:center;';
        const box = document.createElement('div');
        box.className = 'rr-modal rr-quick-event-modal';
        box.style.cssText = `width:min(${width}, calc(100vw - 24px));max-height:88vh;display:flex;flex-direction:column;`;
        const header = document.createElement('div');
        header.className = 'rr-modal-header';
        const titleEl = document.createElement('div');
        titleEl.className = 'rr-modal-title';
        titleEl.textContent = title;
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'rr-modal-close';
        closeBtn.setAttribute('aria-label', tt('Close'));
        closeBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
        header.append(titleEl, closeBtn);
        const body = document.createElement('div');
        body.style.cssText = 'padding:16px;display:flex;flex-direction:column;gap:12px;overflow-y:auto;min-height:0;';
        const footer = document.createElement('div');
        footer.className = 'rr-modal-footer';
        box.append(header, body, footer);
        overlay.appendChild(box);
        const onKeyDown = (event) => {
            if (event.key === 'Escape') close();
        };
        const close = () => {
            document.removeEventListener('keydown', onKeyDown);
            overlay.remove();
        };
        closeBtn.addEventListener('click', close);
        document.addEventListener('keydown', onKeyDown);
        document.body.appendChild(overlay);
        return { overlay, box, body, footer, close };
    }

    function showSaveDialog(event, onSaved) {
        const { body, footer, close } = createModalShell(tt('Save as Quick Event'), '440px');
        const makeField = (labelText, value, placeholder = '') => {
            const wrap = document.createElement('label');
            wrap.style.cssText = 'display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--color-text);';
            const span = document.createElement('span');
            span.textContent = labelText;
            const input = document.createElement('input');
            input.type = 'text';
            input.value = value || '';
            input.placeholder = placeholder;
            input.style.cssText = 'padding:6px 10px;background:var(--color-bg-input);color:var(--color-text);border:1px solid var(--color-border-input);border-radius:3px;font-size:13px;';
            wrap.append(span, input);
            return { wrap, input };
        };

        const nameField = makeField(tt('Name:'), event.name || '', tt('Custom Event'));
        // The categories in use, and New category, which opens a name field under the list.
        const catField = makeField(tt('Category:'), '');
        const catSelect = document.createElement('select');
        catSelect.className = 'quick-event-category';
        catSelect.style.cssText = catField.input.style.cssText;
        const addOption = (value, text) => {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = text;
            catSelect.appendChild(option);
        };
        const known = categories();
        addOption('none', tt('No category'));
        known.forEach((name, index) => addOption(String(index), name));
        addOption('new', tt('New category...'));
        const newCategory = catField.input;
        newCategory.className = 'quick-event-new-category';
        newCategory.placeholder = tt('Name of the new category');
        newCategory.setAttribute('aria-label', tt('Name of the new category'));
        newCategory.maxLength = 48;
        newCategory.style.display = 'none';
        catField.wrap.insertBefore(catSelect, newCategory);
        catSelect.addEventListener('change', () => {
            newCategory.style.display = catSelect.value === 'new' ? '' : 'none';
            if (catSelect.value === 'new') newCategory.focus();
        });
        const chosenCategory = () => {
            if (catSelect.value === 'none') return '';
            if (catSelect.value !== 'new') return known[Number(catSelect.value)] || '';
            const typed = newCategory.value.trim();
            // One already in use, typed in other capitals, is that one.
            return known.find(name => name.toLowerCase() === typed.toLowerCase()) || typed;
        };
        const descField = makeField(tt('Description:'), '', tt('Optional'));
        const hint = document.createElement('div');
        hint.style.cssText = 'font-size:11px;color:var(--color-text-muted);';
        hint.textContent = tt('Tip: text like {{Name|Default}} in messages or notes becomes a prompt when placing this Quick Event.');
        body.append(nameField.wrap, catField.wrap, descField.wrap, hint);

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'rr-btn-secondary';
        cancelBtn.textContent = tt('Cancel');
        cancelBtn.addEventListener('click', close);

        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'rr-button-primary';
        saveBtn.textContent = tt('Save');
        saveBtn.addEventListener('click', () => {
            const name = nameField.input.value.trim();
            if (!name) {
                nameField.input.focus();
                return;
            }
            if (catSelect.value === 'new' && !newCategory.value.trim()) {
                newCategory.focus();
                return;
            }
            const saved = add(fromEvent(event, {
                name,
                category: chosenCategory(),
                description: descField.input.value.trim()
            }));
            close();
            if (typeof onSaved === 'function') onSaved(saved);
        });
        footer.append(cancelBtn, saveBtn);
        nameField.input.focus();
    }

    function showPlaceholderPrompt(template, onConfirm) {
        const placeholders = extractPlaceholders(template);
        if (placeholders.length === 0) {
            onConfirm({});
            return;
        }
        const { body, footer, close } = createModalShell(template.name, '420px');
        const values = Object.create(null);
        const inputs = [];
        for (const item of placeholders) {
            values[item.key] = item.defaultValue;
            const wrap = document.createElement('label');
            wrap.style.cssText = 'display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--color-text);';
            const span = document.createElement('span');
            span.textContent = `${item.key}:`;
            const input = document.createElement('input');
            input.type = 'text';
            input.value = item.defaultValue;
            input.style.cssText = 'padding:6px 10px;background:var(--color-bg-input);color:var(--color-text);border:1px solid var(--color-border-input);border-radius:3px;font-size:13px;';
            input.addEventListener('input', () => { values[item.key] = input.value; });
            wrap.append(span, input);
            body.appendChild(wrap);
            inputs.push(input);
        }
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'rr-btn-secondary';
        cancelBtn.textContent = tt('Cancel');
        cancelBtn.addEventListener('click', close);
        const okBtn = document.createElement('button');
        okBtn.type = 'button';
        okBtn.className = 'rr-button-primary';
        okBtn.textContent = tt('OK');
        okBtn.addEventListener('click', () => {
            close();
            onConfirm(values);
        });
        footer.append(cancelBtn, okBtn);
        if (inputs[0]) inputs[0].focus();
    }

    function showManagerDialog({ canPlace = false, onPlace = null } = {}) {
        const { body, footer, close } = createModalShell(tt('Manage Quick Events'), '600px');
        const status = document.createElement('div');
        status.style.cssText = 'font-size:12px;color:var(--color-text-muted);min-height:16px;';
        const listWrap = document.createElement('div');
        listWrap.style.cssText = 'display:flex;flex-direction:column;gap:8px;max-height:52vh;overflow-y:auto;';
        const about = document.createElement('div');
        about.style.cssText = 'font-size:12px;color:var(--color-text-muted);line-height:1.45;';
        about.textContent = tt('Export saves Quick Events to a .rrquickevent.json file. Import reads that file, to bring them to another computer or take in ones someone shared with you.');
        body.append(listWrap, about, status);

        const render = () => {
            listWrap.innerHTML = '';
            const items = load();
            if (items.length === 0) {
                const empty = document.createElement('div');
                empty.style.cssText = 'padding:18px;text-align:center;color:var(--color-text-muted);font-size:13px;';
                empty.textContent = tt('No custom Quick Events saved yet. Right-click an event on the map to save one, or import a file.');
                listWrap.appendChild(empty);
                return;
            }
            for (const item of items) {
                const row = document.createElement('div');
                row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 10px;border:1px solid var(--color-border);border-radius:4px;background:var(--color-bg-panel);';
                const info = document.createElement('div');
                info.style.cssText = 'display:flex;flex-direction:column;gap:2px;min-width:0;flex:1;';
                const title = document.createElement('div');
                title.style.cssText = 'font-weight:600;font-size:13px;color:var(--color-text);';
                title.textContent = item.category ? `[${item.category}] ${item.name}` : item.name;
                const sub = document.createElement('div');
                sub.style.cssText = 'font-size:11px;color:var(--color-text-muted);';
                const pagesText = `${item.event.pages.length} ${tt('pages')}`;
                sub.textContent = item.description ? `${item.description} (${pagesText})` : pagesText;
                info.append(title, sub);

                const actions = document.createElement('div');
                actions.style.cssText = 'display:flex;gap:6px;flex-shrink:0;';
                if (canPlace && typeof onPlace === 'function') {
                    const placeBtn = document.createElement('button');
                    placeBtn.type = 'button';
                    placeBtn.className = 'rr-button-primary';
                    placeBtn.textContent = tt('Place');
                    placeBtn.addEventListener('click', () => {
                        close();
                        onPlace(item);
                    });
                    actions.appendChild(placeBtn);
                }
                const exportBtn = document.createElement('button');
                exportBtn.type = 'button';
                exportBtn.className = 'rr-btn-secondary';
                exportBtn.textContent = tt('Export');
                exportBtn.addEventListener('click', () => {
                    const slug = item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'quick-event';
                    downloadJson(`${slug}.rrquickevent.json`, exportBundle([item]));
                    status.textContent = tt('Exported Quick Event.');
                });
                const deleteBtn = document.createElement('button');
                deleteBtn.type = 'button';
                deleteBtn.className = 'rr-btn-secondary';
                deleteBtn.textContent = tt('Delete');
                deleteBtn.addEventListener('click', () => {
                    remove(item.id);
                    render();
                });
                actions.append(exportBtn, deleteBtn);
                row.append(info, actions);
                listWrap.appendChild(row);
            }
        };

        const importBtn = document.createElement('button');
        importBtn.type = 'button';
        importBtn.className = 'rr-btn-secondary';
        importBtn.textContent = tt('Import...');
        importBtn.addEventListener('click', () => {
            pickJsonFile(text => {
                try {
                    const parsed = parseImportJson(text);
                    const result = importTemplates(parsed, { mode: 'keep' });
                    status.textContent = tt('Imported {count} Quick Event(s).', { count: result.added + result.replaced });
                    render();
                } catch (err) {
                    status.textContent = err.message;
                }
            }, err => {
                status.textContent = err.message;
            });
        });

        const exportAllBtn = document.createElement('button');
        exportAllBtn.type = 'button';
        exportAllBtn.className = 'rr-btn-secondary';
        exportAllBtn.textContent = tt('Export All');
        exportAllBtn.addEventListener('click', () => {
            const items = load();
            if (items.length === 0) {
                status.textContent = tt('Nothing to export.');
                return;
            }
            downloadJson('quick-events.rrquickevent.json', exportBundle(items));
            status.textContent = tt('Exported {count} Quick Event(s).', { count: items.length });
        });

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'rr-button-primary';
        closeBtn.textContent = tt('Close');
        closeBtn.addEventListener('click', close);

        footer.append(importBtn, exportAllBtn, closeBtn);
        render();
    }

    const api = {
        STORAGE_KEY,
        EXPORT_FORMAT,
        EXPORT_VERSION,
        normalizeTemplate,
        fromEvent,
        extractPlaceholders,
        instantiate,
        load,
        save,
        add,
        update,
        remove,
        categories,
        exportBundle,
        parseImportJson,
        importTemplates,
        showSaveDialog,
        showPlaceholderPrompt,
        showManagerDialog
    };

    if (root) root.RRCustomQuickEvents = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
