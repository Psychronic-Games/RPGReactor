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
     * frameScale: game frames in one of the timing's frames, hidden: true to
     * draw nothing until setVisible(true) }. For a flash
     * outside an animation (TargetFlashDialog) also { prefix: of the controls'
     * ids, single: nothing can flash there already, lasting: it has no end }.
     */
    constructor(host, timing) {
        this.timing = timing;
        this.document = host.ownerDocument;
        this.settings = ReactorTargetFlash.normalize(null);
        this.element = this.document.createElement('div');
        this.element.id = this._id('timing-target-flash');
        this.element.className = 'rr-target-flash';
        if (timing.hidden) this.element.style.display = 'none';
        host.append(this.element);
        this._build();
        this.set(null);
    }

    _id(id) {
        return this.timing.prefix ? id.replace(/^timing/, this.timing.prefix) : id;
    }

    static tt(text) {
        return window.I18n ? window.I18n.tText(text) : text;
    }

    static modes() {
        const tt = TargetFlashSection.tt;
        return [
            ['normal', tt('Normal'), tt('Turns the target toward the flash color, like an ordinary flash.')],
            ['additive', tt('Additive'), tt('Adds the flash color, so the target glows and its light parts burn out to white.')],
            ['screen', tt('Lighten'), tt('Lightens the target with the flash color without burning it out.')],
            ['invert', tt('Invert'), tt('A photo negative: dark becomes light, and every color becomes its opposite.')],
            ['tintedInvert', tt('Tinted Invert'), tt('A negative tinted with the flash color.')],
            ['contrast', tt('Contrast'), tt('Pushes light and dark apart and tints the target with the flash color.')],
            ['ramp', tt('Color Ramp'), tt('Recolors the target by brightness with a row of colors you choose. They stay still.')],
            ['cycle', tt('Color Cycle'), tt('Recolors the target by brightness with colors that keep moving across it, as in classic 16-bit games.')]
        ];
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

    /**
     * help: what the control is for, in the hover box (HoverHelp.js). Left out
     * where the options explain themselves in the list ([value, text, hint]):
     * the label then gives the chosen one's hint.
     */
    _select(label, id, options, change, help) {
        const field = this._element('label', 'rr-target-flash-field', this.grid);
        const caption = this._element('span', '', field, label);
        if (help) field.dataset.rrHelp = help;
        else this._captions.push(() => { caption.dataset.rrHelp = select.selectedOptions[0]?.title || ''; });
        const select = this._element('select', 'database-field-value', field);
        select.id = this._id(id);
        for (const [value, text, hint] of options) {
            const option = this._element('option', '', select, text);
            option.value = value;
            if (hint) option.title = hint;
        }
        select.addEventListener('change', () => change(select.value));
        return select;
    }

    _color(label, id, change, help) {
        const field = this._element('label', 'rr-target-flash-field rr-target-flash-color', this.grid);
        field.dataset.rrHelp = help;
        this._element('span', '', field, label);
        const input = this._element('input', '', field);
        input.type = 'color';
        input.id = this._id(id);
        input.addEventListener('input', () => change(TargetFlashSection.fromHex(input.value)));
        return { field, input };
    }

    static hex(color) {
        return '#' + color.map(value => Math.max(0, Math.min(255, Math.round(Number(value) || 0))).toString(16).padStart(2, '0')).join('');
    }

    static fromHex(text) {
        return [1, 3, 5].map(at => parseInt(text.slice(at, at + 2), 16));
    }

    _number(label, id, min, max, change, help) {
        const field = this._element('label', 'rr-target-flash-field', this.grid);
        field.dataset.rrHelp = help;
        this._element('span', '', field, label);
        const input = this._element('input', 'database-field-value', field);
        input.type = 'number';
        input.id = this._id(id);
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
        this._captions = [];
        this.grid = this._element('div', 'rr-target-flash-grid', this.element);

        this.preset = this._select(tt('Preset:'), 'timing-flash-preset',
            [['', tt('Custom')], ...ReactorTargetFlash.PRESETS.map(preset => [preset.id, tt(preset.label)])],
            id => this.applyPreset(id),
            tt('Fills in the color, the duration and everything below. Change anything you like afterwards.'));
        this.mode = this._select(tt('Flash Mode:'), 'timing-flash-mode', TargetFlashSection.modes(), value => {
            S().mode = value;
            S().ramp = value === 'ramp' ? this._lastRamp || ReactorTargetFlash.normalizeRamp(null) : null;
            S().cycle = value === 'cycle' ? this._lastCycle : null;
            this._fillRamp();
            this._fillCycle();
            changed();
        });
        this.colors = this._select(tt('Colors:'), 'timing-flash-cycle-colors',
            [
                ['physical', tt('Physical Hit'), tt('White, cream, tan and brown, for physical hits.')],
                ['ice', tt('Ice'), tt('White, pale blue and violet, for ice and cold.')],
                ['negative', tt('Negative'), tt('The target\'s own colors as a negative, with light and dark moving across it.')],
                ['mono', tt('Gray Negative'), tt('A negative in shades of gray, with light and dark moving across it.')],
                ['flash', tt('From the Flash Color'), tt('From white down to the flash color set above.')],
                ['two', tt('Two Colors'), tt('A smooth blend of two colors you choose, sliding across the target.')]
            ],
            value => {
                if (!S().cycle) return;
                // Twelve steps and a blend of two have settings of their own: each comes back as it was left.
                this._cycleFields = { ...this._cycleFields, ...S().cycle };
                S().cycle = ReactorTargetFlash.normalizeCycle({ ...this._cycleFields, colors: value });
                this._fillCycle();
                changed();
            });
        this.step = this._number(tt('Frames per Step (0: still):'), 'timing-flash-cycle-step', 0, null,
            value => { if (S().cycle) { S().cycle.step = value > 0 ? Math.max(1, value) : 0; changed(); } },
            tt('How long the colors rest before they move on. Lower is faster; 0 keeps them still.'));
        const blend = key => value => { if (S().cycle) { S().cycle[key] = value; changed(); } };
        this.dark = this._color(tt('Dark Areas:'), 'timing-flash-cycle-dark', blend('dark'),
            tt('The color the dark parts of the target start with.'));
        this.light = this._color(tt('Light Areas:'), 'timing-flash-cycle-light', blend('light'),
            tt('The color the light parts of the target start with.'));
        this.speed = this._number(tt('Cycles per Second (0: still):'), 'timing-flash-cycle-speed', -ReactorTargetFlash.MAX_SPEED, ReactorTargetFlash.MAX_SPEED, blend('speed'),
            tt('How fast the colors slide. Higher is faster; below 0 they slide the other way; 0 keeps them still.'));
        this.speed.input.step = 0.5;
        this.weight = this._number(tt('Strength (%):'), 'timing-flash-cycle-weight', 100, ReactorTargetFlash.MAX_WEIGHT * 100, value => blend('weight')(value / 100),
            tt('Above 100, the colors go past the ones you chose, which looks harsher.'));
        this.weight.input.step = 10;
        this.retrigger = this._select(tt('If Already Flashing:'), 'timing-flash-retrigger',
            [['restart', tt('Start Over')], ['extend', tt('Extend')], ['maximum', tt('Keep the Stronger')]],
            value => { S().retrigger = value; changed(); },
            tt('When the target is hit again while still flashing: the new flash replaces the old one, adds its time to it, or gives way if the old one is stronger.'));
        this.envelope = this._select(tt('Fade:'), 'timing-flash-envelope',
            [['linear', tt('Fade Out')], ['constant', tt('No Fade')], ['smooth', tt('Smooth')], ['steps', tt('In Steps')]],
            value => { S().envelope = value; changed(); },
            tt('How the flash leaves: fading evenly, staying at full strength until it ends, easing out, or dropping in four steps.'));
        this.fadeIn = this._number(tt('Fade In:'), 'timing-flash-fade-in', 0, null, value => { S().fadeIn = value; changed(); },
            tt('Frames the flash takes to reach full strength. 0 starts it at once.'));
        this.waveform = this._select(tt('Pulse:'), 'timing-flash-pulse',
            [['', tt('None')], ['sine', tt('Smooth')], ['triangle', tt('Triangle')], ['square', tt('On and Off')]],
            value => {
                S().pulse = value ? { ...(S().pulse || this._lastPulse), waveform: value } : null;
                this._fillPulse();
                changed();
            },
            tt('Makes the flash swell and sink again and again while it lasts.'));
        const pulse = (key, scale = 1) => value => { if (S().pulse) { S().pulse[key] = value * scale; changed(); } };
        this.period = this._number(tt('Pulse Length:'), 'timing-flash-pulse-period', 2, null, pulse('period'),
            tt('Frames from one peak to the next.'));
        this.minimum = this._number(tt('Lowest (%):'), 'timing-flash-pulse-minimum', 0, 100, pulse('minimum', 0.01),
            tt('How much of the flash is left between two peaks. At 0 the target looks normal there.'));
        this.count = this._number(tt('Pulses (0: all along):'), 'timing-flash-pulse-count', 0, null, pulse('count'),
            tt('How many times it pulses before it stays steady. 0 pulses until the flash ends.'));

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
        const { single, lasting } = this.timing;
        const gone = [single && this.retrigger.closest('.rr-target-flash-field'), lasting && this.envelope.closest('.rr-target-flash-field'), lasting && this.graph.parentElement];
        for (const element of gone) if (element) element.style.display = 'none';

        this.ring = this._element('div', 'rr-target-flash-ring', this.element);
        this.ringNote = this._element('div', 'rr-target-flash-label', this.ring);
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
        this._lastCycle = this.settings.cycle || ReactorTargetFlash.normalizeCycle(null);
        this._cycleFields = { step: 3, ...ReactorTargetFlash.TWO_COLORS, ...this.settings.cycle };
        this._lastPulse = this.settings.pulse || { period: 6, minimum: 0.3, waveform: 'sine', count: 0 };
        this._fill();
        this._refresh();
    }

    /** What to store, or null for the stock flash. */
    get() {
        const { single, lasting } = this.timing;
        return ReactorTargetFlash.pack({ ...this.settings, ...(single ? { retrigger: 'restart' } : {}), ...(lasting ? { envelope: 'linear' } : {}) });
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
        const two = cycle?.colors === 'two', show = (element, on) => { element.style.display = on ? '' : 'none'; };
        for (const element of [this.colors.closest('.rr-target-flash-field'), this.ring]) show(element, !!cycle);
        show(this.step.field, !!cycle && !two);
        for (const item of [this.dark, this.light, this.speed, this.weight]) show(item.field, two);
        if (!cycle) return;
        this._lastCycle = cycle;
        this.colors.value = cycle.colors;
        if (!two) { this.step.input.value = cycle.step; return; }
        this.dark.input.value = TargetFlashSection.hex(cycle.dark);
        this.light.input.value = TargetFlashSection.hex(cycle.light);
        this.speed.input.value = cycle.speed;
        this.weight.input.value = Math.round(cycle.weight * 100);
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
        ramp.forEach(stop => {
            const row = this._element('div', 'rr-target-flash-stop', this.stops);
            const color = this._element('input', '', row);
            color.type = 'color';
            color.value = TargetFlashSection.hex(stop.slice(1, 4));
            color.addEventListener('input', () => {
                stop.splice(1, 3, ...TargetFlashSection.fromHex(color.value));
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
        for (const caption of this._captions) caption();
        const cycle = this.settings.cycle, flashColor = this.timing.color();
        this.colorless.style.display = ['invert', 'ramp'].includes(this.settings.mode) || (cycle && cycle.colors !== 'flash') ? '' : 'none';
        this._ringColors = cycle ? ReactorTargetFlash.ring(cycle.colors, flashColor) : null;
        // A negative keeps the target's hues: its ring is light alone, which the option's own words say.
        const two = cycle?.colors === 'two' ? cycle : null;
        this.ringNote.textContent = two ? TargetFlashSection.tt('From dark to light, the colors of the target become this blend, which slides along.') : cycle && ReactorTargetFlash.keepsHue(cycle.colors) ? this.colors.selectedOptions[0].title
            : TargetFlashSection.tt('From dark to light, the colors of the target become these twelve, which move along one step at a time.');
        if (two) {
            const bar = this._element('span', '');
            bar.style.gridColumn = '1 / -1';
            bar.style.background = `linear-gradient(to right, rgb(${two.dark.join(', ')}), rgb(${two.light.join(', ')}))`;
            this.swatches.replaceChildren(bar);
        } else if (cycle) this.swatches.replaceChildren(...this._ringColors.map(color => {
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
        this._drawAfter(this._ringColors && !cycle.step ? ReactorTargetFlash.RING_STILL : 0);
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

    /** The battler under the flash at full strength; a cycle `turn` steps on, or a blend of two that part of the way round. */
    _drawAfter(turn) {
        const color = this.timing.color(), context = this.after.getContext('2d');
        const pixels = context.createImageData(this.after.width, this.after.height);
        pixels.data.set(this._resting.data);
        const cycle = this.settings.cycle;
        ReactorTargetFlash.applyToPixels(pixels.data, {
            mode: this.settings.mode, color, ramp: this.settings.ramp, ring: this._ringColors, turn,
            two: cycle?.colors === 'two' ? cycle : null, keepHue: ReactorTargetFlash.keepsHue(cycle?.colors), strength: color[3] / 255
        });
        context.putImageData(pixels, 0, 0);
    }

    /** Keep a cycle turning at its own speed while the dialog shows it. */
    _turn() {
        clearInterval(this._turning);
        const { step, speed } = this.settings.cycle || {};
        if (!step && !speed) return;
        const steps = step ? ReactorTargetFlash.RING_SIZE : 1, by = step ? 1 : speed / 30;
        let turn = 0, seen = false;
        const timer = this._turning = setInterval(() => {
            const shown = this.element.getClientRects().length > 0;
            if (seen && !shown) { clearInterval(timer); return; }
            seen = seen || shown;
            if (shown) this._drawAfter(turn = (turn + by + steps) % steps);
        }, step ? step * Math.max(1, this.timing.frameScale || 1) * 1000 / 60 : 1000 / 30);
    }
}

if (typeof window !== 'undefined') window.TargetFlashSection = TargetFlashSection;
if (typeof module !== 'undefined' && module.exports) module.exports = TargetFlashSection;
