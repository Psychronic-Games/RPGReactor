//=============================================================================
// reactor_core_io.js v1.7.0
//=============================================================================
// WebAudio, Video, Input, TouchInput and JsonEx.
// Part of reactor_core.js; loads after reactor_core_display.js.

//-----------------------------------------------------------------------------
/**
 * The audio object of Web Audio API.
 *
 * @class
 * @param {string} url - The url of the audio file.
 */
function WebAudio() {
    this.initialize(...arguments);
}

WebAudio.prototype.initialize = function(url) {
    this.clear();
    this._url = url;
    this._startLoading();
};

/**
 * Initializes the audio system.
 *
 * @returns {boolean} True if the audio system is available.
 */
WebAudio.initialize = function() {
    this._context = null;
    this._masterGainNode = null;
    this._masterVolume = 1;
    this._createContext();
    this._createMasterGainNode();
    this._setupEventHandlers();
    return !!this._context;
};

/**
 * Sets the master volume for all audio.
 *
 * @param {number} value - The master volume (0 to 1).
 */
WebAudio.setMasterVolume = function(value) {
    this._masterVolume = value;
    this._resetVolume();
};

WebAudio._createContext = function() {
    try {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        this._context = new AudioContext();
    } catch (e) {
        this._context = null;
    }
};

WebAudio._currentTime = function() {
    return this._context ? this._context.currentTime : 0;
};

WebAudio._createMasterGainNode = function() {
    const context = this._context;
    if (context) {
        this._masterGainNode = context.createGain();
        this._resetVolume();
        this._masterGainNode.connect(context.destination);
    }
};

WebAudio._setupEventHandlers = function() {
    const onUserGesture = this._onUserGesture.bind(this);
    const onVisibilityChange = this._onVisibilityChange.bind(this);
    document.addEventListener("keydown", onUserGesture);
    document.addEventListener("mousedown", onUserGesture);
    document.addEventListener("touchend", onUserGesture);
    document.addEventListener("visibilitychange", onVisibilityChange);
};

WebAudio._onUserGesture = function() {
    const context = this._context;
    if (context && context.state === "suspended") {
        context.resume();
    }
};

WebAudio._onVisibilityChange = function() {
    if (document.visibilityState === "hidden") {
        this._onHide();
    } else {
        this._onShow();
    }
};

WebAudio._onHide = function() {
    if (this._shouldMuteOnHide()) {
        this._fadeOut(1);
    }
};

WebAudio._onShow = function() {
    if (this._shouldMuteOnHide()) {
        this._fadeIn(1);
    }
};

WebAudio._shouldMuteOnHide = function() {
    return Utils.isMobileDevice() && !window.navigator.standalone;
};

WebAudio._resetVolume = function() {
    if (this._masterGainNode) {
        const gain = this._masterGainNode.gain;
        const volume = this._masterVolume;
        const currentTime = this._currentTime();
        gain.setValueAtTime(volume, currentTime);
    }
};

// A gain ramp scheduled over one that is still running does not replace it: the
// Web Audio timeline keeps both, so the param jumps to the older ramp's target,
// waits out its end time, and only then follows the new one. Measured: a
// fade-out arriving 0.5s into a 2s fade-in jumped from 0.25 to full volume, held
// there until the fade-in's end time, and then fell over the 0.5s left of its
// own two seconds. Every ramp below therefore clears the timeline first.

/** Clears pending automation, keeping the level the param is audibly at. */
WebAudio._holdGain = function(gain, currentTime) {
    // Read before cancelling: cancelScheduledValues drops a running ramp back
    // to its previous event's value, not to where it had reached.
    const held = gain.value;
    if (gain.cancelAndHoldAtTime) {
        gain.cancelAndHoldAtTime(currentTime);
    } else {
        gain.cancelScheduledValues(currentTime);
    }
    // Written in both cases. cancelAndHoldAtTime puts in an event only when a
    // ramp is under way; otherwise it adds nothing, and the ramp a fade writes
    // next starts from the event before -- for a track's fade stage, the one
    // made with it. Measured in Chromium: a 0.05 s fade-out 12,800 frames into
    // a track fell from 1 to 0.158 on its first frame instead of from 1.
    gain.setValueAtTime(held, currentTime);
};

/** Clears pending automation and forces the param to `value`. */
WebAudio._restartGain = function(gain, value, currentTime) {
    gain.cancelScheduledValues(currentTime);
    gain.setValueAtTime(value, currentTime);
};

WebAudio._fadeIn = function(duration) {
    if (this._masterGainNode) {
        const gain = this._masterGainNode.gain;
        const volume = this._masterVolume;
        const currentTime = this._currentTime();
        // Forced to zero rather than held: a gain node is created at its full
        // volume, so a fade-in that started from the live value would be silent.
        this._restartGain(gain, 0, currentTime);
        gain.linearRampToValueAtTime(volume, currentTime + duration);
    }
};

WebAudio._fadeOut = function(duration) {
    if (this._masterGainNode) {
        const gain = this._masterGainNode.gain;
        const currentTime = this._currentTime();
        this._holdGain(gain, currentTime);
        gain.linearRampToValueAtTime(0, currentTime + duration);
    }
};

/**
 * Clears the audio data.
 */
WebAudio.prototype.clear = function() {
    this.stop();
    // A request still running for what was here is let go (_onFetch, _startXhrLoading).
    this._loadGeneration = (this._loadGeneration || 0) + 1;
    this._data = null;
    this._fetchedSize = 0;
    this._fetchedData = [];
    this._buffers = [];
    this._sourceNodes = [];
    this._fadeGainNode = null;
    this._gainNode = null;
    this._pannerNode = null;
    this._totalTime = 0;
    this._sampleRate = 0;
    this._loop = 0;
    this._loopStart = 0;
    this._loopLength = 0;
    this._loopStartTime = 0;
    this._loopLengthTime = 0;
    this._startTime = 0;
    this._volume = 1;
    this._pitch = 1;
    this._pan = 0;
    this._endTimer = null;
    this._loadListeners = [];
    this._stopListeners = [];
    this._lastUpdateTime = 0;
    this._isLoaded = false;
    this._isError = false;
    this._isPlaying = false;
    this._decoder = null;
    this._loadAttempts = 0;
    this._stallCheckTime = 0;
    this._triedExtensions = null;
    this._decodeGeneration = 0;
};

/**
 * The url of the audio file.
 *
 * @readonly
 * @type string
 * @name WebAudio#url
 */
Object.defineProperty(WebAudio.prototype, "url", {
    get: function() {
        return this._url;
    },
    configurable: true
});

/**
 * The volume of the audio.
 *
 * @type number
 * @name WebAudio#volume
 */
Object.defineProperty(WebAudio.prototype, "volume", {
    get: function() {
        return this._volume;
    },
    set: function(value) {
        this._volume = value;
        if (this._gainNode) {
            this._gainNode.gain.setValueAtTime(
                this._volume,
                WebAudio._currentTime()
            );
        }
    },
    configurable: true
});

/**
 * The pitch of the audio.
 *
 * @type number
 * @name WebAudio#pitch
 */
Object.defineProperty(WebAudio.prototype, "pitch", {
    get: function() {
        return this._pitch;
    },
    set: function(value) {
        if (this._pitch !== value) {
            this._pitch = value;
            if (this.isPlaying()) {
                this.play(this._loop, 0);
            }
        }
    },
    configurable: true
});

/**
 * The pan of the audio.
 *
 * @type number
 * @name WebAudio#pan
 */
Object.defineProperty(WebAudio.prototype, "pan", {
    get: function() {
        return this._pan;
    },
    set: function(value) {
        this._pan = value;
        this._updatePanner();
    },
    configurable: true
});

/**
 * Checks whether the audio data is ready to play.
 *
 * @returns {boolean} True if the audio data is ready to play.
 */
WebAudio.prototype.isReady = function() {
    const ready = !!(this._buffers && this._buffers.length > 0);
    if (!ready) {
        // Whoever polls a not-ready buffer is gating on it, so it must be
        // under watchdog protection — self-register. This also revives
        // "zombies": buffers a plugin cache still holds after some other
        // code clear()ed or destroy()ed them (MZ treats buffers as
        // disposable; MV-era audio caches assume they are reusable). A
        // destroyed buffer nobody polls is never revived.
        if (this._url) {
            WebAudio._loadWatchList = WebAudio._loadWatchList || [];
            if (WebAudio._loadWatchList.indexOf(this) < 0) {
                WebAudio._loadWatchList.push(this);
            }
        }
        // Sweep ALL loading buffers, not just this one: cache-level
        // isReady() implementations short-circuit at the first not-ready
        // buffer, which would serialize stall recovery to one file per
        // watchdog period.
        WebAudio._sweepStalledLoads();
    }
    return ready;
};

WebAudio._sweepStalledLoads = function() {
    const list = WebAudio._loadWatchList;
    if (!list || list.length === 0) return;
    // Poll-driven sweeps (every isReady() call while a scene gates on N
    // loading buffers) made recovery O(N²) per frame; the 10s stall
    // threshold doesn't need sub-quarter-second resolution.
    const now = Date.now();
    if (WebAudio._lastSweepTime && now - WebAudio._lastSweepTime < 250) return;
    WebAudio._lastSweepTime = now;
    for (let i = list.length - 1; i >= 0; i--) {
        const buffer = list[i];
        const done = buffer._degradedToSilence ||
            (buffer._buffers && buffer._buffers.length > 0 && buffer._isLoaded);
        if (done) {
            list.splice(i, 1);
        } else {
            buffer._checkStalledLoad();
        }
    }
};

/**
 * Checks whether a loading error has occurred.
 *
 * @returns {boolean} True if a loading error has occurred.
 */
WebAudio.prototype.isError = function() {
    return this._isError;
};

/**
 * Checks whether the audio is playing.
 *
 * @returns {boolean} True if the audio is playing.
 */
WebAudio.prototype.isPlaying = function() {
    return this._isPlaying;
};

/**
 * Plays the audio.
 *
 * @param {boolean} loop - Whether the audio data play in a loop.
 * @param {number} offset - The start position to play in seconds.
 */
WebAudio.prototype.play = function(loop, offset) {
    this._loop = loop;
    if (this.isReady()) {
        offset = offset || 0;
        this._startPlaying(offset);
    } else if (WebAudio._context) {
        this.addLoadListener(() => this.play(loop, offset));
    }
    this._isPlaying = true;
};

/**
 * Stops the audio.
 */
WebAudio.prototype.stop = function() {
    this._isPlaying = false;
    this._removeEndTimer();
    this._removeNodes();
    this._loadListeners = [];
    if (this._stopListeners) {
        while (this._stopListeners.length > 0) {
            const listner = this._stopListeners.shift();
            listner();
        }
    }
};

/**
 * Destroys the audio.
 */
WebAudio.prototype.destroy = function() {
    this._destroyDecoder();
    this.clear();
    // Drop off the watchdog list: the tick-driven sweep would otherwise
    // classify this destroyed buffer as a stalled load and re-download and
    // re-decode it ~10s later. Only an explicit isReady() poll (a plugin
    // cache still holding the buffer) may revive it — the invariant
    // documented in isReady().
    const list = WebAudio._loadWatchList;
    if (list) {
        const index = list.indexOf(this);
        if (index >= 0) {
            list.splice(index, 1);
        }
    }
};

/**
 * Performs the audio fade-in.
 *
 * @param {number} duration - Fade-in time in seconds.
 */
WebAudio.prototype.fadeIn = function(duration) {
    if (this.isReady()) {
        if (this._fadeGainNode) {
            const gain = this._fadeGainNode.gain;
            const currentTime = WebAudio._currentTime();
            // Forced to zero rather than held: the stage is created open, so a
            // fade-in that started from the live value would not be a fade.
            WebAudio._restartGain(gain, 0, currentTime);
            gain.linearRampToValueAtTime(1, currentTime + duration);
        }
    } else {
        this.addLoadListener(() => this.fadeIn(duration));
    }
};

/**
 * Performs the audio fade-out.
 *
 * @param {number} duration - Fade-out time in seconds.
 */
WebAudio.prototype.fadeOut = function(duration) {
    if (this._fadeGainNode) {
        const gain = this._fadeGainNode.gain;
        const currentTime = WebAudio._currentTime();
        // Held, not forced open: a track fading out from partway through a
        // fade-in must continue down from where it is rather than jump to full.
        WebAudio._holdGain(gain, currentTime);
        gain.linearRampToValueAtTime(0, currentTime + duration);
    }
    this._isPlaying = false;
    this._loadListeners = [];
};

/**
 * Gets the seek position of the audio.
 */
WebAudio.prototype.seek = function() {
    if (WebAudio._context) {
        let pos = (WebAudio._currentTime() - this._startTime) * this._pitch;
        if (this._loopLengthTime > 0) {
            while (pos >= this._loopStartTime + this._loopLengthTime) {
                pos -= this._loopLengthTime;
            }
        }
        return pos;
    } else {
        return 0;
    }
};

/**
 * Adds a callback function that will be called when the audio data is loaded.
 *
 * @param {function} listner - The callback function.
 */
WebAudio.prototype.addLoadListener = function(listner) {
    this._loadListeners.push(listner);
};

/**
 * Adds a callback function that will be called when the playback is stopped.
 *
 * @param {function} listner - The callback function.
 */
WebAudio.prototype.addStopListener = function(listner) {
    this._stopListeners.push(listner);
};

/**
 * Tries to load the audio again.
 */
WebAudio.prototype.retry = function() {
    this._startLoading();
    if (this._isPlaying) {
        this.play(this._loop, 0);
    }
};

//-----------------------------------------------------------------------------
// Scheduled playback
//
// play() starts sound now, and whatever comes next is decided by the frame
// loop. What follows starts it at a time on the audio context's clock instead:
// the audio graph does the timing, to the frame, and nothing has to poll.
//
// A voice is one scheduled run through the decoded file into a node the caller
// owns. One WebAudio can sound any number of voices at once, and none of them
// touches the play()/stop() state above. A clip is a voice with the envelope a
// piece of music assembled from parts needs (fade-in, release tail, a gain per
// source channel and gain automation), positioned in frames. playAt / stopAt
// are play() and stop() on the clock, through this object's own volume, fade
// and pan stages and with its stop listeners, for code that plays tracks one
// object at a time the way BGM sequences do.

/** Leaves room for a loop spread over decoder chunks, which cannot loop natively. */
WebAudio.CHUNKED_LOOP_SPAN = 600;

/** Seconds after a scheduled end that the stop listeners run: late is harmless, early cuts the sound. */
WebAudio.END_TIMER_SLACK = 0.05;

/** Frames a time is placed before the frame it names (see frameTime). */
WebAudio.FRAME_LEAD = 1 / 1048576;

/**
 * The context time at which frame `frame` of a clock running at `rate` frames
 * a second sounds. Web Audio starts a source, and applies an automation event,
 * at the first frame at or after its time. frame / rate can land a hair past
 * the frame in floating point, which would put the event a whole frame late,
 * so the time is placed a millionth of a frame before it: early enough to
 * survive the rounding, too little to be heard.
 *
 * @param {number} frame - The frame.
 * @param {number} rate - Frames per second.
 * @returns {number} The time in seconds.
 */
