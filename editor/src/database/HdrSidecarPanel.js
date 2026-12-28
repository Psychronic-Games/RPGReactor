/**
 * RRHdrSettingsPanel - Database › Animations' HDR settings, for an HDR
 * effect's `.hdr.json` sidecar (docs/HDR-EFFECT-OVERLAY.md).
 *
 * The sidecar belongs to the effect file, so every animation that plays the
 * effect shares it. Edits are held as a draft per sidecar file (`drafts`, a
 * Map the animation page keeps for the Database's session): leaving one
 * animation for another keeps them, the panel's Save writes the file, and
 * the Database's OK and Apply write every draft before the rest (Cancel
 * asks first). The preview follows the draft while it is valid.
 *
 * The bloom, its cutoff, the twin and the companion are edited here; the
 * grade and the keys are shown, and edited in the file.
 */
(function (root) {
    'use strict';

    const model = () => root.RRHdrSidecar;
    const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
        const LABEL = 'font-size:11px;color:var(--color-text-muted);margin-bottom:3px;';
    const BUTTON = 'padding:4px 10px;font-size:11px;';

    /** Write file text through the atomic helper where the editor has it. */
    function writeText(file, text) {
        const fs = require('fs');
        if (typeof root.RRWriteFileAtomicSync === 'function') root.RRWriteFileAtomicSync(fs, file, text, 'utf8');
        else fs.writeFileSync(file, text, 'utf8');
    }

    /**
     * The draft for one sidecar file, read from disk the first time it is
     * asked for: { path, name, original, working, error, missing }.
     */
    function draftFor(drafts, sidecarPath, effectName) {
        if (drafts.has(sidecarPath)) return drafts.get(sidecarPath);
        const fs = require('fs');
        const draft = { path: sidecarPath, name: effectName, original: null, working: null, error: null, missing: false };
        if (!fs.existsSync(sidecarPath)) draft.missing = true;
        else {
            let text;
            try { text = fs.readFileSync(sidecarPath, 'utf8'); } catch (error) { draft.error = error.message; }
            if (text !== undefined) {
                const parsed = model().parse(text);
                if (parsed.error) draft.error = parsed.error;
                else if (!parsed.sidecar || typeof parsed.sidecar !== 'object' || Array.isArray(parsed.sidecar)) draft.error = 'not an object';
                else { draft.original = parsed.sidecar; draft.working = model().clone(parsed.sidecar); }
            }
        }
        drafts.set(sidecarPath, draft);
        return draft;
    }

    const dirty = draft => !!(draft && draft.working && draft.original && !model().same(draft.original, draft.working));

    /** The drafts with unsaved edits. */
    function pending(drafts) {
        return Array.from(drafts ? drafts.values() : []).filter(dirty);
    }

    /** Write one draft; true when written. Refuses (with a message) while it is invalid. */
    function save(draft, tt = text => text) {
        if (!dirty(draft)) return { ok: true };
        const problems = model().check(draft.working, draft.name);
        if (problems.length) return { ok: false, message: tt('Fix the marked HDR settings before saving.') };
        try {
            writeText(draft.path, model().format(draft.working));
        } catch (error) {
            return { ok: false, message: tt('Could not save {file}: {error}').replace('{file}', draft.path).replace('{error}', error.message) };
        }
        draft.original = model().clone(draft.working);
        return { ok: true };
    }

    /** Write every draft with edits; the first refusal stops and is returned. */
    function saveAll(drafts, tt) {
        for (const draft of pending(drafts)) {
            const result = save(draft, tt);
            if (!result.ok) return result;
        }
        return { ok: true };
    }

    /** Forget every draft's edits. */
    function discardAll(drafts) {
        for (const draft of drafts.values()) if (draft.original) draft.working = model().clone(draft.original);
    }

    /** A list of numbers or keys as a short reading: "3 keys, frames 0 to 120". */
    function keysText(keys, tt) {
        if (!Array.isArray(keys) || !keys.length) return '';
        const first = keys[0] && keys[0][0], last = keys[keys.length - 1] && keys[keys.length - 1][0];
        return tt('{count} keys, frames {first} to {last}').replace('{count}', keys.length).replace('{first}', first).replace('{last}', last);
    }

    /**
     * Show the HDR settings for one effect in `host`.
     * options: { drafts, sidecarPath, effectName, animations: [{ id, name }],
     *   effectNames: () => [names under effects/], asked for when a name field is first used,
     *   others: done => stop, calls done([{ name, sidecar }]) once the other effects' files are read,
     *   onPreview(sidecar, { reload }), tt }
     * Returns { refresh(), destroy() }.
     */
    function mount(host, options) {
        const tt = options.tt || (text => text);
        const draft = draftFor(options.drafts, options.sidecarPath, options.effectName);
        const fileName = String(options.sidecarPath).split(/[\\/]/).pop();
        const listId = 'rr-hdr-effect-names';
        let names = null, others = [];

        const usedBy = () => {
            const list = options.animations || [];
            const names = list.slice(0, 4).map(a => `${String(a.id).padStart(4, '0')}: ${a.name || ''}`).join(', ') + (list.length > 4 ? ', …' : '');
            return tt('This file belongs to the effect: changes apply to every animation that plays it ({count}): {names}.')
                .replace('{count}', list.length).replace('{names}', names);
        };

        const number = (field, value, extra = '') =>
            `<input type="number" step="any" data-hdr-field="${field}" value="${Number.isFinite(value) ? value : ''}" class="database-field-value" style="width:100%;" ${extra}>`;
        const problemSlot = field => `<div data-hdr-problem="${field}" hidden style="font-size:10px;color:var(--color-warning);margin-top:2px;"></div>`;

        function markup() {
            const header = `<div class="rr-db-fold-header database-section-header anim-subhead" data-section-key="hdr-settings">${tt('HDR Settings')}</div>`;
            if (draft.missing) {
                return header + `<div style="font-size:10px;color:var(--color-warning);">${esc(tt('This HDR effect has no {file}, so the game will not play it.').replace('{file}', fileName))}</div>`;
            }
            if (draft.error) {
                return header + `<div style="font-size:10px;color:var(--color-warning);">${esc(tt('{file} cannot be read: {error}').replace('{file}', fileName).replace('{error}', draft.error))}</div>`;
            }
            const s = draft.working;
            const b = (s.bloom && typeof s.bloom === 'object') ? s.bloom : {};
            const cut = model().cutoff(s);
            const p = (b.prefilter && typeof b.prefilter === 'object') ? b.prefilter : {};
            const sizes = Array.isArray(b.sizes) ? b.sizes : [];
            const tints = Array.isArray(b.tints) ? b.tints : [];
            const rows = [0, 1, 2, 3, 4, 5].map(i => `
                <div style="display:grid;grid-template-columns:14px 1fr 1fr;gap:4px;align-items:center;">
                    <span style="font-size:10px;color:var(--color-text-dim);">${i + 1}</span>
                    ${number(`bloom.sizes.${i}`, sizes[i], 'min="0"')}
                    ${number(`bloom.tints.${i}`, tints[i], 'min="0"')}
                </div>`).join('');
            const keyed = [];
            if (b.intensityKeys !== undefined) keyed.push(tt('Bloom intensity is keyed ({keys}); the keys take the place of the intensity above.').replace('{keys}', keysText(b.intensityKeys, tt)));
            if (s.gradeB !== undefined) keyed.push(tt('A second grade blends in ({keys}).').replace('{keys}', keysText(s.gradeKeys, tt)));
            return header + `
                <div style="font-size:10px;color:var(--color-text-dim);">${esc(usedBy())}</div>
                <datalist id="${listId}"></datalist>
                <div>
                    <div style="${LABEL}" title="${esc(tt('Name the twin: the normally graded effect played where HDR cannot be drawn.'))}">${tt('Twin:')}</div>
                    <input type="text" data-hdr-field="fallback" list="${listId}" value="${esc(s.fallback ?? '')}" class="database-field-value" style="width:100%;">
                    ${problemSlot('fallback')}
                </div>
                <div>
                    <div style="${LABEL}" title="${esc(tt('Optional: an ordinary effect played with this one, for opaque bodies and distortion.'))}">${tt('Companion:')}</div>
                    <input type="text" data-hdr-field="companion" list="${listId}" value="${esc(s.companion ?? '')}" placeholder="${esc(tt('(none)'))}" class="database-field-value" style="width:100%;">
                    ${problemSlot('companion')}
                    <label data-hdr-occludes style="display:${s.companion ? 'flex' : 'none'};align-items:center;gap:4px;font-size:10px;color:var(--color-text);cursor:pointer;margin-top:4px;">
                        <input type="checkbox" data-hdr-field="companionOccludes" ${s.companionOccludes !== false ? 'checked' : ''}>
                        <span>${tt('Companion hides the HDR light behind it')}</span>
                    </label>
                </div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
                    <div><div style="${LABEL}">${tt('Bloom Intensity:')}</div>${number('bloom.intensity', b.intensity, 'min="0"')}${problemSlot('bloom.intensity')}</div>
                    <div><div style="${LABEL}">${tt('Radius Scale:')}</div>${number('bloom.radiusScale', b.radiusScale, 'min="0"')}${problemSlot('bloom.radiusScale')}</div>
                </div>
                <div>
                    <div style="display:grid;grid-template-columns:14px 1fr 1fr;gap:4px;${LABEL}">
                        <span></span><span title="${esc(tt('Bloom radius, as a fraction of the screen width.'))}">${tt('Size')}</span><span title="${esc(tt('How much of the bloom this radius adds.'))}">${tt('Tint')}</span>
                    </div>
                    <div style="display:flex;flex-direction:column;gap:3px;">${rows}</div>
                    ${problemSlot('bloom.sizes')}${problemSlot('bloom.tints')}
                </div>
                <div>
                    <div style="${LABEL}">${tt('Bloom Cutoff:')}</div>
                    <select data-hdr-cutoff class="database-field-value" style="width:100%;">
                        <option value="none" ${cut === 'none' ? 'selected' : ''}>${tt('None (all light blooms)')}</option>
                        <option value="threshold" ${cut === 'threshold' ? 'selected' : ''}>${tt('Threshold (Unreal)')}</option>
                        <option value="prefilter" ${cut === 'prefilter' ? 'selected' : ''}>${tt('Prefilter (Unity)')}</option>
                    </select>
                    <div data-hdr-cut="threshold" style="display:${cut === 'threshold' ? 'block' : 'none'};margin-top:4px;">
                        <div style="${LABEL}">${tt('Threshold:')}</div>${number('bloom.threshold', b.threshold)}${problemSlot('bloom.threshold')}
                    </div>
                    <div data-hdr-cut="prefilter" style="display:${cut === 'prefilter' ? 'grid' : 'none'};grid-template-columns:1fr 1fr 1fr;gap:4px;margin-top:4px;">
                        <div><div style="${LABEL}">${tt('Threshold:')}</div>${number('bloom.prefilter.threshold', p.threshold)}</div>
                        <div><div style="${LABEL}">${tt('Knee:')}</div>${number('bloom.prefilter.knee', p.knee, 'min="0"')}</div>
                        <div><div style="${LABEL}">${tt('Clamp:')}</div>${number('bloom.prefilter.clamp', p.clamp, `min="0" placeholder="${model().PREFILTER_CLAMP}"`)}</div>
                    </div>
                    ${problemSlot('bloom.prefilter')}
                </div>
                <div>
                    <div style="${LABEL}">${tt('Grade:')}</div>
                    <textarea readonly rows="3" spellcheck="false" class="database-field-value" style="width:100%;font-family:var(--font-mono, monospace);resize:vertical;">${esc(typeof s.grade === 'string' ? s.grade : '')}</textarea>
                    ${keyed.map(text => `<div style="font-size:10px;color:var(--color-text-muted);margin-top:2px;">${esc(text)}</div>`).join('')}
                    <div style="font-size:10px;color:var(--color-text-dim);margin-top:2px;">${esc(tt('The grade and keys are edited in {file}.').replace('{file}', fileName))}</div>
                </div>
                <div data-hdr-problem="*" hidden style="font-size:10px;color:var(--color-warning);"></div>
                <div data-hdr-group hidden style="font-size:10px;color:var(--color-warning);"></div>
                <div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;">
                    <button type="button" data-hdr-save class="rr-button-primary" style="${BUTTON}">${tt('Save')}</button>
                    <button type="button" data-hdr-revert class="rr-btn-secondary" style="${BUTTON}">${tt('Revert')}</button>
                    <button type="button" data-hdr-defaults class="rr-btn-secondary" style="${BUTTON}" title="${esc(tt('Set the bloom to the defaults; the twin, companion and grade stay.'))}">${tt('Bloom Defaults')}</button>
                </div>
                <div data-hdr-status style="font-size:10px;color:var(--color-text-muted);min-height:11px;"></div>`;
        }

        let lastPreviewed = null;
        const changedNames = () => {
            const prior = lastPreviewed;
            const now = draft.working;
            return !prior || prior.fallback !== now.fallback || prior.companion !== now.companion;
        };

        /** Another effect with the same grade and other bloom settings. */
        function showClash() {
            const group = host.querySelector('[data-hdr-group]');
            if (!group || !draft.working) return;
            const clash = others.find(o => o.sidecar && o.sidecar.grade === draft.working.grade
                && !model().sameBloom(o.sidecar, draft.working));
            group.hidden = !clash;
            group.textContent = clash ? tt('{effect} has the same grade with other bloom settings: where both play at once, the first to play sets the bloom for both.').replace('{effect}', clash.name) : '';
        }

        /** The effect names the twin and companion fields suggest. */
        function fillNames() {
            const listEl = host.querySelector(`#${listId}`);
            if (!listEl || listEl.childElementCount) return;
            if (!names) names = (options.effectNames ? options.effectNames() : []) || [];
            listEl.innerHTML = names.map(n => `<option value="${esc(n)}"></option>`).join('');
        }

        function show(status) {
            if (!draft.working) return;
            const problems = model().check(draft.working, options.effectName);
            const shown = new Set();
            for (const slot of host.querySelectorAll('[data-hdr-problem]')) { slot.hidden = true; slot.textContent = ''; }
            for (const input of host.querySelectorAll('[data-hdr-field]')) input.style.borderColor = '';
            const slotFor = field => {
                for (let f = field; f; f = f.includes('.') ? f.slice(0, f.lastIndexOf('.')) : '') {
                    const slot = host.querySelector(`[data-hdr-problem="${f}"]`);
                    if (slot) return slot;
                }
                return host.querySelector('[data-hdr-problem="*"]');
            };
            for (const problem of problems) {
                const input = host.querySelector(`[data-hdr-field="${problem.field}"]`);
                if (input) input.style.borderColor = 'var(--color-warning)';
                const slot = slotFor(problem.field);
                const text = tt(problem.message);
                if (!slot || shown.has(slot.dataset.hdrProblem + text)) continue;
                shown.add(slot.dataset.hdrProblem + text);
                slot.hidden = false;
                slot.textContent = slot.textContent ? slot.textContent + ' ' + text : text;
            }
            const saveBtn = host.querySelector('[data-hdr-save]');
            const revertBtn = host.querySelector('[data-hdr-revert]');
            const isDirty = dirty(draft);
            if (saveBtn) { saveBtn.disabled = !isDirty || problems.length > 0; saveBtn.style.opacity = saveBtn.disabled ? '0.5' : '1'; }
            if (revertBtn) { revertBtn.disabled = !isDirty; revertBtn.style.opacity = revertBtn.disabled ? '0.5' : '1'; }
            const statusEl = host.querySelector('[data-hdr-status]');
            if (statusEl) {
                statusEl.textContent = status || (isDirty ? tt('Unsaved changes: Save writes the file; OK and Apply save them too.') : '');
                statusEl.style.color = status && status.warning ? 'var(--color-warning)' : 'var(--color-text-muted)';
            }
            showClash();
            return problems;
        }

        function changed() {
            const problems = show();
            if (problems.length || !options.onPreview) return;
            const reload = changedNames();
            lastPreviewed = model().clone(draft.working);
            options.onPreview(model().clone(draft.working), { reload });
        }

        function setField(field, raw) {
            const s = draft.working;
            const parts = field.split('.');
            if (field === 'fallback') { s.fallback = raw.trim(); return; }
            if (field === 'companion') {
                const name = raw.trim();
                if (name) s.companion = name;
                else { delete s.companion; delete s.companionOccludes; }
                const occ = host.querySelector('[data-hdr-occludes]');
                if (occ) occ.style.display = name ? 'flex' : 'none';
                return;
            }
            if (field === 'companionOccludes') {
                // Absent reads as true, so the file only gains the field to turn it off.
                if (raw) delete s.companionOccludes; else s.companionOccludes = false;
                return;
            }
            if (!s.bloom || typeof s.bloom !== 'object') s.bloom = {};
            const value = raw === '' ? undefined : Number(raw);
            if (parts[1] === 'sizes' || parts[1] === 'tints') {
                if (!Array.isArray(s.bloom[parts[1]])) s.bloom[parts[1]] = [];
                s.bloom[parts[1]][Number(parts[2])] = value === undefined ? NaN : value;
                return;
            }
            if (parts[1] === 'prefilter') {
                if (!s.bloom.prefilter || typeof s.bloom.prefilter !== 'object') s.bloom.prefilter = {};
                if (value === undefined && parts[2] === 'clamp') delete s.bloom.prefilter.clamp;
                else s.bloom.prefilter[parts[2]] = value === undefined ? NaN : value;
                return;
            }
            s.bloom[parts[1]] = value === undefined ? NaN : value;
        }

        function setCutoff(kind) {
            const b = draft.working.bloom || (draft.working.bloom = {});
            const was = draft.original && draft.original.bloom || {};
            if (kind !== 'threshold') delete b.threshold;
            else if (b.threshold === undefined) b.threshold = Number.isFinite(was.threshold) ? was.threshold : 0;
            if (kind !== 'prefilter') delete b.prefilter;
            else if (b.prefilter === undefined) b.prefilter = was.prefilter && typeof was.prefilter === 'object' ? model().clone(was.prefilter) : { threshold: 1, knee: 0.5 };
        }

        function render(status) {
            host.innerHTML = markup();
            if (!draft.working) return;
            for (const input of host.querySelectorAll('[data-hdr-field]')) {
                const field = input.dataset.hdrField;
                if (input.type === 'checkbox') {
                    input.addEventListener('change', () => { setField(field, input.checked); changed(); });
                } else if (input.type === 'number') {
                    input.addEventListener('input', () => { setField(field, input.value); changed(); });
                } else {
                    input.addEventListener('focus', fillNames);
                    // Names reload the effect: wait until the name is typed.
                    input.addEventListener('change', () => { setField(field, input.value); changed(); });
                    input.addEventListener('input', () => { setField(field, input.value); show(); });
                }
            }
            host.querySelector('[data-hdr-cutoff]')?.addEventListener('change', event => {
                setCutoff(event.target.value);
                render();
                changed();
            });
            host.querySelector('[data-hdr-save]')?.addEventListener('click', () => {
                const result = save(draft, tt);
                show(result.ok ? tt('Saved.') : Object.assign(new String(result.message), { warning: true }));
            });
            host.querySelector('[data-hdr-revert]')?.addEventListener('click', () => {
                draft.working = model().clone(draft.original);
                render();
                changed();
            });
            host.querySelector('[data-hdr-defaults]')?.addEventListener('click', () => {
                const d = model().DEFAULT_BLOOM;
                const b = draft.working.bloom && typeof draft.working.bloom === 'object' ? draft.working.bloom : (draft.working.bloom = {});
                b.intensity = d.intensity; b.sizes = d.sizes.slice(); b.tints = d.tints.slice(); b.radiusScale = d.radiusScale;
                delete b.threshold; delete b.prefilter;
                render();
                changed();
            });
            show(status);
        }

        render();
        // What the preview loaded from: a later name change reloads it.
        lastPreviewed = draft.working ? model().clone(draft.working) : null;
        let stopOthers = draft.working && options.others ? options.others(found => { stopOthers = null; others = found || []; showClash(); }) : null;
        return {
            draft,
            refresh: () => render(),
            destroy: () => { stopOthers?.(); stopOthers = null; host.innerHTML = ''; }
        };
    }

    root.RRHdrSettingsPanel = { mount, draftFor, pending, save, saveAll, discardAll, dirty, keysText };
    if (typeof module !== 'undefined' && module.exports) module.exports = root.RRHdrSettingsPanel;
})(typeof window !== 'undefined' ? window : globalThis);
