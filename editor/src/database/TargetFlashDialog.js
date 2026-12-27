/**
 * A button that shows a stored flash, and the dialog it opens to choose one:
 * the same colours, modes and presets as a flash timing on the target
 * (TargetFlashSection), for a flash that is not part of an animation. The
 * record is { color: [r, g, b, strength], duration, advancedFlash }; null is
 * no flash of its own.
 */
class TargetFlashDialog {
    /**
     * options: { title, none: the button's words without a flash, help,
     * preset: what a new flash starts as, lasting: it has no length of its own,
     * prefix: of the controls' ids, get(): the record, set(record or null) }.
     */
    static button(options) {
        const doc = options.document || document;
        const tt = TargetFlashSection.tt, button = doc.createElement('button');
        button.type = 'button';
        button.className = 'rr-btn-secondary rr-target-flash-button';
        button.title = tt(options.help);
        const refresh = () => {
            const ownerDoc = button.ownerDocument || doc;
            const record = options.get(), swatches = TargetFlashDialog.swatches(record).map(color => {
                const swatch = ownerDoc.createElement('span');
                swatch.className = 'rr-target-flash-swatch';
                swatch.style.background = `rgb(${color.map(Math.round).join(', ')})`;
                return swatch;
            });
            const text = ownerDoc.createElement('span');
            text.textContent = record ? TargetFlashSection.modeName(record.advancedFlash) : tt(options.none);
            button.replaceChildren(...swatches, text);
            button.setAttribute('aria-label', `${tt(options.title)}: ${text.textContent}`);
        };
        button.addEventListener('click', () => TargetFlashDialog.open({
            ...options,
            document: button.ownerDocument || doc,
            set: record => { options.set(record); refresh(); }
        }));
        refresh();
        return button;
    }

    /** The colours that stand for a flash on its button. */
    static swatches(record) {
        if (!record) return [];
        const { cycle, ramp } = ReactorTargetFlash.normalize(record.advancedFlash);
        if (cycle?.colors === 'two') return [cycle.dark, cycle.light];
        if (ramp) return [ramp[0], ramp[ramp.length - 1]].map(stop => stop.slice(1));
        const base = Array.isArray(record.color) ? record.color : [255, 255, 255];
        if (cycle) return [1, 5, 10].map(at => ReactorTargetFlash.ring(cycle.colors, base)[at]);
        return [base.slice(0, 3)];
    }

    static open(options) {
        const doc = options.document || document;
        const tt = TargetFlashSection.tt, opener = doc.activeElement;
        const make = (tag, className, parent, text) => {
            const element = doc.createElement(tag);
            if (className) element.className = className;
            if (text !== undefined) element.textContent = text;
            parent?.append(element);
            return element;
        };
        const overlay = make('div', 'rr-modal-overlay');
        overlay.style.zIndex = '10500';
        const modal = make('div', 'rr-modal rr-target-flash-dialog', overlay);
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-label', tt(options.title));
        const header = make('div', 'rr-modal-header', modal);
        make('div', 'rr-modal-title', header, tt(options.title));
        const cross = make('button', 'rr-modal-close', header, '×');
        const body = make('div', 'rr-modal-body', modal);
        make('div', 'rr-target-flash-label', body, tt(options.help));
        const grid = make('div', 'rr-target-flash-grid', body);
        const field = (label, id, type, className = 'rr-target-flash-field') => {
            const row = make('label', className, grid);
            make('span', '', row, tt(label));
            const input = make('input', type === 'number' ? 'database-field-value' : '', row);
            input.type = type;
            input.id = `${options.prefix}-${id}`;
            input.addEventListener('input', () => section?._refresh());
            return input;
        };
        const color = field('Color:', 'color', 'color', 'rr-target-flash-field rr-target-flash-color');
        const intensity = field('Intensity (%):', 'intensity', 'number');
        intensity.min = 0;
        intensity.max = 100;
        const duration = options.lasting ? null : field('Duration (frames):', 'duration', 'number');
        if (duration) duration.min = 1;
        const read = (input, low, high, fallback) => {
            const value = Number(input.value);
            return input.value === '' || !Number.isFinite(value) ? fallback : Math.max(low, Math.min(high, value));
        };
        const host = {
            prefix: options.prefix,
            lasting: !!options.lasting,
            single: true,
            frameScale: 1,
            color: () => [...TargetFlashSection.fromHex(color.value), Math.round(read(intensity, 0, 100, 100) * 2.55)],
            setColor: value => {
                color.value = TargetFlashSection.hex(value.slice(0, 3));
                intensity.value = Math.round(value[3] / 2.55);
            },
            duration: () => duration ? Math.round(read(duration, 1, 9999, 24)) : 60,
            setDuration: frames => { if (duration) duration.value = frames; }
        };
        let section = null;
        section = new TargetFlashSection(body, host);

        const footer = make('div', 'rr-modal-footer', modal);
        const button = (className, text, action) => {
            const element = make('button', className, footer, tt(text));
            element.type = 'button';
            element.addEventListener('click', action);
            return element;
        };
        let keys = null;
        const close = () => {
            keys?.dispose?.();
            clearInterval(section._turning);
            overlay.remove();
            if (opener?.isConnected) opener.focus?.({ preventScroll: true });
        };
        const stored = options.get();
        if (stored) {
            const remove = button('rr-btn-secondary rr-target-flash-remove', 'Remove', () => { options.set(null); close(); });
            remove.id = `${options.prefix}-remove`;
        }
        button('rr-btn-secondary', 'Cancel', close).id = `${options.prefix}-cancel`;
        const ok = button('rr-button-primary', 'OK', () => {
            const advancedFlash = section.get();
            options.set({ color: host.color(), ...(duration ? { duration: host.duration() } : {}), ...(advancedFlash ? { advancedFlash } : {}) });
            close();
        });
        ok.id = `${options.prefix}-ok`;
        cross.type = 'button';
        cross.setAttribute('aria-label', tt('Close'));
        cross.addEventListener('click', close);

        if (stored) {
            host.setColor([0, 1, 2, 3].map(i => Math.max(0, Math.min(255, Number(stored.color?.[i] ?? 255) || 0))));
            host.setDuration(stored.duration || 24);
            section.set(stored.advancedFlash);
        } else section.applyPreset(options.preset);
        doc.body.append(overlay);
        keys = typeof RRKeyboardNavigation !== 'undefined' && RRKeyboardNavigation.modal ? RRKeyboardNavigation.modal(overlay, { onEscape: close }) : null;
        section.setVisible(true);
        ok.focus({ preventScroll: true });
        return overlay;
    }
}

if (typeof window !== 'undefined') window.TargetFlashDialog = TargetFlashDialog;
if (typeof module !== 'undefined' && module.exports) module.exports = TargetFlashDialog;