WebAudio.frameTime = function(frame, rate) {
    return frame > 0 ? (frame - WebAudio.FRAME_LEAD) / rate : frame / rate;
};

/**
 * A clock for frames counted at `rate` from `epochFrame`, a frame of the
 * context's own clock: what the scheduled methods take as `clock`. When the
 * context runs at `rate` every frame lands exactly; otherwise times are
 * seconds and the graph resamples.
 *
 * @param {number} epochFrame - The context frame at which frame 0 sounds.
 * @param {number} rate - Frames per second of the positions the clock reads.
 * @returns {function(number): number} Frame to context time.
 */
WebAudio.frameClock = function(epochFrame, rate) {
    const contextRate = this._context ? this._context.sampleRate : rate;
    if (contextRate === rate) return frame => WebAudio.frameTime(epochFrame + frame, rate);
    const epoch = epochFrame / contextRate;
    return frame => epoch + frame / rate;
};

/**
 * Checks whether the whole file is decoded, not only a first part of it.
 * isReady() turns true as soon as anything can play, which is enough to start
 * now and too little to schedule a part further in.
 *
 * @returns {boolean} True if every frame of the file is decoded.
 */
WebAudio.prototype.isDecoded = function() {
    if (!this._isLoaded || !this._buffers || this._buffers.length === 0) return false;
    // The fallback decoder sends chunks with no last-one signal; once the file
    // is fetched, what it has is what a schedule can use.
    if (this._degradedToSilence || this._shouldUseDecoder()) return true;
    return this._decodedSize === this._loadedSize;
};

/**
 * Runs `listener` once the whole file is decoded (now, if it is).
 *
 * @param {function} listener - The callback.
 */
WebAudio.prototype.addDecodeListener = function(listener) {
    if (this.isDecoded()) {
        listener();
        return;
    }
    // Asked again once this decode has run its listeners, not from inside it:
    // _onLoad runs whatever is added while it runs, so asking at once would
    // loop for as long as the file is part-decoded.
    this.addLoadListener(() => Promise.resolve().then(() => this.addDecodeListener(listener)));
};

/**
 * Plays the decoded audio into a node of the caller's, on the context clock.
 * Late is never wrong-footed: a voice whose start has passed enters as far in
 * as the time already gone, so it stays where it would have been.
 *
 * @param {object} spec
 * @param {AudioNode} spec.destination - Where the voice sounds.
 * @param {number} spec.when - Context time it starts.
 * @param {number} [spec.offset=0] - Seconds into the file heard at `when`.
 * @param {number} [spec.until=Infinity] - Context time it is cut.
 * @param {boolean} [spec.loop] - Loop at the file's own loop tags.
 * @param {number} [spec.loopStart] - Seconds; with loopEnd, a loop region of
 *     the caller's that replaces the file's tags.
 * @param {number} [spec.loopEnd] - Seconds; the region's end.
 * @param {number} [spec.pitch=1] - Playback rate.
 * @returns {?object} { sources, when, offset, end, stop(time) }, or null
 *     with nothing decoded. `end` is when it falls silent (Infinity for an
 *     endless loop).
 */
WebAudio.prototype.scheduleVoice = function(spec) {
    const context = WebAudio._context;
    const buffers = this._buffers;
    if (!context || !buffers || buffers.length === 0) return null;
    const pitch = spec.pitch > 0 ? spec.pitch : 1;
    let loopStart = 0;
    let loopEnd = 0;
    if (spec.loopEnd > (spec.loopStart || 0)) {
        loopStart = Math.max(0, spec.loopStart || 0);
        loopEnd = Math.min(spec.loopEnd, this._totalTime);
    } else if (spec.loop) {
        loopStart = this._loopStartTime;
        loopEnd = Math.min(loopStart + this._loopLengthTime, this._totalTime);
    }
    const looping = loopEnd > loopStart;
    let when = spec.when;
    let offset = Math.max(0, spec.offset || 0);
    const now = context.currentTime;
    if (when < now) {
        offset += (now - when) * pitch;
        when = now;
    }
    if (looping && offset >= loopEnd) {
        offset = loopStart + ((offset - loopStart) % (loopEnd - loopStart));
    }
    const until = spec.until === undefined || spec.until === null ? Infinity : spec.until;
    const natural = looping ? Infinity : when + (this._totalTime - offset) / pitch;
    const end = Math.min(until, natural);
    const voice = { sources: [], when: when, offset: offset, end: end };
    voice.stop = function(time) {
        for (const source of this.sources) {
            try {
                source.stop(time);
            } catch (e) {
                // Never started, or already stopped.
            }
        }
    };
    if (!(end > when) || (!looping && offset >= this._totalTime)) {
        voice.end = when;
        return voice;
    }
    const start = (buffer, at, from, length) => {
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.playbackRate.value = pitch;
        source.connect(spec.destination);
        if (length === undefined) source.start(at, from);
        else source.start(at, from, length);
        voice.sources.push(source);
        return source;
    };
    if (buffers.length === 1) {
        // One buffer loops natively, which is exact at the seam.
        const source = start(buffers[0], when, offset);
        if (looping) {
            source.loop = true;
            source.loopStart = loopStart;
            source.loopEnd = loopEnd;
        }
        if (end < Infinity) source.stop(end);
        return voice;
    }
    // Chunks from the fallback decoder: one source per stretch of the file
    // between a chunk edge and a loop wrap, laid end to end.
    const edges = [0];
    for (const buffer of buffers) edges.push(edges[edges.length - 1] + buffer.duration);
    const stopAt = end < Infinity ? end : when + WebAudio.CHUNKED_LOOP_SPAN;
    let position = offset;
    let played = 0;
    for (let guard = 0; guard < 100000; guard++) {
        const at = when + played / pitch;
        if (at >= stopAt) break;
        let index = edges.findIndex((edge, i) => i < buffers.length && position >= edge && position < edges[i + 1]);
        if (index < 0) break;
        let stretchEnd = edges[index + 1];
        if (looping && position < loopEnd) stretchEnd = Math.min(stretchEnd, loopEnd);
        const length = stretchEnd - position;
        const source = start(buffers[index], at, position - edges[index], length);
        if (at + length / pitch > stopAt) source.stop(stopAt);
        played += length;
        position = looping && stretchEnd >= loopEnd ? loopStart : stretchEnd;
    }
    return voice;
};

/**
 * Schedules one clip: a stretch of the file, positioned in frames, sounding
 * through its own envelope into `spec.destination`. The envelope is written
 * once, on the context clock, so nothing about it depends on the frame loop.
 *
 *   gain(k) = gains[i] * volume * gainPoints_i(k)   per source channel i
 *           * fadeIn(k) * tail(k)                   for clip frame k
 *
 * Source channels fold to stereo: a mono file goes to both sides; otherwise
 * channels are stereo pairs summed to left and right, an odd last one dropped.
 * The clip can be entered part-way, at clip frame `enter`: the source position
 * (wrapped at the loop), the fade-in, the tail and the gain points all carry
 * on from there as if it had been sounding all along.
 *
 * @param {object} spec
 * @param {AudioNode} spec.destination - Where it sounds.
 * @param {function(number): number} spec.clock - Frame to context time (see frameClock).
 * @param {number} spec.rate - Frames per second of every position here, the file's included.
 * @param {number} spec.start - Clock frame at which clip frame 0 sounds.
 * @param {number} [spec.enter=0] - First clip frame heard.
 * @param {number} spec.cut - Clip frame it is cut at (not heard).
 * @param {number} [spec.offset=0] - File frame at clip frame 0.
 * @param {?number[]} [spec.loop] - [start, end) file frames it wraps at; null to stop at the file's end.
 * @param {number} [spec.frames] - File length in frames (default: the decoded length).
 * @param {number} [spec.fadeIn=0] - Frames of linear fade-in from clip frame 0.
 * @param {number} [spec.logical] - Clip frame the release tail starts at.
 * @param {number} [spec.tailFull=0] - Frames over which the tail falls from 1 to 0.
 * @param {string} [spec.shape="linear"] - Tail curve: linear, sqrt, sin, square or none.
 * @param {number[]} [spec.gains] - Gain per source channel (1 where missing).
 * @param {number} [spec.volume=1] - Gain of the whole clip.
 * @param {?Array} [spec.gainPoints] - [[seconds into the clip, [gain per source channel]], ...],
 *     linear in between and held flat outside.
 * @returns {?object} { voice, nodes, when, end, disconnect() }, or null when nothing would sound.
 */
WebAudio.prototype.scheduleClip = function(spec) {
    const context = WebAudio._context;
    if (!context || !this._buffers || this._buffers.length === 0) return null;
    const rate = spec.rate;
    const enter = Math.max(0, Math.floor(spec.enter || 0));
    const offset = Math.max(0, Math.floor(spec.offset || 0));
    const frames = spec.frames > 0 ? spec.frames : Math.round(this._totalTime * rate);
    const loop = Array.isArray(spec.loop) && spec.loop[1] > spec.loop[0] ? spec.loop : null;
    let cut = Math.floor(spec.cut);
    if (offset >= frames) return null;
    if (!loop) cut = Math.min(cut, frames - offset);
    if (!(cut > enter)) return null;
    let source = offset + enter;
    if (loop && source >= loop[1]) source = loop[0] + ((source - loop[0]) % (loop[1] - loop[0]));
    if (!loop && source >= frames) return null;
    const at = k => spec.clock(spec.start + k);
    const nodes = [];
    const gainNode = () => {
        const node = context.createGain();
        nodes.push(node);
        return node;
    };
    // Envelope stages, last first: each owns one param that nothing else writes.
    const tail = gainNode();
    tail.connect(spec.destination);
    const fade = gainNode();
    fade.connect(tail);
    const fadeIn = Math.max(0, spec.fadeIn || 0);
    if (fadeIn > 0) {
        WebAudio.writeGainCurve(fade.gain, [[0, 0], [fadeIn, 1]], at, enter, cut);
    }
    const logical = Number.isFinite(spec.logical) ? spec.logical : cut;
    const tailFull = Math.max(0, spec.tailFull || 0);
    const shape = spec.shape || "linear";
    if (tailFull > 0 && logical < cut && shape !== "none") {
        WebAudio.writeTailCurve(tail.gain, logical, Math.max(1, tailFull - 1), shape, at, enter, cut);
    }
    const channels = this._buffers[0].numberOfChannels;
    const splitter = context.createChannelSplitter(channels);
    const merger = context.createChannelMerger(2);
    nodes.push(splitter, merger);
    merger.connect(fade);
    const gains = Array.isArray(spec.gains) ? spec.gains : [];
    const volume = Number.isFinite(spec.volume) ? spec.volume : 1;
    const points = Array.isArray(spec.gainPoints) && spec.gainPoints.length ? spec.gainPoints : null;
    const used = channels === 1 ? 1 : channels - (channels % 2);
    for (let i = 0; i < used; i++) {
        const base = (Number.isFinite(gains[i]) ? gains[i] : 1) * volume;
        const node = gainNode();
        if (points) {
            const curve = points.map(point => [point[0] * rate, base * (Array.isArray(point[1]) && Number.isFinite(point[1][i]) ? point[1][i] : 1)]);
            WebAudio.writeGainCurve(node.gain, curve, at, enter, cut);
        } else {
            node.gain.value = base;
        }
        splitter.connect(node, i);
        if (channels === 1) {
            node.connect(merger, 0, 0);
            node.connect(merger, 0, 1);
        } else {
            node.connect(merger, 0, i % 2);
        }
    }
    const voice = this.scheduleVoice({
        destination: splitter,
        when: at(enter),
        offset: source / rate,
        until: at(cut),
        loopStart: loop ? loop[0] / rate : undefined,
        loopEnd: loop ? loop[1] / rate : undefined
    });
    if (!voice) return null;
    return {
        voice: voice,
        nodes: nodes,
        when: voice.when,
        end: voice.end,
        disconnect: function() {
            this.voice.stop(0);
            for (const source of this.voice.sources) source.disconnect();
            for (const node of this.nodes) node.disconnect();
        }
    };
};

/**
 * Writes a piecewise-linear curve onto `param`: `points` are [frame, value]
 * pairs in a clip's frames, held flat before the first and after the last.
 * Only frames from `from` on are written, starting at the value the curve has
 * there, so a clip entered part-way picks it up mid-ramp.
 *
 * @param {AudioParam} param - The param.
 * @param {Array} points - [[frame, value], ...] in ascending frames.
 * @param {function(number): number} at - Clip frame to context time.
 * @param {number} from - First clip frame heard.
 * @param {number} to - Clip frame the clip is cut at.
 */
WebAudio.writeGainCurve = function(param, points, at, from, to) {
    const valueAt = frame => {
        if (frame <= points[0][0]) return points[0][1];
        for (let i = 1; i < points.length; i++) {
            const [x1, y1] = points[i];
            if (frame <= x1) {
                const [x0, y0] = points[i - 1];
                return x1 > x0 ? y0 + ((y1 - y0) * (frame - x0)) / (x1 - x0) : y1;
            }
        }
        return points[points.length - 1][1];
    };
    param.setValueAtTime(valueAt(from), at(from));
    for (const [frame, value] of points) {
        if (frame <= from) continue;
        param.linearRampToValueAtTime(value, at(frame));
        // The first point at or past the cut still sets the slope up to it.
        if (frame >= to) break;
    }
};

/**
 * Writes a release tail onto `param`: 1 up to clip frame `logical`, then
 * max(0, 1 - (k - logical) / span) through `shape`, reaching silence `span`
 * frames later. A clip cut before then is cut, not squeezed.
 *
 * @param {AudioParam} param - The param.
 * @param {number} logical - Clip frame the tail starts at.
 * @param {number} span - Frames from 1 to 0.
 * @param {string} shape - linear, sqrt, sin or square.
 * @param {function(number): number} at - Clip frame to context time.
 * @param {number} from - First clip frame heard.
 * @param {number} to - Clip frame the clip is cut at.
 */
WebAudio.writeTailCurve = function(param, logical, span, shape, at, from, to) {
    if (shape === "linear" || !WebAudio.TAIL_SHAPES[shape]) {
        WebAudio.writeGainCurve(param, [[logical, 1], [logical + span, 0]], at, from, to);
        return;
    }
    // A curved tail is written a value per frame, which Web Audio interpolates
    // between: exact at every frame, and only for as long as the clip sounds.
    const curve = WebAudio.TAIL_SHAPES[shape];
    const first = Math.max(from, logical);
    const last = Math.min(to - 1, logical + span);
    if (from < logical) param.setValueAtTime(1, at(from));
    if (last <= first) {
        param.setValueAtTime(curve(Math.max(0, 1 - (first - logical) / span)), at(first));
        return;
    }
    const values = new Float32Array(last - first + 1);
    for (let k = first; k <= last; k++) {
        values[k - first] = curve(Math.min(1, Math.max(0, 1 - (k - logical) / span)));
    }
    param.setValueCurveAtTime(values, at(first), at(last) - at(first));
};

/** Tail curves over the linear remainder g, 1 falling to 0. */
WebAudio.TAIL_SHAPES = {
    linear: g => g,
    sqrt: g => Math.sqrt(g),
    sin: g => 0.5 * (1 + Math.cos(Math.PI * (1 - g))),
    square: g => g * g
};

