/**
 * Database3DBindings - actor and enemy 3D model bindings, stored in
 * `data/Database.r3d.json` beside the MZ database files rather than in
 * them, so an RPG Maker editor opening the project never sees a field
 * it doesn't know. Shape:
 *   { "version": 1,
 *     "actors":  { "<actorId>": spec },
 *     "enemies": { "<enemyId>": spec } }
 * with spec exactly what the map sidecar stores per event (name, file,
 * ext, size, scale, yaw/pitch/roll in degrees, faces).
 *
 * While a project's database is loaded, its bindings are part of the
 * Database's edits: the DatabaseManager registers its in-memory copy
 * (useStore), reads and writes go there, and the file is written with the
 * rest of the database on OK/Apply, so Cancel and list Undo take them back.
 */
(function(root) {
    'use strict';

    function filePath(projectPath) {
        const path = require('path');
        return path.join(projectPath, 'data', 'Database.r3d.json');
    }

    function writeFile(fs, destination, data) {
        const atomic = typeof root.RRWriteFileAtomicSync === 'function'
            ? root.RRWriteFileAtomicSync
            : null;
        if (atomic && typeof fs.renameSync === 'function') atomic(fs, destination, data, 'utf8');
        else fs.writeFileSync(destination, data, 'utf8');
    }

    // (projectPath) => the live bindings object for that project, or null.
    let storeProvider = null;

    function useStore(provider) {
        storeProvider = typeof provider === 'function' ? provider : null;
    }

    function liveStore(projectPath) {
        const store = storeProvider && projectPath ? storeProvider(projectPath) : null;
        return store && typeof store === 'object' && !Array.isArray(store) ? store : null;
    }

    function read(projectPath) {
        const live = liveStore(projectPath);
        if (live) return JSON.parse(JSON.stringify(live));
        const fs = require('fs');
        const destination = filePath(projectPath);
        try {
            const parsed = JSON.parse(fs.readFileSync(destination, 'utf8'));
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                throw new Error('Database.r3d.json must contain a JSON object');
            }
            return parsed;
        } catch (error) {
            if (error?.code === 'ENOENT') return {};
            error.filePath = destination;
            throw error;
        }
    }

    /**
     * Actors bind per surface: { character, face, battler } slots. A flat
     * legacy actor entry (spec at the top level) reads as its character
     * slot and migrates to slots on the next write.
     */
    function slotsOf(entry) {
        if (!entry || typeof entry !== 'object') return {};
        if (entry.name) return { character: entry };
        return entry;
    }

    function get(projectPath, section, id, slot) {
        const data = read(projectPath);
        const entry = data[section] && data[section][String(id)];
        if (slot) {
            const spec = slotsOf(entry)[slot];
            return spec && spec.name ? spec : null;
        }
        return entry && entry.name ? entry : null;
    }

    /** Put one binding into a bindings object (a slot of an actor, or a whole entry); a nameless spec removes it. */
    function apply(data, section, id, spec, slot) {
        if (slot) {
            const existing = slotsOf(data[section] && data[section][String(id)]);
            const entry = {};
            for (const key of Object.keys(existing)) {
                if (existing[key] && existing[key].name) entry[key] = existing[key];
            }
            if (spec && spec.name) entry[slot] = spec;
            else delete entry[slot];
            if (Object.keys(entry).length) {
                if (!data[section] || typeof data[section] !== 'object') data[section] = {};
                data[section][String(id)] = entry;
            } else if (data[section]) {
                delete data[section][String(id)];
                if (!Object.keys(data[section]).length) delete data[section];
            }
        } else if (spec && spec.name) {
            if (!data[section] || typeof data[section] !== 'object') data[section] = {};
            data[section][String(id)] = spec;
        } else if (data[section]) {
            delete data[section][String(id)];
            if (!Object.keys(data[section]).length) delete data[section];
        }
        return data;
    }

    /** Drop every binding of a section past `maxId` (the section's maximum shrank). */
    function prune(data, section, maxId) {
        const entries = data && data[section];
        if (!entries || typeof entries !== 'object') return false;
        let changed = false;
        for (const key of Object.keys(entries)) {
            if (Number(key) > maxId) { delete entries[key]; changed = true; }
        }
        if (!Object.keys(entries).length) delete data[section];
        return changed;
    }

    /** Write a bindings object as the file; with nothing bound the absent file is the clean state. */
    function writeStore(projectPath, data, fs = require('fs')) {
        const sections = Object.keys(data || {}).filter(key => key !== 'version');
        if (!sections.length) {
            fs.rmSync(filePath(projectPath), { force: true });
            return;
        }
        const out = Object.assign({}, data, { version: 1 });
        writeFile(fs, filePath(projectPath), (typeof RRJson !== 'undefined' && RRJson.stringify ? RRJson.stringify(out) : JSON.stringify(out, null, 2)) + '\n');
    }

    function set(projectPath, section, id, spec, slot) {
        const live = liveStore(projectPath);
        if (live) {
            apply(live, section, id, spec && spec.name ? JSON.parse(JSON.stringify(spec)) : spec, slot);
            return;
        }
        writeStore(projectPath, apply(read(projectPath), section, id, spec, slot));
    }

    function trySet(projectPath, section, id, spec, slot) {
        try { set(projectPath, section, id, spec, slot); return true; }
        catch (error) {
            console.error('Could not save 3D model binding:', error);
            RRDialog.alert(root.I18n ? root.I18n.tText('Could not save the 3D model binding.') : 'Could not save the 3D model binding.',
                { title: root.I18n ? root.I18n.t('menu.models3d') : '3D Models', kind: 'error' });
            return false;
        }
    }

    /**
     * `then()` once the model picker `modal` has closed, by Cancel or OK. Watched where the picker opened: with
     * the Database in a window of its own the picker opens in that window's body (RRPopoutBridge), and a watch on
     * the editor window's body never saw it close, so the slot went on showing the model it had before (a copied
     * vehicle its original's) until something changed in the editor window.
     */
    function whenPickerCloses(modal, then) {
        const body = (modal && modal.ownerDocument && modal.ownerDocument.body) || document.body;
        const open = () => modal ? modal.isConnected : !!document.getElementById('model-picker-modal');
        const watcher = new MutationObserver(() => {
            if (!open()) {
                watcher.disconnect();
                then();
            }
        });
        watcher.observe(body, { childList: true, subtree: true });
    }

    /**
     * The "3D Model" row shared by the actor/enemy/weapon/armor/item
     * editors: checkbox, current model name, Change Model button. Checking
     * opens the model picker; the picker's cancel path never calls back, so
     * the row watches for the modal leaving the DOM and resyncs to what the
     * sidecar actually holds.
     */
    function attachRow(host, options) {
        const projectManager = options.projectManager;
        const project = projectManager && (projectManager.getCurrentProject
            ? projectManager.getCurrentProject()
            : projectManager.currentProject);
        if (!project || !project.path || typeof document === 'undefined') return null;
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const section = options.section;
        const id = options.id;

        const row = document.createElement('div');
        row.className = 'form-row rr-3d-binding-row';
        row.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:8px;';
        row.innerHTML = `
            <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--color-text);cursor:pointer;">
                <input type="checkbox" class="system-checkbox rr-3d-binding-check">${tt('3D Model')}
            </label>
            <span class="rr-3d-binding-name database-field-value" style="display:inline-block;max-width:170px;padding:4px 6px;background:var(--color-bg-menubar);border:1px solid var(--color-border-input);border-radius:3px;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-rr-i18n-skip></span>
            <button type="button" class="rr-btn-chip rr-3d-binding-change">${tt('Change Model')}</button>
        `;
        const check = row.querySelector('.rr-3d-binding-check');
        const name = row.querySelector('.rr-3d-binding-name');
        const change = row.querySelector('.rr-3d-binding-change');

        // A mini render of the bound model under the icon: the icon stays
        // for menus, the model is visible right there in General.
        let pane = null;
        let thumb = null;
        if (options.previewHost && options.thumbnail) {
            pane = document.createElement('div');
            pane.style.cssText = 'display:none;flex-direction:column;align-items:center;gap:4px;margin-top:8px;';
            thumb = document.createElement('img');
            thumb.style.cssText = 'box-sizing:border-box;width:74px;height:100px;object-fit:contain;'
                + 'background:var(--color-bg-deep);border:1px solid var(--color-border);border-radius:4px;';
            pane.appendChild(thumb);
            options.previewHost.appendChild(pane);
            // Symmetry with the icon above: the model preview copies the
            // icon's bordered .database-preview footprint once it renders.
            const matchIcon = tries => {
                const iconBox = options.previewHost.querySelector('.database-preview');
                if (iconBox) {
                    const rect = iconBox.getBoundingClientRect();
                    if (rect.width >= 24 && rect.height >= 24) {
                        const style = getComputedStyle(iconBox);
                        thumb.style.width = Math.round(rect.width) + 'px';
                        thumb.style.height = Math.round(rect.height) + 'px';
                        thumb.style.border = style.border;
                        thumb.style.borderRadius = style.borderRadius;
                        thumb.style.backgroundColor = style.backgroundColor;
                        return;
                    }
                }
                if (tries > 0) setTimeout(() => matchIcon(tries - 1), 400);
            };
            matchIcon(5);
        }

        const sync = () => {
            let spec;
            try { spec = get(project.path, section, id); }
            catch (error) {
                check.disabled = change.disabled = true;
                name.style.display = '';
                name.textContent = tt('(Failed to load)');
                name.title = error.message || String(error);
                name.style.color = 'var(--color-danger-bright)';
                if (pane) pane.style.display = 'none';
                return;
            }
            check.disabled = change.disabled = false;
            name.title = '';
            name.style.color = '';
            if (options.onSync) options.onSync(spec);
            check.checked = !!spec;
            name.textContent = spec ? spec.name + (spec.variant ? ' · ' + spec.variant : '') : tt('(None)');
            name.style.display = spec ? '' : 'none';
            change.style.display = spec ? '' : 'none';
            if (row._rr3d && row._rr3d.afterSync) row._rr3d.afterSync(spec);
            if (pane) {
                pane.style.display = spec ? 'flex' : 'none';
                if (spec) {
                    thumb.style.opacity = '0.35';
                    const render = () => Promise.resolve().then(() => options.thumbnail(spec)).then(url => {
                        const still = get(project.path, section, id);
                        if (url && still && still.name === spec.name && (still.variant || '') === (spec.variant || '')) {
                            thumb.src = url;
                            thumb.style.opacity = '1';
                        }
                    }).catch(() => {});
                    render();
                }
            }
        };

        const openPicker = () => {
            // The picker's preview loads three.js through mapEditor3D, which
            // the database editors' bare {getCurrentProject} shim lacks —
            // without it the model list shows over a black preview.
            const mapEditor3D = (projectManager && projectManager.mapEditor3D)
                || (typeof window !== 'undefined' && window.reactor
                    && window.reactor.projectController
                    && window.reactor.projectController.mapEditor3D)
                || null;
            const picker = new ModelGraphicPicker({
                getCurrentProject: () => project,
                mapEditor3D
            });
            picker.show(get(project.path, section, id), result => {
                if (!trySet(project.path, section, id, result)) { sync(); return; }
                if (options.onChange) options.onChange(result);
            });
            whenPickerCloses(picker._modal, sync);
        };

        check.addEventListener('change', () => {
            if (check.checked) {
                openPicker();
            } else {
                if (!trySet(project.path, section, id, null)) { sync(); return; }
                if (options.onChange) options.onChange(null);
                sync();
            }
        });
        change.addEventListener('click', openPicker);

        // The graphic-type selector in the enemy editor drives this row; it
        // hides the checkbox and calls these instead.
        row._rr3d = {
            sync,
            openPicker,
            clear: () => {
                if (!trySet(project.path, section, id, null)) { sync(); return false; }
                if (options.onChange) options.onChange(null);
                sync();
                return true;
            },
            checkLabel: check.parentElement,
            name,
            change,
            bound: () => get(project.path, section, id),
            afterSync: null
        };
        sync();
        // Beside the record's other ticks (Can't be sold) where its page has a row of them, else a row of its own.
        const ticks = typeof host.querySelector === 'function' ? host.querySelector(':scope > .db-row-options') : null;
        if (ticks) { row.style.marginTop = '0'; ticks.appendChild(row); } else host.appendChild(row);
        return row;
    }

    /**
     * The key a use's thumbnail is kept under: the model's name alone when it
     * wears nothing (shared with the model list), else the name, the variant
     * and what that wears, so each variant, and each edit of one, has its own.
     */
    function thumbnailKey(spec, worn) {
        const stamp = typeof ModelVariantsPanel !== 'undefined' ? ModelVariantsPanel.lookStamp(worn) : '';
        return spec.variant || stamp ? [spec.name, spec.variant || '', stamp].join('|') : spec.name;
    }

    /**
     * A model's thumbnail as a data URL, cached on the Database 3D
     * section's editor (shared with its model list). Rendered once per
     * model and look — a re-render per detail refresh stalled the page —
     * with one delayed refresh because embedded textures decode after the
     * model. It shows what the use wears in the game: its variant's surface,
     * color and texture, or the model's own.
     */
    function modelThumbnail(reactor3dEditor, spec) {
        const ed = reactor3dEditor;
        if (!ed || !ed._renderThumbnail || !spec) return null;
        ed._ensureProjectCaches?.();
        const project = ed._project?.();
        const current = () => !ed._project || ed._project() === project;
        if (!ed._thumbs) ed._thumbs = {};
        if (!ed._thumbPromises) ed._thumbPromises = {};
        const worn = typeof ModelVariantsPanel !== 'undefined'
            ? ModelVariantsPanel.lookOf(project && project.path, spec.name, spec.variant || '') : null;
        const key = thumbnailKey(spec, worn);
        if (ed._thumbs[key]) return ed._thumbs[key];
        if (!ed.projectController.mapEditor3D && typeof window !== 'undefined'
            && window.reactor && window.reactor.projectController
            && window.reactor.projectController.mapEditor3D) {
            ed.projectController = {
                getCurrentProject: ed.projectController.getCurrentProject,
                mapEditor3D: window.reactor.projectController.mapEditor3D
            };
        }
        const entry = { name: spec.name, ext: spec.ext, file: spec.file, texture: spec.texture,
            ...(spec.variant ? { variant: spec.variant } : null), ...(key !== spec.name ? { worn } : null) };
        const cached = ed._readCachedThumbnail?.(entry);
        if (cached) {
            ed._thumbs[key] = cached;
            return cached;
        }
        if (ed._thumbPromises[key]) return ed._thumbPromises[key];
        const pendingCache = ed._thumbPromises;
        const pending = ed._renderThumbnail(entry, { isCurrent: current }).then(url => {
            if (!current()) return null;
            if (url) {
                ed._thumbs[key] = url;
                const template = ed._templates?.[spec.name];
                const decoded = typeof Database3DEditor === 'undefined'
                    || Database3DEditor.texturesDecoded(template?.userData?.glbTextures);
                if (decoded) ed._writeCachedThumbnail?.(entry, url);
                else setTimeout(() => {
                    if (!current()) return;
                    Promise.resolve(ed._renderThumbnail(entry, { isCurrent: current })).then(settled => {
                        if (current() && settled) {
                            ed._thumbs[key] = settled;
                            ed._writeCachedThumbnail?.(entry, settled);
                        }
                    }).catch(() => {});
                }, 1800);
            }
            return url;
        }).finally(() => { delete pendingCache[key]; });
        ed._thumbPromises[key] = pending;
        return pending;
    }

    function pickerController(projectManager, project) {
        const mapEditor3D = (projectManager && projectManager.mapEditor3D)
            || (typeof window !== 'undefined' && window.reactor
                && window.reactor.projectController
                && window.reactor.projectController.mapEditor3D)
            || null;
        return { getCurrentProject: () => project, mapEditor3D };
    }

    /**
     * The 3D corner checkbox on one of an actor's graphic boxes
     * (character sprite / face / SV battler). Checked, the box shows the
     * bound model — retitled, thumbnailed — and its button changes the
     * model; unchecked, the original 2D content and picker are untouched.
     */
    function decorateSlot(box, options) {
        const projectManager = options.projectManager;
        const project = projectManager && (projectManager.getCurrentProject
            ? projectManager.getCurrentProject()
            : projectManager.currentProject);
        if (!box || !project || !project.path) return null;
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const id = options.id;
        const slot = options.slot;
        const label = box.querySelector('.graphic-preview-label');
        const canvasBox = box.querySelector('.graphic-canvas-container');
        const nameTag2d = box.querySelector('.graphic-preview-name');
        if (nameTag2d && nameTag2d.dataset.source2d === undefined) nameTag2d.dataset.source2d = nameTag2d.textContent;
        const button = box.querySelector('.graphic-selector-button');
        if (!label || !canvasBox || !button) return null;
        const label2d = label.getAttribute('data-i18n-text-source') || label.textContent;
        const button2d = button.getAttribute('data-i18n-text-source') || button.textContent;

        // The 3D toggle sits beside the change button it re-aims — picking
        // a sprite or a model is one decision, made in one place — and the
        // title above keeps its full width.
        // Three columns keep the button itself dead centre; the checkbox
        // rides in the right column instead of pushing the button left.
        const bottomRow = document.createElement('div');
        bottomRow.style.cssText = 'display:grid;grid-template-columns:1fr auto 1fr;'
            + 'align-items:center;width:100%;';
        button.parentNode.insertBefore(bottomRow, button);
        bottomRow.appendChild(document.createElement('span'));
        bottomRow.appendChild(button);
        const corner = document.createElement('label');
        corner.style.cssText = 'display:flex;align-items:center;gap:4px;font-size:11px;'
            + 'color:var(--color-text-muted);cursor:pointer;white-space:nowrap;'
            + 'justify-self:start;padding-left:10px;';
        corner.setAttribute('data-rr-i18n-skip', '1');
        const check = document.createElement('input');
        check.type = 'checkbox';
        corner.appendChild(check);
        corner.appendChild(document.createTextNode('3D'));
        bottomRow.appendChild(corner);

        const pane = document.createElement('div');
        pane.className = 'graphic-3d-pane';
        pane.style.cssText = 'display:none;flex-direction:column;align-items:center;justify-content:center;'
            + 'gap:6px;height:176px;box-sizing:border-box;';
        const thumb = document.createElement('img');
        thumb.style.cssText = 'width:140px;height:140px;object-fit:contain;image-rendering:auto;'
            + 'background:var(--color-bg-deep);border:1px solid var(--color-border);border-radius:4px;';
        const nameTag = document.createElement('div');
        nameTag.setAttribute('data-rr-i18n-skip', '1');
        nameTag.style.cssText = 'font-size:11px;color:var(--color-text);max-width:150px;'
            + 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        pane.appendChild(thumb);
        pane.appendChild(nameTag);
        canvasBox.parentNode.insertBefore(pane, canvasBox.nextSibling);

        const bound = () => options.getBound ? options.getBound() : get(project.path, 'actors', id, slot);
        const write = spec => options.setBound ? options.setBound(spec) !== false : trySet(project.path, 'actors', id, spec, slot);
        const api = { afterSync: null };
        box._rr3dSlot = api;
        const sync = () => {
            if (box.dataset.rrExplicit === 'true') { if (api.afterSync) api.afterSync(); return; }
            let spec;
            try { spec = bound(); }
            catch (error) {
                check.disabled = button.disabled = true;
                pane.style.display = 'flex';
                thumb.style.display = 'none';
                nameTag.textContent = tt('(Failed to load)');
                nameTag.title = error.message || String(error);
                nameTag.style.color = 'var(--color-danger-bright)';
                return;
            }
            check.disabled = button.disabled = false;
            thumb.style.display = '';
            nameTag.title = '';
            nameTag.style.color = '';
            check.checked = !!spec;
            // The i18n pass re-applies a button's remembered source text, so
            // the source must move with the text or it snaps back.
            label.setAttribute('data-i18n-text-source', spec ? options.label : label2d);
            label.textContent = spec ? tt(options.label) : tt(label2d);
            canvasBox.style.display = spec ? 'none' : '';
            if (nameTag2d && !spec) { nameTag2d.style.display = ''; nameTag2d.textContent = nameTag2d.dataset.source2d || ''; nameTag2d.title = nameTag2d.textContent; }
            if (!spec) canvasBox._load2d?.();
            pane.style.display = spec ? 'flex' : 'none';
            button.setAttribute('data-i18n-text-source', spec ? 'Change Model' : button2d);
            button.textContent = spec ? tt('Change Model') : tt(button2d);
            if (spec) {
                const shown = spec.name + (spec.variant ? ' · ' + spec.variant : '');
                nameTag.textContent = shown;
                nameTag.style.display = nameTag2d ? 'none' : '';
                if (nameTag2d) { nameTag2d.style.display = ''; nameTag2d.textContent = shown; nameTag2d.title = shown; }
                thumb.style.opacity = '0.35';
                if (options.thumbnail) {
                    const render = () => Promise.resolve().then(() => options.thumbnail(spec)).then(url => {
                        if (url && bound() && bound().name === spec.name && (bound().variant || '') === (spec.variant || '')) {
                            thumb.src = url;
                            thumb.style.opacity = '1';
                        }
                    }).catch(() => {});
                    render();
                }
            }
            if (api.afterSync) api.afterSync(spec);
        };

        const openPicker = () => {
            const picker = new ModelGraphicPicker(pickerController(projectManager, project));
            picker.show(options.pickerValue ? options.pickerValue() : bound(), result => {
                // The modal-close observer restores the persisted selection on
                // failure too, without starting a second thumbnail render.
                if (write(result)
                    && result && result.name && options.onBound) options.onBound(result);
            }, options.framing ? { framing: true } : undefined);
            if (picker._modal) options.registerModal?.(picker._modal, () => picker._close?.());
            whenPickerCloses(picker._modal, sync);
        };

        check.addEventListener('change', () => {
            if (check.checked) openPicker();
            else {
                if (!write(null)) { sync(); return; }
                sync();
            }
        });
        // When the slot is 3D, the box's button belongs to the model
        // picker; capture beats the 2D handler already attached.
        button.addEventListener('click', event => {
            if (box.dataset.rrExplicit === 'true' || !bound()) return;
            event.stopImmediatePropagation();
            event.preventDefault();
            openPicker();
        }, true);

        Object.assign(api, {
            sync,
            openPicker,
            clear: () => {
                if (!write(null)) { sync(); return false; }
                sync();
                return true;
            },
            bound,
            corner,
            label,
            label2d,
            button,
            button2d,
            canvasBox,
            nameTag2d,
            pane
        });
        sync();
        return api;
    }

    const api = { filePath, read, get, set, apply, prune, writeStore, useStore, attachRow, decorateSlot, modelThumbnail, thumbnailKey };
    root.RRDatabase3DBindings = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
