/**
 * HitFramesField - an animation's hit frames (Database › Animations; Database › Reactor Features › Hit Frames, off by
 * default): the frames of it a hit lands on, the first hit on the first, the second on the second
 * (runtime/reactor_hit_frames.js). Stored on the animation as `rrHitFrames`, an ascending list counted as its sound
 * timings are; an animation with none has no such key.
 *
 * The page shows a sprite animation's frames from 1 and an effect's from 0 (DatabaseAnimationEditor.timingFrameBase),
 * so the field's text is counted from `base`. Hit Here, beside the preview's buttons, marks the frame the preview shows,
 * or takes the mark off; the preview says which that is (show) and is told of a change (onChange).
 */
(function(root) {
    'use strict';

    const FIELD = 'rrHitFrames';
    const LAST = 9999;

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
        const tt = value => (root.I18n ? root.I18n.tText(value) : value);
        const row = document.createElement('label');
        row.className = 'rr-hit-frames';
        row.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px;font-size:11px;color:var(--color-text);flex-shrink:0;';
        row.title = tt('The frames a hit lands on, such as 6, 14, 22: the first hit on the first, the second on the second, further hits on the last. Empty: hits land when they always did.');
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

    const api = { FIELD, read, text, write, toggle, on, mount };
    root.RRHitFrames = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