/**
 * play(), on the clock: starts at context time `when`, `offset` seconds into
 * the file, through this object's own volume, fade and pan, and stops by
 * itself (stop listeners included) at the end it is given or the file's own.
 * A time already past enters as far in as the time gone. It waits for the
 * whole file to decode, since a later part may be what it has to start at.
 *
 * @param {number} when - Context time to start.
 * @param {number} [offset=0] - Seconds into the file.
 * @param {object} [options]
 * @param {boolean|object} [options.loop] - true for the file's loop tags, or
 *     { start, end } in seconds for a region of the caller's.
 * @param {number} [options.duration] - Seconds after `when` to stop.
 */
WebAudio.prototype.playAt = function(when, offset, options) {
    options = options || {};
    const loop = options.loop;
    this._loop = !!loop;
    this._isPlaying = true;
    if (!this.isDecoded()) {
        if (WebAudio._context) {
            const generation = this._loadGeneration;
            this.addDecodeListener(() => {
                if (this._isPlaying && generation === this._loadGeneration) this.playAt(when, offset, options);
            });
        }
        return;
    }
    this._removeEndTimer();
    this._removeNodes();
    this._createPannerNode();
    this._createGainNode();
    this._fadeInSpan = null;
    const region = loop && typeof loop === "object" ? loop : null;
    const voice = this.scheduleVoice({
        destination: this._fadeGainNode,
        when: when,
        offset: offset || 0,
        until: options.duration > 0 ? when + options.duration : Infinity,
        loop: loop === true,
        loopStart: region ? region.start : undefined,
        loopEnd: region ? region.end : undefined,
        pitch: this._pitch
    });
    this._sourceNodes = voice.sources;
    this._startTime = voice.when - voice.offset / this._pitch;
    if (voice.end < Infinity) this._createScheduledEndTimer(voice.end);
};

/**
 * stop(), on the clock: the sound is cut at context time `time`, and the
 * stop listeners run once it has been. A time already past stops now.
 *
 * @param {number} time - Context time to stop.
 */
WebAudio.prototype.stopAt = function(time) {
    if (!(time > WebAudio._currentTime())) {
        this.stop();
        return;
    }
    for (const sourceNode of this._sourceNodes) {
        try {
            sourceNode.stop(time);
        } catch (e) {
            // Never started.
        }
    }
    this._createScheduledEndTimer(time);
};

/**
 * fadeIn(), on the clock: the fade stage is shut until context time `time` and
 * opens over `duration` seconds from there. Call it after playAt, which is what
 * builds the stage. A time already past opens from the level the fade would
 * have reached by now.
 *
 * @param {number} time - Context time the fade starts.
 * @param {number} duration - Seconds it takes.
 */
WebAudio.prototype.fadeInAt = function(time, duration) {
    if (!this._fadeGainNode) return;
    const gain = this._fadeGainNode.gain;
    const span = Math.max(0, duration || 0);
    const from = Math.max(time, WebAudio._currentTime());
    const level = span > 0 ? Math.min(1, Math.max(0, (from - time) / span)) : 1;
    gain.cancelScheduledValues(from);
    gain.setValueAtTime(level, from);
    if (level < 1) gain.linearRampToValueAtTime(1, time + span);
    this._fadeInSpan = { start: time, end: time + span };
};

/**
 * fadeOut(), on the clock: from context time `time` the fade stage falls to
 * silence over `duration` seconds, from whatever level it is at then, a fade-in
 * part-way included. Unlike fadeOut() it leaves the object playing; stopAt is
 * what ends it. A time already past falls from the level now, still reaching
 * silence when the fade would have.
 *
 * @param {number} time - Context time the fade starts.
 * @param {number} duration - Seconds it takes.
 */
WebAudio.prototype.fadeOutAt = function(time, duration) {
    if (!this._fadeGainNode) return;
    const gain = this._fadeGainNode.gain;
    const now = WebAudio._currentTime();
    const from = Math.max(time, now);
    const end = time + Math.max(0, duration || 0);
    // The level to fall from. Now, it is what the stage is sounding; later, it
    // is worked out from the last fadeInAt, the only other automation the
    // stage carries on this path (playAt builds it open).
    const span = this._fadeInSpan;
    const rising = span && from > span.start && from < span.end;
    let level = from > now ? 1 : gain.value;
    if (from > now && span) level = rising ? (from - span.start) / (span.end - span.start) : from <= span.start ? 0 : 1;
    if (gain.cancelAndHoldAtTime) {
        gain.cancelAndHoldAtTime(from);
    } else {
        gain.cancelScheduledValues(from);
        // Without cancelAndHoldAtTime (Firefox) a fade-in under way would
        // lose its ramp: end it where it would have been by then.
        if (rising && from > now) gain.linearRampToValueAtTime(level, from);
    }
    // Always written: cancelAndHoldAtTime inserts an event only when a ramp is
    // under way, so without one a ramp would start from the event before --
    // measured in Chromium, a fade from a stage set to 1 at frame 0 falls from
    // frame 0, not from `time`.
    gain.setValueAtTime(level, from);
    if (end > from) gain.linearRampToValueAtTime(0, end);
    else gain.setValueAtTime(0, from);
};

WebAudio.prototype._createScheduledEndTimer = function(time) {
    this._removeEndTimer();
    const delay = time - WebAudio._currentTime() + WebAudio.END_TIMER_SLACK;
    this._endTimer = setTimeout(this.stop.bind(this), Math.max(0, delay) * 1000);
};

WebAudio.prototype._startLoading = function() {
    // Watchdog registration must happen even when the context guard below
    // skips the actual load (a buffer created in a brief context-less
    // window would otherwise be permanently inert and invisible to the
    // stall sweep, deadlocking anything gating on AudioManager.isReady).
    WebAudio._loadWatchList = WebAudio._loadWatchList || [];
    if (WebAudio._loadWatchList.indexOf(this) < 0) {
        WebAudio._loadWatchList.push(this);
    }
    this._stallCheckTime = 0;
    if (WebAudio._context) {
        const suffix = Utils.hasEncryptedAudio() ? "_" : "";
        this._url = Utils.resolveAudioExtension(this._url, suffix);
        this._url = Utils.resolveFileCase(this._url, suffix);
        // An encrypted MV game's audio is on disk as .rpgmvo / .rpgmvm: ask for it by that name.
        if (suffix && !this._mvEncryptedUrl && Utils.localAssetExists(this._url + suffix) === false) {
            const mv = String(this._url).replace(/\.ogg$/i, ".rpgmvo").replace(/\.m4a$/i, ".rpgmvm");
            if (mv !== this._url && Utils.localAssetExists(mv)) this._mvEncryptedUrl = Utils.correctFileCase(mv) || mv;
        }
        const url = this._realUrl();
        // A retry starts from nothing: what an earlier, failed or stalled request
        // brought must not be joined to the new one's bytes.
        this._loadGeneration = (this._loadGeneration || 0) + 1;
        this._fetchedData = [];
        this._fetchedSize = 0;
        this._data = null;
        if (Utils.isLocal()) {
            this._startXhrLoading(url);
        } else {
            this._startFetching(url);
        }
        const currentTime = WebAudio._currentTime();
        this._lastUpdateTime = currentTime - 0.5;
        this._isError = false;
        this._isLoaded = false;
        this._loadedSize = -1;
        this._decodedSize = 0;
        this._destroyDecoder();
        if (this._shouldUseDecoder()) {
            this._createDecoder();
        }
        this._loadAttempts = (this._loadAttempts || 0) + 1;
    }
};

// A loading request can silently die without firing onload OR onerror
// (e.g., a dropped XHR in the burst of ~20 parallel audio loads during a
// save-game load), leaving isReady() false forever. Anything gating on
// AudioManager.isReady() -- preload plugins wrap Scene_Base.isReady with
// it -- then deadlocks the scene: never started, stage never set, screen
// permanently black. The stall check runs from isReady() itself: it is
// polled every frame by exactly the code that is blocked waiting, and it
// measures AudioContext time, so it works even when the window is
// backgrounded (where setTimeout is throttled) and even if the load never
// armed because the context was missing at creation time. Zero progress
// for 10s -> retry (3 attempts) -> surface a real error.
WebAudio.prototype._checkStalledLoad = function() {
    if (this._isLoaded) {
        return;
    }
    if (this._isError) {
        // A real onerror fired (file missing or unreadable). Retry a few
        // times, then degrade to SILENCE instead of erroring forever:
        // plugin audio caches gate scene readiness on every cached buffer,
        // so a permanently-errored buffer would deadlock the game over a
        // missing sound file. Silence + a loud log is strictly better.
        if (this._degradedToSilence) return;
        const nowE = performance.now() / 1000;
        if (!this._stallCheckTime) {
            this._stallCheckTime = nowE;
            return;
        }
        if (nowE - this._stallCheckTime < 10) return;
        this._stallCheckTime = nowE;
        if ((this._loadAttempts || 0) < 3) {
            console.warn("WebAudio: load error, retrying " + this._url + " (attempt " + this._loadAttempts + ")");
            this._startLoading();
        } else if (WebAudio._context) {
            console.error("WebAudio: '" + this._url + "' failed to load after retries; continuing with SILENCE. Check that the file exists.");
            this._degradedToSilence = true;
            this._buffers = [WebAudio._context.createBuffer(1, 1, 22050)];
            this._totalTime = 0;
            this._loopStartTime = 0;
            this._loopLengthTime = 0;
            this._isLoaded = true;
            this._isError = false;
            const listeners = this._loadListeners ? this._loadListeners.splice(0) : [];
            for (const listener of listeners) {
                try { listener(); } catch (e) { /* listener errors must not cascade */ }
            }
        }
        return;
    }
    // performance.now, NOT AudioContext.currentTime: the context clock
    // freezes while the context is suspended (e.g. during scene switches
    // or in background windows), which blinds the stall detector exactly
    // when loads are most likely to stall.
    const now = performance.now() / 1000;
    const progressing =
        this._fetchedSize > 0 || (this._data && this._data.length > 0);
    if (!this._stallCheckTime || progressing) {
        this._stallCheckTime = now;
        return;
    }
    if (now - this._stallCheckTime >= 10) {
        this._stallCheckTime = now;
        // Retry indefinitely: a genuinely missing file fires onerror
        // immediately and takes the real error path; a silent stall is a
        // transient environment condition, so giving up can only produce
        // spurious errors for audio that would have arrived.
        console.warn("WebAudio: stalled load, retrying " + this._url + " (attempt " + (this._loadAttempts || 0) + ")");
        this._startLoading();
    }
};

WebAudio.prototype._shouldUseDecoder = function() {
    // The fallback decoder speaks Vorbis only; other formats decode
    // natively everywhere.
    return (
        !Utils.canPlayOgg() &&
        typeof VorbisDecoder === "function" &&
        /\.ogg_?$/i.test(this._url || "")
    );
};

WebAudio.prototype._createDecoder = function() {
    this._decoder = new VorbisDecoder(
        WebAudio._context,
        this._onDecode.bind(this),
        this._onError.bind(this)
    );
};

WebAudio.prototype._destroyDecoder = function() {
    if (this._decoder) {
        this._decoder.destroy();
        this._decoder = null;
    }
};

WebAudio.prototype._realUrl = function() {
    if (this._mvEncryptedUrl) return this._mvEncryptedUrl;
    return this._url + (Utils.hasEncryptedAudio() ? "_" : "");
};

WebAudio.prototype._startXhrLoading = function(url) {
    const xhr = new XMLHttpRequest();
    const generation = this._loadGeneration;
    xhr.open("GET", url);
    xhr.responseType = "arraybuffer";
    xhr.onload = () => { if (generation === this._loadGeneration) this._onXhrLoad(xhr); };
    xhr.onerror = () => { if (generation === this._loadGeneration) this._onError(); };
    xhr.send();
};

WebAudio.prototype._startFetching = function(url) {
    const options = { credentials: "same-origin" };
    const generation = this._loadGeneration;
    fetch(url, options)
        .then(response => this._onFetch(response, generation))
        .catch(() => { if (generation === this._loadGeneration) this._onError(); });
};

WebAudio.prototype._onXhrLoad = function(xhr) {
    if (xhr.status < 400) {
        this._data = new Uint8Array(xhr.response);
        this._isLoaded = true;
        this._loadedSize = this._data.length;
        this._updateBuffer();
    } else {
        this._onError();
    }
};

WebAudio.prototype._onFetch = function(response, generation) {
    // A request a retry replaced (or the buffer destroyed) is let go.
    const stale = () => generation !== undefined && generation !== this._loadGeneration;
    if (stale()) {
        try { response.body && response.body.cancel(); } catch (error) { /* already closed */ }
        return;
    }
    if (response.ok) {
        const reader = response.body.getReader();
        const readChunk = ({ done, value }) => {
            if (stale()) {
                try { reader.cancel(); } catch (error) { /* already closed */ }
                return 0;
            }
            if (done) {
                this._isLoaded = true;
                if (this._fetchedSize > 0) {
                    this._concatenateFetchedData();
                    this._loadedSize = this._data.length;
                    this._updateBuffer();
                    this._data = null;
                } else {
                    this._loadedSize = this._data ? this._data.length : 0;
                    // The whole file may already be decoded, before the
                    // load was known to be complete: settle a loop read
                    // against the whole track (_loopSampleRate) here.
                    if (this._buffers.length > 0 && this._updateLoopTimes() && this._sourceNodes.length > 0) {
                        this._refreshSourceNode();
                    }
                }
                return 0;
            } else {
                this._onFetchProcess(value);
                return reader.read().then(readChunk);
            }
        };
        reader
            .read()
            .then(readChunk)
            .catch(() => { if (!stale()) this._onError(); });
    } else {
        this._onError();
    }
};

WebAudio.prototype._onError = function() {
    // Without filesystem access the real extension can only be found by
    // asking: when a request dies before any data arrives, walk the other
    // audio extensions before treating the file as missing. (With NW.js
    // the extension was already resolved up front and this never fires.)
    const noData = this._fetchedSize === 0 && (!this._data || !this._data.length);
    // An encrypted MV game names its audio .rpgmvo / .rpgmvm where MZ adds "_"
    // (the bytes are encrypted the same way): ask for that name once.
    if (noData && Utils.hasEncryptedAudio()) {
        if (this._mvEncryptedUrl) {
            // That name failed too. Let it go, or every extension tried below
            // would ask for it again instead of its own name (_realUrl).
            this._mvEncryptedUrl = null;
        } else {
            const mv = String(this._url || "").replace(/\.ogg$/i, ".rpgmvo").replace(/\.m4a$/i, ".rpgmvm");
            this._triedMvUrls = this._triedMvUrls || [];
            if (mv !== this._url && !this._triedMvUrls.includes(mv)) {
                this._triedMvUrls.push(mv);
                this._mvEncryptedUrl = Utils.correctFileCase(mv) || mv;
                this._startLoading();
                return;
            }
        }
    }
    if (noData && !Utils.isNwjs()) {
        const match = /\.[a-z0-9]+$/i.exec(this._url || "");
        const ext = match ? match[0].toLowerCase() : "";
        if (Utils.AUDIO_EXTENSIONS.includes(ext)) {
            this._triedExtensions = this._triedExtensions || [ext];
            const next = Utils.AUDIO_EXTENSIONS.find(
                e => !this._triedExtensions.includes(e));
            if (next) {
                this._triedExtensions.push(next);
                this._url = this._url.slice(0, -ext.length) + next;
                this._startLoading();
                return;
            }
            // Every extension 404ed: put the original URL back so retries,
            // error messages and case correction speak of the file asked for.
            this._url = this._url.slice(0, -ext.length) + this._triedExtensions[0];
        }
    }
    // One retry with the on-disk casing before giving up: Windows-authored
    // projects freely mix filename case that Windows resolves and a
    // case-sensitive filesystem does not.
    if (!this._triedCaseCorrection) {
        this._triedCaseCorrection = true;
        const suffix = Utils.hasEncryptedAudio() ? "_" : "";
        const corrected = Utils.correctFileCase(this._url + suffix);
        if (corrected) {
            this._url = suffix && corrected.endsWith(suffix)
                ? corrected.slice(0, -suffix.length)
                : corrected;
            this._startLoading();
            return;
        }
    }
    if (this._sourceNodes.length > 0) {
        this._stopSourceNode();
    }
    this._data = null;
    this._isError = true;
};

