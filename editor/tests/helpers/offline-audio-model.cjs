'use strict';
// A small OfflineAudioContext for node, which has none: the part of Web Audio
// the scheduled-playback tests drive, rendered frame by frame the way the spec
// describes it. Buffer sources (start/stop with offset and duration, native
// loops, sub-frame start times), gain nodes with a-rate automation
// (setValueAtTime, linear ramps, value curves, cancelScheduledValues,
// cancelAndHoldAtTime), channel splitters and mergers, a centred panner, and
// suspend()/resume() so a test can act part-way through a render.
//
// It is a model, so what it proves is that the scheduler asks Web Audio for
// the right things. tests/smoke/plan-player-offline.html runs the same
// scenarios on Chromium's own OfflineAudioContext, which is where the model is
// checked against the real thing.

const QUANTUM = 128;

class ModelAudioBuffer {
    constructor({ numberOfChannels, length, sampleRate }) {
        this.numberOfChannels = numberOfChannels;
        this.length = length;
        this.sampleRate = sampleRate;
        this._data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
    }
    get duration() { return this.length / this.sampleRate; }
    getChannelData(channel) { return this._data[channel]; }
    copyToChannel(source, channel, start = 0) { this._data[channel].set(source, start); }
}

class ModelParam {
    constructor(context, value) {
        this._context = context;
        this._default = value;
        this._events = [];
    }
    get value() { return this.valueAt(this._context.currentTime); }
    set value(v) { this.setValueAtTime(v, this._context.currentTime); }
    _insert(event) {
        let i = this._events.length;
        while (i > 0 && this._events[i - 1].time > event.time) i--;
        this._events.splice(i, 0, event);
        return this;
    }
    setValueAtTime(value, time) { return this._insert({ type: 'set', value, time }); }
    linearRampToValueAtTime(value, time) {
        // A ramp with no event before it starts when it is written, from the
        // value then (the spec, and Chromium): not from time 0.
        const now = this._context.currentTime;
        const lone = !this._events.some(event => event.time < time);
        return this._insert({ type: 'ramp', value, time, from: lone ? { time: now, value: this.valueAt(now) } : null });
    }
    setValueCurveAtTime(values, time, duration) {
        const curve = Float32Array.from(values);
        if (curve.length < 2) throw new RangeError('a curve needs two values');
        return this._insert({ type: 'curve', curve, time, duration, value: curve[curve.length - 1] });
    }
    cancelScheduledValues(time) {
        this._events = this._events.filter(event => event.time < time);
        return this;
    }
    cancelAndHoldAtTime(time) {
        const held = this.valueAt(time);
        const pending = this._events.find(event => event.time >= time);
        const curve = this._events.find(event => event.type === 'curve' && event.time < time && event.time + event.duration > time);
        this._events = this._events.filter(event => event.time < time && event !== curve);
        // As the spec has it, and Chromium does it: an event is put in only for
        // a ramp under way (it becomes a ramp ending here) or a curve cut short.
        // Otherwise nothing is, and a ramp written next starts from the event
        // before -- not from `time`.
        if (pending && pending.type === 'ramp') this._insert({ type: 'ramp', value: held, time });
        else if (curve) this._insert({ type: 'set', value: held, time });
        return this;
    }
    /** The value at context time t, by the spec's automation rules. */
    valueAt(t) {
        const events = this._events;
        let previous = null;
        let next = null;
        for (const event of events) {
            if (event.time <= t) previous = event;
            else { next = event; break; }
        }
        if (next && next.type === 'ramp') {
            const t0 = previous ? (previous.type === 'curve' ? previous.time + previous.duration : previous.time) : next.from ? next.from.time : 0;
            const v0 = previous ? previous.value : next.from ? next.from.value : this._default;
            if (next.time <= t0) return next.value;
            if (t < t0) return v0;
            return v0 + ((next.value - v0) * (t - t0)) / (next.time - t0);
        }
        if (!previous) return this._default;
        if (previous.type === 'curve' && t < previous.time + previous.duration) {
            const n = previous.curve.length;
            const position = ((n - 1) * (t - previous.time)) / previous.duration;
            const i = Math.floor(position);
            if (i >= n - 1) return previous.curve[n - 1];
            const fraction = position - i;
            return previous.curve[i] + (previous.curve[i + 1] - previous.curve[i]) * fraction;
        }
        return previous.value;
    }
}

