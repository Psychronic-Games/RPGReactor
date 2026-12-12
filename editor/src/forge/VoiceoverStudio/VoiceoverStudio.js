/*
 * Voiceover Studio (Forge): a line of dialogue from the microphone, a sound file or text to speech, made into another
 * voice (RRVoiceDSP: pitch and size apart, speed, expression, colour; then tone and space on the Web Audio graph),
 * and saved into the project's audio, anywhere on disk, or as a voice (a recipe) to use again and share.
 *
 * Project data: forge/voiceover_studio/
 *   config.json       the voice, the script, the speaker and the save choices
 *   take.wav          the last take, so the tool opens with it
 *   designs/          voices kept with Save Voice (RRForgeDesigns; the Steam Workshop's "Voice" kind)
 */
const VO_DESIGN_VERSION = 1;
const VO_PICTURE_SIZE = 256;
const VO_FOLDERS = [{ id: 'se', label: 'SE' }, { id: 'me', label: 'ME' }, { id: 'bgs', label: 'BGS' }, { id: 'bgm', label: 'BGM' }];
/** The speakers of text to speech (Kokoro v1.0's English voices), best first within each group. */
const VO_SPEAKERS = [
    { group: 'American English · Female', voices: [['af_heart', 'Heart'], ['af_bella', 'Bella'], ['af_nicole', 'Nicole'], ['af_aoede', 'Aoede'], ['af_kore', 'Kore'], ['af_sarah', 'Sarah'], ['af_nova', 'Nova'], ['af_alloy', 'Alloy'], ['af_sky', 'Sky'], ['af_jessica', 'Jessica'], ['af_river', 'River']] },
    { group: 'American English · Male', voices: [['am_michael', 'Michael'], ['am_fenrir', 'Fenrir'], ['am_puck', 'Puck'], ['am_echo', 'Echo'], ['am_eric', 'Eric'], ['am_liam', 'Liam'], ['am_onyx', 'Onyx'], ['am_santa', 'Santa'], ['am_adam', 'Adam']] },
    { group: 'British English · Female', voices: [['bf_emma', 'Emma'], ['bf_isabella', 'Isabella'], ['bf_alice', 'Alice'], ['bf_lily', 'Lily']] },
    { group: 'British English · Male', voices: [['bm_george', 'George'], ['bm_fable', 'Fable'], ['bm_lewis', 'Lewis'], ['bm_daniel', 'Daniel']] }
];
const VO_SPEAKER_IDS = new Set(VO_SPEAKERS.flatMap(g => g.voices.map(v => v[0])));
/** The sliders, by section: [key, label]. Ranges are RRVoiceDSP.SETTINGS'. */
const VO_SECTIONS = [
    { title: 'Voice', keys: [['pitch', 'Pitch (semitones)'], ['size', 'Size (bigger is lower)'], ['speed', 'Speed'], ['expression', 'Expression'], ['wobble', 'Wobble'], ['wobbleRate', 'Wobble rate (Hz)']] },
    { title: 'Character', keys: [['breath', 'Breath'], ['growl', 'Growl'], ['grit', 'Grit'], ['metal', 'Metal'], ['metalTone', 'Metal tone (Hz)']] },
    { title: 'Tone', keys: [['bass', 'Bass (dB)'], ['presence', 'Presence (dB)'], ['air', 'Air (dB)'], ['radio', 'Radio']] },
    { title: 'Space', keys: [['chorus', 'Chorus'], ['echo', 'Echo'], ['echoTime', 'Echo time (s)'], ['room', 'Room'], ['roomSize', 'Room size (s)']] },
    { title: 'Output', keys: [['volume', 'Volume (dB)']] }
];
const VO_MAP = { pitch: [-24, 24], size: [-12, 12] };

/** A voice recipe from anywhere (another author's) made safe: its settings in range, its script and speaker plain. */
function voCleanRecipe(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    return {
        settings: RRVoiceDSP.clean(source.settings),
        script: typeof source.script === 'string' ? source.script.slice(0, 4000) : '',
        speaker: VO_SPEAKER_IDS.has(source.speaker) ? source.speaker : 'am_michael',
        speakerSpeed: Math.min(2, Math.max(0.5, Number(source.speakerSpeed) || 1))
    };
}

/** A WAV file (16-bit mono) of `samples` at `rate`, and back. */
function voWav(samples, rate) {
    const data = new DataView(new ArrayBuffer(44 + samples.length * 2)), text = (at, s) => { for (let i = 0; i < s.length; i++) data.setUint8(at + i, s.charCodeAt(i)); };
    text(0, 'RIFF'); data.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVE'); text(12, 'fmt '); data.setUint32(16, 16, true);
    data.setUint16(20, 1, true); data.setUint16(22, 1, true); data.setUint32(24, rate, true); data.setUint32(28, rate * 2, true);
    data.setUint16(32, 2, true); data.setUint16(34, 16, true); text(36, 'data'); data.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) data.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
    return new Uint8Array(data.buffer);
}

class VoiceoverStudio {
    constructor() {
        this.settings = RRVoiceDSP.clean({});
        this.take = null;          // { samples: Float32Array, rate }
        this.result = null;        // AudioBuffer of the take as the voice
        this.script = '';
        this.speaker = 'am_michael';
        this.speakerSpeed = 1;
        this.source = 'speech';    // speech | record | file
        this.name = '';
        this.folder = 'se';
        this.format = 'ogg';
        this.quality = 6;
        this.trim = true;
        this.presetId = 'natural';
        this.designGroup = '';
        this._openedDesign = null;
        this._renderToken = 0;
    }

    _t(text, params) {
        let out = window.I18n ? window.I18n.tText(text) : text;
        if (params) for (const k in params) out = out.split('{' + k + '}').join(params[k]);
        return out;
    }
    _dialogTitle() { return window.I18n ? window.I18n.t('menu.voiceoverStudio') : 'Voiceover Studio'; }
    _syncProjectPath() {
        const project = this.projectController?.getCurrentProject?.() || this.projectController?.currentProject;
        this.projectPath = project?.path || null;
        return this.projectPath;
    }
    _requireProjectPath() {
        const p = this._syncProjectPath();
        if (!p) RRDialog.alert(this._t('Open a project to use Forge tools.'), { title: this._dialogTitle(), kind: 'warning' });
        return p;
    }
    _dir(...parts) { const p = this._syncProjectPath(); return p ? require('path').join(p, 'forge', 'voiceover_studio', ...parts) : null; }
    _designsDir() { return this._dir('designs'); }

