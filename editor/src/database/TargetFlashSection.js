/**
 * How a flash on the target changes its colours: the mode, its fade and pulse,
 * and the colours of a ramp or a cycle, in SE and Flash Timing (DatabaseAnimationEditor). Shown
 * while the flash is on the Target. Stored on the timing as `advancedFlash`
 * (src/utils/TargetFlash.js, the runtime's reactor_target_flash.js), and not
 * at all while every setting is the stock flash's.
 */
class TargetFlashSection {
    /**
     * host: where it goes. timing: { color(): [r, g, b, a], setColor(color),
     * duration(): frames, setDuration(frames), target(): the preview's battler
     * ({ image, sourceX, sourceY, sourceWidth, sourceHeight }) or null,
     * frameScale: game frames in one of the timing's frames }.
     */
    constructor(host, timing) {
        this.timing = timing;
        this.document = host.ownerDocument;
        this.settings = ReactorTargetFlash.normalize(null);
        this.element = this.document.createElement('div');
        this.element.id = 'timing-target-flash';
        this.element.className = 'rr-target-flash';
        host.append(this.element);
        this._build();
        this.set(null);
    }

    static tt(text) {
        return window.I18n ? window.I18n.tText(text) : text;
    }

    static modes() {
        const tt = TargetFlashSection.tt;
        return [['normal', tt('Normal')], ['additive', tt('Additive')], ['screen', tt('Lighten')], ['invert', tt('Invert')],
            ['tintedInvert', tt('Tinted Invert')], ['contrast', tt('Contrast')], ['ramp', tt('Color Ramp')], ['cycle', tt('Color Cycle')]];
    }

    /** A mode's name, for the timing list. */
    static modeName(advanced) {
        const mode = ReactorTargetFlash.normalize(advanced).mode;
        return TargetFlashSection.modes().find(([id]) => id === mode)[1];
    }

    _element(tag, className, parent, text) {
        const element = this.document.createElement(tag);
        if (className) element.className = className;
        if (text !== undefined) element.textContent = text;
        if (parent) parent.append(element);
        return element;
    }

    _select(label, id, options, change) {
        const field = this._element('label', 'rr-target-flash-field', this.grid);
        this._element('span', '', field, label);
        const select = this._element('select', 'database-field-value', field);
        select.id = id;
        for (const [value, text] of options) {
            const option = this._element('option', '', select, text);
            option.value = value;
        }
        select.addEventListener('change', () => change(select.value));
        return select;
    }

    _number(label, id, min, max, change) {
        const field = this._element('label', 'rr-target-flash-field', this.grid);
        this._element('span', '', field, label);
        const input = this._element('input', 'database-field-value', field);
        input.type = 'number';
        input.id = id;
        input.min = min;
        if (max !== null) input.max = max;
        input.addEventListener('input', () => {
            const value = Number(input.value);
            if (input.value === '' || !Number.isFinite(value)) return;
            change(Math.max(min, max === null ? value : Math.min(max, value)));
        });
        return { field, input };
    }