WebAudio.prototype._onFetchProcess = function(value) {
    this._fetchedSize += value.length;
    this._fetchedData.push(value);
    this._updateBufferOnFetch();
};

WebAudio.prototype._updateBufferOnFetch = function() {
    const currentTime = WebAudio._currentTime();
    const deltaTime = currentTime - this._lastUpdateTime;
    const currentData = this._data;
    const currentSize = currentData ? currentData.length : 0;
    if (deltaTime >= 1 && currentSize + this._fetchedSize >= 200000) {
        this._concatenateFetchedData();
        this._updateBuffer();
        this._lastUpdateTime = currentTime;
    }
};

WebAudio.prototype._concatenateFetchedData = function() {
    const currentData = this._data;
    const currentSize = currentData ? currentData.length : 0;
    const newData = new Uint8Array(currentSize + this._fetchedSize);
    let pos = 0;
    if (currentData) {
        newData.set(currentData);
        pos += currentSize;
    }
    for (const value of this._fetchedData) {
        newData.set(value, pos);
        pos += value.length;
    }
    this._data = newData;
    this._fetchedData = [];
    this._fetchedSize = 0;
};

WebAudio.prototype._updateBuffer = function() {
    const arrayBuffer = this._readableBuffer();
    this._readLoopComments(arrayBuffer);
    this._decodeAudioData(arrayBuffer);
};

WebAudio.prototype._readableBuffer = function() {
    if (Utils.hasEncryptedAudio()) {
        return Utils.decryptArrayBuffer(this._data.buffer);
    } else {
        return this._data.buffer;
    }
};

WebAudio._isOggOpus = function(arrayBuffer) {
    if (!arrayBuffer || arrayBuffer.byteLength < 36) return false;
    const b = new Uint8Array(arrayBuffer);
    // OggS magic at byte 0, segment count at byte 26, first packet starts at 27 + nSeg.
    if (b[0] !== 0x4f || b[1] !== 0x67 || b[2] !== 0x67 || b[3] !== 0x53) return false;
    const off = 27 + b[26];
    if (off + 8 > b.length) return false;
    return (
        b[off] === 0x4f && b[off + 1] === 0x70 && b[off + 2] === 0x75 && b[off + 3] === 0x73 &&
        b[off + 4] === 0x48 && b[off + 5] === 0x65 && b[off + 6] === 0x61 && b[off + 7] === 0x64
    );
};

WebAudio.prototype._decodeAudioData = function(arrayBuffer) {
    if (this._shouldUseDecoder() && !WebAudio._isOggOpus(arrayBuffer)) {
        if (this._decoder) {
            this._decoder.send(arrayBuffer, this._isLoaded);
        }
    } else {
        if (this._decoder) this._destroyDecoder();
        // [Note] Make a temporary copy of arrayBuffer because
        //   decodeAudioData() detaches it.
        // Streamed loads decode a growing prefix of the file repeatedly.
        // A truncated prefix can fail to decode even though the finished
        // file is fine (WAV in particular), so a failure only counts when
        // it comes from the newest attempt on fully fetched data.
        const generation = (this._decodeGeneration || 0) + 1;
        this._decodeGeneration = generation;
        // How much of the file this decode covers, for _loopSampleRate.
        const size = this._data ? this._data.length : 0;
        WebAudio._context
            .decodeAudioData(arrayBuffer.slice())
            .then(buffer => {
                if (generation === this._decodeGeneration) {
                    this._decodedSize = size;
                    this._onDecode(buffer);
                }
            })
            .catch(() => {
                if (generation === this._decodeGeneration && this._isLoaded) {
                    const pcm = WebAudio._decodePcmWav(arrayBuffer);
                    if (pcm) {
                        // The whole file, as isDecoded() needs to know.
                        this._decodedSize = size;
                        this._onDecode(pcm);
                    } else {
                        this._onError();
                    }
                }
            });
    }
};