class ModelNode {
    constructor(context, inputs = 1, outputs = 1) {
        this.context = context;
        this.numberOfInputs = inputs;
        this.numberOfOutputs = outputs;
        this._inputs = Array.from({ length: inputs }, () => []);
        this._outgoing = [];
        this._cacheFrame = -1;
        this._cache = null;
    }
    connect(destination, output = 0, input = 0) {
        if (!(destination instanceof ModelNode)) throw new TypeError('model: can only connect nodes');
        if (input >= destination.numberOfInputs) throw new RangeError('model: no input ' + input);
        destination._inputs[input].push({ node: this, output });
        this._outgoing.push({ node: destination, output, input });
        return destination;
    }
    disconnect() {
        for (const link of this._outgoing) {
            const list = link.node._inputs[link.input];
            const at = list.findIndex(entry => entry.node === this && entry.output === link.output);
            if (at >= 0) list.splice(at, 1);
        }
        this._outgoing = [];
    }
    /** Sum of everything connected to `input`, up-mixed to the widest (mono copies to both sides). */
    _readInput(input, frame, n, forceChannels) {
        const parts = this._inputs[input].map(({ node, output }) => node._output(frame, n)[output]);
        let channels = forceChannels || Math.max(1, ...parts.map(part => part.length));
        const out = Array.from({ length: channels }, () => new Float64Array(n));
        for (const part of parts) {
            if (forceChannels === 1 && part.length === 2) {
                for (let i = 0; i < n; i++) out[0][i] += 0.5 * (part[0][i] + part[1][i]);
                continue;
            }
            for (let c = 0; c < channels; c++) {
                const source = part.length === 1 ? part[0] : part[c];
                if (!source) continue;
                for (let i = 0; i < n; i++) out[c][i] += source[i];
            }
        }
        return out;
    }
    _output(frame, n) {
        if (this._cacheFrame !== frame) {
            this._cache = this._process(frame, n);
            this._cacheFrame = frame;
        }
        return this._cache;
    }
}

class ModelGain extends ModelNode {
    constructor(context) {
        super(context);
        this.gain = new ModelParam(context, 1);
    }
    _process(frame, n) {
        const input = this._readInput(0, frame, n);
        const rate = this.context.sampleRate;
        for (let i = 0; i < n; i++) {
            const g = this.gain.valueAt((frame + i) / rate);
            for (const channel of input) channel[i] *= g;
        }
        return [input];
    }
}

class ModelSplitter extends ModelNode {
    constructor(context, outputs) { super(context, 1, outputs); }
    _process(frame, n) {
        const input = this._readInput(0, frame, n);
        return Array.from({ length: this.numberOfOutputs }, (_, i) => [input[i] || new Float64Array(n)]);
    }
}

class ModelMerger extends ModelNode {
    constructor(context, inputs) { super(context, inputs, 1); }
    _process(frame, n) {
        const out = [];
        for (let i = 0; i < this.numberOfInputs; i++) out.push(this._readInput(i, frame, n, 1)[0]);
        return [out];
    }
}

/** Equal-power panning, centred only: stereo passes as it is, mono goes to both sides at cos(pi/4). */
class ModelPanner extends ModelNode {
    constructor(context) {
        super(context);
        this.panningModel = 'equalpower';
        this._x = 0;
    }
    setPosition(x) { this._x = x; }
    _process(frame, n) {
        if (this._x !== 0) throw new Error('model: only a centred panner is modelled');
        const input = this._readInput(0, frame, n);
        if (input.length === 1) {
            const half = Math.SQRT1_2;
            return [[input[0].map(v => v * half), input[0].map(v => v * half)]];
        }
        return [input];
    }
}

