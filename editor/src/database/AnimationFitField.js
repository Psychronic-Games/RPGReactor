/**
 * AnimationFitField - Fit Animations to Target (Database › Reactor Features, off by default): a battle animation ticked
 * for it is sized to the height of the enemy it plays on (Sprite_Animation.reactorFitScale, runtime/reactor_sprites.js).
 *
 * The tick, Fit to Target on Database › Animations, is stored on the animation as `rrFitTarget`, only while it is on.
 * The project's own numbers sit under the feature's tick on Database › Reactor Features and are stored in System.json as
 * `rrAnimationFit: { reference, min, max, actors, actorReference }`, each only while it differs from its default. That of
 * `actorReference`, the reference for actors, is `reference` itself.
 */
(function(root) {
    'use strict';

    const FIELD = 'rrFitTarget';
    const STORE = 'rrAnimationFit';
    // The game's own: Sprite_Animation.FIT_DEFAULTS. A test holds the two together.
    const DEFAULTS = { reference: 128, min: 50, max: 400, actors: false };
    const LIMITS = { reference: 10000, min: 1000, max: 1000, actorReference: 10000 };

    const tt = text => (root.I18n ? root.I18n.tText(text) : text);

    function on(system) {
        return !!root.ReactorFeatures && root.ReactorFeatures.on('animationFit', system || {});
    }

    /** The project's settings, as the game reads them. */
    function settings(system) {
        const own = (system && system[STORE]) || {};
        const read = key => (Number(own[key]) >= 1 ? Number(own[key]) : DEFAULTS[key]);
        const min = read('min'), reference = read('reference');
        return {
            reference, min, max: Math.max(min, read('max')), actors: own.actors === true,
            actorReference: Number(own.actorReference) >= 1 ? Number(own.actorReference) : reference
        };
    }

    /** Stores one setting; a default is stored as no key. Returns whether anything changed. */
    function store(system, key, value) {
        if (!system || !(key in DEFAULTS || key in LIMITS)) return false;
        const own = { ...(system[STORE] || {}) };
        const base = key === 'actorReference' ? settings(system).reference : DEFAULTS[key];
        const next = key === 'actors' ? value === true
            : Math.max(1, Math.min(LIMITS[key], Math.round(Number(value)) || base));
        if (next === base) delete own[key]; else own[key] = next;
        const before = JSON.stringify(system[STORE] || {});
        if (Object.keys(own).length) system[STORE] = own; else delete system[STORE];
        return JSON.stringify(own) !== before;
    }

    /** An animation shown at the center of the screen has nobody to fit. */
    function isScreen(animation) {
        return Array.isArray(animation.frames) ? Number(animation.position) === 3 : Number(animation.displayType) === 2;
    }

    /** Whether the game fits this animation (Sprite_Animation.reactorFitsTarget). */
    function fits(animation, system) {
        return !!(animation && animation[FIELD]) && on(system) && !isScreen(animation);
    }

    /** The size the game gives an animation on an enemy this tall, on top of its own Scale. */
    function scaleFor(animation, system, height) {
        if (!fits(animation, system) || !(height > 1)) return 1;
        const fit = settings(system);
        return Math.max(fit.min, Math.min(fit.max, 100 * height / fit.reference)) / 100;
    }

    /**
     * Puts the tick on the animation's page: under Align Bottom for an effect, on Position's caption line for a sheet
     * animation, whose panel has no room for a row more.
     * null while the feature is off. show(height) says what an enemy that tall, the preview's target, gets.
     */
    function mount(container, { animation, databaseManager, onChange }) {
        const system = () => databaseManager?.getSystem?.() || {};
        if (!container || !on(system())) return null;
        const bottom = container.querySelector('#effekseer-align-bottom')?.closest('label');
        const caption = bottom ? null : container.querySelector('#anim-position-select')?.previousElementSibling;
        if (!bottom && !caption) return null;
        const label = document.createElement('label');
        label.className = 'rr-fit-target';
        label.style.cssText = `display:flex;align-items:center;gap:4px;color:var(--color-text);cursor:pointer;${bottom ? 'flex-wrap:wrap;font-size:11px;margin-top:6px;' : 'font-size:10px;'}`;
        label.title = `${tt('Size the animation to the height of the enemy it plays on. Not for one shown at the center of the screen.')} ${tt('Battle screen only: not on maps, nor in battles fought on the map.')}`;
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.id = 'animation-fit-target';
        box.style.cursor = 'pointer';
        box.checked = !!animation[FIELD];
        const name = document.createElement('span');
        name.textContent = tt('Fit to Target');
        const note = document.createElement('span');
        note.className = 'rr-fit-target-note';
        note.style.cssText = 'color:var(--color-text-muted);font-size:10px;';
        label.append(box, name, note);
        if (bottom) bottom.after(label);
        else {
            caption.style.cssText += 'display:flex;align-items:center;justify-content:space-between;gap:8px;';
            caption.append(label);
        }

        let height = 0;
        const field = {
            show(next) {
                height = Number(next) || 0;
                const size = box.checked && height > 1 && !isScreen(animation) ? `${Math.round(scaleFor(animation, system(), height) * 100)}%` : '';
                const full = size && `${tt('On the preview target:')} ${size}`;
                note.textContent = bottom ? full : size;
                note.title = full;
            }
        };
        box.addEventListener('change', () => {
            if (box.checked) animation[FIELD] = true; else delete animation[FIELD];
            databaseManager?.updateAnimation?.(animation.id, animation);
            field.show(height);
            onChange?.();
        });
        // The page stores the choice in a listener of its own, which may run after this one.
        container.querySelector('#effekseer-display-type')?.addEventListener('change', () => setTimeout(() => field.show(height), 0));
        return field;
    }

    /** The project's numbers, for the feature's row on Database › Reactor Features. */
    function settingsHtml(system) {
        const fit = settings(system);
        const number = (key, label, tip, shown = true) => `<label style="display: ${shown ? 'flex' : 'none'}; align-items: center; gap: 6px;" title="${tt(tip)}">
                <span>${tt(label)}</span>
                <input type="number" class="database-field-value rr-fit-setting" data-setting="${key}" value="${fit[key]}" min="1" max="${LIMITS[key]}" style="width: 72px;">
            </label>`;
        return `<div class="rr-fit-settings" style="display: flex; align-items: center; gap: 6px 14px; flex-wrap: wrap; margin: 6px 0 0 26px; font-size: 12px; color: var(--color-text);">
            ${number('reference', 'Reference Height (px)', 'An enemy this tall gets the animation at its own size; one twice as tall gets it twice as large.')}
            ${number('min', 'Smallest (%)', 'The smallest an animation may become, as a percentage of its own size.')}
            ${number('max', 'Largest (%)', 'The largest an animation may become, as a percentage of its own size.')}
            <label style="display: flex; align-items: center; gap: 6px; cursor: pointer;">
                <input type="checkbox" class="system-checkbox rr-fit-setting" data-setting="actors"${fit.actors ? ' checked' : ''}>
                <span>${tt('Also fit on actors')}</span>
            </label>
            ${number('actorReference', 'Actor Reference Height (px)', 'An actor this tall gets the animation at its own size. The same as Reference Height until you change it.', fit.actors)}
        </div>`;
    }

    /** Wires them; `changed` hears of each edit. Every field then shows what is in force, a Largest under Smallest included. */
    function wireSettings(container, system, changed) {
        const fields = [...container.querySelectorAll('.rr-fit-setting')];
        for (const field of fields) {
            field.addEventListener('change', () => {
                const key = field.dataset.setting;
                if (store(system, key, key === 'actors' ? field.checked : field.value)) changed();
                const fit = settings(system);
                for (const other of fields) if (other.dataset.setting !== 'actors') other.value = String(fit[other.dataset.setting]);
                const actors = fields.find(other => other.dataset.setting === 'actorReference');
                if (actors) actors.closest('label').style.display = fit.actors ? 'flex' : 'none';
            });
        }
    }

    const api = { FIELD, STORE, DEFAULTS, on, settings, store, fits, scaleFor, mount, settingsHtml, wireSettings };
    root.RRAnimationFit = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
