/**
 * HitFramesField - an animation's hit frames (Database › Animations; Database › Reactor Features › Hit Frames, off by
 * default): the frames of it a hit lands on, the first hit on the first, the second on the second
 * (runtime/reactor_hit_frames.js). Stored on the animation as `rrHitFrames`, an ascending list counted as its sound
 * timings are; an animation with none has no such key.
 *
 * The page shows a sprite animation's frames from 1 and an effect's from 0 (DatabaseAnimationEditor.timingFrameBase),
 * so the field's text is counted from `base`.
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

    function on(databaseManager) {
        const features = root.ReactorFeatures;
        return !!features && features.on('hitFrames', (databaseManager && databaseManager.getSystem && databaseManager.getSystem()) || {});
    }

    /** Puts the field above the page's timing list, unless the feature is off. */
    function mount(timingsList, { animation, databaseManager, base }) {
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
        input.addEventListener('change', () => {
            write(animation, input.value, base);
            input.value = text(animation, base);
            databaseManager.updateAnimation(animation.id, animation);
        });
        row.append(label, input);
        timingsList.parentNode.insertBefore(row, timingsList);
        return row;
    }

    const api = { FIELD, read, text, write, on, mount };
    root.RRHitFrames = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