    _build() {
        const tt = TargetFlashSection.tt, S = () => this.settings;
        const changed = () => this._refresh();
        this.grid = this._element('div', 'rr-target-flash-grid', this.element);

        this.preset = this._select(tt('Preset:'), 'timing-flash-preset',
            [['', tt('Custom')], ...ReactorTargetFlash.PRESETS.map(preset => [preset.id, tt(preset.label)])],
            id => this.applyPreset(id));
        this.mode = this._select(tt('Flash Mode:'), 'timing-flash-mode', TargetFlashSection.modes(), value => {
            S().mode = value;
            S().ramp = value === 'ramp' ? this._lastRamp || ReactorTargetFlash.normalizeRamp(null) : null;
            S().cycle = value === 'cycle' ? this._lastCycle : null;
            this._fillRamp();
            this._fillCycle();
            changed();
        });
        this.colors = this._select(tt('Colors:'), 'timing-flash-cycle-colors',
            [['physical', tt('Physical Hit')], ['ice', tt('Ice')], ['flash', tt('From the Flash Color')]],
            value => { if (S().cycle) { S().cycle.colors = value; changed(); } });
        this.step = this._number(tt('Frames per Step (0: still):'), 'timing-flash-cycle-step', 0, null,
            value => { if (S().cycle) { S().cycle.step = value > 0 ? Math.max(1, value) : 0; changed(); } });
        this.retrigger = this._select(tt('If Already Flashing:'), 'timing-flash-retrigger',
            [['restart', tt('Start Over')], ['extend', tt('Extend')], ['maximum', tt('Keep the Stronger')]],
            value => { S().retrigger = value; changed(); });
        this.envelope = this._select(tt('Fade:'), 'timing-flash-envelope',
            [['linear', tt('Fade Out')], ['constant', tt('No Fade')], ['smooth', tt('Smooth')], ['steps', tt('In Steps')]],
            value => { S().envelope = value; changed(); });
        this.fadeIn = this._number(tt('Fade In:'), 'timing-flash-fade-in', 0, null, value => { S().fadeIn = value; changed(); });
        this.waveform = this._select(tt('Pulse:'), 'timing-flash-pulse',
            [['', tt('None')], ['sine', tt('Smooth')], ['triangle', tt('Triangle')], ['square', tt('On and Off')]],
            value => {
                S().pulse = value ? { ...(S().pulse || this._lastPulse), waveform: value } : null;
                this._fillPulse();
                changed();
            });
        const pulse = (key, scale = 1) => value => { if (S().pulse) { S().pulse[key] = value * scale; changed(); } };
        this.period = this._number(tt('Pulse Length:'), 'timing-flash-pulse-period', 2, null, pulse('period'));
        this.minimum = this._number(tt('Lowest (%):'), 'timing-flash-pulse-minimum', 0, 100, pulse('minimum', 0.01));
        this.count = this._number(tt('Pulses (0: all along):'), 'timing-flash-pulse-count', 0, null, pulse('count'));

        this.colorless = this._element('div', 'rr-target-flash-label', this.element, tt('This mode uses the intensity but not the color; a 3D model is flashed in the color instead.'));
        const shown = this._element('div', 'rr-target-flash-shown', this.element);
        const figure = (label, width) => {
            const box = this._element('div', 'rr-target-flash-figure', shown);
            const canvas = this._element('canvas', '', box);
            canvas.width = width;
            canvas.height = 96;
            this._element('div', 'rr-target-flash-label', box, label);
            return canvas;
        };
        this.before = figure(tt('Original'), 128);
        this.after = figure(tt('At Full Strength'), 128);
        this.graph = figure(tt('Strength Over Time'), 260);

        this.ring = this._element('div', 'rr-target-flash-ring', this.element);
        this._element('div', 'rr-target-flash-label', this.ring, tt('From dark to light, the colors of the target become these twelve, which move along one step at a time.'));
        this.swatches = this._element('div', 'rr-target-flash-swatches', this.ring);

        this.rampRow = this._element('div', 'rr-target-flash-ramp', this.element);
        this._element('div', 'rr-target-flash-label', this.rampRow, tt('Each color of the target becomes the one the ramp has for its brightness (0: black, 100: white).'));
        this.stops = this._element('div', 'rr-target-flash-stops', this.rampRow);
        this.addStop = this._element('button', 'rr-btn-secondary', this.rampRow, tt('Add Color'));
        this.addStop.type = 'button';
        this.addStop.addEventListener('click', () => {
            const ramp = S().ramp;
            if (!ramp || ramp.length >= ReactorTargetFlash.MAX_STOPS) return;
            // Into the widest gap, with the colour the ramp has there.
            let at = 1, gap = -1;
            for (let i = 1; i < ramp.length; i++) if (ramp[i][0] - ramp[i - 1][0] > gap) { gap = ramp[i][0] - ramp[i - 1][0]; at = i; }
            const brightness = Math.round((ramp[at][0] + ramp[at - 1][0]) * 50) / 100;
            ramp.splice(at, 0, [brightness, ...ReactorTargetFlash.rampColor(ramp, brightness).map(Math.round)]);
            this._fillRamp();
            changed();
        });
    }

    setVisible(visible) {
        this.element.style.display = visible ? '' : 'none';
        if (visible) this._refresh();
    }

