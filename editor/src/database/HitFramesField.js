/**
 * HitFramesField - an animation's hit frames (Database › Animations; Database › Reactor Features › Hit Frames, off by
 * default): the frames of it a hit lands on, the first hit on the first, the second on the second
 * (runtime/reactor_hit_frames.js). Stored on the animation as `rrHitFrames`, an ascending list counted as its sound
 * timings are; an animation with none has no such key.
 *
 * The page shows a sprite animation's frames from 1 and an effect's from 0 (DatabaseAnimationEditor.timingFrameBase),
 * so the field's text is counted from `base`. Hit Here, beside the preview's buttons, marks the frame the preview shows,
 * or takes the mark off; the preview says which that is (show) and is told of a change (onChange).
 *
 * Skills and Items say so in a quiet line under Animation when the record's hits and the animation's hit frames differ
 * in number (countDiffers, mountCount). It is no fault: one animation may serve many skills.
 */
(function(root) {
    'use strict';

    const FIELD = 'rrHitFrames';
    const LAST = 9999;
    const BATTLE_CORE = 'VisuMZ_1_BattleCore';
    const RANDOM_SCOPES = [3, 4, 5, 6, 19, 20, 21, 22];
    const COMMON_EVENT = 44;

    const tt = value => (root.I18n ? root.I18n.tText(value) : value);

    /** An animation's hit frames, ascending, each once. */
    function read(animation) {
        const own = animation && Array.isArray(animation[FIELD]) ? animation[FIELD] : [];
        return [...new Set(own.map(Number).filter(frame => Number.isInteger(frame) && frame >= 0))].sort((a, b) => a - b);
    }

    /** The field's text: "6, 14, 22". */
    function text(animation, base = 0) {
        return read(animation).map(frame => frame + base).join(', ');
    }

    /** Stores the frames a text names (numbers with anything between them); none takes the key off. */
    function write(animation, value, base = 0) {
        const frames = (String(value).match(/\d+/g) || []).map(number => Math.min(LAST, Math.max(0, Number(number) - base)));
        const next = read({ [FIELD]: frames });
        if (next.length) animation[FIELD] = next; else delete animation[FIELD];
        return next;
    }

    /** Marks a frame, or takes its mark off. */
    function toggle(animation, frame) {
        const own = read(animation);
        return write(animation, (own.includes(frame) ? own.filter(other => other !== frame) : [...own, frame]).join());
    }

    function on(databaseManager) {
        const features = root.ReactorFeatures;
        return !!features && features.on('hitFrames', (databaseManager && databaseManager.getSystem && databaseManager.getSystem()) || {});
    }

    /**
     * Puts the field above the page's timing list and Hit Here after `beside`, a button of the preview; null while the
     * feature is off. The preview calls show(frame) with the frame it shows, counted from 0, or null when it shows none.
     */
    function mount(timingsList, { animation, databaseManager, base, beside }) {
        if (!timingsList || !on(databaseManager)) return null;
        const row = document.createElement('label');
        row.className = 'rr-hit-frames';
        row.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px;font-size:11px;color:var(--color-text);flex-shrink:0;';
        row.title = `${tt('The frames a hit lands on, such as 6, 14, 22: the first hit on the first, the second on the second, further hits on the last. Empty: hits land when they always did.')} ${tt('Battle screen only: not on maps, nor in battles fought on the map.')}`;
        const label = document.createElement('span');
        label.textContent = tt('Hit Frames');
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'database-field-value';
        input.style.cssText = 'flex:1;min-width:0;';
        input.value = text(animation, base);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'rr-hit-here';
        button.textContent = tt('Hit Here');
        button.title = tt('Marks the frame the preview shows as one a hit lands on. Click again on that frame to take it off.');
        let shown = null;
        const field = {
            onChange: null,
            show(frame) {
                shown = Number.isInteger(frame) ? frame : null;
                button.disabled = shown === null;
                button.setAttribute('aria-pressed', String(shown !== null && read(animation).includes(shown)));
            }
        };
        const changed = () => {
            input.value = text(animation, base);
            databaseManager.updateAnimation(animation.id, animation);
            field.show(shown);
            field.onChange?.();
        };
        input.addEventListener('change', () => { write(animation, input.value, base); changed(); });
        button.addEventListener('click', () => { if (shown !== null) { toggle(animation, shown); changed(); } });
        field.show(null);
        row.append(label, input);
        timingsList.parentNode.insertBefore(row, timingsList);
        beside?.after(button);
        return field;
    }

    /** The project's VisuStella Battle Core entry in its plugin list, or null. */
    function battleCore(projectManager) {
        const project = projectManager?.getCurrentProject?.();
        const plugins = project?.path ? root.RRTextCodes?.readManifest?.(project.path) : null;
        return (Array.isArray(plugins) ? plugins : []).find(plugin => plugin?.name === BATTLE_CORE && plugin.status === true) || null;
    }

    /** Whether Battle Core runs the record as an action sequence of its own (Window_BattleLog.isCustomActionSequence). */
    function coreSequence(record, core) {
        const note = String(record.note || '');
        if (/<CUSTOM ACTION SEQUENCE>/i.test(note)) return true;
        let automatic = false;
        try { automatic = JSON.parse(core.parameters['ActionSequence:struct'])['AutoNotetag:eval'] === 'true'; } catch (error) { /* a list without that setting */ }
        if (!automatic || /<AUTO ACTION SEQUENCE>/i.test(note)) return false;
        return /<COMMON EVENTS?: .*>/i.test(note) || (record.effects || []).some(effect => effect?.code === COMMON_EVENT);
    }

    /** Whether the record has an Action Sequence of its own that lands its hits (ReactorBattleData.resolvePresentation). */
    function ownSequence(presentation, kind, record) {
        const own = presentation?.[kind === 'item' ? 'items' : 'skills']?.[record.id];
        return own?.mode === 'sequence' || (own?.mode === 'phases' && own.phases?.execute?.mode === 'sequence');
    }

    /**
     * The hits a skill or item lands on a target and its animation's hit frames, `{ min, max, frames }`, when the two
     * differ in number; null when they agree or there is nothing to compare: no hit frames, Normal Attack, an action
     * never used in battle, or a sequence that says itself when its hits fall. Nor is there when the animation plays
     * again for each hit: on random targets, and without Battle Core any animation shown on each target apart.
     */
    function countDiffers({ kind, record, animation, presentation, core }) {
        const frames = read(animation).length;
        if (!frames || !record || !record.scope || record.occasion > 1) return null;
        if (ownSequence(presentation, kind, record) || RANDOM_SCOPES.includes(Number(record.scope))) return null;
        if (core ? coreSequence(record, core) : Array.isArray(animation.frames) ? Number(animation.position) !== 3 : !Number(animation.displayType)) return null;
        const min = root.ActionRepeats.min(record), max = root.ActionRepeats.max(record);
        return max === frames ? null : { min, max, frames };
    }

    /** Puts the line under the Animation row of a skill's or item's `section`; it follows every edit on the `page`. */
    function mountCount(section, { kind, record, databaseManager, projectManager, page }) {
        const beside = on(databaseManager) ? section?.querySelector('[data-field="animationId"]')?.closest('.db-row-pair') : null;
        if (!beside) return null;
        const core = battleCore(projectManager);
        const line = document.createElement('div');
        line.className = 'rr-hit-count';
        line.style.cssText = 'grid-column:1 / -1;font-size:11px;color:var(--color-text-muted);margin-top:-2px;';
        line.setAttribute('data-rr-i18n-skip', '1');
        line.title = tt('Hits past the last hit frame land on it. Hit frames left over do nothing.');
        const refresh = () => {
            const count = countDiffers({
                kind, record, core, animation: databaseManager.getAnimation(Number(record.animationId)),
                presentation: databaseManager.data?.battlePresentation
            });
            line.hidden = !count;
            line.textContent = !count ? '' : tt('Hits: {hits}. Hit frames in the animation: {frames}.')
                .replace('{hits}', count.min === count.max ? count.max : `${count.min}–${count.max}`).replace('{frames}', count.frames);
        };
        // The page outlives the record it shows.
        const edited = () => { if (line.isConnected) refresh(); else page.removeEventListener('change', edited); };
        page?.addEventListener('change', edited);
        refresh();
        beside.after(line);
        return line;
    }

    const api = { FIELD, read, text, write, toggle, on, mount, countDiffers, mountCount };
    root.RRHitFrames = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