class ModelBufferSource extends ModelNode {
    constructor(context) {
        super(context, 0, 1);
        this.buffer = null;
        this.loop = false;
        this.loopStart = 0;
        this.loopEnd = 0;
        this.playbackRate = new ModelParam(context, 1);
        this.onended = null;
        this._start = null;
        this._stop = Infinity;
    }
    start(when = 0, offset = 0, duration) {
        if (this._start) throw new Error('InvalidStateError: started twice');
        this._start = { when: Math.max(when, this.context.currentTime), offset, duration, rate: this.playbackRate.value };
    }
    stop(when = 0) {
        if (!this._start) throw new Error('InvalidStateError: not started');
        this._stop = Math.max(when, this.context.currentTime);
    }
    _process(frame, n) {
        const buffer = this.buffer;
        const channels = buffer ? buffer.numberOfChannels : 1;
        const out = Array.from({ length: channels }, () => new Float64Array(n));
        if (!this._start || !buffer) return [out];
        const sr = this.context.sampleRate;
        const ratio = (this._start.rate * buffer.sampleRate) / sr;
        const startAt = this._start.when * sr;
        const first = Math.ceil(startAt);
        const stopFrame = Math.ceil(this._stop * sr);
        const length = buffer.length;
        let loopStart = 0;
        let loopEnd = length;
        // As the spec has it: a region that makes no sense loops the whole buffer; one past its end stops there.
        if (this.loop && this.loopStart >= 0 && this.loopEnd > 0 && this.loopStart < this.loopEnd) {
            loopStart = this.loopStart * buffer.sampleRate;
            loopEnd = Math.min(this.loopEnd * buffer.sampleRate, length);
        }
        const offset = this._start.offset * buffer.sampleRate;
        const limit = this._start.duration === undefined ? Infinity : this._start.duration * buffer.sampleRate;
        for (let i = 0; i < n; i++) {
            const f = frame + i;
            if (f < first || f >= stopFrame) continue;
            const played = (f - startAt) * ratio;
            if (played >= limit) continue;
            let position = offset + played;
            if (this.loop) {
                if (position >= loopEnd) position = loopStart + ((position - loopStart) % (loopEnd - loopStart));
            } else if (position >= length) {
                continue;
            }
            const index = Math.floor(position);
            const fraction = position - index;
            for (let c = 0; c < channels; c++) {
                const data = buffer.getChannelData(c);
                const a = index >= 0 && index < length ? data[index] : 0;
                const b = index + 1 >= 0 && index + 1 < length ? data[index + 1] : 0;
                out[c][i] = a + (b - a) * fraction;
            }
        }
        return [out];
    }
}

class ModelDestination extends ModelNode {
    constructor(context, channels) {
        super(context, 1, 0);
        this.channelCount = channels;
    }
}

class ModelOfflineAudioContext {
    constructor(numberOfChannels, length, sampleRate) {
        if (typeof numberOfChannels === 'object') ({ numberOfChannels, length, sampleRate } = numberOfChannels);
        this.sampleRate = sampleRate;
        this.length = length;
        this.currentTime = 0;
        this.state = 'suspended';
        this.destination = new ModelDestination(this, numberOfChannels);
        this._suspends = new Map();
        this._resume = null;
    }
    createBuffer(numberOfChannels, length, sampleRate) { return new ModelAudioBuffer({ numberOfChannels, length, sampleRate }); }
    createGain() { return new ModelGain(this); }
    createBufferSource() { return new ModelBufferSource(this); }
    createChannelSplitter(outputs = 6) { return new ModelSplitter(this, outputs); }
    createChannelMerger(inputs = 6) { return new ModelMerger(this, inputs); }
    createPanner() { return new ModelPanner(this); }
    /** Pauses the render at the first quantum boundary at or after `time`. */
    suspend(time) {
        const frame = Math.ceil((time * this.sampleRate) / QUANTUM) * QUANTUM;
        return new Promise(resolve => this._suspends.set(frame, resolve));
    }
    resume() {
        const go = this._resume;
        this._resume = null;
        if (go) go();
        return Promise.resolve();
    }
    async startRendering() {
        this.state = 'running';
        const channels = this.destination.channelCount;
        const result = new ModelAudioBuffer({ numberOfChannels: channels, length: this.length, sampleRate: this.sampleRate });
        for (let frame = 0; frame < this.length; frame += QUANTUM) {
            this.currentTime = frame / this.sampleRate;
            const suspended = this._suspends.get(frame);
            if (suspended) {
                this._suspends.delete(frame);
                this.state = 'suspended';
                const resumed = new Promise(resolve => { this._resume = resolve; });
                suspended();
                await resumed;
                this.state = 'running';
            }
            const n = Math.min(QUANTUM, this.length - frame);
            const mix = this.destination._readInput(0, frame, n, channels);
            for (let c = 0; c < channels; c++) {
                const target = result.getChannelData(c);
                for (let i = 0; i < n; i++) target[frame + i] = mix[c][i];
            }
        }
        this.currentTime = this.length / this.sampleRate;
        this.state = 'closed';
        return result;
    }
}

module.exports = { ModelOfflineAudioContext, ModelAudioBuffer, QUANTUM };