    /** Take a stored timing's settings (null: the stock flash). */
    set(advanced) {
        this.settings = ReactorTargetFlash.normalize(advanced);
        this._lastRamp = this.settings.ramp;
        this._lastCycle = this.settings.cycle || { colors: 'physical', step: 3 };
        this._lastPulse = this.settings.pulse || { period: 6, minimum: 0.3, waveform: 'sine', count: 0 };
        this._fill();
        this._refresh();
    }

    /** What to store, or null for the stock flash. */
    get() {
        return ReactorTargetFlash.pack(this.settings);
    }

    applyPreset(id) {
        const preset = ReactorTargetFlash.PRESETS.find(item => item.id === id);
        if (!preset) return;
        // Presets count game frames; a sheet animation's timing counts its own.
        const scale = Math.max(1, this.timing.frameScale || 1), own = frames => Math.max(1, Math.round(frames / scale));
        const settings = ReactorTargetFlash.normalize(preset.advanced);
        if (settings.fadeIn) settings.fadeIn = own(settings.fadeIn);
        if (settings.pulse) settings.pulse.period = Math.max(2, own(settings.pulse.period));
        if (settings.cycle?.step) settings.cycle.step = own(settings.cycle.step);
        this.timing.setColor(preset.color.slice());
        this.timing.setDuration(own(preset.duration));
        this.set(settings);
        this.preset.value = id;
    }

    _fill() {
        const settings = this.settings;
        this.preset.value = '';
        this.mode.value = settings.mode;
        this.envelope.value = settings.envelope;
        this.retrigger.value = settings.retrigger;
        this.fadeIn.input.value = settings.fadeIn;
        this._fillPulse();
        this._fillRamp();
        this._fillCycle();
    }

    _fillCycle() {
        const cycle = this.settings.cycle;
        for (const field of [this.colors.closest('.rr-target-flash-field'), this.step.field, this.ring]) field.style.display = cycle ? '' : 'none';
        if (!cycle) return;
        this._lastCycle = cycle;
        this.colors.value = cycle.colors;
        this.step.input.value = cycle.step;
    }

    _fillPulse() {
        const pulse = this.settings.pulse;
        if (pulse) this._lastPulse = pulse;
        this.waveform.value = pulse ? pulse.waveform : '';
        for (const item of [this.period, this.minimum, this.count]) item.field.style.display = pulse ? '' : 'none';
        if (!pulse) return;
        this.period.input.value = pulse.period;
        this.minimum.input.value = Math.round(pulse.minimum * 100);
        this.count.input.value = pulse.count;
    }

    _fillRamp() {
        const tt = TargetFlashSection.tt, ramp = this.settings.ramp;
        this.rampRow.style.display = ramp ? '' : 'none';
        this.stops.replaceChildren();
        if (!ramp) return;
        this._lastRamp = ramp;
        const hex = stop => '#' + stop.slice(1, 4).map(value => value.toString(16).padStart(2, '0')).join('');
        ramp.forEach(stop => {
            const row = this._element('div', 'rr-target-flash-stop', this.stops);
            const color = this._element('input', '', row);
            color.type = 'color';
            color.value = hex(stop);
            color.addEventListener('input', () => {
                stop.splice(1, 3, ...[1, 3, 5].map(at => parseInt(color.value.slice(at, at + 2), 16)));
                this._refresh();
            });
            const place = this._element('input', 'database-field-value', row);
            place.type = 'number';
            place.min = 0;
            place.max = 100;
            place.value = Math.round(stop[0] * 100);
            place.setAttribute('aria-label', tt('Brightness'));
            place.addEventListener('change', () => {
                stop[0] = Math.max(0, Math.min(100, Number(place.value) || 0)) / 100;
                ramp.sort((a, b) => a[0] - b[0]);
                this._fillRamp();
                this._refresh();
            });
            const remove = this._element('button', 'rr-btn-chip-danger', row, '×');
            remove.type = 'button';
            remove.title = tt('Remove');
            remove.disabled = ramp.length <= 2;
            remove.addEventListener('click', () => {
                ramp.splice(ramp.indexOf(stop), 1);
                this._fillRamp();
                this._refresh();
            });
        });
        this.addStop.disabled = ramp.length >= ReactorTargetFlash.MAX_STOPS;
    }