    // ── Opening and closing ───────────────────────────────────────────────────
    renderInto(containerEl, projectController) {
        this.projectController = projectController;
        this.root = containerEl;
        if (!this._syncProjectPath()) {
            this.root.innerHTML = `<div style="padding: 40px; text-align: center; color: var(--color-text-muted); font-size: 12px;">${this._t('Open a project to use Forge tools.')}</div>`;
            return;
        }
        if (this._loadedProjectPath !== this.projectPath) {
            const fresh = new VoiceoverStudio();
            for (const key of ['settings', 'take', 'result', 'script', 'speaker', 'speakerSpeed', 'source', 'name', 'folder', 'format', 'quality', 'trim', 'presetId', 'designGroup', '_openedDesign']) this[key] = fresh[key];
            this._loadedProjectPath = this.projectPath;
            this._loadConfig();
            this._loadTake();
        }
        this._render();
        if (this.take && !this.result) this._renderVoice();
    }

    detach() {
        this._stop();
        this._stopRecording(true);
        if (this._closeGallery) this._closeGallery();
        if (this._wiring) { this._wiring.abort(); this._wiring = null; }
        clearTimeout(this._renderTimer);
    }

    _loadConfig() {
        try {
            const cfg = JSON.parse(require('fs').readFileSync(this._dir('config.json'), 'utf8'));
            const recipe = voCleanRecipe(cfg);
            Object.assign(this, { settings: recipe.settings, script: recipe.script, speaker: recipe.speaker, speakerSpeed: recipe.speakerSpeed });
            if (['speech', 'record', 'file'].includes(cfg.source)) this.source = cfg.source;
            if (typeof cfg.name === 'string') this.name = sfxSafeFileName(cfg.name) || '';
            if (VO_FOLDERS.some(f => f.id === cfg.folder)) this.folder = cfg.folder;
            if (['ogg', 'wav', 'mp3'].includes(cfg.format)) this.format = cfg.format;
            if (Number.isInteger(cfg.quality) && cfg.quality >= 1 && cfg.quality <= 10) this.quality = cfg.quality;
            this.trim = cfg.trim !== false;
            if (typeof cfg.presetId === 'string') this.presetId = cfg.presetId;
        } catch (e) { /* first run */ }
    }
    _saveConfig() {
        const fs = require('fs'), file = this._dir('config.json');
        if (!file) return;
        try {
            fs.mkdirSync(this._dir(), { recursive: true });
            fs.writeFileSync(file, JSON.stringify({ settings: this.settings, script: this.script, speaker: this.speaker, speakerSpeed: this.speakerSpeed,
                source: this.source, name: this.name, folder: this.folder, format: this.format, quality: this.quality, trim: this.trim, presetId: this.presetId }, null, 2));
        } catch (e) { console.error('VoiceoverStudio: save config', e); }
    }
    _loadTake() {
        try {
            const bytes = require('fs').readFileSync(this._dir('take.wav'));
            const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), rate = view.getUint32(24, true), n = (bytes.length - 44) >> 1;
            const samples = new Float32Array(n);
            for (let i = 0; i < n; i++) samples[i] = view.getInt16(44 + i * 2, true) / 32768;
            if (rate > 0 && n > 0) this.take = { samples, rate };
        } catch (e) { /* none kept */ }
    }
    _keepTake() {
        if (!this.take) return;
        try {
            require('fs').mkdirSync(this._dir(), { recursive: true });
            sfxWriteFileAtomicSync(require('fs'), this._dir('take.wav'), Buffer.from(voWav(this.take.samples, this.take.rate)));
        } catch (e) { console.error('VoiceoverStudio: keep take', e); }
    }

    // ── The page ──────────────────────────────────────────────────────────────
    _render() {
        if (this._closeGallery) this._closeGallery();
        const esc = rrEscapeHtml, t = s => esc(this._t(s)), on = flag => (flag ? ' is-on' : '');
        const formats = (window.RRAudioExport ? window.RRAudioExport.FORMATS : [{ id: 'wav', label: 'WAV (lossless)' }]).filter(f => window.RPGReactorHost?.mode !== 'web' || f.id !== 'mp3');
        const speakerOptions = VO_SPEAKERS.map(g => `<optgroup label="${t(g.group)}">${g.voices.map(([id, name]) => `<option value="${id}"${id === this.speaker ? ' selected' : ''}>${esc(name)}</option>`).join('')}</optgroup>`).join('');
        this.root.innerHTML = `
            <div class="rr-gen rr-gen-sfx rr-vo" tabindex="-1">
                <div class="rr-sfx-toolbar">
                    <button class="rr-sfx-play rr-btn-chip rr-sfx-primary rr-vo-play" title="${t('Play the take as this voice (Space)')}">${SFX_ICONS.play} ${t('Play Voice')}</button>
                    <button class="rr-btn-chip rr-vo-play-take" title="${t('Play the take as it was recorded or spoken')}">${SFX_ICONS.play} ${t('Play Take')}</button>
                    <button class="rr-sfx-stop rr-btn-chip rr-vo-stop">${SFX_ICONS.stop} ${t('Stop')}</button>
                    <label class="rr-sfx-check" title="${t('Cut the quiet before and after the line')}"><input type="checkbox" class="rr-vo-trim"${this.trim ? ' checked' : ''}> ${t('Trim silence')}</label>
                    <button class="rr-sfx-reset rr-btn-chip rr-vo-reset" title="${t('Back to the natural voice')}">${SFX_ICONS.reset} ${t('Reset')}</button>
                    <button class="rr-btn-chip rr-vo-open">${t('Open')}</button>
                    <label class="rr-c3d-name rr-c3d-group-pick"><span>${t('Group')}</span><select class="rr-select rr-vo-design-group" title="${t('Where Save Voice keeps this voice')}"></select></label>
                    <button class="rr-btn-chip rr-vo-keep" title="${t('Keep this voice (its settings, script and speaker) in the Forge to use again and share. No audio file is made.')}">${t('Save Voice')}</button>
                    <div class="rr-sfx-info"><span class="rr-vo-duration"></span></div>
                </div>
                <div class="rr-sfx-body rr-vo-body">
                    <div class="rr-sfx-archetypes rr-accent-scrollbar rr-vo-presets">${this._renderPresets()}</div>
                    <div class="rr-sfx-center rr-vo-center rr-accent-scrollbar">
                        <div class="rr-sfx-seg rr-vo-sources" role="tablist">
                            <button class="rr-sfx-mode-btn${on(this.source === 'speech')}" data-source="speech" role="tab">${t('Text to Speech')}</button>
                            <button class="rr-sfx-mode-btn${on(this.source === 'record')}" data-source="record" role="tab">${t('Record')}</button>
                            <button class="rr-sfx-mode-btn${on(this.source === 'file')}" data-source="file" role="tab">${t('Sound File')}</button>
                        </div>
                        <div class="rr-vo-source" data-pane="speech"${this.source === 'speech' ? '' : ' hidden'}>
                            <textarea class="rr-input rr-vo-script" rows="4" placeholder="${t('Type the line to speak…')}">${esc(this.script)}</textarea>
                            <div class="rr-vo-row">
                                <label>${t('Speaker')}<select class="rr-select rr-vo-speaker">${speakerOptions}</select></label>
                                <label>${t('Speaking speed')}<input type="number" class="rr-input rr-vo-speaker-speed" min="0.5" max="2" step="0.05" value="${this.speakerSpeed}"></label>
                                <button class="rr-btn-chip rr-sfx-primary rr-vo-speak">${t('Speak')}</button>
                            </div>
                            <div class="rr-sfx-hint rr-vo-speech-status">${t('Spoken on this computer. The first time, the speech model (about 90 MB) is downloaded and kept.')}</div>
                        </div>
                        <div class="rr-vo-source" data-pane="record"${this.source === 'record' ? '' : ' hidden'}>
                            <div class="rr-vo-row">
                                <label>${t('Microphone')}<select class="rr-select rr-vo-mic"><option value="">${t('Default microphone')}</option></select></label>
                                <button class="rr-btn-chip rr-sfx-primary rr-vo-record">${t('Record')}</button>
                                <span class="rr-vo-record-time"></span>
                            </div>
                            <div class="rr-vo-meter" aria-hidden="true"><span></span></div>
                            <div class="rr-sfx-hint">${t('Press Record, speak the line, press Stop. The take is kept until the next one.')}</div>
                        </div>
                        <div class="rr-vo-source" data-pane="file"${this.source === 'file' ? '' : ' hidden'}>
                            <div class="rr-vo-row"><button class="rr-btn-chip rr-sfx-primary rr-vo-import">${t('Open Sound File…')}</button></div>
                            <div class="rr-sfx-hint">${t('WAV, OGG, MP3 or any sound the editor can play. Only its first channel is used.')}</div>
                        </div>
                        <div class="rr-vo-wave-label">${t('Take')}</div>
                        <canvas class="rr-vo-wave rr-vo-wave-take" width="900" height="90"></canvas>
                        <div class="rr-vo-wave-label">${t('Voice')}</div>
                        <canvas class="rr-vo-wave rr-vo-wave-voice" width="900" height="90"></canvas>
                    </div>
                    <div class="rr-sfx-params rr-accent-scrollbar rr-vo-params">
                        <div class="rr-sfx-cat lit-section-header rr-gen-cat"><span>${t('Voice Map')}</span></div>
                        <canvas class="rr-vo-map" width="300" height="230" tabindex="0" title="${t('Drag across for pitch, up and down for size. A dot is a voice to start from.')}"></canvas>
                        ${VO_SECTIONS.map(section => `<div class="rr-sfx-cat lit-section-header rr-gen-cat"><span>${t(section.title)}</span></div>` + section.keys.map(([key, label]) => {
                            const r = RRVoiceDSP.SETTINGS[key];
                            return `<label class="rr-vo-slider"><span>${t(label)}</span><input type="range" data-key="${key}" min="${r.min}" max="${r.max}" step="${r.step}" value="${this.settings[key]}"><output data-for="${key}">${this._show(key)}</output></label>`;
                        }).join('')).join('')}
                    </div>
                    <div class="rr-c3d-gallery" hidden style="z-index: 2;"></div>
                </div>
                <div class="rr-sfx-footer">
                    <label>${t('Name:')}</label>
                    <input type="text" class="rr-sfx-name rr-input rr-vo-name" placeholder="${t('MyLine')}" value="${rrEscapeHtml(this.name)}" style="width: 200px; padding: 4px 8px; font-size: 12px;">
                    <label>${t('Folder:')}</label>
                    <select class="rr-input rr-vo-folder" style="padding: 4px 6px; font-size: 12px;" title="${t('The project audio folder Save to Project writes into')}">${VO_FOLDERS.map(f => `<option value="${f.id}"${f.id === this.folder ? ' selected' : ''}>${f.label}</option>`).join('')}</select>
                    <label>${t('Format:')}</label>
                    <select class="rr-input rr-vo-format" style="padding: 4px 6px; font-size: 12px;">${formats.map(f => `<option value="${f.id}"${f.id === this.format ? ' selected' : ''}>${esc(this._t(f.label))}</option>`).join('')}</select>
                    <div class="rr-sfx-save-status"></div>
                    <button class="rr-btn-chip rr-vo-save-as" style="margin-left: auto;" title="${t('Save the voice to any folder on this computer')}">${t('Save As…')}</button>
                    <button class="rr-sfx-save rr-btn-chip rr-sfx-primary rr-vo-save">${t('Save to Project')}</button>
                </div>
            </div>`;
        RRForgeDesigns.renderGroups(this.root.querySelector('.rr-vo-design-group'), this._designsDir(), this.designGroup, s => this._t(s));
        this._wire();
        this._drawMap();
        this._drawWaves();
        this._listMicrophones();
    }

    _renderPresets() {
        const esc = rrEscapeHtml;
        return `<div class="rr-sfx-cat lit-section-header rr-gen-cat"><span>${esc(this._t('Voices'))}</span><span class="rr-gen-head-meta" style="margin-left: auto;">${RRVoiceDSP.PRESETS.length}</span></div>`
            + RRVoiceDSP.PRESETS.map(p => `<div class="rr-sfx-arch${p.id === this.presetId ? ' is-active' : ''}" data-preset="${p.id}"><span class="rr-sfx-arch-name">${esc(this._t(p.name))}</span></div>`).join('');
    }

    /** A setting as its slider shows it. */
    _show(key) {
        const v = this.settings[key];
        if (['pitch', 'size', 'bass', 'presence', 'air', 'volume'].includes(key)) return (v > 0 ? '+' : '') + v;
        if (key === 'speed') return v.toFixed(2) + '×';
        if (['metalTone', 'wobbleRate'].includes(key)) return String(v);
        if (['echoTime', 'roomSize'].includes(key)) return v.toFixed(2);
        return Math.round(v * 100) + '%';
    }

    _wire() {
        if (this._wiring) this._wiring.abort();
        this._wiring = new AbortController();
        const signal = this._wiring.signal, q = s => this.root.querySelector(s);
        const click = (s, fn) => q(s)?.addEventListener('click', fn, { signal });
        click('.rr-vo-play', () => this._play(false));
        click('.rr-vo-play-take', () => this._play(true));
        click('.rr-vo-stop', () => { this._stop(); this._stopRecording(); });
        click('.rr-vo-reset', () => this._applySettings({}, 'natural'));
        click('.rr-vo-open', () => this._showGallery());
        click('.rr-vo-keep', () => this.saveDesign());
        click('.rr-vo-speak', () => this._speak());
        click('.rr-vo-record', () => (this._recording ? this._stopRecording() : this._record()));
        click('.rr-vo-import', () => this._importFile());
        click('.rr-vo-save', () => this._save(false));
        click('.rr-vo-save-as', () => this._save(true));
        q('.rr-vo-sources').addEventListener('click', e => {
            const b = e.target.closest('[data-source]'); if (!b) return;
            this.source = b.dataset.source;
            for (const tab of this.root.querySelectorAll('[data-source]')) tab.classList.toggle('is-on', tab === b);
            for (const pane of this.root.querySelectorAll('[data-pane]')) pane.hidden = pane.dataset.pane !== this.source;
            this._saveConfig();
        }, { signal });
        q('.rr-vo-presets').addEventListener('click', e => {
            const row = e.target.closest('[data-preset]'); if (!row) return;
            const preset = RRVoiceDSP.PRESETS.find(p => p.id === row.dataset.preset);
            if (preset) this._applySettings(preset.settings, preset.id);
        }, { signal });
        q('.rr-vo-params').addEventListener('input', e => {
            const key = e.target.dataset && e.target.dataset.key; if (!key) return;
            this.settings[key] = RRVoiceDSP.clean({ ...this.settings, [key]: Number(e.target.value) })[key];
            const out = this.root.querySelector(`output[data-for="${key}"]`); if (out) out.textContent = this._show(key);
            this._changed();
        }, { signal });
        q('.rr-vo-trim').addEventListener('change', e => { this.trim = e.target.checked; this._changed(); }, { signal });
        q('.rr-vo-script').addEventListener('input', e => { this.script = e.target.value; this._saveConfigSoon(); }, { signal });
        q('.rr-vo-speaker').addEventListener('change', e => { this.speaker = e.target.value; this._saveConfig(); }, { signal });
        q('.rr-vo-speaker-speed').addEventListener('change', e => { this.speakerSpeed = Math.min(2, Math.max(0.5, Number(e.target.value) || 1)); e.target.value = this.speakerSpeed; this._saveConfig(); }, { signal });
        q('.rr-vo-name').addEventListener('change', e => { this.name = sfxSafeFileName(e.target.value) || ''; e.target.value = this.name; this._saveConfig(); }, { signal });
        q('.rr-vo-folder').addEventListener('change', e => { this.folder = e.target.value; this._saveConfig(); }, { signal });
        q('.rr-vo-format').addEventListener('change', e => { this.format = e.target.value; this._saveConfig(); }, { signal });
        q('.rr-vo-design-group').addEventListener('change', async e => {
            this.designGroup = await RRForgeDesigns.chooseGroup(e.target.value, this.designGroup, (text, v) => this._t(text, v));
            RRForgeDesigns.renderGroups(this.root.querySelector('.rr-vo-design-group'), this._designsDir(), this.designGroup, text => this._t(text));
        }, { signal });
        this.root.querySelector('.rr-gen').addEventListener('keydown', e => {
            if (e.key === ' ' && !e.target.closest('textarea, input, select, button')) { e.preventDefault(); this._play(false); }
        }, { signal });
        this._wireMap(signal);
    }

    _saveConfigSoon() { clearTimeout(this._configTimer); this._configTimer = setTimeout(() => this._saveConfig(), 400); }

    /** A preset or a recipe's settings over the natural voice. */
    _applySettings(settings, presetId) {
        this.settings = RRVoiceDSP.clean(settings);
        this.presetId = presetId || '';
        for (const input of this.root.querySelectorAll('input[data-key]')) {
            input.value = this.settings[input.dataset.key];
            const out = this.root.querySelector(`output[data-for="${input.dataset.key}"]`); if (out) out.textContent = this._show(input.dataset.key);
        }
        for (const row of this.root.querySelectorAll('[data-preset]')) row.classList.toggle('is-active', row.dataset.preset === this.presetId);
        this._changed(true);
    }

    /** Something about the voice changed: drawn now, heard once it settles. */
    _changed(playAfter = false) {
        this._drawMap();
        this._saveConfigSoon();
        clearTimeout(this._renderTimer);
        this._renderTimer = setTimeout(() => this._renderVoice().then(() => { if (playAfter) this._play(false); }), 180);
    }

    // ── Voice Map ─────────────────────────────────────────────────────────────
    _mapGeo(canvas) {
        const pad = 26, w = canvas.width, h = canvas.height;
        return {
            x: pitch => pad + (pitch - VO_MAP.pitch[0]) / (VO_MAP.pitch[1] - VO_MAP.pitch[0]) * (w - 2 * pad),
            y: size => pad + (size - VO_MAP.size[0]) / (VO_MAP.size[1] - VO_MAP.size[0]) * (h - 2 * pad),
            pitch: x => VO_MAP.pitch[0] + (x - pad) / (w - 2 * pad) * (VO_MAP.pitch[1] - VO_MAP.pitch[0]),
            size: y => VO_MAP.size[0] + (y - pad) / (h - 2 * pad) * (VO_MAP.size[1] - VO_MAP.size[0]),
            pad, w, h
        };
    }
    _drawMap() {
        const canvas = this.root && this.root.querySelector('.rr-vo-map'); if (!canvas) return;
        const g = canvas.getContext('2d'), geo = this._mapGeo(canvas), css = getComputedStyle(this.root);
        const accent = css.getPropertyValue('--color-accent').trim() || '#d4af37', text = css.getPropertyValue('--color-text-muted').trim() || '#999';
        const line = css.getPropertyValue('--color-border').trim() || '#444';
        g.clearRect(0, 0, geo.w, geo.h);
        g.strokeStyle = line; g.lineWidth = 1;
        g.strokeRect(geo.pad, geo.pad, geo.w - 2 * geo.pad, geo.h - 2 * geo.pad);
        g.beginPath(); g.moveTo(geo.x(0), geo.pad); g.lineTo(geo.x(0), geo.h - geo.pad); g.moveTo(geo.pad, geo.y(0)); g.lineTo(geo.w - geo.pad, geo.y(0)); g.stroke();
        g.fillStyle = text; g.font = '10px sans-serif';
        g.textAlign = 'left'; g.fillText(this._t('Lower'), geo.pad, geo.h - 8);
        g.textAlign = 'right'; g.fillText(this._t('Higher'), geo.w - geo.pad, geo.h - 8);
        g.textAlign = 'center'; g.fillText(this._t('Smaller'), geo.w / 2, 14);
        g.fillText(this._t('Bigger'), geo.w / 2, geo.h - 8);
        // The voices that sit somewhere of their own (a voice that only changes character stays at the middle, in the
        // list); a name that would run into one already written is left to its dot.
        const taken = [];
        for (const p of RRVoiceDSP.PRESETS) {
            const s = RRVoiceDSP.clean(p.settings);
            if (p.id !== 'natural' && s.pitch === 0 && s.size === 0) continue;
            const x = geo.x(s.pitch), y = geo.y(s.size), label = this._t(p.name), width = g.measureText(label).width;
            g.fillStyle = text; g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill();
            const box = { x: Math.min(x + 5, geo.w - width - 2), y: y - 14, w: width, h: 12 };
            if (taken.some(b => box.x < b.x + b.w && b.x < box.x + box.w && box.y < b.y + b.h && b.y < box.y + box.h)) continue;
            taken.push(box);
            g.textAlign = 'left'; g.fillText(label, box.x, y - 4);
        }
        const x = geo.x(this.settings.pitch), y = geo.y(this.settings.size);
        g.fillStyle = accent; g.beginPath(); g.arc(x, y, 7, 0, Math.PI * 2); g.fill();
        g.strokeStyle = '#000'; g.lineWidth = 1.5; g.stroke();
    }
    _wireMap(signal) {
        const canvas = this.root.querySelector('.rr-vo-map'); if (!canvas) return;
        const at = e => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * canvas.width / r.width, y: (e.clientY - r.top) * canvas.height / r.height }; };
        const set = e => {
            const geo = this._mapGeo(canvas), p = at(e), step = v => Math.round(v * 2) / 2;
            this.settings.pitch = RRVoiceDSP.clean({ pitch: step(geo.pitch(p.x)) }).pitch;
            this.settings.size = RRVoiceDSP.clean({ size: step(geo.size(p.y)) }).size;
            for (const key of ['pitch', 'size']) {
                const input = this.root.querySelector(`input[data-key="${key}"]`), out = this.root.querySelector(`output[data-for="${key}"]`);
                if (input) input.value = this.settings[key]; if (out) out.textContent = this._show(key);
            }
            this._drawMap();
        };
        let dragging = false;
        canvas.addEventListener('pointerdown', e => { dragging = true; canvas.setPointerCapture(e.pointerId); set(e); }, { signal });
        canvas.addEventListener('pointermove', e => { if (dragging) set(e); }, { signal });
        canvas.addEventListener('pointerup', () => { if (!dragging) return; dragging = false; this._changed(true); }, { signal });
        canvas.addEventListener('keydown', e => {
            const d = { ArrowLeft: ['pitch', -1], ArrowRight: ['pitch', 1], ArrowUp: ['size', -1], ArrowDown: ['size', 1] }[e.key]; if (!d) return;
            e.preventDefault();
            this.settings[d[0]] = RRVoiceDSP.clean({ ...this.settings, [d[0]]: this.settings[d[0]] + d[1] * (e.shiftKey ? 3 : 0.5) })[d[0]];
            const input = this.root.querySelector(`input[data-key="${d[0]}"]`), out = this.root.querySelector(`output[data-for="${d[0]}"]`);
            if (input) input.value = this.settings[d[0]]; if (out) out.textContent = this._show(d[0]);
            this._changed();
        }, { signal });
    }

    // ── Waveforms ─────────────────────────────────────────────────────────────
    _drawWave(canvas, samples) {
        if (!canvas) return;
        const g = canvas.getContext('2d'), w = canvas.width, h = canvas.height, css = getComputedStyle(this.root);
        g.clearRect(0, 0, w, h);
        g.fillStyle = css.getPropertyValue('--color-surface-sunken').trim() || 'rgba(0,0,0,0.25)'; g.fillRect(0, 0, w, h);
        if (!samples || !samples.length) {
            g.fillStyle = css.getPropertyValue('--color-text-muted').trim() || '#888'; g.font = '12px sans-serif'; g.textAlign = 'center';
            g.fillText(this._t('No take yet'), w / 2, h / 2 + 4); return;
        }
        g.fillStyle = css.getPropertyValue('--color-accent').trim() || '#d4af37';
        const per = samples.length / w;
        for (let x = 0; x < w; x++) {
            let lo = 0, hi = 0;
            for (let i = Math.floor(x * per), end = Math.min(samples.length, Math.floor((x + 1) * per) + 1); i < end; i++) { const v = samples[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
            g.fillRect(x, h / 2 - hi * h / 2, 1, Math.max(1, (hi - lo) * h / 2));
        }
    }
    _drawWaves() {
        this._drawWave(this.root.querySelector('.rr-vo-wave-take'), this.take && this.take.samples);
        this._drawWave(this.root.querySelector('.rr-vo-wave-voice'), this.result && this.result.getChannelData(0));
        const d = this.root.querySelector('.rr-vo-duration');
        if (d) d.textContent = this.result ? this._t('Duration: {s}s', { s: this.result.duration.toFixed(2) }) : '';
    }

    // ── Making the voice ──────────────────────────────────────────────────────
    /** The take as the voice, with tone and space: an AudioBuffer (`this.result`). */
    async _renderVoice() {
        if (!this.take) { this.result = null; this._drawWaves(); return null; }
        const token = ++this._renderToken, s = this.settings, rate = this.take.rate;
        let samples = this.trim ? RRVoiceDSP.trim(this.take.samples, rate) : this.take.samples;
        samples = RRVoiceDSP.transform(samples, rate, s);
        const buffer = await VoiceoverStudio.renderEffects(samples, rate, s);
        if (token !== this._renderToken) return null;
        let out = buffer.getChannelData(0);
        if (this.trim) out = RRVoiceDSP.trim(out, rate, 0.004, 0.08);
        out = RRVoiceDSP.level(out, s.volume);
        const result = new AudioBuffer({ length: out.length, sampleRate: rate, numberOfChannels: 1 });
        result.copyToChannel(out, 0);
        this.result = result;
        if (this.root) this._drawWaves();
        return result;
    }

    /** Tone (bass, presence, air, radio) and space (chorus, echo, room) on the Web Audio graph, offline. */
    static async renderEffects(samples, rate, s) {
        const tail = (s.echo > 0 ? Math.min(3, s.echoTime * 6) : 0) + (s.room > 0 ? s.roomSize : 0) + 0.1;
        const ctx = new OfflineAudioContext(1, samples.length + Math.ceil(tail * rate), rate);
        const input = ctx.createBuffer(1, samples.length, rate); input.copyToChannel(samples, 0);
        const src = ctx.createBufferSource(); src.buffer = input;
        const filter = (type, frequency, gain, Q) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = frequency; if (gain !== undefined) f.gain.value = gain; if (Q) f.Q.value = Q; return f; };
        const bass = filter('lowshelf', 220, s.bass), presence = filter('peaking', 2600, s.presence, 0.9), air = filter('highshelf', 7000, s.air);
        src.connect(bass); bass.connect(presence); presence.connect(air);
        const voice = ctx.createGain(); // the voice after tone: radio blended in
        const dry = ctx.createGain(); dry.gain.value = 1 - s.radio; air.connect(dry); dry.connect(voice);
        if (s.radio > 0) {
            const hp = filter('highpass', 380), lp = filter('lowpass', 3200), shaper = ctx.createWaveShaper(), wet = ctx.createGain();
            const curve = new Float32Array(1024); for (let i = 0; i < curve.length; i++) { const x = i / 511.5 - 1; curve[i] = Math.tanh(x * 3) / Math.tanh(3); }
            shaper.curve = curve; wet.gain.value = s.radio * 1.2;
            air.connect(hp); hp.connect(lp); lp.connect(shaper); shaper.connect(wet); wet.connect(voice);
        }
        const out = ctx.createGain(); voice.connect(out);
        if (s.chorus > 0) {
            // Three more of the same voice, each a few milliseconds late and drifting: one speaker heard as several.
            [[0.019, 0.45, 0.0035], [0.027, 0.83, 0.0042], [0.034, 1.21, 0.0031]].forEach(([delay, speed, depth]) => {
                const d = ctx.createDelay(0.1), lfo = ctx.createOscillator(), amount = ctx.createGain(), g = ctx.createGain();
                d.delayTime.value = delay; lfo.frequency.value = speed; amount.gain.value = depth; g.gain.value = s.chorus * 0.55;
                lfo.connect(amount); amount.connect(d.delayTime); lfo.start();
                voice.connect(d); d.connect(g); g.connect(out);
            });
        }
        if (s.echo > 0) {
            const d = ctx.createDelay(1), feedback = ctx.createGain(), wet = ctx.createGain(), soft = filter('lowpass', 4500);
            d.delayTime.value = s.echoTime; feedback.gain.value = 0.25 + 0.4 * s.echo; wet.gain.value = 0.6 * s.echo;
            voice.connect(d); d.connect(soft); soft.connect(feedback); feedback.connect(d); soft.connect(wet); wet.connect(out);
        }
        if (s.room > 0) {
            const length = Math.max(1, Math.floor(s.roomSize * rate)), impulse = ctx.createBuffer(2, length, rate);
            let seed = 12345; const rand = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296; };
            for (let c = 0; c < 2; c++) { const data = impulse.getChannelData(c); for (let i = 0; i < length; i++) data[i] = (rand() * 2 - 1) * Math.pow(1 - i / length, 2.6); }
            const conv = ctx.createConvolver(), wet = ctx.createGain(); conv.buffer = impulse; wet.gain.value = 0.55 * s.room;
            voice.connect(conv); conv.connect(wet); wet.connect(out);
        }
        out.connect(ctx.destination);
        src.start();
        return ctx.startRendering();
    }

    // ── Playing ───────────────────────────────────────────────────────────────
    async _play(takeOnly) {
        this._stop();
        let buffer;
        if (takeOnly) {
            if (!this.take) return;
            buffer = new AudioBuffer({ length: this.take.samples.length, sampleRate: this.take.rate, numberOfChannels: 1 });
            buffer.copyToChannel(this.take.samples, 0);
        } else {
            buffer = this.result || await this._renderVoice();
        }
        if (!buffer) { this._status(this._t('Speak, record or open a line first.')); return; }
        this._audio = this._audio || new AudioContext();
        if (this._audio.state === 'suspended') await this._audio.resume().catch(() => {});
        const node = this._audio.createBufferSource(); node.buffer = buffer; node.connect(this._audio.destination); node.start();
        this._playing = node;
    }
    _stop() { try { this._playing && this._playing.stop(); } catch (e) {} this._playing = null; }

    /** A new take: kept on disk, drawn, and heard as the voice. */
    async _setTake(samples, rate) {
        this.take = { samples, rate };
        this._keepTake();
        this.result = null;
        this._drawWaves();
        await this._renderVoice();
        this._play(false);
    }

    // ── Sources ───────────────────────────────────────────────────────────────
    _worker() {
        if (this._speech) return this._speech;
        const worker = new Worker('src/forge/VoiceoverStudio/SpeechWorker.js', { type: 'module' }), waiting = new Map();
        let next = 1;
        worker.onmessage = e => {
            const m = e.data || {};
            if (m.type === 'progress') { if (m.total > 0 && /\.onnx$/.test(m.file || '')) this._status(this._t('Downloading the speech model: {a} of {b} MB', { a: (m.loaded / 1e6).toFixed(0), b: (m.total / 1e6).toFixed(0) }), true); return; }
            if (m.type === 'sentence') { this._status(this._t('Speaking… {n} sentences done', { n: m.done }), true); return; }
            const w = waiting.get(m.id); if (!w) return;
            waiting.delete(m.id);
            if (m.type === 'error') w.reject(new Error(m.error)); else w.resolve(m);
        };
        worker.onerror = e => { for (const w of waiting.values()) w.reject(new Error(e.message || 'speech worker failed')); waiting.clear(); this._speech = null; };
        this._speech = { ask: message => new Promise((resolve, reject) => { const id = next++; waiting.set(id, { resolve, reject }); worker.postMessage({ ...message, id }); }) };
        return this._speech;
    }
    async _speak() {
        const text = this.script.trim();
        if (!text) { this._status(this._t('Type the line to speak first.')); return; }
        const button = this.root.querySelector('.rr-vo-speak'); if (button) button.disabled = true;
        this._status(this._t('Getting the speech model ready…'), true);
        try {
            const spoken = await this._worker().ask({ type: 'speak', text, voice: this.speaker, speed: this.speakerSpeed });
            this._status(this._t('Spoken.'));
            await this._setTake(spoken.data, spoken.rate);
        } catch (error) {
            console.error('[VoiceoverStudio] speak', error);
            this._status(this._t('Could not speak: {error}', { error: error.message }));
        } finally { if (button && button.isConnected) button.disabled = false; }
    }
    _status(text, keep) {
        const box = this.root && (this.root.querySelector('.rr-vo-speech-status:not([hidden])') && this.source === 'speech' ? this.root.querySelector('.rr-vo-speech-status') : null);
        if (box) box.textContent = text;
        this._showSaveStatus(text, keep);
    }

    async _listMicrophones() {
        const select = this.root.querySelector('.rr-vo-mic'); if (!select || !navigator.mediaDevices?.enumerateDevices) return;
        try {
            const devices = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default');
            for (const d of devices) { const o = document.createElement('option'); o.value = d.deviceId; o.textContent = d.label || this._t('Microphone {n}', { n: select.options.length }); if (d.deviceId === this._micId) o.selected = true; select.appendChild(o); }
            select.onchange = () => { this._micId = select.value; };
        } catch (e) { /* none listed: the default is used */ }
    }
    async _record() {
        if (!navigator.mediaDevices?.getUserMedia) { this._status(this._t('This computer offers no microphone.')); return; }
        let stream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: this._micId ? { exact: this._micId } : undefined, echoCancellation: false, autoGainControl: false, noiseSuppression: true } });
        } catch (error) { this._status(this._t('The microphone could not be opened: {error}', { error: error.message })); return; }
        this._stop();
        const chunks = [], recorder = new MediaRecorder(stream), started = performance.now();
        this._audio = this._audio || new AudioContext();
        const analyser = this._audio.createAnalyser(), input = this._audio.createMediaStreamSource(stream); analyser.fftSize = 1024; input.connect(analyser);
        const levels = new Float32Array(analyser.fftSize), meter = this.root.querySelector('.rr-vo-meter span'), time = this.root.querySelector('.rr-vo-record-time');
        const button = this.root.querySelector('.rr-vo-record');
        const tick = () => {
            if (!this._recording) return;
            analyser.getFloatTimeDomainData(levels); let peak = 0; for (const v of levels) peak = Math.max(peak, Math.abs(v));
            if (meter) meter.style.width = Math.min(100, peak * 140) + '%';
            if (time) time.textContent = ((performance.now() - started) / 1000).toFixed(1) + ' s';
            this._recording.raf = requestAnimationFrame(tick);
        };
        recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
        recorder.onstop = async () => {
            stream.getTracks().forEach(track => track.stop()); input.disconnect();
            if (meter) meter.style.width = '0';
            if (this._recording?.discard || !chunks.length) { this._recording = null; return; }
            this._recording = null;
            try {
                const decoded = await this._audio.decodeAudioData(await new Blob(chunks, { type: recorder.mimeType }).arrayBuffer());
                await this._setTake(Float32Array.from(decoded.getChannelData(0)), decoded.sampleRate);
                this._status(this._t('Recorded.'));
            } catch (error) { this._status(this._t('The recording could not be read: {error}', { error: error.message })); }
        };
        this._recording = { recorder, discard: false, raf: 0 };
        if (button) { button.textContent = this._t('Stop'); button.classList.add('is-recording'); }
        recorder.start();
        tick();
    }
    _stopRecording(discard = false) {
        const r = this._recording; if (!r) return;
        r.discard = discard; cancelAnimationFrame(r.raf);
        try { r.recorder.state !== 'inactive' && r.recorder.stop(); } catch (e) {}
        const button = this.root && this.root.querySelector('.rr-vo-record');
        if (button) { button.textContent = this._t('Record'); button.classList.remove('is-recording'); }
    }
    _importFile() {
        const picker = document.createElement('input');
        picker.type = 'file'; picker.accept = 'audio/*,.ogg,.wav,.mp3,.m4a,.flac'; picker.style.display = 'none';
        picker.addEventListener('change', async () => {
            const file = picker.files && picker.files[0]; picker.remove(); if (!file) return;
            try {
                this._audio = this._audio || new AudioContext();
                const decoded = await this._audio.decodeAudioData(await file.arrayBuffer());
                if (!this.name) { this.name = sfxSafeFileName(file.name.replace(/\.[^.]+$/, '')) || ''; const n = this.root.querySelector('.rr-vo-name'); if (n) n.value = this.name; }
                await this._setTake(Float32Array.from(decoded.getChannelData(0)), decoded.sampleRate);
                this._status(this._t('Opened {name}.', { name: file.name }));
            } catch (error) { this._status(this._t('{name} could not be read: {error}', { name: file.name, error: error.message })); }
        });
        picker.addEventListener('cancel', () => picker.remove());
        document.body.appendChild(picker); picker.click();
    }

    // ── Saving ────────────────────────────────────────────────────────────────
    /** The voice as a file: into the project's audio folder, or (`anywhere`) wherever the save dialog points. */
    async _save(anywhere) {
        const projectPath = this._requireProjectPath(); if (!projectPath) return;
        const buffer = this.result || await this._renderVoice();
        if (!buffer) { this._status(this._t('Speak, record or open a line first.')); return; }
        const name = sfxSafeFileName(this.name) || sfxSafeFileName(this.script.trim().split(/\s+/).slice(0, 4).join('_')) || 'Voice';
        const exporter = window.RRAudioExport;
        let format = (exporter ? exporter.FORMATS : []).find(f => f.id === this.format) || { id: 'wav', extension: '.wav' }, data;
        try {
            let lame = null;
            if (format.id === 'mp3') lame = exporter.loadLame(typeof require === 'function' ? require : null);
            try { data = exporter ? await exporter.encode(buffer, format.id, this.quality, lame) : voWav(buffer.getChannelData(0), buffer.sampleRate); }
            catch (e) { if (format.id !== 'ogg') throw e; format = exporter.FORMATS.find(f => f.id === 'wav'); data = await exporter.encode(buffer, 'wav', this.quality, null); }
        } catch (error) { RRDialog.alert(`${this._t('Failed to encode:')} ${error.message}`, { title: this._dialogTitle(), kind: 'error' }); return; }
        const fs = require('fs'), path = require('path'), file = name + format.extension, dir = path.join(projectPath, 'audio', this.folder);
        const write = target => {
            try {
                fs.mkdirSync(path.dirname(target), { recursive: true });
                sfxWriteFileAtomicSync(fs, target, Buffer.from(data));
                const inProject = path.relative(projectPath, target);
                this._status(`${this._t('Saved:')} ${inProject.startsWith('..') ? target : inProject.split(path.sep).join('/')}`);
                window.RRAchievements?.earn?.('FORGE_SOUND');
            } catch (error) { RRDialog.alert(`${this._t('Failed to save:')} ${error.message}`, { title: this._dialogTitle(), kind: 'error' }); }
        };
        if (!anywhere) {
            const target = path.join(dir, file);
            if (fs.existsSync(target) && !(await RRDialog.confirm(this._t('Overwrite existing file {name}?', { name: file }), { title: this._dialogTitle(), ok: this._t('Overwrite'), kind: 'warning' }))) return;
            write(target);
            return;
        }
        RRForgeSaveAs.pick(file, this._lastSaveDir || dir, format.extension, target => { this._lastSaveDir = path.dirname(target); write(target); });
    }

    // ── Voices kept in the Forge ──────────────────────────────────────────────
    static cleanRecipe(raw) { return voCleanRecipe(raw); }
    designRecipe() { return voCleanRecipe({ settings: this.settings, script: this.script, speaker: this.speaker, speakerSpeed: this.speakerSpeed }); }

    /** The voice's picture: its place on the Voice Map, with the last voice's waveform under it. */
    _designPicture() {
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = VO_PICTURE_SIZE;
        const g = canvas.getContext('2d');
        g.fillStyle = '#15171c'; g.fillRect(0, 0, VO_PICTURE_SIZE, VO_PICTURE_SIZE);
        if (this.result) { const pic = document.createElement('canvas'); pic.width = pic.height = VO_PICTURE_SIZE; sfxDrawPicture(pic.getContext('2d'), this.result.getChannelData(0)); g.globalAlpha = 0.55; g.drawImage(pic, 0, 0); g.globalAlpha = 1; }
        const x = 20 + (this.settings.pitch - VO_MAP.pitch[0]) / 48 * (VO_PICTURE_SIZE - 40), y = 20 + (this.settings.size - VO_MAP.size[0]) / 24 * (VO_PICTURE_SIZE - 40);
        g.strokeStyle = 'rgba(255,255,255,0.25)'; g.strokeRect(20, 20, VO_PICTURE_SIZE - 40, VO_PICTURE_SIZE - 40);
        g.fillStyle = '#d4af37'; g.beginPath(); g.arc(x, y, 12, 0, Math.PI * 2); g.fill();
        return Buffer.from(canvas.toDataURL('image/png').split(',')[1], 'base64');
    }

    async saveDesign() {
        if (!this._requireProjectPath()) return false;
        const t = (s, v) => this._t(s, v);
        let name = RRForgeDesigns.folderName(this.name);
        if (!name) {
            name = RRForgeDesigns.folderName(await RRDialog.prompt(this._t('Name this voice:'), { title: this._t('Save Voice'), value: this._t('MyVoice') }));
            if (!name) return false;
            this.name = name; const input = this.root && this.root.querySelector('.rr-vo-name'); if (input) input.value = name;
        }
        const group = this.designGroup || '';
        try {
            let picture = null; try { picture = this._designPicture(); } catch (e) { console.warn('[VoiceoverStudio] picture', e); }
            const kept = await RRForgeDesigns.save(this._designsDir(), group, name, { builder: 'voice', version: VO_DESIGN_VERSION, recipe: this.designRecipe() }, picture, this._openedDesign, t);
            if (!kept) return false;
            this._openedDesign = { group, name };
            RRForgeDesigns.renderGroups(this.root.querySelector('.rr-vo-design-group'), this._designsDir(), this.designGroup, s => this._t(s));
            this._status(this._t('Voice {name} saved.', { name }));
            return true;
        } catch (error) { console.error('[VoiceoverStudio] save voice', error); this._status(this._t('{name} could not be saved.', { name })); return false; }
    }

    /** Open the voice `name` of `group` ('' for none). Public: the Workshop calls it. Answers whether it opened. */
    openDesign(group, name) {
        group = typeof group === 'string' ? group : '';
        const plain = v => typeof v === 'string' && v === RRForgeDesigns.folderName(v) && v !== '.' && v !== '..';
        try {
            const dir = this._designsDir();
            if (!dir || (group && !plain(group)) || !plain(name) || !name) throw new Error('no such voice');
            const data = RRForgeDesigns.read(dir, group, name);
            if (!data || typeof data !== 'object' || data.builder !== 'voice') throw new Error('not a voice');
            const recipe = voCleanRecipe(data.recipe);
            Object.assign(this, { script: recipe.script, speaker: recipe.speaker, speakerSpeed: recipe.speakerSpeed, name, designGroup: group, _openedDesign: { group, name } });
            this.settings = recipe.settings; this.presetId = '';
            if (this.root && this.root.querySelector('.rr-vo')) { this._render(); this._changed(true); } else this._saveConfig();
            this._status(this._t('Opened {name}.', { name }));
            return true;
        } catch (error) { console.error('[VoiceoverStudio] open voice', error); this._status(this._t('{name} could not be opened.', { name: String(name || '') })); return false; }
    }

    _showGallery() {
        const box = this.root && this.root.querySelector('.rr-c3d-gallery');
        if (!box || !this._requireProjectPath()) return;
        const t = (s, v) => this._t(s, v);
        box.innerHTML = `<div class="rr-c3d-gallery-head"><span>${this._t('Open a saved voice')}</span><button class="rr-c3d-remove" data-close title="${this._t('Close')}">✕</button></div>
            <div class="rr-c3d-gallery-scroll">${RRForgeDesigns.gallery(this._designsDir(), null, { noDesigns: this._t('No voices yet. Save Voice keeps a voice here to use again.') }, t)}</div>`;
        box.hidden = false;
        if (this._closeGallery) this._closeGallery();
        const close = () => { box.hidden = true; document.removeEventListener('keydown', onKey, true); if (this._closeGallery === close) this._closeGallery = null; };
        const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
        document.addEventListener('keydown', onKey, true);
        this._closeGallery = close;
        box.onclick = e => {
            if (e.target.closest('[data-close]')) { close(); return; }
            const remove = e.target.closest('[data-delete]');
            if (remove) { RRForgeDesigns.remove(this._designsDir(), remove.dataset.group || '', remove.dataset.delete, t).then(done => { if (done) this._showGallery(); }); return; }
            const card = e.target.closest('.rr-c3d-saved');
            if (!card || card.dataset.kind !== 'design') return;
            close();
            this.openDesign(card.dataset.group || '', card.dataset.name);
        };
    }

    _showSaveStatus(msg, keep) {
        const footer = this.root && this.root.querySelector('.rr-sfx-save-status'); if (!footer) return;
        footer.textContent = msg; footer.style.opacity = '1';
        clearTimeout(this._saveStatusTimer);
        if (!keep) this._saveStatusTimer = setTimeout(() => { footer.style.opacity = '0'; }, 5000);
    }
}

window.VoiceoverStudio = VoiceoverStudio;