// Chromium's decoder rejects some plain PCM WAV files that older games ship
// (8-bit unsigned in particular). A RIFF/WAVE file whose samples are integer
// PCM (8, 16, 24 or 32 bit) or 32-bit float is read here instead; anything
// else (ADPCM and other compressed WAV) returns null.
WebAudio._decodePcmWav = function(arrayBuffer) {
    try {
        const view = new DataView(arrayBuffer);
        const tag = at => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
        if (view.byteLength < 44 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
        let format = 0, channels = 0, rate = 0, bits = 0, dataAt = -1, dataSize = 0;
        for (let index = 12; index + 8 <= view.byteLength; ) {
            const id = tag(index), size = view.getUint32(index + 4, true), at = index + 8;
            if (id === "fmt ") {
                format = view.getUint16(at, true);
                channels = view.getUint16(at + 2, true);
                rate = view.getUint32(at + 4, true);
                bits = view.getUint16(at + 14, true);
                if (format === 0xfffe && size >= 26) format = view.getUint16(at + 24, true);
            } else if (id === "data") {
                dataAt = at;
                dataSize = Math.min(size, view.byteLength - at);
                break;
            }
            index = at + size + (size % 2);
        }
        const float = format === 3 && bits === 32;
        if (dataAt < 0 || !channels || !rate || !(float || (format === 1 && [8, 16, 24, 32].includes(bits)))) return null;
        const bytes = bits / 8, frames = Math.floor(dataSize / (bytes * channels));
        if (!frames) return null;
        const buffer = WebAudio._context.createBuffer(channels, frames, rate);
        const read = float ? at => view.getFloat32(at, true)
            : bits === 8 ? at => (view.getUint8(at) - 128) / 128
            : bits === 16 ? at => view.getInt16(at, true) / 32768
            : bits === 24 ? at => (((view.getUint8(at + 2) << 24) | (view.getUint8(at + 1) << 16) | (view.getUint8(at) << 8)) >> 8) / 8388608
            : at => view.getInt32(at, true) / 2147483648;
        for (let c = 0; c < channels; c++) {
            const out = buffer.getChannelData(c);
            for (let i = 0, at = dataAt + c * bytes; i < frames; i++, at += bytes * channels) out[i] = read(at);
        }
        return buffer;
    } catch (e) {
        return null;
    }
};

// How far past the decoded track a loop end may sit and still count as
// ending with it: decoders round a track's length by a few milliseconds.
WebAudio.LOOP_END_SLACK = 0.05;

// The rate the loop's sample counts convert at. An Opus file's counts are
// read at the original rate OpusHead records, but some taggers count at
// Opus's own 48 kHz whatever the header says. Once the whole file is
// decoded, a loop that would end past the track at the recorded rate but
// fits at 48 kHz is read at 48 kHz; when both fit, the recorded rate holds.
WebAudio.prototype._loopSampleRate = function() {
    const rate = this._sampleRate;
    const whole = this._isLoaded && this._decodedSize === this._loadedSize;
    if (!this._opusInputRate || !whole || !(this._loopLength > 0)) return rate;
    const end = this._loopStart + this._loopLength;
    const limit = this._totalTime + WebAudio.LOOP_END_SLACK;
    return end / rate > limit && end / 48000 <= limit ? 48000 : rate;
};

WebAudio.prototype._onDecode = function(buffer) {
    if (!this._shouldUseDecoder()) {
        this._buffers = [];
        this._totalTime = 0;
    }
    this._buffers.push(buffer);
    this._totalTime += buffer.duration;
    this._updateLoopTimes();
    if (this._sourceNodes.length > 0) {
        this._refreshSourceNode();
    }
    this._onLoad();
};

WebAudio.prototype._updateLoopTimes = function() {
    const startTime = this._loopStartTime;
    const lengthTime = this._loopLengthTime;
    const loopRate = this._loopSampleRate();
    if (this._loopLength > 0 && loopRate > 0) {
        this._loopStartTime = this._loopStart / loopRate;
        this._loopLengthTime = this._loopLength / loopRate;
    } else {
        this._loopStartTime = 0;
        this._loopLengthTime = this._totalTime;
    }
    return this._loopStartTime !== startTime || this._loopLengthTime !== lengthTime;
};

WebAudio.prototype._refreshSourceNode = function() {
    if (this._shouldUseDecoder()) {
        const index = this._buffers.length - 1;
        this._createSourceNode(index);
        if (this._isPlaying) {
            this._startSourceNode(index);
        }
    } else {
        this._stopSourceNode();
        this._createAllSourceNodes();
        if (this._isPlaying) {
            this._startAllSourceNodes();
        }
    }
    if (this._isPlaying) {
        this._removeEndTimer();
        this._createEndTimer();
    }
};

WebAudio.prototype._startPlaying = function(offset) {
    if (this._loopLengthTime > 0) {
        while (offset >= this._loopStartTime + this._loopLengthTime) {
            offset -= this._loopLengthTime;
        }
    }
    this._startTime = WebAudio._currentTime() - offset / this._pitch;
    this._removeEndTimer();
    this._removeNodes();
    this._createPannerNode();
    this._createGainNode();
    this._createAllSourceNodes();
    this._startAllSourceNodes();
    this._createEndTimer();
};

WebAudio.prototype._startAllSourceNodes = function() {
    for (let i = 0; i < this._sourceNodes.length; i++) {
        this._startSourceNode(i);
    }
};

WebAudio.prototype._startSourceNode = function(index) {
    const sourceNode = this._sourceNodes[index];
    const seekPos = this.seek();
    const currentTime = WebAudio._currentTime();
    const loop = this._loop;
    const loopStart = this._loopStartTime;
    const loopLength = this._loopLengthTime;
    const loopEnd = loopStart + loopLength;
    const pitch = this._pitch;
    let chunkStart = 0;
    for (let i = 0; i < index; i++) {
        chunkStart += this._buffers[i].duration;
    }
    const chunkEnd = chunkStart + sourceNode.buffer.duration;
    let when = 0;
    let offset = 0;
    let duration = sourceNode.buffer.duration;
    if (seekPos >= chunkStart && seekPos < chunkEnd - 0.01) {
        when = currentTime;
        offset = seekPos - chunkStart;
    } else {
        when = currentTime + (chunkStart - seekPos) / pitch;
        offset = 0;
        if (loop) {
            if (when < currentTime - 0.01) {
                when += loopLength / pitch;
            }
            if (seekPos >= loopStart && chunkStart < loopStart) {
                when += (loopStart - chunkStart) / pitch;
                offset = loopStart - chunkStart;
            }
        }
    }
    if (loop && loopEnd < chunkEnd) {
        duration = loopEnd - chunkStart - offset;
    }
    if (this._shouldUseDecoder()) {
        if (when >= currentTime && offset < duration) {
            sourceNode.loop = false;
            sourceNode.start(when, offset, duration);
            if (loop && chunkEnd > loopStart) {
                sourceNode.onended = () => {
                    this._createSourceNode(index);
                    this._startSourceNode(index);
                };
            }
        }
    } else {
        if (when >= currentTime && offset < sourceNode.buffer.duration) {
            sourceNode.start(when, offset);
        }
    }
    chunkStart += sourceNode.buffer.duration;
};

WebAudio.prototype._stopSourceNode = function() {
    for (const sourceNode of this._sourceNodes) {
        try {
            sourceNode.onended = null;
            sourceNode.stop();
        } catch (e) {
            // Ignore InvalidStateError
        }
    }
};

WebAudio.prototype._createPannerNode = function() {
    this._pannerNode = WebAudio._context.createPanner();
    this._pannerNode.panningModel = "equalpower";
    this._pannerNode.connect(WebAudio._masterGainNode);
    this._updatePanner();
};

WebAudio.prototype._createGainNode = function() {
    const currentTime = WebAudio._currentTime();
    this._gainNode = WebAudio._context.createGain();
    this._gainNode.gain.setValueAtTime(this._volume, currentTime);
    this._gainNode.connect(this._pannerNode);
    // Fades own a stage of their own, upstream of the volume they are heard
    // through. Sharing one node made the two cancel each other: a duck or a
    // volume change during a fade was swallowed whole by the running ramp,
    // and a fade starting during a volume change inherited a stale target.
    // The fade stage carries a plain 0..1 envelope; what it is multiplied by
    // stays entirely in _gainNode, so neither has to know about the other.
    this._fadeGainNode = WebAudio._context.createGain();
    this._fadeGainNode.gain.setValueAtTime(1, currentTime);
    this._fadeGainNode.connect(this._gainNode);
};

WebAudio.prototype._createAllSourceNodes = function() {
    for (let i = 0; i < this._buffers.length; i++) {
        this._createSourceNode(i);
    }
};

WebAudio.prototype._createSourceNode = function(index) {
    const sourceNode = WebAudio._context.createBufferSource();
    const currentTime = WebAudio._currentTime();
    sourceNode.buffer = this._buffers[index];
    sourceNode.loop = this._loop && this._isLoaded;
    sourceNode.loopStart = this._loopStartTime;
    sourceNode.loopEnd = this._loopStartTime + this._loopLengthTime;
    sourceNode.playbackRate.setValueAtTime(this._pitch, currentTime);
    sourceNode.connect(this._fadeGainNode);
    this._sourceNodes[index] = sourceNode;
};

WebAudio.prototype._removeNodes = function() {
    if (this._sourceNodes && this._sourceNodes.length > 0) {
        this._stopSourceNode();
        this._sourceNodes = [];
        this._fadeGainNode = null;
        this._gainNode = null;
        this._pannerNode = null;
    }
};

WebAudio.prototype._createEndTimer = function() {
    if (this._sourceNodes.length > 0 && !this._loop) {
        const endTime = this._startTime + this._totalTime / this._pitch;
        const delay = endTime - WebAudio._currentTime();
        this._endTimer = setTimeout(this.stop.bind(this), delay * 1000);
    }
};

WebAudio.prototype._removeEndTimer = function() {
    if (this._endTimer) {
        clearTimeout(this._endTimer);
        this._endTimer = null;
    }
};

WebAudio.prototype._updatePanner = function() {
    if (this._pannerNode) {
        const x = this._pan;
        const z = 1 - Math.abs(x);
        this._pannerNode.setPosition(x, 0, z);
    }
};

WebAudio.prototype._onLoad = function() {
    while (this._loadListeners.length > 0) {
        const listner = this._loadListeners.shift();
        listner();
    }
};

WebAudio.prototype._readLoopComments = function(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    const magic = this._readFourCharacters(view, 0);
    if (magic === "RIFF") {
        this._readWavLoopComments(view);
    } else if (magic.slice(0, 3) === "ID3") {
        this._readMp3LoopComments(view);
    } else if (magic === "fLaC") {
        this._readFlacLoopComments(view);
    } else if (magic === "OggS") {
        if (this._isOggOpus(view)) {
            this._readOpusLoopComments(view);
        } else {
            this._readOggLoopComments(view);
        }
    }
};

// An Ogg Opus stream opens with an "OpusHead" packet where Vorbis has
// "\x01vorbis", and keeps its comments and sample rate where the Vorbis
// reader below does not look.
WebAudio.prototype._isOggOpus = function(view) {
    if (view.byteLength < 27) return false;
    const data = 27 + view.getUint8(26);
    return (
        this._readFourCharacters(view, data) === "Opus" &&
        this._readFourCharacters(view, data + 4) === "Head"
    );
};

// Opus keeps LOOPSTART/LOOPLENGTH in an "OpusTags" packet laid out like a
// FLAC comment block after its 8-byte magic. The sample counts convert at
// the input sample rate OpusHead records, the rate of the source the tags
// were measured against; Opus itself always decodes at 48 kHz, which an
// unspecified (0) rate falls back to. Some taggers count at 48 kHz whatever
// the header records, which _loopSampleRate catches once the track's length
// is known.
WebAudio.prototype._readOpusLoopComments = function(view) {
    const packets = this._readOggPackets(view, 2);
    const head = packets[0];
    if (head && head.byteLength >= 16) {
        const rate = head.getUint32(12, true);
        this._sampleRate = rate > 0 ? rate : 48000;
        this._opusInputRate = rate > 0 && rate !== 48000;
    }
    const tags = packets[1];
    if (
        tags &&
        this._readFourCharacters(tags, 0) === "Opus" &&
        this._readFourCharacters(tags, 4) === "Tags"
    ) {
        this._readFlacComments(tags, 8, tags.byteLength - 8);
    }
};

// The first `count` complete packets of an Ogg stream, each as a DataView.
// A packet may continue across pages (a comment packet carrying cover art
// usually does), so segments are joined until one shorter than 255 ends it.
// Streamed loads pass a growing prefix: a packet still cut off is left out.
WebAudio.prototype._readOggPackets = function(view, count) {
    const packets = [];
    let parts = [];
    let index = 0;
    while (packets.length < count && index + 27 <= view.byteLength) {
        if (this._readFourCharacters(view, index) !== "OggS") break;
        const numSegments = view.getUint8(index + 26);
        let data = index + 27 + numSegments;
        if (data > view.byteLength) break;
        for (let i = 0; i < numSegments && packets.length < count; i++) {
            const size = view.getUint8(index + 27 + i);
            if (data + size > view.byteLength) return packets;
            parts.push(new Uint8Array(view.buffer, view.byteOffset + data, size));
            data += size;
            if (size < 255) {
                const total = parts.reduce((sum, part) => sum + part.length, 0);
                const bytes = new Uint8Array(total);
                let offset = 0;
                for (const part of parts) {
                    bytes.set(part, offset);
                    offset += part.length;
                }
                packets.push(new DataView(bytes.buffer));
                parts = [];
            }
        }
        index = data;
    }
    return packets;
};

// FLAC carries the same vorbis comments as OGG, so LOOPSTART/LOOPLENGTH
// work identically; the sample rate lives in the STREAMINFO block.
WebAudio.prototype._readFlacLoopComments = function(view) {
    let index = 4;
    while (index + 4 <= view.byteLength) {
        const blockHeader = view.getUint8(index);
        const blockType = blockHeader & 0x7f;
        const blockSize =
            (view.getUint8(index + 1) << 16) |
            (view.getUint8(index + 2) << 8) |
            view.getUint8(index + 3);
        const dataIndex = index + 4;
        if (dataIndex + blockSize > view.byteLength) return;
        if (blockType === 0 && blockSize >= 18) {
            // STREAMINFO: the sample rate is 20 bits starting at byte 10.
            this._sampleRate =
                (view.getUint8(dataIndex + 10) << 12) |
                (view.getUint8(dataIndex + 11) << 4) |
                (view.getUint8(dataIndex + 12) >> 4);
        } else if (blockType === 4) {
            this._readFlacComments(view, dataIndex, blockSize);
        }
        if (blockHeader & 0x80) return; // last metadata block
        index = dataIndex + blockSize;
    }
};

// Comment blocks shared by FLAC, Ogg Vorbis and Ogg Opus. LOOPSTART/LOOPLENGTH is the
// RPG Maker pair; LOOP_START/LOOP_END, an end sample in place of a length,
// is what other tools and rips write, and counts only without LOOPLENGTH.
WebAudio.prototype._readFlacComments = function(view, index, size) {
    const end = index + size;
    if (index + 4 > end) return;
    let offset = index + 4 + view.getUint32(index, true); // vendor string
    if (offset + 4 > end) return;
    const count = view.getUint32(offset, true);
    offset += 4;
    let pairStart = -1;
    let pairEnd = -1;
    let hasLength = false;
    for (let i = 0; i < count; i++) {
        if (offset + 4 > end) return;
        const length = view.getUint32(offset, true);
        offset += 4;
        if (offset + length > end) return;
        let text = "";
        for (let j = 0; j < length && j < 24; j++) {
            text += String.fromCharCode(view.getUint8(offset + j));
        }
        if (text.match(/^LOOPSTART=([0-9]+)/i)) {
            this._loopStart = parseInt(RegExp.$1);
        } else if (text.match(/^LOOPLENGTH=([0-9]+)/i)) {
            this._loopLength = parseInt(RegExp.$1);
            hasLength = true;
        } else if (text.match(/^LOOP_START=([0-9]+)/i)) {
            pairStart = parseInt(RegExp.$1);
        } else if (text.match(/^LOOP_END=([0-9]+)/i)) {
            pairEnd = parseInt(RegExp.$1);
        }
        offset += length;
    }
    if (!hasLength && pairStart >= 0 && pairEnd > pairStart) {
        this._loopStart = pairStart;
        this._loopLength = pairEnd - pairStart;
    }
};

// Vorbis keeps its sample rate in the identification header ("\x01vorbis")
// and its loop in the comment header ("\x03vorbis"), the first two packets,
// the comments laid out like a FLAC comment block after the 7-byte magic.
// Both are read whole through _readOggPackets, as Opus is: a comment header
// continued across pages (behind cover art) is still found, names match in
// any case, LOOP_START/LOOP_END counts as it does on Opus and FLAC, and a
// streamed prefix cut inside a header waits for the next pass instead of
// reading past its end. A comment header the block reader finds no loop in
// still gets the older scan, which also takes LOOPSTART and LOOPLENGTH
// written as a name with the number 16 bytes after it.
WebAudio.prototype._readOggLoopComments = function(view) {
    const isVorbis = (packet, type) =>
        packet.byteLength >= 7 &&
        packet.getUint8(0) === type &&
        this._readFourCharacters(packet, 1) === "vorb" &&
        this._readFourCharacters(packet, 3) === "rbis";
    const packets = this._readOggPackets(view, 2);
    const ident = packets[0];
    if (ident && ident.byteLength >= 16 && isVorbis(ident, 1)) {
        this._sampleRate = ident.getUint32(12, true);
    }
    const comments = packets[1];
    if (comments && isVorbis(comments, 3)) {
        this._readFlacComments(comments, 7, comments.byteLength - 7);
        if (!(this._loopLength > 0)) {
            this._readMetaData(comments, 0, comments.byteLength);
        }
    }
};

WebAudio.prototype._readMetaData = function(view, index, size) {
    const end = Math.min(index + size, view.byteLength);
    const readText = at => {
        let text = "";
        while (at < end && view.getUint8(at) > 0) {
            text += String.fromCharCode(view.getUint8(at++));
        }
        return { text, at };
    };
    for (let i = index; i < end - 10; i++) {
        if (this._readFourCharacters(view, i) === "LOOP") {
            const read = readText(i);
            const text = read.text;
            i = read.at;
            if (text.match(/LOOPSTART=([0-9]+)/)) {
                this._loopStart = parseInt(RegExp.$1);
            }
            if (text.match(/LOOPLENGTH=([0-9]+)/)) {
                this._loopLength = parseInt(RegExp.$1);
            }
            if (text === "LOOPSTART" || text === "LOOPLENGTH") {
                const value = readText(i + 16);
                const text2 = value.text;
                i = value.at;
                if (text === "LOOPSTART") {
                    this._loopStart = parseInt(text2);
                } else {
                    this._loopLength = parseInt(text2);
                }
            }
        }
    }
};

// Loop points for a WAV file come from the sampler ("smpl") chunk, the
// format samplers and DAWs write them to. The sample rate comes from the
// format chunk so loop samples convert to time exactly as for OGG.
// Streamed loads pass a growing prefix, so every read is bounds-checked
// and a truncated chunk simply leaves the defaults until the next pass.
WebAudio.prototype._readWavLoopComments = function(view) {
    if (view.byteLength < 12) return;
    if (this._readFourCharacters(view, 8) !== "WAVE") return;
    let index = 12;
    while (index + 8 <= view.byteLength) {
        const chunkId = this._readFourCharacters(view, index);
        const chunkSize = view.getUint32(index + 4, true);
        const dataIndex = index + 8;
        if (chunkId === "fmt " && dataIndex + 8 <= view.byteLength) {
            this._sampleRate = view.getUint32(dataIndex + 4, true);
        } else if (chunkId === "smpl" && dataIndex + 52 <= view.byteLength) {
            const numLoops = view.getUint32(dataIndex + 28, true);
            if (numLoops > 0) {
                const start = view.getUint32(dataIndex + 44, true);
                const end = view.getUint32(dataIndex + 48, true);
                if (end > start) {
                    this._loopStart = start;
                    this._loopLength = end - start;
                }
            }
        }
        // Chunks are word-aligned; odd sizes carry a pad byte.
        index = dataIndex + chunkSize + (chunkSize % 2);
    }
};

// Loop points for an MP3 come from ID3v2 TXXX frames named LOOPSTART and
// LOOPLENGTH (the convention loop-tagging tools share with the OGG
// comments). The sample rate comes from the first MPEG frame header after
// the tag.
WebAudio.prototype._readMp3LoopComments = function(view) {
    if (view.byteLength < 10) return;
    const major = view.getUint8(3);
    const tagFlags = view.getUint8(5);
    if (tagFlags & 0x80) return; // unsynchronised tags are not worth parsing
    const syncsafe = at =>
        ((view.getUint8(at) & 0x7f) << 21) |
        ((view.getUint8(at + 1) & 0x7f) << 14) |
        ((view.getUint8(at + 2) & 0x7f) << 7) |
        (view.getUint8(at + 3) & 0x7f);
    let tagEnd = 10 + syncsafe(6);
    if (tagFlags & 0x10) tagEnd += 10; // footer
    let index = 10;
    if (tagFlags & 0x40 && index + 4 <= view.byteLength) {
        index += major >= 4 ? syncsafe(index) : view.getUint32(index); // ext. header
    }
    const limit = Math.min(tagEnd, view.byteLength);
    while (index + 10 <= limit) {
        const frameId = this._readFourCharacters(view, index);
        if (!/^[A-Z0-9]{4}$/.test(frameId)) break; // padding reached
        const frameSize = major >= 4 ? syncsafe(index + 4) : view.getUint32(index + 4);
        const frameEnd = index + 10 + frameSize;
        if (frameSize <= 0 || frameEnd > limit) break;
        if (frameId === "TXXX") {
            const text = this._readMp3UserText(view, index + 10, frameSize);
            if (text) {
                if (text.name === "LOOPSTART") {
                    this._loopStart = parseInt(text.value) || 0;
                } else if (text.name === "LOOPLENGTH") {
                    this._loopLength = parseInt(text.value) || 0;
                }
            }
        }
        index = frameEnd;
    }
    this._readMp3SampleRate(view, tagEnd);
};

WebAudio.prototype._readMp3UserText = function(view, index, size) {
    const encoding = view.getUint8(index);
    const wide = encoding === 1 || encoding === 2;
    const bytes = [];
    for (let i = index + 1; i < index + size; i++) {
        bytes.push(view.getUint8(i));
    }
    // Split description and value on the encoding's null terminator; the
    // loop tags are plain ASCII in every encoding, so non-ASCII bytes are
    // simply dropped rather than decoded.
    const step = wide ? 2 : 1;
    let split = -1;
    for (let i = 0; i + step <= bytes.length; i += step) {
        if (bytes[i] === 0 && (!wide || bytes[i + 1] === 0)) {
            split = i;
            break;
        }
    }
    if (split < 0) return null;
    const asAscii = list => list
        .filter(byte => byte >= 0x20 && byte < 0x7f)
        .map(byte => String.fromCharCode(byte))
        .join("");
    return {
        name: asAscii(bytes.slice(0, split)).toUpperCase(),
        value: asAscii(bytes.slice(split + step))
    };
};

WebAudio.prototype._readMp3SampleRate = function(view, start) {
    const rates = {
        3: [44100, 48000, 32000], // MPEG 1
        2: [22050, 24000, 16000], // MPEG 2
        0: [11025, 12000, 8000] // MPEG 2.5
    };
    const end = Math.min(view.byteLength - 4, start + 4096);
    for (let i = Math.max(start, 0); i < end; i++) {
        if (view.getUint8(i) !== 0xff || (view.getUint8(i + 1) & 0xe0) !== 0xe0) {
            continue;
        }
        const version = (view.getUint8(i + 1) >> 3) & 0x03;
        const rateIndex = (view.getUint8(i + 2) >> 2) & 0x03;
        const table = rates[version];
        if (table && rateIndex < 3) {
            this._sampleRate = table[rateIndex];
            return;
        }
    }
};

WebAudio.prototype._readFourCharacters = function(view, index) {
    let string = "";
    if (index <= view.byteLength - 4) {
        for (let i = 0; i < 4; i++) {
            string += String.fromCharCode(view.getUint8(index + i));
        }
    }
    return string;
};

//-----------------------------------------------------------------------------
/**
 * The static class that handles video playback.
 *
 * @namespace
 */
function Video() {
    throw new Error("This is a static class");
}

/**
 * Initializes the video system.
 *
 * @param {number} width - The width of the video.
 * @param {number} height - The height of the video.
 */
Video.initialize = function(width, height) {
    this._element = null;
    this._loading = false;
    this._volume = 1;
    this._createElement();
    this._setupEventHandlers();
    this.resize(width, height);
};

/**
 * Changes the display size of the video.
 *
 * @param {number} width - The width of the video.
 * @param {number} height - The height of the video.
 */
Video.resize = function(width, height) {
    if (this._element) {
        this._element.style.width = width + "px";
        this._element.style.height = height + "px";
    }
};

/**
 * Starts playback of a video.
 *
 * @param {string} src - The url of the video.
 */
Video.play = function(src) {
    Utils.noteAssetUse(src);
    this._element.src = src;
    this._element.onloadeddata = this._onLoad.bind(this);
    this._element.onerror = this._onError.bind(this);
    this._element.onended = this._onEnd.bind(this);
    this._element.load();
    this._loading = true;
};

/**
 * Checks whether the video is playing.
 *
 * @returns {boolean} True if the video is playing.
 */
Video.isPlaying = function() {
    return this._loading || this._isVisible();
};

/**
 * Sets the volume for videos.
 *
 * @param {number} volume - The volume for videos (0 to 1).
 */
Video.setVolume = function(volume) {
    this._volume = volume;
    if (this._element) {
        this._element.volume = this._volume;
    }
};

Video._createElement = function() {
    this._element = document.createElement("video");
    this._element.id = "gameVideo";
    this._element.style.position = "absolute";
    this._element.style.margin = "auto";
    this._element.style.top = 0;
    this._element.style.left = 0;
    this._element.style.right = 0;
    this._element.style.bottom = 0;
    this._element.style.opacity = 0;
    this._element.style.zIndex = 2;
    this._element.setAttribute("playsinline", "");
    this._element.oncontextmenu = () => false;
    document.body.appendChild(this._element);
};

Video._onLoad = function() {
    this._element.volume = this._volume;
    this._element.play();
    this._updateVisibility(true);
    this._loading = false;
};

Video._onError = function() {
    this._updateVisibility(false);
    const retry = () => {
        this._element.load();
    };
    throw ["LoadError", this._element.src, retry];
};

Video._onEnd = function() {
    this._updateVisibility(false);
};

Video._updateVisibility = function(videoVisible) {
    if (videoVisible) {
        Graphics.hideScreen();
    } else {
        Graphics.showScreen();
    }
    this._element.style.opacity = videoVisible ? 1 : 0;
};

Video._isVisible = function() {
    return this._element.style.opacity > 0;
};

Video._setupEventHandlers = function() {
    const onUserGesture = this._onUserGesture.bind(this);
    document.addEventListener("keydown", onUserGesture);
    document.addEventListener("mousedown", onUserGesture);
    document.addEventListener("touchend", onUserGesture);
};

Video._onUserGesture = function() {
    if (!this._element.src && this._element.paused) {
        this._element.play().catch(() => 0);
    }
};

//-----------------------------------------------------------------------------
/**
 * The static class that handles input data from the keyboard and gamepads.
 *
 * @namespace
 */
function Input() {
    throw new Error("This is a static class");
}

/**
 * Initializes the input system.
 */
Input.initialize = function() {
    this.clear();
    this._setupEventHandlers();
};

/**
 * The wait time of the key repeat in frames.
 *
 * @type number
 */
Input.keyRepeatWait = 24;

/**
 * The interval of the key repeat in frames.
 *
 * @type number
 */
Input.keyRepeatInterval = 6;

/**
 * A hash table to convert from a virtual key code to a mapped key name.
 *
 * @type Object
 */
Input.keyMapper = {
    9: "tab", // tab
    13: "ok", // enter
    16: "shift", // shift
    17: "control", // control
    18: "control", // alt
    27: "escape", // escape
    32: "ok", // space
    33: "pageup", // pageup
    34: "pagedown", // pagedown
    37: "left", // left arrow
    38: "up", // up arrow
    39: "right", // right arrow
    40: "down", // down arrow
    45: "escape", // insert
    81: "pageup", // Q
    87: "pagedown", // W
    88: "escape", // X
    90: "ok", // Z
    96: "escape", // numpad 0
    98: "down", // numpad 2
    100: "left", // numpad 4
    102: "right", // numpad 6
    104: "up", // numpad 8
    120: "debug" // F9
};

/**
 * A hash table to convert from a gamepad button to a mapped key name.
 *
 * @type Object
 */
Input.gamepadMapper = {
    0: "ok", // A
    1: "cancel", // B
    2: "shift", // X
    3: "menu", // Y
    4: "pageup", // LB
    5: "pagedown", // RB
    12: "up", // D-pad up
    13: "down", // D-pad down
    14: "left", // D-pad left
    15: "right" // D-pad right
};

/**
 * Clears all the input data.
 */
Input.clear = function() {
    this._currentState = {};
    this._keyboardState = {};
    this._physicalKeyState = {};
    this._previousState = {};
    this._releasedState = {};
    this._gamepadStates = [];
    this._gamepadLogicalState = {};
    this._touchState = {};
    this._latestButton = null;
    this._pressedTime = 0;
    this._dir4 = 0;
    this._dir8 = 0;
    this._preferredAxis = "";
    this._date = 0;
    this._virtualButton = null;
};

/**
 * Updates the input data.
 */
Input.update = function() {
    this._pollGamepads();
    this._releasedState = {};
    if (this._currentState[this._latestButton]) {
        this._pressedTime++;
    } else {
        this._latestButton = null;
    }
    for (const name in this._currentState) {
        if (!this._currentState[name] && this._previousState[name]) {
            this._releasedState[name] = true;
        }
        if (this._currentState[name] && !this._previousState[name]) {
            this._latestButton = name;
            this._pressedTime = 0;
            this._date = Date.now();
        }
        this._previousState[name] = this._currentState[name];
    }
    if (this._virtualButton) {
        this._latestButton = this._virtualButton;
        this._pressedTime = 0;
        this._virtualButton = null;
    }
    this._updateDirection();
};

/**
 * Checks whether a key is currently pressed down.
 *
 * @param {string} keyName - The mapped name of the key.
 * @returns {boolean} True if the key is pressed.
 */
Input.isPressed = function(keyName) {
    if (this._isEscapeCompatible(keyName) && this.isPressed("escape")) {
        return true;
    } else {
        return !!this._currentState[keyName];
    }
};

/**
 * Checks whether a key is just pressed.
 *
 * @param {string} keyName - The mapped name of the key.
 * @returns {boolean} True if the key is triggered.
 */
Input.isTriggered = function(keyName) {
    if (this._isEscapeCompatible(keyName) && this.isTriggered("escape")) {
        return true;
    } else {
        return this._latestButton === keyName && this._pressedTime === 0;
    }
};

/**
 * Checks whether a key was released during the latest update.
 *
 * @param {string} keyName - The mapped name of the key.
 * @returns {boolean} True if the key was released.
 */
Input.isReleased = function(keyName) {
    if (this._isEscapeCompatible(keyName) && this.isReleased("escape")) {
        return true;
    } else {
        return !!this._releasedState[keyName];
    }
};

/**
 * Checks whether a key is just pressed or a key repeat occurred.
 *
 * @param {string} keyName - The mapped name of the key.
 * @returns {boolean} True if the key is repeated.
 */
Input.isRepeated = function(keyName) {
    if (this._isEscapeCompatible(keyName) && this.isRepeated("escape")) {
        return true;
    } else {
        return (
            this._latestButton === keyName &&
            (this._pressedTime === 0 ||
                (this._pressedTime >= this.keyRepeatWait &&
                    this._pressedTime % this.keyRepeatInterval === 0))
        );
    }
};

/**
 * Checks whether a key is kept depressed.
 *
 * @param {string} keyName - The mapped name of the key.
 * @returns {boolean} True if the key is long-pressed.
 */
Input.isLongPressed = function(keyName) {
    if (this._isEscapeCompatible(keyName) && this.isLongPressed("escape")) {
        return true;
    } else {
        return (
            this._latestButton === keyName &&
            this._pressedTime >= this.keyRepeatWait
        );
    }
};

/**
 * The four direction value as a number of the numpad, or 0 for neutral.
 *
 * @readonly
 * @type number
 * @name Input.dir4
 */
Object.defineProperty(Input, "dir4", {
    get: function() {
        return this._dir4;
    },
    configurable: true
});

/**
 * The eight direction value as a number of the numpad, or 0 for neutral.
 *
 * @readonly
 * @type number
 * @name Input.dir8
 */
Object.defineProperty(Input, "dir8", {
    get: function() {
        return this._dir8;
    },
    configurable: true
});

/**
 * The time of the last input in milliseconds.
 *
 * @readonly
 * @type number
 * @name Input.date
 */
Object.defineProperty(Input, "date", {
    get: function() {
        return this._date;
    },
    configurable: true
});

Input.virtualClick = function(buttonName) {
    this._virtualButton = buttonName;
};

Input._setupEventHandlers = function() {
    document.addEventListener("keydown", this._onKeyDown.bind(this));
    document.addEventListener("keyup", this._onKeyUp.bind(this));
    window.addEventListener("blur", this._onLostFocus.bind(this));
};

Input._onKeyDown = function(event) {
    if (this._shouldPreventDefault(event.keyCode)) {
        event.preventDefault();
    }
    if (event.keyCode === 144) {
        // Numlock
        this.clear();
    }
    const buttonName = this.keyMapper[event.keyCode];
    if (buttonName) {
        this._physicalKeyState[event.keyCode] = true;
        this._keyboardState[buttonName] = true;
        this._currentState[buttonName] = true;
    }
};

Input._shouldPreventDefault = function(keyCode) {
    switch (keyCode) {
        case 8: // backspace
        case 9: // tab
        case 33: // pageup
        case 34: // pagedown
        case 37: // left arrow
        case 38: // up arrow
        case 39: // right arrow
        case 40: // down arrow
            return true;
    }
    return false;
};

Input._onKeyUp = function(event) {
    const buttonName = this.keyMapper[event.keyCode];
    if (buttonName) {
        this._physicalKeyState[event.keyCode] = false;
        const keyboardPressed = Object.keys(this.keyMapper).some(keyCode =>
            this.keyMapper[keyCode] === buttonName && this._physicalKeyState[keyCode]);
        this._keyboardState[buttonName] = keyboardPressed;
        this._currentState[buttonName] = keyboardPressed || !!this._gamepadLogicalState[buttonName] || !!this._touchState[buttonName];
    }
};

/** An on-screen button (ReactorTouchControls): held beside the keyboard and the pads, so letting go of one keeps another's hold. */
Input._setTouchState = function(buttonName, pressed) {
    this._touchState[buttonName] = pressed;
    this._currentState[buttonName] = pressed || !!this._keyboardState[buttonName] || !!this._gamepadLogicalState[buttonName];
};

Input._onLostFocus = function() {
    this.clear();
};

/**
 * With no pad seen yet, the pads are asked for once every GAMEPAD_IDLE_POLL updates, not every update: Chromium's
 * `navigator.getGamepads` cost 0.13 ms an update on the Iris Xe laptop (2026-11-08) with nothing plugged in. A pad
 * shows itself to a page by its first press ("gamepadconnected"), and from then on, or once a poll finds one, it
 * is read every update as before. 1 asks every update.
 */
Input.GAMEPAD_IDLE_POLL = 15;
Input._pollGamepads = function() {
    if (!this._gamepadListening && typeof window !== "undefined" && window.addEventListener) {
        this._gamepadListening = true;
        window.addEventListener("gamepadconnected", () => { this._gamepadSeen = true; });
    }
    if (!this._gamepadSeen && this.GAMEPAD_IDLE_POLL > 1) {
        let held = false;
        for (let s = 0; s < this._gamepadStates.length; s++) if (this._gamepadStates[s] && this._gamepadStates[s].length) { held = true; break; }
        this._gamepadIdle = ((this._gamepadIdle || 0) + 1) % this.GAMEPAD_IDLE_POLL;
        if (!held && this._gamepadIdle !== 1) return;
    }
    // Every frame: the connected list is reused and the pads are walked by index, so polling allocates nothing.
    const connected = this._connectedScratch || (this._connectedScratch = []);
    connected.length = 0;
    // The sticks' and triggers' own values, the strongest of the pads read this update (Input.padAnalog).
    const analog = this.padAnalog;
    analog.lx = analog.ly = analog.rx = analog.ry = analog.lt = analog.rt = 0;
    if (navigator.getGamepads) {
        const gamepads = navigator.getGamepads();
        if (gamepads) {
            for (let i = 0; i < gamepads.length; i++) {
                const gamepad = gamepads[i];
                if (gamepad && gamepad.connected) {
                    this._gamepadSeen = true;
                    connected[gamepad.index] = true;
                    this._updateGamepadState(gamepad);
                }
            }
        }
    }
    for (let index = 0; index < this._gamepadStates.length; index++) {
        const state = this._gamepadStates[index];
        if (!state || connected[index]) continue;
        this._gamepadStates[index] = [];
    }
    // Each mapped name once, in the mapper's order.
    const mapper = this.gamepadMapper;
    const seen = this._mappedScratch || (this._mappedScratch = new Set());
    seen.clear();
    for (const key in mapper) {
        if (!Object.prototype.hasOwnProperty.call(mapper, key)) continue;
        const buttonName = mapper[key];
        if (seen.has(buttonName)) continue;
        seen.add(buttonName);
        let pressed = false;
        const states = this._gamepadStates;
        for (let s = 0; s < states.length; s++) {
            const state = states[s];
            if (!state) continue;
            for (let button = 0; button < state.length; button++) {
                if (this.gamepadMapper[button] === buttonName && state[button]) pressed = true;
            }
        }
        if (pressed !== !!this._gamepadLogicalState[buttonName]) {
            this._gamepadLogicalState[buttonName] = pressed;
            this._currentState[buttonName] = pressed || !!this._keyboardState[buttonName] || !!this._touchState[buttonName];
        }
    }
};

Input._updateGamepadState = function(gamepad) {
    const newState = [];
    const buttons = gamepad.buttons;
    const axes = gamepad.axes;
    // A stick direction comes on past half way and goes off only back under 0.3. A flick springs back and
    // wobbles about one line, which counted as two or three presses: a menu cursor jumped two or three rows.
    const on = 0.5, off = 0.3, sticks = this._stickHeld || (this._stickHeld = []);
    const stick = sticks[gamepad.index] || (sticks[gamepad.index] = [false, false, false, false]);
    const held = (k, value) => (stick[k] = value > (stick[k] ? off : on));
    newState[12] = false;
    newState[13] = false;
    newState[14] = false;
    newState[15] = false;
    for (let i = 0; i < buttons.length; i++) {
        newState[i] = buttons[i].pressed;
    }
    // The stick's own directions (up, down, left, right), remembered apart from the d-pad's buttons 12-15.
    const up = held(0, -axes[1]), down = held(1, axes[1]) && !up, left = held(2, -axes[0]), right = held(3, axes[0]) && !left;
    if (up) newState[12] = true;
    if (down) newState[13] = true;
    if (left) newState[14] = true;
    if (right) newState[15] = true;
    this._gamepadStates[gamepad.index] = newState;
    // The analog values, past a dead zone and rescaled from it: a free-flying vehicle steers by how far a stick is
    // pushed and opens its throttle by how far a trigger is pulled (standard mapping: sticks 0-3, triggers 6 and 7).
    const analog = this.padAnalog, dead = this.PAD_DEAD_ZONE, value = v => {
        const n = Number(v) || 0, a = n < 0 ? -n : n;
        return a <= dead ? 0 : (n < 0 ? -1 : 1) * Math.min(1, (a - dead) / (1 - dead));
    }, keep = (key, v) => { if ((v < 0 ? -v : v) > (analog[key] < 0 ? -analog[key] : analog[key])) analog[key] = v; };
    keep("lx", value(axes[0])); keep("ly", value(axes[1])); keep("rx", value(axes[2])); keep("ry", value(axes[3]));
    keep("lt", value(buttons[6] ? buttons[6].value : 0)); keep("rt", value(buttons[7] ? buttons[7].value : 0));
};

/** The pads' sticks (-1 to 1, down and right positive) and triggers (0 to 1), as of the last poll. */
Input.padAnalog = { lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 };
/** How far a stick or trigger moves before it counts. */
Input.PAD_DEAD_ZONE = 0.15;

Input._updateDirection = function() {
    let x = this._signX();
    let y = this._signY();
    this._dir8 = this._makeNumpadDirection(x, y);
    if (x !== 0 && y !== 0) {
        if (this._preferredAxis === "x") {
            y = 0;
        } else {
            x = 0;
        }
    } else if (x !== 0) {
        this._preferredAxis = "y";
    } else if (y !== 0) {
        this._preferredAxis = "x";
    }
    this._dir4 = this._makeNumpadDirection(x, y);
};

Input._signX = function() {
    const left = this.isPressed("left") ? 1 : 0;
    const right = this.isPressed("right") ? 1 : 0;
    return right - left;
};

Input._signY = function() {
    const up = this.isPressed("up") ? 1 : 0;
    const down = this.isPressed("down") ? 1 : 0;
    return down - up;
};

Input._makeNumpadDirection = function(x, y) {
    if (x === 0 && y === 0) {
        return 0;
    } else {
        return 5 - y * 3 + x;
    }
};

Input._isEscapeCompatible = function(keyName) {
    return keyName === "cancel" || keyName === "menu";
};

//-----------------------------------------------------------------------------
/**
 * The static class that handles input data from the mouse and touchscreen.
 *
 * @namespace
 */
function TouchInput() {
    throw new Error("This is a static class");
}

/**
 * Initializes the touch system.
 */
TouchInput.initialize = function() {
    this.clear();
    this._setupEventHandlers();
};

/**
 * The wait time of the pseudo key repeat in frames.
 *
 * @type number
 */
TouchInput.keyRepeatWait = 24;

/**
 * The interval of the pseudo key repeat in frames.
 *
 * @type number
 */
TouchInput.keyRepeatInterval = 6;

/**
 * The threshold number of pixels to treat as moved.
 *
 * @type number
 */
TouchInput.moveThreshold = 10;

/**
 * Clears all the touch data.
 */
TouchInput.clear = function() {
    this._mousePressed = false;
    this._mouseButtonStates = [false, false, false];
    this._mouseButtonTimes = [0, 0, 0];
    this._screenPressed = false;
    this._pressedTime = 0;
    this._clicked = false;
    this._newState = this._createNewState();
    this._currentState = this._createNewState();
    this._x = 0;
    this._y = 0;
    this._triggerX = 0;
    this._triggerY = 0;
    this._moved = false;
    this._date = 0;
};

/**
 * Updates the touch data.
 */
TouchInput.update = function() {
    this._currentState = this._newState;
    this._newState = this._createNewState();
    this._clicked = this._currentState.released && !this._moved;
    if (this.isPressed()) {
        this._pressedTime++;
    }
    for (let button = 0; button < this._mouseButtonStates.length; button++) {
        if (this._mouseButtonStates[button]) {
            this._mouseButtonTimes[button]++;
        }
    }
};

/**
 * Checks whether the mouse button or touchscreen has been pressed and
 * released at the same position.
 *
 * @returns {boolean} True if the mouse button or touchscreen is clicked.
 */
TouchInput.isClicked = function() {
    return this._clicked;
};

/**
 * Checks whether the mouse button or touchscreen is currently pressed down.
 *
 * @returns {boolean} True if the mouse button or touchscreen is pressed.
 */
TouchInput.isPressed = function() {
    return this._mousePressed || this._screenPressed;
};

/**
 * Checks whether the left mouse button or touchscreen is just pressed.
 *
 * @returns {boolean} True if the mouse button or touchscreen is triggered.
 */
TouchInput.isTriggered = function() {
    return this._currentState.triggered;
};

/**
 * Checks whether the left mouse button or touchscreen is just pressed
 * or a pseudo key repeat occurred.
 *
 * @returns {boolean} True if the mouse button or touchscreen is repeated.
 */
TouchInput.isRepeated = function() {
    return (
        this.isPressed() &&
        (this._currentState.triggered ||
            (this._pressedTime >= this.keyRepeatWait &&
                this._pressedTime % this.keyRepeatInterval === 0))
    );
};

/**
 * Checks whether the left mouse button or touchscreen is kept depressed.
 *
 * @returns {boolean} True if the left mouse button or touchscreen is long-pressed.
 */
TouchInput.isLongPressed = function() {
    return this.isPressed() && this._pressedTime >= this.keyRepeatWait;
};

/**
 * Checks the independent state of a mouse button.
 *
 * @param {number} button - 0=left, 1=middle, 2=right.
 * @returns {boolean} True if the button is pressed.
 */
TouchInput.isMouseButtonPressed = function(button) {
    return !!this._mouseButtonStates[button];
};

TouchInput.isMouseButtonTriggered = function(button) {
    return !!this._currentState.mouseTriggered[button];
};

TouchInput.isMouseButtonReleased = function(button) {
    return !!this._currentState.mouseReleased[button];
};

TouchInput.isMouseButtonLongPressed = function(button) {
    return this.isMouseButtonPressed(button) &&
        this._mouseButtonTimes[button] >= this.keyRepeatWait;
};

// Short aliases keep script calls readable while retaining explicit API names.
TouchInput.isMousePressed = TouchInput.isMouseButtonPressed;
TouchInput.isMouseTriggered = TouchInput.isMouseButtonTriggered;
TouchInput.isMouseReleased = TouchInput.isMouseButtonReleased;
TouchInput.isMouseLongPressed = TouchInput.isMouseButtonLongPressed;

/**
 * Checks whether the right mouse button is just pressed.
 *
 * @returns {boolean} True if the right mouse button is just pressed.
 */
TouchInput.isCancelled = function() {
    return this._currentState.cancelled;
};

/**
 * Checks whether the mouse or a finger on the touchscreen is moved.
 *
 * @returns {boolean} True if the mouse or a finger on the touchscreen is moved.
 */
TouchInput.isMoved = function() {
    return this._currentState.moved;
};

/**
 * Checks whether the mouse is moved without pressing a button.
 *
 * @returns {boolean} True if the mouse is hovered.
 */
TouchInput.isHovered = function() {
    return this._currentState.hovered;
};

/**
 * Checks whether the left mouse button or touchscreen is released.
 *
 * @returns {boolean} True if the mouse button or touchscreen is released.
 */
TouchInput.isReleased = function() {
    return this._currentState.released;
};

/**
 * The horizontal scroll amount.
 *
 * @readonly
 * @type number
 * @name TouchInput.wheelX
 */
Object.defineProperty(TouchInput, "wheelX", {
    get: function() {
        return this._currentState.wheelX;
    },
    configurable: true
});

/**
 * The vertical scroll amount.
 *
 * @readonly
 * @type number
 * @name TouchInput.wheelY
 */
Object.defineProperty(TouchInput, "wheelY", {
    get: function() {
        return this._currentState.wheelY;
    },
    configurable: true
});

/**
 * The x coordinate on the canvas area of the latest touch event.
 *
 * @readonly
 * @type number
 * @name TouchInput.x
 */
Object.defineProperty(TouchInput, "x", {
    get: function() {
        return this._x;
    },
    configurable: true
});

/**
 * The y coordinate on the canvas area of the latest touch event.
 *
 * @readonly
 * @type number
 * @name TouchInput.y
 */
Object.defineProperty(TouchInput, "y", {
    get: function() {
        return this._y;
    },
    configurable: true
});

/**
 * The time of the last input in milliseconds.
 *
 * @readonly
 * @type number
 * @name TouchInput.date
 */
Object.defineProperty(TouchInput, "date", {
    get: function() {
        return this._date;
    },
    configurable: true
});

TouchInput._createNewState = function() {
    return {
        triggered: false,
        cancelled: false,
        moved: false,
        hovered: false,
        released: false,
        mouseTriggered: [false, false, false],
        mouseReleased: [false, false, false],
        wheelX: 0,
        wheelY: 0
    };
};

/** The on-screen controls while they are up (ReactorTouchControls): a touch on them is theirs, not a tap on the game. */
TouchInput._controls = null;

TouchInput._isOnControls = function(target) {
    return !!this._controls && this._controls.contains(target);
};

TouchInput._setupEventHandlers = function() {
    const pf = { passive: false };
    document.addEventListener("mousedown", this._onMouseDown.bind(this));
    document.addEventListener("mousemove", this._onMouseMove.bind(this));
    document.addEventListener("mouseup", this._onMouseUp.bind(this));
    document.addEventListener("wheel", this._onWheel.bind(this), pf);
    // Passed over here and left to bubble: a touchend on the on-screen controls unlocks audio and video as any does.
    const onGame = handler => event => {
        if (!this._isOnControls(event.target)) handler.call(this, event);
    };
    document.addEventListener("touchstart", onGame(this._onTouchStart), pf);
    document.addEventListener("touchmove", onGame(this._onTouchMove), pf);
    document.addEventListener("touchend", onGame(this._onTouchEnd));
    document.addEventListener("touchcancel", onGame(this._onTouchCancel));
    window.addEventListener("blur", this._onLostFocus.bind(this));
};

TouchInput._onMouseDown = function(event) {
    if (event.button === 0) {
        this._onLeftButtonDown(event);
    } else if (event.button === 1) {
        this._onMiddleButtonDown(event);
    } else if (event.button === 2) {
        this._onRightButtonDown(event);
    }
};

TouchInput._onLeftButtonDown = function(event) {
    const x = Graphics.pageToCanvasX(event.pageX);
    const y = Graphics.pageToCanvasY(event.pageY);
    if (Graphics.isInsideCanvas(x, y)) {
        this._onMouseButtonTrigger(0);
        this._mousePressed = true;
        this._pressedTime = 0;
        this._onTrigger(x, y);
    }
};

TouchInput._onMiddleButtonDown = function(event) {
    const x = Graphics.pageToCanvasX(event.pageX);
    const y = Graphics.pageToCanvasY(event.pageY);
    if (Graphics.isInsideCanvas(x, y)) {
        this._onMouseButtonTrigger(1);
    }
};

TouchInput._onRightButtonDown = function(event) {
    const x = Graphics.pageToCanvasX(event.pageX);
    const y = Graphics.pageToCanvasY(event.pageY);
    if (Graphics.isInsideCanvas(x, y)) {
        this._onMouseButtonTrigger(2);
        this._onCancel(x, y);
    }
};

TouchInput._onMouseMove = function(event) {
    const x = Graphics.pageToCanvasX(event.pageX);
    const y = Graphics.pageToCanvasY(event.pageY);
    if (this._mousePressed) {
        this._onMove(x, y);
    } else if (Graphics.isInsideCanvas(x, y)) {
        this._onHover(x, y);
    }
};

TouchInput._onMouseUp = function(event) {
    if (event.button === 0) {
        const x = Graphics.pageToCanvasX(event.pageX);
        const y = Graphics.pageToCanvasY(event.pageY);
        this._mousePressed = false;
        this._onMouseButtonRelease(0);
        this._onRelease(x, y);
    } else if (event.button === 1 || event.button === 2) {
        this._onMouseButtonRelease(event.button);
    }
};

TouchInput._onMouseButtonTrigger = function(button) {
    if (!this._mouseButtonStates[button]) {
        this._mouseButtonStates[button] = true;
        this._mouseButtonTimes[button] = 0;
        this._newState.mouseTriggered[button] = true;
    }
};

TouchInput._onMouseButtonRelease = function(button) {
    if (this._mouseButtonStates[button]) {
        this._mouseButtonStates[button] = false;
        this._mouseButtonTimes[button] = 0;
        this._newState.mouseReleased[button] = true;
    }
};

TouchInput._onWheel = function(event) {
    this._newState.wheelX += event.deltaX;
    this._newState.wheelY += event.deltaY;
    event.preventDefault();
};

TouchInput._onTouchStart = function(event) {
    // A finger on the D-pad and a tap on the game are not a two-finger cancel.
    const fingers = this._controls
        ? Array.from(event.touches).filter(touch => !this._isOnControls(touch.target)).length : event.touches.length;
    for (const touch of event.changedTouches) {
        const x = Graphics.pageToCanvasX(touch.pageX);
        const y = Graphics.pageToCanvasY(touch.pageY);
        if (Graphics.isInsideCanvas(x, y)) {
            this._screenPressed = true;
            this._pressedTime = 0;
            if (fingers >= 2) {
                this._onCancel(x, y);
            } else {
                this._onTrigger(x, y);
            }
            event.preventDefault();
        }
    }
    if (window.cordova || window.navigator.standalone) {
        event.preventDefault();
    }
};

TouchInput._onTouchMove = function(event) {
    for (const touch of event.changedTouches) {
        const x = Graphics.pageToCanvasX(touch.pageX);
        const y = Graphics.pageToCanvasY(touch.pageY);
        this._onMove(x, y);
    }
};

TouchInput._onTouchEnd = function(event) {
    for (const touch of event.changedTouches) {
        const x = Graphics.pageToCanvasX(touch.pageX);
        const y = Graphics.pageToCanvasY(touch.pageY);
        this._screenPressed = false;
        this._onRelease(x, y);
    }
};

TouchInput._onTouchCancel = function(/*event*/) {
    this._screenPressed = false;
};

TouchInput._onLostFocus = function() {
    this.clear();
};

TouchInput._onTrigger = function(x, y) {
    this._newState.triggered = true;
    this._x = x;
    this._y = y;
    this._triggerX = x;
    this._triggerY = y;
    this._moved = false;
    this._date = Date.now();
};

TouchInput._onCancel = function(x, y) {
    this._newState.cancelled = true;
    this._x = x;
    this._y = y;
};

TouchInput._onMove = function(x, y) {
    const dx = Math.abs(x - this._triggerX);
    const dy = Math.abs(y - this._triggerY);
    if (dx > this.moveThreshold || dy > this.moveThreshold) {
        this._moved = true;
    }
    if (this._moved) {
        this._newState.moved = true;
        this._x = x;
        this._y = y;
    }
};

TouchInput._onHover = function(x, y) {
    this._newState.hovered = true;
    this._x = x;
    this._y = y;
};

TouchInput._onRelease = function(x, y) {
    this._newState.released = true;
    this._x = x;
    this._y = y;
};

//-----------------------------------------------------------------------------
/**
 * The static class that handles JSON with object information.
 *
 * @namespace
 */
function JsonEx() {
    throw new Error("This is a static class");
}

/**
 * The maximum depth of objects.
 *
 * @type number
 * @default 100
 */
JsonEx.maxDepth = 100;

/**
 * Converts an object to a JSON string with object information.
 *
 * @param {object} object - The object to be converted.
 * @returns {string} The JSON string.
 */
JsonEx.stringify = function(object) {
    this._sawLiveObject = false;
    const encoded = this._encode(object, 0);
    if (!this._sawLiveObject) return JSON.stringify(encoded);
    // A sprite, picture or texture a plugin keeps on a game object (Hendrix Action Engine's target-lock marker on
    // $gamePlayer) is left out of the file: nothing in a save can bring one back, and walking into it stopped every
    // save while the marker showed (RPG Maker's own code fails there too). The live object is not touched.
    return JSON.stringify(encoded, (key, value) => (value && typeof value === "object" && JsonEx._isLiveObject(value) ? undefined : value));
};

/** A display object, picture or GPU texture: the screen's, not the game's state. */
JsonEx._isLiveObject = function(value) {
    if (typeof PIXI !== "undefined") {
        if (PIXI.Container && value instanceof PIXI.Container) return true;
        if (PIXI.Texture && value instanceof PIXI.Texture) return true;
        if (PIXI.TextureSource && value instanceof PIXI.TextureSource) return true;
    }
    return typeof Bitmap === "function" && value instanceof Bitmap;
};

/**
 * Parses a JSON string and reconstructs the corresponding object.
 *
 * @param {string} json - The JSON string.
 * @returns {object} The reconstructed object.
 */
JsonEx.parse = function(json) {
    return this._decode(JSON.parse(json));
};

/**
 * Makes a deep copy of the specified object.
 *
 * @param {object} object - The object to be copied.
 * @returns {object} The copied object.
 */
JsonEx.makeDeepCopy = function(object) {
    if (this.DIRECT_COPY && this._copiesAsJson()) {
        const copy = this._copy(object);
        if (copy !== undefined) return copy;
    }
    return this.parse(this.stringify(object));
};

/**
 * makeDeepCopy builds the copy straight from the object: the same copy that
 * writing it as text and reading the text back gives. False goes through text.
 *
 * @type boolean
 */
JsonEx.DIRECT_COPY = true;

/**
 * Whether stringify and parse are still the ones the direct copy stands in for.
 * A plugin's own, or RPG Maker MV's format in an MV game, is used as it is.
 *
 * @returns {boolean} True if copying directly gives the same.
 */
JsonEx._copiesAsJson = function() {
    return !!(this.stringify._rrPlain && this.parse._rrPlain && this._encode._rrPlain && this._decode._rrPlain);
};

/** What a value JSON leaves out is copied as, and what stops a direct copy. */
JsonEx._LEFT_OUT = Object.freeze({});
JsonEx._NOT_PLAIN = Object.freeze({});

/**
 * The copy, or undefined when the object holds something only the text path
 * settles (a Date, a typed array, MV's own keys: ordinary game data holds none).
 */
JsonEx._copy = function(object) {
    if (!object || typeof object !== "object") return undefined;
    try {
        const copy = this._copyValue(object, 0);
        return copy === this._LEFT_OUT ? undefined : copy;
    } catch (e) {
        if (e === this._NOT_PLAIN) return undefined;
        throw e;
    }
};

JsonEx._copyValue = function(value, depth) {
    if (depth >= JsonEx.maxDepth) throw JsonEx._NOT_PLAIN;
    const type = typeof value;
    if (type === "string" || type === "boolean" || value === null) return value;
    // JSON has no NaN or Infinity, and writes -0 as 0.
    if (type === "number") return Number.isFinite(value) ? value + 0 : null;
    if (type === "undefined" || type === "function" || type === "symbol") return JsonEx._LEFT_OUT;
    if (type !== "object" || value.toJSON !== undefined) throw JsonEx._NOT_PLAIN;
    if (Array.isArray(value)) {
        if (value.constructor !== Array) throw JsonEx._NOT_PLAIN;
        const list = [];
        for (let i = 0; i < value.length; i++) {
            const item = JsonEx._copyValue(value[i], depth + 1);
            list.push(item === JsonEx._LEFT_OUT ? null : item);
        }
        return list;
    }
    if (value instanceof Set || value instanceof Map) {
        // JSON writes neither's entries.
        if (Object.keys(value).length > 0) throw JsonEx._NOT_PLAIN;
        return {};
    }
    if (Object.prototype.toString.call(value) !== "[object Object]") throw JsonEx._NOT_PLAIN;
    if (JsonEx._isLiveObject(value)) return JsonEx._LEFT_OUT;
    const className = value.constructor ? value.constructor.name : "Object";
    // stringify leaves this mark on the object it is given, and so does this.
    if (className !== "Object" && className !== "Array") value["@"] = className;
    const copy = {};
    for (const key of Object.keys(value)) {
        // "@a", "@c" and "@r" belong to RPG Maker MV's format.
        if (key === "__proto__" || (key.length === 2 && key[0] === "@")) throw JsonEx._NOT_PLAIN;
        const item = JsonEx._copyValue(value[key], depth + 1);
        if (item !== JsonEx._LEFT_OUT) copy[key] = item;
    }
    if (copy["@"]) {
        const constructor = window[copy["@"]];
        if (constructor) Object.setPrototypeOf(copy, constructor.prototype);
    }
    return copy;
};

JsonEx._encode = function(value, depth) {
    // [Note] The handling code for circular references in certain versions of
    //   MV has been removed because it was too complicated and expensive.
    if (depth >= this.maxDepth) {
        throw new Error("Object too deep");
    }
    // Nine in ten values of a save are plain ones: nothing to look into (a third off the collecting of a save).
    const kind = typeof value;
    if (value === null || kind === "number" || kind === "string" || kind === "boolean" || kind === "undefined") return value;
    const type = Object.prototype.toString.call(value);
    if (type === "[object Object]" || type === "[object Array]") {
        if (this._isLiveObject(value)) {
            this._sawLiveObject = true;
            return value;
        }
        // An object made with Object.create(null) (a plugin's lookup table) has no constructor: saved as a plain one.
        const constructorName = value.constructor ? value.constructor.name : "Object";
        if (constructorName !== "Object" && constructorName !== "Array") {
            value["@"] = constructorName;
        }
        for (const key of Object.keys(value)) {
            value[key] = this._encode(value[key], depth + 1);
        }
    }
    return value;
};

JsonEx._decode = function(value) {
    const type = Object.prototype.toString.call(value);
    if (type === "[object Object]" || type === "[object Array]") {
        if (value["@"]) {
            const constructor = window[value["@"]];
            if (constructor) {
                Object.setPrototypeOf(value, constructor.prototype);
            }
        }
        for (const key of Object.keys(value)) {
            value[key] = this._decode(value[key]);
        }
    }
    return value;
};

// The four that makeDeepCopy's direct copy stands in for: see JsonEx._copiesAsJson.
for (const method of ["stringify", "parse", "_encode", "_decode"]) JsonEx[method]._rrPlain = true;

//-----------------------------------------------------------------------------
// ReactorTouchControls
//
// Translucent on-screen virtual D-pad and action buttons for touch screen
// phones and tablets. Inactive on desktop unless opted in, and disabled when
// Database > Reactor Features has Mobile Touch Controls turned off.
//-----------------------------------------------------------------------------
const ReactorTouchControls = {
    BUTTONS: ["up", "down", "left", "right", "ok", "cancel", "shift", "menu"],
    _root: null,
    _activePointers: new Map(), // pointerId -> action names it holds
    _dpadPointer: null, // the finger on the D-pad, also while it rests in the dead zone and holds nothing
    _resets: [], // puts the pad's knob and the buttons back to their untouched look
    _coarse: null,
    _mobile: null,
    _installed: false,

    shouldEnable() {
        if (typeof ReactorFeatures !== "undefined" && !ReactorFeatures.on("mobileTouchControls")) {
            return false;
        }
        const sys = typeof $dataSystem !== "undefined" ? $dataSystem : null;
        if (sys && sys.rrTouchUI === "off") return false;
        // An MV game's touchUI is always false and no choice of the player's (reactor_mv_compat.js).
        if (typeof ConfigManager !== "undefined" && ConfigManager.touchUI === false && !ConfigManager._rrTouchUiFixed) return false;
        if (sys && sys.rrTouchUI === "always") return true;
        return this.isTouchDevice();
    },

    isTouchDevice() {
        if (this._mobile === null) {
            this._mobile = typeof Utils !== "undefined" && typeof Utils.isMobileDevice === "function" && Utils.isMobileDevice();
        }
        if (this._mobile) return true;
        if (!this._coarse && typeof window !== "undefined" && typeof window.matchMedia === "function") {
            this._coarse = window.matchMedia("(pointer: coarse)");
        }
        return !!this._coarse && this._coarse.matches;
    },

    /**
     * Every frame (SceneManager.updateInputData): the controls come and go with the project's settings and the player's Touch UI
     * option. Not before the boot scene ends: the database and the player's options are loaded there.
     */
    refresh() {
        const scene = typeof SceneManager !== "undefined" ? SceneManager._scene : null;
        if (!scene || scene instanceof Scene_Boot) return;
        const wanted = this.shouldEnable();
        if (wanted === !!this._root) return;
        if (wanted) this.mount();
        else this.unmount();
    },

    /** Resolve D-pad delta (dx, dy) from pad center into directional Input action names. */
    directionsForOffset(dx, dy, deadzone = 12) {
        const dist = Math.hypot(dx, dy);
        if (dist < deadzone) return [];
        const dirs = [];
        const ratio = 0.42; // allows clean 4-way and 8-way diagonals
        if (dx < -dist * ratio) dirs.push("left");
        else if (dx > dist * ratio) dirs.push("right");
        if (dy < -dist * ratio) dirs.push("up");
        else if (dy > dist * ratio) dirs.push("down");
        return dirs;
    },

    _syncInputState() {
        const held = new Set();
        for (const actions of this._activePointers.values()) {
            for (const name of actions) held.add(name);
        }
        for (const name of this.BUTTONS) {
            if (held.has(name) !== !!Input._touchState[name]) Input._setTouchState(name, held.has(name));
        }
    },

    setPointerActions(pointerId, actions) {
        this._activePointers.set(pointerId, actions);
        this._syncInputState();
    },

    releasePointer(pointerId) {
        if (this._activePointers.delete(pointerId)) this._syncInputState();
    },

    clearAll() {
        this._activePointers.clear();
        this._dpadPointer = null;
        for (const reset of this._resets) reset();
        this._syncInputState();
    },

    _capture(element, pointerId) {
        // Throws for a pointer that has ended already.
        try { element.setPointerCapture(pointerId); } catch (e) { /* the finger is followed without it */ }
    },

    mount() {
        if (this._root || typeof document === "undefined" || !document.body) return;

        const root = document.createElement("div");
        root.id = "rr-touch-controls";
        root.style.cssText = [
            "position:fixed;inset:0;pointer-events:none;z-index:9999;",
            "user-select:none;-webkit-user-select:none;touch-action:none;"
        ].join("");
        // No mouse events made from a touch: the game would take them for a click.
        root.addEventListener("touchstart", e => e.preventDefault(), { passive: false });

        const dpad = document.createElement("div");
        dpad.className = "rr-touch-dpad";
        dpad.style.cssText = [
            "position:absolute;left:calc(18px + env(safe-area-inset-left, 0px));bottom:calc(18px + env(safe-area-inset-bottom, 0px));",
            "width:132px;height:132px;box-sizing:border-box;border-radius:50%;",
            "background:rgba(15,18,24,0.38);border:2px solid rgba(255,255,255,0.28);",
            "pointer-events:auto;touch-action:none;display:flex;align-items:center;justify-content:center;"
        ].join("");
        const knob = document.createElement("div");
        knob.style.cssText = "width:46px;height:46px;border-radius:50%;background:rgba(255,255,255,0.34);pointer-events:none;";
        dpad.appendChild(knob);
        const centerKnob = () => { knob.style.transform = ""; };

        const updatePad = (e) => {
            const rect = dpad.getBoundingClientRect();
            const dx = e.clientX - (rect.left + rect.width / 2);
            const dy = e.clientY - (rect.top + rect.height / 2);
            const maxR = rect.width * 0.32;
            const dist = Math.hypot(dx, dy) || 1;
            const clamp = Math.min(dist, maxR);
            knob.style.transform = `translate(${Math.round((dx / dist) * clamp)}px, ${Math.round((dy / dist) * clamp)}px)`;
            this.setPointerActions(e.pointerId, this.directionsForOffset(dx, dy, 12));
        };
        const releasePad = (e) => {
            if (e.pointerId !== this._dpadPointer) return;
            this._dpadPointer = null;
            centerKnob();
            this.releasePointer(e.pointerId);
        };
        dpad.addEventListener("pointerdown", e => {
            e.preventDefault();
            e.stopPropagation();
            if (this._dpadPointer !== null) return;
            this._dpadPointer = e.pointerId;
            this._capture(dpad, e.pointerId);
            updatePad(e);
        });
        dpad.addEventListener("pointermove", e => {
            if (e.pointerId !== this._dpadPointer) return;
            e.preventDefault();
            updatePad(e);
        });
        dpad.addEventListener("pointerup", releasePad);
        dpad.addEventListener("pointercancel", releasePad);
        this._resets = [centerKnob];

        const buttons = document.createElement("div");
        buttons.className = "rr-touch-buttons";
        buttons.style.cssText = [
            "position:absolute;right:calc(18px + env(safe-area-inset-right, 0px));bottom:calc(18px + env(safe-area-inset-bottom, 0px));display:grid;",
            "grid-template-columns:repeat(2,56px);gap:10px;pointer-events:none;"
        ].join("");

        const specs = [
            { action: "shift", label: "RUN" },
            { action: "menu", label: "MENU" },
            { action: "cancel", label: "B" },
            { action: "ok", label: "A" }
        ];
        for (const spec of specs) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.textContent = spec.label;
            btn.dataset.action = spec.action;
            btn.style.cssText = [
                "width:56px;height:56px;padding:0;border-radius:50%;pointer-events:auto;touch-action:none;",
                "background:rgba(15,18,24,0.44);border:2px solid rgba(255,255,255,0.34);",
                "color:#fff;font:700 13px/1 sans-serif;cursor:pointer;"
            ].join("");
            const unlit = () => { btn.style.background = "rgba(15,18,24,0.44)"; };
            const release = e => {
                unlit();
                this.releasePointer(e.pointerId);
            };
            btn.addEventListener("pointerdown", e => {
                e.preventDefault();
                e.stopPropagation();
                this._capture(btn, e.pointerId);
                btn.style.background = "rgba(255,255,255,0.32)";
                this.setPointerActions(e.pointerId, [spec.action]);
            });
            btn.addEventListener("pointerup", release);
            btn.addEventListener("pointercancel", release);
            this._resets.push(unlit);
            buttons.appendChild(btn);
        }

        root.appendChild(dpad);
        root.appendChild(buttons);
        document.body.appendChild(root);
        this._root = root;
        TouchInput._controls = root;
    },

    unmount() {
        this.clearAll();
        if (this._root && this._root.parentNode) {
            this._root.parentNode.removeChild(this._root);
        }
        this._root = null;
        TouchInput._controls = null;
        this._resets = [];
    },

    install() {
        if (this._installed) return;
        this._installed = true;
        if (typeof window !== "undefined" && window.addEventListener) {
            window.addEventListener("blur", () => { if (this._root) this.clearAll(); });
        }
    }
};

ReactorTouchControls.install();
if (typeof globalThis !== "undefined") globalThis.ReactorTouchControls = ReactorTouchControls;

//-----------------------------------------------------------------------------
