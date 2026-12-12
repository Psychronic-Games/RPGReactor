/**
 * OpeningGunSection - the Opening Gun section of a weapon or an armor (Database › Weapons, Database › Armors).
 *
 * An opening gun (the Demo's Stargate Gun) makes two linked custom openings on the map where the player aims (in third
 * and first person the camera's line of sight: a floor, a wall or a ceiling), or with Shift upright right in front of
 * the player: F (a pad's right trigger) the blue end, G (its left trigger) the orange one. Each
 * leads to the other, on one map or two; walked, fallen or jumped into, one comes out of the other
 * (runtime/reactor_objects_map.js `Game_Player.prototype.fireOpeningGun`, runtime/reactor_3d_surround.js
 * `Reactor3D.Openings`). The leader must have it equipped. Stored on the record as
 *
 *   rrOpeningGun: { range, width?, height?, colorA?, colorB?, fire?, through?, fireAnimation?, throughAnimation?, portalAnimation? }
 *
 * `range` is how many tiles a shot reaches, `width` how wide each opening is (tiles, centred on the tile the shot
 * meets; a floor's is as long), `height` how tall one in a wall is, `colorA` and `colorB` the glow of the F and the
 * G end (unset: blue and orange), `fire` and `through` the sound effects `{ name, volume, pitch, pan }` of a
 * shot and of going through, the two animations the Database animations played on the player then, and
 * `portalAnimation` the Database animation played over each end, looped (an Effekseer one is drawn in the scene,
 * where the end is; the Demo's gun has the Forge's stargate portal).
 *
 * The pure half (read, write) has no DOM and is what the tests drive; createSection builds the section.
 */