    /** The battler before and after, and the strength over the flash. */
    _refresh() {
        if (this.element.style.display === 'none') return;
        const cycle = this.settings.cycle, flashColor = this.timing.color();
        this.colorless.style.display = ['invert', 'ramp'].includes(this.settings.mode) || (cycle && cycle.colors !== 'flash') ? '' : 'none';
        this._ringColors = cycle ? ReactorTargetFlash.ring(cycle.colors, flashColor) : null;
        if (cycle) this.swatches.replaceChildren(...this._ringColors.map(color => {
            const swatch = this._element('span', '');
            swatch.style.background = `rgb(${color.map(Math.round).join(', ')})`;
            return swatch;
        }));
        const draw = canvas => {
            const context = canvas.getContext('2d', { willReadFrequently: true }), target = this.timing.target?.();
            context.clearRect(0, 0, canvas.width, canvas.height);
            if (target) {
                const scale = Math.min(canvas.width / target.sourceWidth, canvas.height / target.sourceHeight, 3);
                const width = target.sourceWidth * scale, height = target.sourceHeight * scale;
                context.imageSmoothingEnabled = scale < 1;
                context.drawImage(target.image, target.sourceX, target.sourceY, target.sourceWidth, target.sourceHeight,
                    (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
            } else {
                // No battler to show: every hue, dark to light.
                const image = context.createImageData(canvas.width, canvas.height);
                for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
                    const light = x / (canvas.width - 1), hue = y / canvas.height * 6, at = (y * canvas.width + x) * 4;
                    const channel = offset => { const v = Math.abs((hue + offset) % 6 - 3) - 1; return Math.max(0, Math.min(1, v)); };
                    [0, 4, 2].forEach((offset, i) => {
                        const pure = channel(offset);
                        image.data[at + i] = 255 * (light < 0.5 ? pure * light * 2 : pure + (1 - pure) * (light * 2 - 1));
                    });
                    image.data[at + 3] = 255;
                }
                context.putImageData(image, 0, 0);
            }
            return context;
        };
        draw(this.before);
        const color = flashColor, after = draw(this.after);
        this._resting = after.getImageData(0, 0, this.after.width, this.after.height);
        this._drawAfter(cycle && !cycle.step ? ReactorTargetFlash.RING_STILL : 0);
        this._turn();

        const { width, height } = this.graph, context = this.graph.getContext('2d');
        const duration = Math.max(1, Number(this.timing.duration()) || 1);
        const style = this.document.defaultView?.getComputedStyle(this.document.documentElement);
        context.clearRect(0, 0, width, height);
        context.strokeStyle = style?.getPropertyValue('--color-accent-bright').trim() || '#d4af37';
        context.lineWidth = 2;
        context.beginPath();
        for (let x = 0; x < width; x++) {
            const strength = ReactorTargetFlash.strengthAt(this.settings, x / width * duration, duration) * color[3] / 255;
            const y = height - 3 - strength * (height - 6);
            if (x === 0) context.moveTo(x, y); else context.lineTo(x, y);
        }
        context.stroke();
    }

    /** The battler under the flash at full strength; a cycle `turn` steps on. */
    _drawAfter(turn) {
        const color = this.timing.color(), context = this.after.getContext('2d');
        const pixels = context.createImageData(this.after.width, this.after.height);
        pixels.data.set(this._resting.data);
        ReactorTargetFlash.applyToPixels(pixels.data, { mode: this.settings.mode, color, ramp: this.settings.ramp, ring: this._ringColors, turn, strength: color[3] / 255 });
        context.putImageData(pixels, 0, 0);
    }

    /** Keep a cycle turning at its own speed while the dialog shows it. */
    _turn() {
        clearInterval(this._turning);
        const step = this.settings.cycle?.step;
        if (!step) return;
        let turn = 0, seen = false;
        const timer = this._turning = setInterval(() => {
            const shown = this.element.getClientRects().length > 0;
            if (seen && !shown) { clearInterval(timer); return; }
            seen = seen || shown;
            if (shown) this._drawAfter(turn = (turn + 1) % ReactorTargetFlash.RING_SIZE);
        }, step * Math.max(1, this.timing.frameScale || 1) * 1000 / 60);
    }
}

if (typeof window !== 'undefined') window.TargetFlashSection = TargetFlashSection;
if (typeof module !== 'undefined' && module.exports) module.exports = TargetFlashSection;