(function(root) {
    'use strict';

    const DEFAULTS = Object.freeze({ range: 40 });
    const LIMITS = Object.freeze({ range: [1, 99], width: [1, 16], height: [1, 40] });
    /** What an opening is when the gun says nothing: one tile wide, a body and some tall in a wall; blue and orange. */
    const SHOWN = Object.freeze({ width: 1, height: 3.5, colorA: '#3aa0ff', colorB: '#ff8a1f' });
    const COLORS = ['colorA', 'colorB'];
    const SOUNDS = ['fire', 'through'];
    const ANIMATIONS = ['fireAnimation', 'throughAnimation', 'portalAnimation'];

    function sound(value) {
        if (!value || typeof value !== 'object' || typeof value.name !== 'string' || !value.name) return null;
        const n = (v, low, high, fallback) => { const x = Number(v); return Number.isFinite(x) ? Math.max(low, Math.min(high, Math.round(x))) : fallback; };
        return { name: value.name, volume: n(value.volume, 0, 100, 90), pitch: n(value.pitch, 50, 150, 100), pan: n(value.pan, -100, 100, 0) };
    }

    /** A record's opening gun with every setting in range, or null when it is none. */
    function read(record) {
        const own = record && record.rrOpeningGun;
        if (!own) return null;
        const spec = typeof own === 'object' ? own : {};
        const range = Number(spec.range);
        const out = { range: Number.isFinite(range) ? Math.max(LIMITS.range[0], Math.min(LIMITS.range[1], Math.round(range))) : DEFAULTS.range };
        const width = Number(spec.width), height = Number(spec.height);
        if (Number.isFinite(width) && width > 0) out.width = Math.max(LIMITS.width[0], Math.min(LIMITS.width[1], Math.round(width)));
        if (Number.isFinite(height) && height > 0) out.height = Math.round(Math.max(LIMITS.height[0], Math.min(LIMITS.height[1], height)) * 100) / 100;
        for (const key of COLORS) if (typeof spec[key] === 'string' && /^#[0-9a-f]{6}$/i.test(spec[key])) out[key] = spec[key].toLowerCase();
        for (const key of SOUNDS) { const one = sound(spec[key]); if (one) out[key] = one; }
        for (const key of ANIMATIONS) { const id = Math.round(Number(spec[key])); if (id > 0) out[key] = id; }
        return out;
    }

    /** The record's gun after a change (`on` false takes it off); a new object each time. Returns it, or null when off. */
    function write(record, patch, on = true) {
        if (!record) return null;
        if (!on) { delete record.rrOpeningGun; return null; }
        const next = Object.assign({}, read(record) || DEFAULTS, patch || {});
        for (const key of Object.keys(patch || {})) if (patch[key] === null) delete next[key];
        const kept = read({ rrOpeningGun: next });
        record.rrOpeningGun = kept;
        return kept;
    }

    const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    /**
     * The section: `{ record, databaseManager, kind }` (`kind` 'weapon' or 'armor'). A change is kept on the Database's
     * own record and reported through `updateWeapon` or `updateArmor`.
     */
    function createSection(options) {
        if (typeof document === 'undefined' || !options || !options.record) return null;
        const tt = t => (root.I18n ? root.I18n.tText(t) : t);
        const manager = options.databaseManager, record = options.record, weapon = options.kind === 'weapon';
        const target = () => (manager && (weapon ? manager.getWeapon : manager.getArmor) ? (weapon ? manager.getWeapon(record.id) : manager.getArmor(record.id)) : null) || record;
        const animations = () => (manager && manager.getAnimations ? manager.getAnimations() : []).filter(Boolean);
        // The Database's own animation picker (a list and a preview that plays it, Effekseer included), as the Skills,
        // Items and Weapons pages open it: a button showing the one chosen.
        const animationSelect = key => `<button type="button" class="database-field-value rr-opening-gun-anim" data-gun="${key}"></button>`;
        const animationLabel = id => (root.AnimationPickerModal ? root.AnimationPickerModal.label(animations(), id) : (id ? '#' + id : tt('None')));
        const section = document.createElement('div');
        section.className = 'database-section rr-opening-gun-section';
        section.innerHTML = `
            <div class="database-section-header" data-section-key="openingGun">${esc(tt('Opening Gun'))}</div>
            <div class="database-section-content">
                <div class="rr-controls-form">
                    <label class="rr-controls-check"><input type="checkbox" data-gun="on"> ${esc(tt('Makes two linked openings on the map (F and G where you aim; Shift+F and Shift+G right in front of you)'))}</label>
                    <label>${esc(tt('Reach'))}</label><div class="rr-controls-inline"><input type="number" class="database-field-value" data-gun="range" min="${LIMITS.range[0]}" max="${LIMITS.range[1]}" step="1"> <span class="rr-controls-unit">${esc(tt('tiles'))}</span></div>
                    <label>${esc(tt('Width (tiles)'))}</label><div class="rr-controls-inline"><input type="number" class="database-field-value" data-gun="width" min="${LIMITS.width[0]}" max="${LIMITS.width[1]}" step="1"></div>
                    <label>${esc(tt('Tall (tiles)'))}</label><div class="rr-controls-inline"><input type="number" class="database-field-value" data-gun="height" min="${LIMITS.height[0]}" max="${LIMITS.height[1]}" step="0.5"></div>
                    <label>${esc(tt('Glow'))}</label><div class="rr-controls-inline rr-opening-gun-colors">${COLORS.map((key, i) => `<label class="rr-opening-gun-color"><span>${i ? 'G' : 'F'}</span><input type="color" data-gun="${key}"></label>`).join('')}</div>
                    <label>${esc(tt('Shot sound'))}</label><div class="rr-controls-inline"><button type="button" class="database-field-value rr-opening-gun-sound" data-sound="fire"></button></div>
                    <label>${esc(tt('Going through sound'))}</label><div class="rr-controls-inline"><button type="button" class="database-field-value rr-opening-gun-sound" data-sound="through"></button></div>
                    <label>${esc(tt('Shot animation'))}</label><div class="rr-controls-inline">${animationSelect('fireAnimation')}</div>
                    <label>${esc(tt('Going through animation'))}</label><div class="rr-controls-inline">${animationSelect('throughAnimation')}</div>
                    <label>${esc(tt('Portal animation'))}</label><div class="rr-controls-inline">${animationSelect('portalAnimation')}</div>
                </div>
            </div>`;
        const on = section.querySelector('[data-gun="on"]'), range = section.querySelector('[data-gun="range"]');
        const sizes = ['width', 'height'].map(key => section.querySelector(`[data-gun="${key}"]`)), colors = COLORS.map(key => section.querySelector(`[data-gun="${key}"]`));
        const soundButtons = Array.from(section.querySelectorAll('.rr-opening-gun-sound')), animSelects = Array.from(section.querySelectorAll('.rr-opening-gun-anim'));
        const show = () => {
            const spec = read(target());
            section.classList.toggle('rr-section-disabled', !spec);
            on.checked = !!spec;
            range.value = String((spec || DEFAULTS).range);
            range.disabled = !spec;
            for (const input of sizes.concat(colors)) { input.value = String((spec && spec[input.dataset.gun]) || SHOWN[input.dataset.gun]); input.disabled = !spec; }
            for (const button of soundButtons) {
                const one = spec && spec[button.dataset.sound];
                button.textContent = one ? one.name : tt('(None)');
                button.disabled = !spec;
                button.title = !spec ? tt('Enable Opening Gun above to choose a sound') : '';
            }
            for (const button of animSelects) { button.textContent = animationLabel((spec && spec[button.dataset.gun]) || 0); button.disabled = !spec; }
        };
        const save = (patch, keep = true) => {
            const live = target();
            write(live, patch, keep);
            if (live !== record) { if (live.rrOpeningGun) record.rrOpeningGun = live.rrOpeningGun; else delete record.rrOpeningGun; }
            const update = weapon ? manager && manager.updateWeapon : manager && manager.updateArmor;
            if (update) update.call(manager, live.id, live);
            show();
        };
        on.addEventListener('change', () => save(null, on.checked));
        range.addEventListener('change', () => save({ range: range.value }));
        for (const input of sizes) input.addEventListener('change', () => save({ [input.dataset.gun]: input.value }));
        for (const input of colors) input.addEventListener('change', () => save({ [input.dataset.gun]: input.value }));
        for (const button of animSelects) button.addEventListener('click', () => {
            if (!root.AnimationPickerModal) return;
            const pc = root.reactor && root.reactor.projectController;
            const project = pc && (pc.getCurrentProject ? pc.getCurrentProject() : pc.currentProject);
            const key = button.dataset.gun;
            root.AnimationPickerModal.open({
                databaseManager: manager,
                projectPath: project && project.path,
                currentId: (read(target()) || {})[key] || 0,
                title: button.closest('.rr-controls-inline') && button.closest('.rr-controls-inline').previousElementSibling ? button.closest('.rr-controls-inline').previousElementSibling.textContent : undefined,
                onPick: id => save({ [key]: Number(id) > 0 ? Number(id) : null })
            });
        });
        for (const button of soundButtons) button.addEventListener('click', () => {
            const pc = root.reactor && root.reactor.projectController;
            const project = pc && (pc.getCurrentProject ? pc.getCurrentProject() : pc.currentProject);
            if (!project || !project.path || !root.RRAudioPickerModal || !root.RRAssetFiles) return;
            const path = require('path'), fs = require('fs'), folder = path.join(project.path, 'audio', 'se');
            const key = button.dataset.sound, current = (read(target()) || {})[key] || {};
            root.RRAudioPickerModal.open({
                title: `${tt('Select')} SE ${tt('File')}`,
                folderLabel: 'SE',
                files: fs.existsSync(folder) ? root.RRAssetFiles.listUnique(folder, root.RRAssetFiles.AUDIO_EXTENSIONS) : [],
                selected: current.name || '',
                levels: { volume: current.volume !== undefined ? current.volume : 90, pitch: current.pitch !== undefined ? current.pitch : 100, pan: current.pan !== undefined ? current.pan : 0 },
                zIndex: 21000,
                onOk: result => save({ [key]: result && result.name ? { name: result.name, volume: result.volume, pitch: result.pitch, pan: result.pan } : null })
            });
        });
        show();
        return section;
    }

    const api = { DEFAULTS, LIMITS, SHOWN, SOUNDS, ANIMATIONS, read, write, createSection };
    root.RROpeningGun = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
