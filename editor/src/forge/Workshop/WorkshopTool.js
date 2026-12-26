/**
 * ForgeWorkshop - the Forge's page for the Steam Workshop: share the project itself, or a design kept with Save
 * Design (a character from the 3D Character Builder, a prop from the Prop Builder); add the designs this account
 * subscribes to into the project, where they open from the builder's Open like any other design (in the "Workshop"
 * group), add a subscribed plugin (a game plugin, or an editor plugin with its folder's files) turned off, and open a
 * subscribed project as a new project of one's own.
 *
 * Steam itself is RRSteam (src/steam/SteamBridge.js); what an item holds on disk is RRWorkshopItems
 * (src/steam/WorkshopItems.js) for a design, RRWorkshopPlugins (src/steam/WorkshopPlugins.js) for a plugin and
 * RRWorkshopProjects (src/steam/WorkshopProjects.js) for a project.
 * Without Steam the page still lists what can be shared, and says what it needs.
 */
class ForgeWorkshop {
    constructor() {
        this.projectController = null;
        this.projectPath = null;
        this.root = null;
        this.tab = 'share';
        this.selected = null;
        this.busy = false;
        this._ownership = null;
        this._pictureChoice = null;
        this._progressHide = null;
        this._openPollTimer = null;
        this._openPollTarget = null;
        this._openPollForge = null;
        this._browse = { tag: '', sort: 'popular', search: '', page: 1 };
        this._browseTicket = 0;
        this._audioCtx = null;
        this._playing = null;
    }

    _t(text, params) {
        const tr = window.I18n ? window.I18n.tText(text) : text;
        return params ? tr.replace(/\{(\w+)\}/g, (token, key) => Object.hasOwn(params, key) ? String(params[key]) : token) : tr;
    }

    _esc(value) { return rrEscapeHtml(value); }

    renderInto(containerEl, projectController) {
        this.projectController = projectController;
        this.root = containerEl;
        const project = projectController?.getCurrentProject?.() || projectController?.currentProject;
        if (this.projectPath !== (project?.path || null)) {
            this.selected = null;
            this._pictureChoice = null;
            this._cancelOpenPoll();
        }
        this.projectPath = project?.path || null;
        this._ownership = this.projectPath && projectController.captureProjectOwnership ? projectController.captureProjectOwnership() : null;
        if (!this.projectPath) {
            this._cancelOpenPoll();
            this.root.innerHTML = `<div class="rr-workshop-empty">${this._esc(this._t('Open a project to use Forge tools.'))}</div>`;
            return;
        }
        this._render();
    }

    _cancelOpenPoll() {
        clearTimeout(this._openPollTimer);
        this._openPollTimer = null;
        this._openPollTarget = null;
        this._openPollForge = null;
        this._browse = { tag: '', sort: 'popular', search: '', page: 1 };
        this._browseTicket = 0;
        this._audioCtx = null;
        this._playing = null;
    }

    detach() {
        this._stopAudio();
        clearTimeout(this._progressHide);
        this._progressHide = null;
        if (!this._openPollForge || this._openPollForge.activeToolId !== this._openPollTarget) this._cancelOpenPoll();
    }

    /** An upload in progress would be cut off by leaving the page. */
    holdsWork() { return this.busy; }

    _steamNote() {
        const steam = window.RRSteam;
        if (steam && steam.available()) {
            const name = steam.playerName();
            return { ok: true, text: name ? this._t('Signed in to Steam as {name}.', { name }) : this._t('Connected to Steam.') };
        }
        const reason = steam ? steam.reason() : 'not-desktop';
        if (reason === 'not-desktop') return { ok: false, text: this._t('The Steam Workshop needs the desktop editor.') };
        if (reason === 'init-failed') return { ok: false, text: this._t('RPG Reactor could not connect to Steam. Make sure Steam is running and you are signed in, then open RPG Reactor from Steam again.') };
        return { ok: false, text: this._t('Open RPG Reactor from Steam to share on the Steam Workshop and add what others have shared.') };
    }

    _render() {
        const note = this._steamNote();
        this.root.innerHTML = `
            <div class="rr-workshop">
                <div class="rr-workshop-status${note.ok ? ' is-ok' : ''}">${this._esc(note.text)}</div>
                <div class="rr-workshop-bar rr-plugin-tabs" role="tablist">
                    <button type="button" role="tab" aria-selected="${this.tab === 'share'}" class="rr-plugin-tab rr-workshop-tab${this.tab === 'share' ? ' is-active' : ''}" data-tab="share">${this._esc(this._t('Share'))}</button>
                    <button type="button" role="tab" aria-selected="${this.tab === 'browse'}" class="rr-plugin-tab rr-workshop-tab${this.tab === 'browse' ? ' is-active' : ''}" data-tab="browse">${this._esc(this._t('Browse'))}</button>
                    <button type="button" role="tab" aria-selected="${this.tab === 'subscribed'}" class="rr-plugin-tab rr-workshop-tab${this.tab === 'subscribed' ? ' is-active' : ''}" data-tab="subscribed">${this._esc(this._t('From the Workshop'))}</button>
                    <span class="rr-workshop-spacer"></span>
                    <button type="button" class="rr-button" data-act="browse">${this._esc(this._t('Open on Steam'))}</button>
                </div>
                <div class="rr-workshop-body"></div>
                <div class="rr-workshop-progress" hidden>
                    <div class="rr-workshop-progress-head"><span class="rr-workshop-progress-title"></span><span class="rr-workshop-progress-percent"></span></div>
                    <div class="rr-workshop-progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100"><div class="rr-workshop-progress-fill"></div></div>
                    <div class="rr-workshop-progress-steps"></div>
                </div>
                <div class="rr-workshop-line" role="status"></div>
            </div>`;
        this.root.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => {
            if (this.busy || this.tab === b.dataset.tab) return;
            this._stopAudio();
            this.tab = b.dataset.tab;
            this._render();
        }));
        this.root.querySelector('[data-act="browse"]').addEventListener('click', () => window.RRSteam && window.RRSteam.openWorkshop());
        if (this.tab === 'share') this._renderShare();
        else if (this.tab === 'browse') this._renderBrowse();
        else this._renderSubscribed();
    }

    _line(text, kind = '') {
        const el = this.root && this.root.querySelector('.rr-workshop-line');
        if (!el) return;
        el.textContent = text || '';
        el.className = 'rr-workshop-line' + (kind ? ' is-' + kind : '');
    }

    _kindLabel(kind, scope) {
        if (kind === 'plugin') return this._t(scope === 'editor' ? 'Editor Plugin' : 'Game Plugin');
        return kind === 'project' ? this._t('Project') : this._t(RRWorkshopItems.KINDS[kind]?.label || 'Prop');
    }

    /** The editor's main window: the Plugin Manager lives there (this page may be in the Forge's own window). */
    _app() { return window.reactor || (window.opener && window.opener.reactor) || null; }

    /**
     * A plugin's Workshop picture, 640 x 360: its icon when it has one, its name, and what kind of plugin it is, on the
     * editor's colours. Answers `out`, or '' when it can't be drawn.
     */
    async _pluginPreview(plugin, out) {
        try {
            let image = null;
            if (plugin.picture) {
                // As data read from disk: a file URL (an SVG above all) can leave the canvas unreadable.
                try {
                    image = new Image();
                    image.src = RRForgeDesigns.picture(plugin.picture);
                    await image.decode();
                } catch (error) { console.warn('[ForgeWorkshop] plugin icon', error); image = null; }
            }
            const data = this._pluginCanvas(plugin, image).toDataURL('image/jpeg', 0.9).split(',')[1];
            require('fs').writeFileSync(out, Buffer.from(data, 'base64'));
            return out;
        } catch (error) {
            console.warn('[ForgeWorkshop] plugin preview', error);
            return '';
        }
    }

    /** The drawn card itself, 640 x 360, with `image` (a decoded icon) or code brackets. */
    _pluginCanvas(plugin, image) {
        const canvas = document.createElement('canvas');
        canvas.width = 640; canvas.height = 360;
        const g = canvas.getContext('2d');
        const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
        const accent = css('--color-accent') || '#f0c000', text = css('--color-text') || '#e8e8e8';
        const grad = g.createLinearGradient(0, 0, 640, 360);
        grad.addColorStop(0, '#1b1e26'); grad.addColorStop(1, '#2a2f3b');
        g.fillStyle = grad; g.fillRect(0, 0, 640, 360);
        g.fillStyle = accent; g.fillRect(0, 0, 10, 360);
        let x = 48;
        if (image) {
            const size = 128, scale = size / Math.max(image.naturalWidth || size, image.naturalHeight || size);
            g.drawImage(image, x, 116, (image.naturalWidth || size) * scale, (image.naturalHeight || size) * scale);
            x += size + 32;
        } else {
            g.strokeStyle = accent; g.lineWidth = 12; g.lineCap = 'round'; g.lineJoin = 'round';
            g.beginPath(); g.moveTo(x + 44, 130); g.lineTo(x + 6, 180); g.lineTo(x + 44, 230); g.stroke();
            g.beginPath(); g.moveTo(x + 84, 130); g.lineTo(x + 122, 180); g.lineTo(x + 84, 230); g.stroke();
            x += 160;
        }
        const width = 640 - x - 32;
        g.fillStyle = text; g.textBaseline = 'alphabetic';
        let size = 44;
        g.font = `600 ${size}px sans-serif`;
        while (size > 20 && g.measureText(plugin.name).width > width) g.font = `600 ${size -= 2}px sans-serif`;
        g.fillText(plugin.name, x, 178);
        g.fillStyle = accent; g.font = '500 24px sans-serif';
        g.fillText(this._kindLabel('plugin', plugin.scope), x, 218);
        g.fillStyle = 'rgba(232,232,232,0.6)'; g.font = '400 18px sans-serif';
        g.fillText('RPG Reactor', x, 250);
        return canvas;
    }

    /** The project as a thing to share: the first card. Its name is the game's title. */
    _projectEntry() {
        const title = this.projectController?.databaseManager?.data?.system?.gameTitle;
        return { kind: 'project', group: '', name: String(title || '').trim() || require('path').basename(this.projectPath), file: '', picture: this._titlePicture() };
    }

    /** The project's title screen picture, if it has one: the project's card and its Workshop preview. */
    _titlePicture() {
        try {
            const path = require('path'), fs = require('fs');
            const system = JSON.parse(fs.readFileSync(path.join(this.projectPath, 'data', 'System.json'), 'utf8'));
            const name = String(system.title1Name || '');
            if (!name || /[\\/]|\.\./.test(name)) return '';
            for (const ext of ['.png', '.jpg', '.webp']) {
                const file = path.join(this.projectPath, 'img', 'titles1', name + ext);
                if (fs.existsSync(file)) return file;
            }
        } catch (_) {}
        return '';
    }

    /** A 640 x 360 JPEG of `file` at `out` (a Workshop preview must be under 1 MB). Answers `out`, or '' when it can't be drawn. */
    async _preview(file, out) {
        if (!file) return '';
        try {
            const image = new Image();
            image.src = RRForgeDesigns.picture(file);
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = 640; canvas.height = 360;
            const scale = Math.max(640 / image.naturalWidth, 360 / image.naturalHeight);
            const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
            canvas.getContext('2d').drawImage(image, (640 - w) / 2, (360 - h) / 2, w, h);
            const data = canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
            require('fs').writeFileSync(out, Buffer.from(data, 'base64'));
            return out;
        } catch (error) {
            console.warn('[ForgeWorkshop] preview', error);
            return '';
        }
    }

    // ── Share ────────────────────────────────────────────────────────────────

    // ── Upload progress ──────────────────────────────────────────────────────

    /** The stages an upload goes through, as Steam reports them (UpdateStatus 1 to 5), each a share of the bar. */
    static UPLOAD_STEPS = [
        { label: 'Getting ready', from: 0, to: 8 },
        { label: 'Uploading files', from: 8, to: 86 },
        { label: 'Uploading the picture', from: 86, to: 94 },
        { label: 'Saving on Steam', from: 94, to: 100 }
    ];

    _progressEl() { return this.root && this.root.querySelector('.rr-workshop-progress'); }

    /** Show the bar for `name`, at its first step. */
    _progressStart(name) {
        const el = this._progressEl();
        if (!el) return;
        clearTimeout(this._progressHide);
        el.hidden = false;
        el.className = 'rr-workshop-progress';
        el.querySelector('.rr-workshop-progress-title').textContent = this._t('Uploading {name}...', { name });
        el.querySelector('.rr-workshop-progress-steps').innerHTML = ForgeWorkshop.UPLOAD_STEPS
            .map((step, index) => `<span class="rr-workshop-progress-step" data-step="${index}">${this._esc(this._t(step.label))}</span>`).join('');
        this._progressAt(0, null);
    }

    /**
     * Steam's report: { status, done, total }. Status 1 and 2 are getting ready, 3 the files (done and total are
     * bytes), 4 the picture, 5 saving. Status 0 (between reports) leaves the bar where it is.
     */
    _progressUpdate(report) {
        const status = Number(report && report.status);
        if (!(status >= 1)) return;
        const step = status <= 2 ? 0 : Math.min(3, status - 2);
        const share = report.total > 0 ? Math.max(0, Math.min(1, report.done / report.total)) : null;
        this._progressAt(step, share, step === 1 && report.total > 0 ? report : null);
    }

    /** Put the bar at `share` (0 to 1, or null when Steam gives no amount) of step `index`. */
    _progressAt(index, share, bytes = null) {
        const el = this._progressEl();
        if (!el || el.hidden) return;
        const step = ForgeWorkshop.UPLOAD_STEPS[index];
        const percent = Math.round(step.from + (step.to - step.from) * (share == null ? 0 : share));
        el.classList.toggle('is-waiting', share == null && index !== 1);
        el.querySelector('.rr-workshop-progress-fill').style.width = percent + '%';
        el.querySelector('.rr-workshop-progress-track').setAttribute('aria-valuenow', String(percent));
        const mb = value => (Number(value) / 1048576).toFixed(Number(value) < 10485760 ? 1 : 0);
        el.querySelector('.rr-workshop-progress-percent').textContent = (bytes ? this._t('{done} of {total} MB', { done: mb(bytes.done), total: mb(bytes.total) }) + ' · ' : '') + percent + '%';
        el.querySelectorAll('.rr-workshop-progress-step').forEach(node => {
            const at = Number(node.dataset.step);
            node.classList.toggle('is-done', at < index);
            node.classList.toggle('is-active', at === index);
        });
    }

    /** The upload is over: full and green, or stopped and red; the bar leaves a few seconds later. */
    _progressEnd(ok, name = '') {
        const el = this._progressEl();
        if (!el || el.hidden) return;
        if (ok) {
            if (name) el.querySelector('.rr-workshop-progress-title').textContent = this._t('{name} is on the Steam Workshop.', { name });
            el.querySelector('.rr-workshop-progress-fill').style.width = '100%';
            el.querySelector('.rr-workshop-progress-percent').textContent = this._t('Done');
            el.querySelectorAll('.rr-workshop-progress-step').forEach(node => { node.classList.remove('is-active'); node.classList.add('is-done'); });
        }
        el.classList.remove('is-waiting');
        el.classList.add(ok ? 'is-ok' : 'is-error');
        clearTimeout(this._progressHide);
        this._progressHide = setTimeout(() => { if (el.isConnected) el.hidden = true; }, ok ? 4000 : 8000);
    }

    // ── Workshop pictures ────────────────────────────────────────────────────

    /** Where a picture chosen for an item is kept, in the project, so an update sends it again. */
    static PICTURE_FOLDER = ['forge', 'workshop-pictures'];

    /** The file a chosen picture of `design` is kept as (relative to the project, forward slashes). */
    _pictureRel(design) {
        const key = RRWorkshopItems.designKey(design);
        let hash = 0;
        for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
        const stem = key.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'item';
        return ForgeWorkshop.PICTURE_FOLDER.join('/') + '/' + stem + '-' + hash.toString(36) + '.jpg';
    }

    /** The chosen picture of `design` as a full path, if it has one and it is still there; else ''. */
    _customPicture(design, shared) {
        const key = RRWorkshopItems.designKey(design);
        const rel = this._pictureChoice && key in this._pictureChoice ? this._pictureChoice[key] : (shared && shared.picture) || '';
        if (!rel || !/^forge\/workshop-pictures\/[A-Za-z0-9_-]+\.jpg$/.test(rel)) return '';
        const file = require('path').join(this.projectPath, ...rel.split('/'));
        return require('fs').existsSync(file) ? file : '';
    }

    /**
     * A picture file of the person's (any size or kind the browser draws) as a JPEG Steam takes: at most 1280 on its
     * longer side and under 1 MB, its shape kept. Written at `out`.
     */
    async _fitPicture(blobUrl, out) {
        const image = new Image();
        image.src = blobUrl;
        await image.decode();
        const scale = Math.min(1, 1280 / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const g = canvas.getContext('2d');
        g.fillStyle = '#000'; g.fillRect(0, 0, canvas.width, canvas.height);
        g.drawImage(image, 0, 0, canvas.width, canvas.height);
        let bytes = null;
        for (const quality of [0.9, 0.82, 0.72, 0.6, 0.48]) {
            bytes = Buffer.from(canvas.toDataURL('image/jpeg', quality).split(',')[1], 'base64');
            if (bytes.length < 1000000) break;
        }
        const fs = require('fs');
        fs.mkdirSync(require('path').dirname(out), { recursive: true });
        (window.RRWriteFileAtomicSync || ((io, file, data) => io.writeFileSync(file, data)))(fs, out, bytes);
        return out;
    }

    /** Ask for a picture file and keep it as `design`'s Workshop picture; `done()` redraws the form. */
    _choosePicture(design, done) {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.png,.jpg,.jpeg,.webp,.gif,.bmp';
        input.hidden = true;
        input.oncancel = () => input.remove();
        input.onchange = async () => {
            const file = input.files && input.files[0];
            input.remove();
            if (!file) return;
            const url = URL.createObjectURL(file);
            try {
                const rel = this._pictureRel(design);
                await this._fitPicture(url, require('path').join(this.projectPath, ...rel.split('/')));
                (this._pictureChoice || (this._pictureChoice = {}))[RRWorkshopItems.designKey(design)] = rel;
                done();
            } catch (error) {
                console.error('[ForgeWorkshop] picture', error);
                this._line(this._t('This picture could not be used.'), 'error');
            } finally { URL.revokeObjectURL(url); }
        };
        document.body.appendChild(input);
        input.click();
    }

    /** What the Workshop shows for `design` when no picture is chosen: its own picture, or a plugin's drawn card. */
    _defaultPictureUrl(design, image = null) {
        if (design.kind === 'plugin') { try { return this._pluginCanvas(design, image).toDataURL('image/jpeg', 0.85); } catch (_) { return ''; } }
        return design.picture ? RRForgeDesigns.picture(design.picture) : '';
    }

    /** Decode a plugin's icon (if any) and draw the same card `_pluginPreview` uploads. */
    async _loadPluginDefaultPicture(design) {
        if (!design || design.kind !== 'plugin' || !design.picture) return '';
        try {
            const image = new Image();
            image.src = RRForgeDesigns.picture(design.picture);
            await image.decode();
            return this._defaultPictureUrl(design, image);
        } catch (error) {
            console.warn('[ForgeWorkshop] plugin icon', error);
            return '';
        }
    }

    /** Group shareable items into category sections: Project, each Forge kind with items, then Game & Editor Plugins. */
    _shareSections(designs, plugins) {
        const sections = [
            { id: 'project', items: designs.filter(d => d.kind === 'project'), heading: this._t('Project') }
        ];
        for (const [kind, spec] of Object.entries(RRWorkshopItems.KINDS)) {
            sections.push({
                id: kind,
                items: designs.filter(d => d.kind === kind),
                heading: this._t(spec.section || spec.label)
            });
        }
        sections.push(
            { id: 'plugin-game', items: plugins.filter(p => p.scope === 'game'), heading: this._t('Game Plugins'), compact: true },
            { id: 'plugin-editor', items: plugins.filter(p => p.scope === 'editor'), heading: this._t('Editor Plugins'), compact: true }
        );
        return sections.filter(section => section.items.length);
    }

    _sectionHead(label, count) {
        const heading = document.createElement('div');
        heading.className = 'rr-workshop-section-head';
        heading.innerHTML = `<span>${this._esc(label)}</span><span class="rr-workshop-section-count">${count}</span>`;
        return heading;
    }

    _renderShare() {
        const body = this.root.querySelector('.rr-workshop-body');
        // Organize by category: Project, each Forge tool's saved designs under its own heading, then Game & Editor Plugins
        // as compact cards (a project may hold dozens of plugins: they must not bury the designs).
        const plugins = typeof RRWorkshopPlugins !== 'undefined' ? RRWorkshopPlugins.listPlugins(this.projectPath) : [];
        const designs = [this._projectEntry()].concat(RRWorkshopItems.listDesigns(this.projectPath));
        const sections = this._shareSections(designs, plugins);
        const all = designs.concat(plugins);
        const published = RRWorkshopItems.readPublished(this.projectPath).items;
        const key = this.selected && RRWorkshopItems.designKey(this.selected);
        if (key && !all.some(d => RRWorkshopItems.designKey(d) === key)) this.selected = null;
        body.innerHTML = `<div class="rr-workshop-split"><div class="rr-workshop-sections"></div><div class="rr-workshop-form"></div></div>`;
        const column = body.querySelector('.rr-workshop-sections');
        const code = '<svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="8 6 2 12 8 18"></polyline><polyline points="16 6 22 12 16 18"></polyline></svg>';
        for (const section of sections) {
            if (section.heading) column.appendChild(this._sectionHead(section.heading, section.items.length));
            const grid = document.createElement('div');
            grid.className = 'rr-workshop-grid' + (section.compact ? ' is-compact' : '');
            grid.dataset.section = section.id;
            column.appendChild(grid);
            for (const design of section.items) {
                const shared = published[RRWorkshopItems.designKey(design)];
                const card = document.createElement('button');
                card.type = 'button';
                card.className = 'rr-workshop-card' + (section.compact ? ' is-compact' : '') + (key === RRWorkshopItems.designKey(design) ? ' is-active' : '');
                const src = design.picture ? RRForgeDesigns.picture(design.picture) : '';
                const blank = design.kind === 'plugin' ? `<span class="rr-workshop-nopic rr-workshop-codepic">${code}</span>` : '<span class="rr-workshop-nopic">?</span>';
                card.innerHTML = `${src ? `<img src="${src}" alt="">` : blank}
                    <span class="rr-workshop-card-text"><span class="rr-workshop-card-name"></span><span class="rr-workshop-card-sub"></span></span>${shared ? `<span class="rr-workshop-badge">${this._esc(this._t('Shared'))}</span>` : ''}`;
                card.querySelector('.rr-workshop-card-name').textContent = design.name;
                card.querySelector('.rr-workshop-card-sub').textContent = design.kind === 'plugin'
                    ? (design.author || this._kindLabel(design.kind, design.scope))
                    : (design.group || this._kindLabel(design.kind, design.scope));
                if (design.kind === 'plugin' && design.description) card.title = design.description;
                card.addEventListener('click', () => {
                    if (this.busy) return;
                    this.selected = design;
                    column.querySelectorAll('.rr-workshop-card').forEach(c => c.classList.toggle('is-active', c === card));
                    this._renderForm(body.querySelector('.rr-workshop-form'), design, published[RRWorkshopItems.designKey(design)]);
                });
                grid.appendChild(card);
            }
        }
        const form = body.querySelector('.rr-workshop-form');
        if (this.selected) this._renderForm(form, this.selected, published[key]);
        else form.innerHTML = `<div class="rr-workshop-hint">${this._esc(this._t('Pick the project, a plugin or a design to share it.'))}</div>`
            + (designs.length === 1 ? `<div class="rr-workshop-hint">${this._esc(this._t('Save Design in the Character Builder or the Prop Builder keeps a design here to share too.'))}</div>` : '');
    }

    _renderForm(form, design, shared) {
        const steam = window.RRSteam, online = !!(steam && steam.available());
        const vis = [['public', this._t('Public')], ['friends', this._t('Friends Only')], ['unlisted', this._t('Unlisted')], ['private', this._t('Private')]];
        form.innerHTML = `
            <label class="rr-workshop-field"><span>${this._esc(this._t('Title'))}</span><input class="rr-input" data-f="title" maxlength="128"></label>
            <label class="rr-workshop-field"><span>${this._esc(this._t('Description'))}</span><textarea class="rr-input" data-f="description" rows="5" maxlength="8000"></textarea></label>
            <label class="rr-workshop-field"><span>${this._esc(this._t('Who can see it'))}</span><select class="rr-select" data-f="visibility">${vis.map(([v, label]) => `<option value="${v}">${this._esc(label)}</option>`).join('')}</select></label>
            ${shared ? `<label class="rr-workshop-field"><span>${this._esc(this._t('What changed'))}</span><input class="rr-input" data-f="changeNote" maxlength="400"></label>` : ''}
            <div class="rr-workshop-field"><span>${this._esc(this._t('Workshop picture'))}</span>
                <div class="rr-workshop-picture"><img alt="" hidden><span class="rr-workshop-nopic">?</span></div>
                <div class="rr-workshop-picture-actions">
                    <button type="button" class="rr-button" data-act="picture">${this._esc(this._t('Choose Picture…'))}</button>
                    <button type="button" class="rr-button" data-act="default-picture" hidden>${this._esc(this._t('Use the Default'))}</button>
                </div>
                <p class="rr-workshop-hint">${this._esc(this._t('The picture Steam shows for it. Any picture works: it is resized to fit under Steam\'s 1 MB.'))}</p>
            </div>
            ${design.kind === 'project' ? `<p class="rr-workshop-hint">${this._esc(this._t('Shares the project\'s maps, database, pictures, audio, models and plugins. Saves and the engine files stay here; RPG Reactor adds its own engine when someone opens it.'))}</p>` : ''}
            ${design.kind === 'plugin' ? `<p class="rr-workshop-hint">${this._esc(this._t(design.scope === 'editor'
                ? 'Shares this editor plugin and the pictures, sounds and text files in its folder. It arrives turned off in the projects it is added to.'
                : 'Shares this game plugin\'s script. It arrives turned off in the projects it is added to.'))}</p><p class="rr-workshop-hint">${this._esc(this._t('Share only plugins you made or are allowed to share.'))}</p>` : ''}
            <p class="rr-workshop-terms">${this._esc(this._t(design.kind === 'project' ? 'By sharing this project you agree to the Steam Workshop terms.' : design.kind === 'plugin' ? 'By sharing this plugin you agree to the Steam Workshop terms.' : 'By sharing this design you agree to the Steam Workshop terms.'))} <button type="button" class="rr-workshop-link" data-act="terms">${this._esc(this._t('Steam Workshop terms'))}</button></p>
            <div class="rr-workshop-actions">
                <button type="button" class="rr-button rr-button-primary" data-act="publish"${online ? '' : ' disabled'}>${this._esc(shared ? this._t('Update on the Workshop') : this._t('Share on the Workshop'))}</button>
                ${shared ? `<button type="button" class="rr-button" data-act="view">${this._esc(this._t('View on Steam'))}</button>` : ''}
            </div>`;
        form.querySelector('[data-f="title"]').value = (shared && shared.title) || design.name;
        form.querySelector('[data-f="description"]').value = (shared && shared.description) || design.description || '';
        form.querySelector('[data-f="visibility"]').value = (shared && shared.visibility) || 'public';
        form.querySelector('[data-act="terms"]').addEventListener('click', () => steam && steam.openAgreement());
        const view = form.querySelector('[data-act="view"]');
        if (view) view.addEventListener('click', () => steam && steam.openItem(shared.id));
        form.querySelector('[data-act="publish"]').addEventListener('click', () => this._publish(design, shared, form));
        // The picture: the one chosen (kept in the project), else what the item would show anyway.
        const custom = this._customPicture(design, shared);
        const shown = custom ? RRForgeDesigns.picture(custom) : this._defaultPictureUrl(design);
        const img = form.querySelector('.rr-workshop-picture img'), none = form.querySelector('.rr-workshop-picture .rr-workshop-nopic');
        if (shown) { img.src = shown; img.hidden = false; none.hidden = true; }
        if (!custom && design.kind === 'plugin' && design.picture) {
            this._loadPluginDefaultPicture(design).then(url => {
                if (!url || !img.isConnected || this.selected !== design || this._customPicture(design, shared)) return;
                img.src = url; img.hidden = false; none.hidden = true;
            });
        }
        const keep = () => {
            const fields = {};
            form.querySelectorAll('[data-f]').forEach(el => { fields[el.dataset.f] = el.value; });
            this._renderForm(form, design, shared);
            form.querySelectorAll('[data-f]').forEach(el => { if (el.dataset.f in fields) el.value = fields[el.dataset.f]; });
        };
        form.querySelector('[data-act="picture"]').addEventListener('click', () => { if (!this.busy) this._choosePicture(design, keep); });
        const reset = form.querySelector('[data-act="default-picture"]');
        reset.hidden = !custom;
        reset.addEventListener('click', () => {
            if (this.busy) return;
            (this._pictureChoice || (this._pictureChoice = {}))[RRWorkshopItems.designKey(design)] = '';
            keep();
        });
    }

    async _publish(design, shared, form) {
        if (this.busy) return;
        const steam = window.RRSteam;
        if (!steam || !steam.available()) return;
        const value = f => { const el = form.querySelector(`[data-f="${f}"]`); return el ? el.value.trim() : ''; };
        const title = value('title') || design.name, description = value('description'), visibility = value('visibility') || 'public';
        const path = require('path'), fs = require('fs');
        let staged = null, uploaded = false;
        this.busy = true;
        form.querySelectorAll('button, input, textarea, select').forEach(el => { el.disabled = true; });
        this._progressStart(title);
        try {
            if (this._ownership) this.projectController.verifyProjectOwnership(this._ownership, { requireWrite: true });
            const stageRoot = path.join(typeof nw !== 'undefined' && nw.App && nw.App.dataPath ? nw.App.dataPath : require('os').tmpdir(), 'workshop-upload');
            if (design.kind === 'project') {
                // The bar says it is getting ready; let it be drawn before the copy holds the page.
                this._line('');
                await new Promise(resolve => setTimeout(resolve, 30));
                staged = RRWorkshopProjects.stage(stageRoot, this.projectPath, { title });
                staged.previewPath = await this._preview(design.picture, path.join(staged.folder, 'preview.jpg'));
            } else if (design.kind === 'plugin') {
                staged = RRWorkshopPlugins.stage(stageRoot, this.projectPath, design);
                staged.previewPath = await this._pluginPreview(design, path.join(staged.folder, 'preview.jpg'));
            } else {
                staged = RRWorkshopItems.stage(stageRoot, this.projectPath, design);
            }
            // A picture chosen for it goes up in place of the default, this time and on every update.
            const custom = this._customPicture(design, shared);
            if (custom) {
                staged.previewPath = path.join(staged.folder, 'custom-preview.jpg');
                fs.copyFileSync(custom, staged.previewPath);
            }
            const entry = { id: shared ? shared.id : '', title, description, visibility };
            if (custom) entry.picture = path.relative(this.projectPath, custom).split(path.sep).join('/');
            this._line('');
            const result = await steam.publish({
                itemId: entry.id || null, title, description, visibility,
                changeNote: value('changeNote'), contentPath: staged.contentPath, previewPath: staged.previewPath,
                tags: [design.kind === 'project' ? RRWorkshopProjects.TAG : design.kind === 'plugin' ? RRWorkshopPlugins.TAG : RRWorkshopItems.KINDS[design.kind].tag]
            }, {
                // Noted at once: a failed upload is tried again as an update of this item, not as a new one.
                onCreated: id => { entry.id = id; RRWorkshopItems.writePublished(this.projectPath, design, Object.assign({}, entry, { at: new Date().toISOString() })); },
                onProgress: p => this._progressUpdate(p)
            });
            uploaded = true;
            if (this._pictureChoice) delete this._pictureChoice[RRWorkshopItems.designKey(design)];
            entry.id = result.itemId;
            RRWorkshopItems.writePublished(this.projectPath, design, Object.assign({}, entry, { at: new Date().toISOString() }));
            window.RRAchievements?.earn('WORKSHOP_SHARE');
            if (design.kind === 'project') window.RRAchievements?.earn('WORKSHOP_PROJECT');
            this._line(this._t('{name} is on the Steam Workshop.', { name: title }), 'ok');
            if (result.needsAgreement && typeof RRDialog !== 'undefined') {
                const go = await RRDialog.confirm(this._t('The design is uploaded, but Steam keeps it hidden until you accept the Steam Workshop terms.'),
                    { title: this._t('Steam Workshop'), ok: this._t('Steam Workshop terms') });
                if (go) steam.openAgreement();
            }
        } catch (error) {
            console.error('[ForgeWorkshop] publish', error);
            this._line(this._t('{name} could not be shared: {error}', { name: design.name, error: (error && error.message) || String(error) }), 'error');
        } finally {
            this._progressEnd(uploaded, title);
            if (staged) try { fs.rmSync(staged.folder, { recursive: true, force: true }); } catch (_) {}
            this.busy = false;
            if (this.root && this.root.isConnected && this.tab === 'share') {
                const line = this.root.querySelector('.rr-workshop-line'), keep = line ? [line.textContent, line.className] : null;
                this._renderShare();
                if (keep) { line.textContent = keep[0]; line.className = keep[1]; }
            }
        }
    }

    // ── In-app Audio Auditioning (Music, Sound Effects, Voices) ──────────────

    /** Stop any active Workshop audio preview or pending on-demand preview download. */
    _stopAudio() {
        const cur = this._playing;
        this._playing = null;
        if (!cur) return;
        if (cur.abort) { try { cur.abort.abort(); } catch (_) {} }
        if (cur.source) {
            try { cur.source.onended = null; cur.source.stop(); } catch (_) {}
            try { cur.source.disconnect(); } catch (_) {}
        }
        if (cur.btn) {
            cur.btn.disabled = false;
            cur.btn.classList.remove('is-playing');
            cur.btn.textContent = '▶ ' + this._t('Play');
        }
    }

    /** Whether a Workshop item's tags indicate an audio-auditionable kind (Music, Sound, or Voice). */
    _tagsAreAudio(tags) {
        if (!Array.isArray(tags)) return false;
        return tags.some(t => /^(music|sound|voice)$/i.test(String(t || '').trim()));
    }

    /** Whether an already-read installed Workshop item can be auditioned directly in-app. */
    _canPlayRead(read) {
        if (!read || read instanceof Error) return false;
        if (read.kind === 'sound') return true;
        if (read.kind === 'music' || read.kind === 'voice') return !!RRWorkshopItems.audioFile(read);
        return false;
    }

    /** Read any Workshop folder into its descriptor (project, plugin, Forge design, or Error). */
    _readFolder(folder) {
        if (!folder) return new Error('Not downloaded yet.');
        const project = RRWorkshopProjects.readItem(folder);
        if (project) return project;
        const plugin = typeof RRWorkshopPlugins !== 'undefined' ? RRWorkshopPlugins.readItem(folder) : null;
        if (plugin) return plugin;
        return RRWorkshopItems.readItem(folder);
    }

    /** Play (or stop if already playing) a Music, Sound, or Voice Workshop item right inside the app. */
    async _playItem(id, btn, preRead = null) {
        if (this._playing && this._playing.id === id) { this._stopAudio(); return; }
        this._stopAudio();
        const abort = new AbortController();
        const state = { id, btn, abort, source: null };
        this._playing = state;
        btn.disabled = true;
        btn.textContent = '… ' + this._t('Loading');
        try {
            let read = preRead;
            if (!read) {
                const steam = window.RRSteam;
                if (!steam || !steam.available()) throw new Error(this._t('Steam is not available.'));
                const dl = await steam.ensureDownloaded(id, {
                    signal: abort.signal,
                    onProgress: p => {
                        if (this._playing !== state || !p.total) return;
                        const pct = Math.min(99, Math.round((p.current / p.total) * 100));
                        btn.textContent = `${pct}%`;
                    }
                });
                if (this._playing !== state) return;
                read = this._readFolder(dl.folder);
            }
            if (!read || read instanceof Error) throw (read instanceof Error ? read : new Error(this._t('This Workshop item could not be played.')));
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) throw new Error(this._t('Audio playback is not available here.'));
            if (!this._audioCtx || this._audioCtx.state === 'closed') this._audioCtx = new AudioCtx();
            if (this._audioCtx.state === 'suspended') await this._audioCtx.resume();
            let buffer = null;
            if (read.kind === 'sound') {
                const Sfx = (typeof SoundEffectGenerator !== 'undefined' && SoundEffectGenerator)
                    || window.SoundEffectGenerator
                    || (window.opener && window.opener.SoundEffectGenerator);
                if (!Sfx || typeof Sfx.renderRecipeBuffer !== 'function') throw new Error(this._t('Sound preview is not available here.'));
                buffer = await Sfx.renderRecipeBuffer(read.record.recipe);
            } else {
                const file = RRWorkshopItems.audioFile(read);
                if (!file) {
                    const msg = read.kind === 'voice'
                        ? this._t('This voice design was shared without an audio sample. Subscribe and open it in Voiceover Studio to try it.')
                        : this._t('No audio file was found in this Workshop item.');
                    this._line(msg);
                    if (this._playing === state) this._stopAudio();
                    return;
                }
                const bytes = require('fs').readFileSync(file);
                const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
                buffer = await this._audioCtx.decodeAudioData(ab);
            }
            if (this._playing !== state) return;
            const source = this._audioCtx.createBufferSource();
            source.buffer = buffer;
            source.connect(this._audioCtx.destination);
            state.source = source;
            btn.disabled = false;
            btn.classList.add('is-playing');
            btn.textContent = '■ ' + this._t('Stop');
            source.onended = () => { if (this._playing === state) this._stopAudio(); };
            source.start(0);
        } catch (error) {
            if (abort.signal.aborted) return;
            console.warn('[ForgeWorkshop] preview play', error);
            this._line(String((error && error.message) || error), 'error');
            if (this._playing === state) this._stopAudio();
        }
    }

    // ── Browse (in-app Steam Workshop catalog) ───────────────────────────────

    /** Category tag choices shown in the in-app Browse dropdown (matching Steamworks Type tags). */
    static browseCategories() {
        const items = [{ tag: '', label: 'All Categories' }, { tag: 'Project', label: 'Projects' }];
        for (const spec of Object.values(RRWorkshopItems.KINDS)) {
            items.push({ tag: spec.tag, label: spec.section || spec.label });
        }
        items.push({ tag: 'Game Plugin', label: 'Game Plugins' }, { tag: 'Editor Plugin', label: 'Editor Plugins' });
        return items;
    }

    async _renderBrowse() {
        const body = this.root.querySelector('.rr-workshop-body');
        const steam = window.RRSteam;
        if (!steam || !steam.available()) {
            body.innerHTML = `<div class="rr-workshop-empty">
                <div>${this._esc(this._t('Browse, listen to, and subscribe to community designs right here when RPG Reactor is opened from Steam.'))}</div>
                <div style="margin-top:10px;"><button type="button" class="rr-button" data-act="open-web">${this._esc(this._t('Open on Steam'))}</button></div>
            </div>`;
            body.querySelector('[data-act="open-web"]')?.addEventListener('click', () => steam && steam.openWorkshop());
            return;
        }
        const b = this._browse;
        const cats = ForgeWorkshop.browseCategories();
        const sorts = [
            ['popular', 'Popular'],
            ['trending', 'Trending'],
            ['recent', 'Most Recent'],
            ['subscribed', 'Most Subscribed'],
            ['updated', 'Recently Updated']
        ];
        body.innerHTML = `
            <div class="rr-workshop-browse-bar">
                <input type="search" class="rr-input rr-workshop-search" placeholder="${this._esc(this._t('Search Workshop...'))}" value="${this._esc(b.search)}">
                <select class="rr-select rr-workshop-cat">${cats.map(c => `<option value="${this._esc(c.tag)}"${c.tag === b.tag ? ' selected' : ''}>${this._esc(this._t(c.label))}</option>`).join('')}</select>
                <select class="rr-select rr-workshop-sort">${sorts.map(([id, label]) => `<option value="${id}"${id === b.sort ? ' selected' : ''}>${this._esc(this._t(label))}</option>`).join('')}</select>
                <button type="button" class="rr-button rr-button-primary" data-act="search">${this._esc(this._t('Search'))}</button>
                <button type="button" class="rr-button rr-workshop-use" data-act="refresh">${this._esc(this._t('Refresh'))}</button>
            </div>
            <div class="rr-workshop-list rr-workshop-browse-list"></div>
            <div class="rr-workshop-pager" hidden></div>`;
        const searchInput = body.querySelector('.rr-workshop-search');
        const catSelect = body.querySelector('.rr-workshop-cat');
        const sortSelect = body.querySelector('.rr-workshop-sort');
        const runQuery = (resetPage = true) => {
            this._stopAudio();
            b.search = searchInput.value.trim();
            b.tag = catSelect.value;
            b.sort = sortSelect.value;
            if (resetPage) b.page = 1;
            this._loadBrowse(body);
        };
        searchInput.addEventListener('keydown', e => { if (e.key === 'Enter') runQuery(true); });
        catSelect.addEventListener('change', () => runQuery(true));
        sortSelect.addEventListener('change', () => runQuery(true));
        body.querySelector('[data-act="search"]').addEventListener('click', () => runQuery(true));
        body.querySelector('[data-act="refresh"]').addEventListener('click', () => runQuery(false));
        this._loadBrowse(body);
    }

    async _loadBrowse(body) {
        const list = body.querySelector('.rr-workshop-browse-list');
        const pager = body.querySelector('.rr-workshop-pager');
        const steam = window.RRSteam;
        if (!list || !steam || !steam.available()) return;
        const ticket = ++this._browseTicket;
        list.innerHTML = `<div class="rr-workshop-empty">${this._esc(this._t('Loading Steam Workshop...'))}</div>`;
        pager.hidden = true;
        try {
            const subIds = new Set(steam.subscribed().map(s => s.id));
            const res = await steam.browse(this._browse);
            if (ticket !== this._browseTicket || !list.isConnected) return;
            list.innerHTML = '';
            if (!res.items.length) {
                list.innerHTML = `<div class="rr-workshop-empty">${this._esc(this._t('No Workshop items matched your search.'))}</div>`;
                return;
            }
            for (const item of res.items) list.appendChild(this._browseRow(item, subIds));
            const totalPages = Math.max(1, Math.ceil((res.total || res.items.length) / 50));
            if (totalPages > 1 || res.page > 1 || res.hasMore) {
                pager.hidden = false;
                pager.innerHTML = `
                    <button type="button" class="rr-button" data-act="prev"${res.page <= 1 ? ' disabled' : ''}>${this._esc(this._t('Previous'))}</button>
                    <span class="rr-workshop-pager-info">${this._esc(this._t('Page {page} of {pages}', { page: res.page, pages: totalPages }))}</span>
                    <button type="button" class="rr-button" data-act="next"${!res.hasMore ? ' disabled' : ''}>${this._esc(this._t('Next'))}</button>`;
                pager.querySelector('[data-act="prev"]').addEventListener('click', () => {
                    if (this._browse.page <= 1) return;
                    this._stopAudio();
                    this._browse.page--;
                    this._loadBrowse(body);
                });
                pager.querySelector('[data-act="next"]').addEventListener('click', () => {
                    if (!res.hasMore) return;
                    this._stopAudio();
                    this._browse.page++;
                    this._loadBrowse(body);
                });
            }
        } catch (error) {
            if (ticket !== this._browseTicket || !list.isConnected) return;
            console.warn('[ForgeWorkshop] browse', error);
            list.innerHTML = `<div class="rr-workshop-empty">${this._esc(this._t('Could not load the Steam Workshop: {error}', { error: (error && error.message) || String(error) }))}</div>`;
        }
    }

    /** Clean inline SVG glyph for a Workshop category when an item has no preview image yet. */
    _placeholderIcon(tagsOrKind) {
        const list = Array.isArray(tagsOrKind) ? tagsOrKind.map(t => String(t || '').toLowerCase()) : [String(tagsOrKind || '').toLowerCase()];
        const has = (...names) => list.some(t => names.includes(t));
        const svg = body => `<span class="rr-workshop-nopic rr-workshop-kindpic" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${body}</svg></span>`;
        if (has('music')) return svg('<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>');
        if (has('voice')) return svg('<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="17" x2="12" y2="21"/><line x1="8" y1="21" x2="16" y2="21"/>');
        if (has('sound')) return svg('<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/>');
        if (has('prop', 'prop3d')) return svg('<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>');
        if (has('assembly', 'assembly3d')) return svg('<path d="M12 3l6.5 3.6v7.2L12 17.4l-6.5-3.6V6.6z"/><path d="M12 10.2l6.5-3.6M12 10.2v7.2M12 10.2L5.5 6.6"/><path d="M3 16.5l4 2.2v3.3l-4-2.2zM21 16.5l-4 2.2v3.3l4-2.2z"/>');
        if (has('character', 'character3d')) return svg('<circle cx="12" cy="7" r="4"/><path d="M5.5 21a6.5 6.5 0 0 1 13 0"/>');
        if (has('animation', 'effect', 'effekseer')) return svg('<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>');
        if (has('icon')) return svg('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>');
        if (has('project')) return svg('<circle cx="12" cy="12" r="9"/><line x1="3" y1="12" x2="21" y2="12"/><path d="M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18"/>');
        return svg('<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>');
    }

    _browseRow(item, subIds) {
        const steam = window.RRSteam;
        const row = document.createElement('div');
        row.className = 'rr-workshop-row rr-workshop-browse-row';
        const subscribed = subIds.has(item.id);
        const canAudio = this._tagsAreAudio(item.tags);
        const isProject = item.tags.some(t => /^project$/i.test(String(t || '')));
        const src = /^https:\/\//.test(item.previewUrl || '') ? item.previewUrl : '';
        const tagsHtml = item.tags.map(tag => `<span class="rr-workshop-tag">${this._esc(this._t(tag))}</span>`).join('');
        const statsParts = [];
        if (item.subscriptions > 0) statsParts.push(this._t('{n} subscribers', { n: item.subscriptions }));
        if (item.upvotes > 0) statsParts.push(`👍 ${item.upvotes}`);
        const snippet = String(item.description || '').replace(/\s+/g, ' ').trim().slice(0, 140);
        row.innerHTML = `${src ? `<img alt="">` : this._placeholderIcon(item.tags)}
            <div class="rr-workshop-row-text">
                <div class="rr-workshop-row-head">
                    <div class="rr-workshop-row-title"></div>
                    ${tagsHtml ? `<div class="rr-workshop-tags">${tagsHtml}</div>` : ''}
                </div>
                ${statsParts.length ? `<div class="rr-workshop-row-sub"></div>` : ''}
                ${snippet ? '<div class="rr-workshop-row-desc"></div>' : ''}
            </div>
            <div class="rr-workshop-actions">
                ${canAudio ? `<button type="button" class="rr-button rr-workshop-play" data-act="play">▶ ${this._esc(this._t('Play'))}</button>` : ''}
                <button type="button" class="rr-button${subscribed ? ' is-subscribed' : ' rr-button-primary'}" data-act="sub">${this._esc(subscribed ? '✓ ' + this._t('Subscribed') : this._t('Subscribe'))}</button>
                <button type="button" class="rr-button rr-workshop-use" data-act="use">${this._esc(this._t(isProject ? 'Open as New Project' : 'Add to Project'))}</button>
                <button type="button" class="rr-button rr-workshop-ghost" data-act="view">${this._esc(this._t('View on Steam'))}</button>
            </div>`;
        if (src) row.querySelector('img').src = src;
        row.querySelector('.rr-workshop-row-title').textContent = item.title || item.id;
        if (statsParts.length) row.querySelector('.rr-workshop-row-sub').textContent = statsParts.join(' · ');
        if (snippet) row.querySelector('.rr-workshop-row-desc').textContent = snippet;

        const playBtn = row.querySelector('[data-act="play"]');
        if (playBtn) playBtn.addEventListener('click', () => this._playItem(item.id, playBtn));

        const subBtn = row.querySelector('[data-act="sub"]');
        subBtn.addEventListener('click', async () => {
            subBtn.disabled = true;
            try {
                if (subIds.has(item.id)) {
                    await steam.unsubscribe(item.id);
                    subIds.delete(item.id);
                    subBtn.classList.remove('is-subscribed');
                    subBtn.classList.add('rr-button-primary');
                    subBtn.textContent = this._t('Subscribe');
                    this._line(this._t('Unsubscribed from {name}.', { name: item.title || item.id }));
                } else {
                    await steam.subscribe(item.id);
                    subIds.add(item.id);
                    subBtn.classList.add('is-subscribed');
                    subBtn.classList.remove('rr-button-primary');
                    subBtn.textContent = '✓ ' + this._t('Subscribed');
                    this._line(this._t('Subscribed to {name}.', { name: item.title || item.id }), 'ok');
                }
            } catch (error) {
                this._line(String((error && error.message) || error), 'error');
            } finally {
                subBtn.disabled = false;
            }
        });

        const useBtn = row.querySelector('[data-act="use"]');
        useBtn.addEventListener('click', async () => {
            useBtn.disabled = true;
            const prevLabel = useBtn.textContent;
            useBtn.textContent = this._t('Downloading...');
            try {
                if (!subIds.has(item.id)) {
                    await steam.subscribe(item.id);
                    subIds.add(item.id);
                    subBtn.classList.add('is-subscribed');
                    subBtn.classList.remove('rr-button-primary');
                    subBtn.textContent = '✓ ' + this._t('Subscribed');
                }
                const dl = await steam.ensureDownloaded(item.id);
                const read = this._readFolder(dl.folder);
                if (!read || read instanceof Error) {
                    this._line(read instanceof Error ? this._readError(read) : this._t('This Workshop item is not a Forge design.'), 'error');
                    return;
                }
                if (read.kind === 'project') await this._openProject(read);
                else if (read.kind === 'plugin') await this._addPlugin(read);
                else this._add(read);
            } catch (error) {
                this._line(String((error && error.message) || error), 'error');
            } finally {
                useBtn.disabled = false;
                useBtn.textContent = prevLabel;
            }
        });

        row.querySelector('[data-act="view"]').addEventListener('click', () => steam.openItem(item.id));
        return row;
    }

    // ── From the Workshop ────────────────────────────────────────────────────

    /** Read an installed Workshop item once into its parsed descriptor (project, plugin, Forge design, Error, or null). */
    _readSubscribed(item) {
        if (!item || !item.installed) return null;
        return this._readFolder(item.folder);
    }

    /** Group subscribed items into the same category sections as Share (Projects, each Forge kind, Plugins, Other). */
    _subscribedSections(entries) {
        const categoryOf = ({ read }) => {
            if (!read || read instanceof Error) return 'other';
            if (read.kind === 'project') return 'project';
            if (read.kind === 'plugin') return read.scope === 'editor' ? 'plugin-editor' : 'plugin-game';
            return RRWorkshopItems.KINDS[read.kind] ? read.kind : 'other';
        };
        const order = [{ id: 'project', heading: this._t('Projects') }];
        for (const [kind, spec] of Object.entries(RRWorkshopItems.KINDS)) {
            order.push({ id: kind, heading: this._t(spec.section || spec.label) });
        }
        order.push(
            { id: 'plugin-game', heading: this._t('Game Plugins') },
            { id: 'plugin-editor', heading: this._t('Editor Plugins') },
            { id: 'other', heading: this._t('Other') }
        );
        const buckets = new Map(order.map(s => [s.id, []]));
        for (const entry of entries) buckets.get(categoryOf(entry)).push(entry);
        return order.map(s => ({ id: s.id, heading: s.heading, items: buckets.get(s.id) })).filter(s => s.items.length);
    }

    async _renderSubscribed() {
        const body = this.root.querySelector('.rr-workshop-body');
        const steam = window.RRSteam;
        if (!steam || !steam.available()) {
            body.innerHTML = `<div class="rr-workshop-empty">${this._esc(this._t('Designs you subscribe to on the Steam Workshop show here when RPG Reactor is opened from Steam.'))}</div>`;
            return;
        }
        body.innerHTML = `<div class="rr-workshop-subbar"><button type="button" class="rr-button" data-act="refresh">${this._esc(this._t('Refresh'))}</button></div><div class="rr-workshop-list"></div>`;
        body.querySelector('[data-act="refresh"]').addEventListener('click', () => this._renderSubscribed());
        const list = body.querySelector('.rr-workshop-list');
        let items = [];
        try { items = steam.subscribed(); } catch (error) { this._line(String(error && error.message || error), 'error'); }
        if (!items.length) {
            list.innerHTML = `<div class="rr-workshop-empty">${this._esc(this._t('You have not subscribed to anything yet. Browse the Workshop and press Subscribe on the designs, plugins and projects you want.'))}</div>`;
            return;
        }
        let info = {};
        try { info = await steam.details(items.map(i => i.id)); } catch (error) { console.warn('[ForgeWorkshop] details', error); }
        if (!list.isConnected) return;
        const entries = items.map(item => ({ item, info: info[item.id] || {}, read: this._readSubscribed(item) }));
        for (const section of this._subscribedSections(entries)) {
            const wrap = document.createElement('div');
            wrap.className = 'rr-workshop-sub-section';
            wrap.dataset.section = section.id;
            const head = this._sectionHead(section.heading, section.items.length);
            wrap.appendChild(head);
            for (const entry of section.items) wrap.appendChild(this._subscribedRow(entry.item, entry.info, entry.read, wrap, head));
            list.appendChild(wrap);
        }
    }

    _subscribedRow(item, info, preRead, sectionEl = null, headEl = null) {
        const steam = window.RRSteam;
        const row = document.createElement('div');
        row.className = 'rr-workshop-row';
        const read = preRead !== undefined ? preRead : this._readSubscribed(item);
        const ok = read && !(read instanceof Error);
        let src = ok && read.preview ? RRForgeDesigns.picture(read.preview) : '';
        if (!src && /^https:\/\//.test(info.previewUrl || '')) src = info.previewUrl;
        const status = !item.installed ? (item.downloading ? this._t('Downloading...') : this._t('Not downloaded yet.'))
            : ok ? this._kindLabel(read.kind, read.scope) + (read.kind === 'plugin' && read.author ? ' · ' + read.author : '') : this._readError(read);
        const canPlay = ok && this._canPlayRead(read);
        row.innerHTML = `${src ? `<img alt="">` : this._placeholderIcon(ok ? read.kind : (info.tags || []))}
            <div class="rr-workshop-row-text"><div class="rr-workshop-row-title"></div><div class="rr-workshop-row-sub"></div></div>
            <div class="rr-workshop-actions">
                ${canPlay ? `<button type="button" class="rr-button rr-workshop-play" data-act="play">▶ ${this._esc(this._t('Play'))}</button>` : ''}
                ${ok && read.kind === 'project' ? `<button type="button" class="rr-button rr-button-primary" data-act="open">${this._esc(this._t('Open as New Project'))}</button>` : ''}
                ${ok && read.kind !== 'project' ? `<button type="button" class="rr-button rr-button-primary" data-act="add">${this._esc(this._t('Add to Project'))}</button>` : ''}
                ${!item.installed ? `<button type="button" class="rr-button rr-workshop-use" data-act="download">${this._esc(this._t('Download'))}</button>` : ''}
                <button type="button" class="rr-button rr-workshop-ghost" data-act="view">${this._esc(this._t('View on Steam'))}</button>
                <button type="button" class="rr-button rr-workshop-ghost" data-act="unsubscribe">${this._esc(this._t('Unsubscribe'))}</button>
            </div>`;
        if (src) row.querySelector('img').src = src;
        row.querySelector('.rr-workshop-row-title').textContent = info.title || (ok ? read.name : item.id);
        row.querySelector('.rr-workshop-row-sub').textContent = status;
        const on = (act, fn) => { const b = row.querySelector(`[data-act="${act}"]`); if (b) b.addEventListener('click', fn); };
        on('play', e => this._playItem(item.id, e.currentTarget, read));
        on('view', () => steam.openItem(item.id));
        on('download', () => { steam.download(item.id); this._line(this._t('Steam is downloading it. Press Refresh in a moment.')); });
        on('unsubscribe', async () => {
            try {
                await steam.unsubscribe(item.id);
                row.remove();
                if (sectionEl) {
                    const left = sectionEl.querySelectorAll('.rr-workshop-row').length;
                    if (!left) sectionEl.remove();
                    else if (headEl) { const c = headEl.querySelector('.rr-workshop-section-count'); if (c) c.textContent = String(left); }
                }
            } catch (error) { this._line(String(error && error.message || error), 'error'); }
        });
        on('add', () => read.kind === 'plugin' ? this._addPlugin(read) : this._add(read));
        on('open', () => this._openProject(read));
        return row;
    }

    /** Why a subscribed item can't be used, in the editor's language (RRWorkshopItems.readItem answers in English). */
    _readError(error) {
        if (/plugin needs a newer/.test(error.message)) return this._t('This plugin needs a newer RPG Reactor.');
        if (/plugin/.test(error.message)) return this._t('This Workshop item is not a plugin RPG Reactor can add.');
        if (/project needs a newer/.test(error.message)) return this._t('This project needs a newer RPG Reactor.');
        if (/project/.test(error.message)) return this._t('This Workshop item is not a project RPG Reactor can open.');
        return /newer/.test(error.message) ? this._t('This design needs a newer RPG Reactor.') : this._t('This Workshop item is not a Forge design.');
    }

    /**
     * A subscribed project, copied into a folder of the user's choosing as a project of their own (its plugins
     * turned off), given the editor's engine, and opened.
     */
    async _openProject(item) {
        if (this.busy) return;
        const pc = this.projectController, pm = pc?.projectManager;
        if (!pc || !pm || typeof RRFolderPicker === 'undefined') return;
        const title = this._t('Open as New Project');
        const go = await RRDialog.confirm(this._t('{name} is someone else\'s project. Its plugins come in turned off: turn on the ones you trust in the Plugin Manager. Its events can run scripts when you playtest, as in any game you download.', { name: item.name }),
            { title: this._t('Open as New Project'), ok: this._t('Choose a Folder') });
        if (!go || !await pc.confirmUnsavedChanges()) return;
        const base = await RRFolderPicker.pick({ title, startIn: require('os').homedir() });
        if (!base) return;
        const path = require('path'), fs = require('fs');
        let name = item.name, destination = path.join(base, name);
        for (let n = 2; fs.existsSync(destination); n++) destination = path.join(base, name = `${item.name} ${n}`);
        this.busy = true;
        this._line(this._t('Copying {name}...', { name }));
        try {
            await new Promise(resolve => setTimeout(resolve, 30));
            RRWorkshopProjects.copyInto(item, destination);
            if (!fs.existsSync(path.join(destination, 'project.rpgreactor')) && !fs.existsSync(path.join(destination, 'game.rmmzproject')) && !fs.existsSync(path.join(destination, 'Game.rpgproject'))) {
                (window.RRWriteFileAtomicSync || ((io, file, text) => io.writeFileSync(file, text)))(fs, path.join(destination, 'project.rpgreactor'), JSON.stringify({ name, engine: 'RPG Reactor' }, null, 2) + '\n');
            }
            fs.writeFileSync(path.join(destination, 'index.html'), pm.getStarterIndexHtml(name, { mvCompat: item.mvCompat }));
            const installed = await pm.installReactorRuntime(destination, name);
            if (!installed.ok) throw new Error(installed.error);
            this.busy = false;
            await pc.openProjectAtPath(destination);
        } catch (error) {
            console.error('[ForgeWorkshop] open project', error);
            this._line(this._t('{name} could not be opened: {error}', { name: item.name, error: (error && error.message) || String(error) }), 'error');
        } finally {
            this.busy = false;
        }
    }

    /**
     * A subscribed plugin into the project, turned off: said first that it is code, asked before an older copy of the
     * same name is written over. The Plugin Manager must hold no unsaved changes (its save would undo the listing).
     */
    async _addPlugin(item) {
        if (this.busy) return;
        const app = this._app(), manager = app && app.pluginManager;
        if (manager && typeof manager.isDirty === 'function' && manager.isDirty()) {
            this._line(this._t('The Plugin Manager has changes that are not saved. Save or discard them, then add the plugin.'), 'error');
            return;
        }
        const kind = this._kindLabel('plugin', item.scope);
        const warn = item.scope === 'editor'
            ? 'An editor plugin runs inside RPG Reactor with access to your files. {name} comes in turned off: turn it on in the Plugin Manager (Editor Plugins) only if you trust who made it.'
            : 'A game plugin runs in your game and in playtests. {name} comes in turned off: turn it on in the Plugin Manager only if you trust who made it.';
        if (!await RRDialog.confirm(this._t(warn, { name: item.name }), { title: kind, ok: this._t('Add to Project') })) return;
        try {
            if (this._ownership) this.projectController.verifyProjectOwnership(this._ownership, { requireWrite: true });
            let result = RRWorkshopPlugins.importPlugin(this.projectPath, item);
            if (result.status === 'exists') {
                const replace = await RRDialog.confirm(this._t('This project already has a plugin named {name} that differs from the Workshop\'s. Replace it with the Workshop\'s version? Its place and settings in the plugin list are kept.', { name: item.name }),
                    { title: kind, ok: this._t('Replace') });
                if (!replace) { this._line(this._t('{name} was left as it was.', { name: item.name })); return; }
                result = RRWorkshopPlugins.importPlugin(this.projectPath, item, { replace: true });
            }
            window.RRAchievements?.earn('WORKSHOP_ADD');
            // A Plugin Manager already open shows the list as it now is.
            try { if (manager && manager.container && typeof manager.loadPlugins === 'function') await manager.loadPlugins(); } catch (_) {}
            const said = result.status === 'same' ? '{name} is already in the project, as it is on the Workshop.'
                : result.status === 'replaced' ? '{name} is updated in the project.' : '{name} is in the project, turned off. Turn it on in the Plugin Manager.';
            this._line(this._t(said, { name: item.name }), 'ok');
            const line = this.root && this.root.querySelector('.rr-workshop-line');
            if (line && app && typeof app.showPluginManager === 'function') {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'rr-button rr-workshop-open-design';
                button.textContent = this._t('Open the Plugin Manager');
                button.addEventListener('click', async () => {
                    app.showPluginManager();
                    // On the tab the plugin is listed in.
                    const shown = app.pluginManager;
                    if (shown && shown.scope !== item.scope && typeof shown.switchScope === 'function') await shown.switchScope(item.scope);
                });
                line.appendChild(document.createTextNode(' '));
                line.appendChild(button);
            }
        } catch (error) {
            console.error('[ForgeWorkshop] add plugin', error);
            this._line(this._t('{name} could not be added: {error}', { name: item.name, error: (error && error.message) || String(error) }), 'error');
        }
    }

    /** After Add to Project: a button on the status line that opens the design in its own Forge tool. */
    _openButton(added, builder) {
        const line = this.root && this.root.querySelector('.rr-workshop-line');
        const kind = RRWorkshopItems.KINDS[added.kind];
        const forge = window.reactor?.forgeManager || window.opener?.reactor?.forgeManager;
        if (!line || !kind || !forge) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'rr-button rr-workshop-open-design';
        button.textContent = this._t('Open in {builder}', { builder });
        button.addEventListener('click', () => {
            this._cancelOpenPoll();
            const from = forge.activeToolId, projectPath = this.projectPath, started = Date.now();
            this._openPollTarget = kind.tool;
            this._openPollForge = forge;
            forge.openTool(kind.tool);
            // The tool is made as it opens; when another tool first asks whether to drop its work, that comes later.
            const tryOpen = () => {
                this._openPollTimer = null;
                if (this._openPollTarget !== kind.tool || this._openPollForge !== forge) return;
                const currentProject = (this.projectController?.getCurrentProject?.() || this.projectController?.currentProject)?.path || null;
                if (projectPath && currentProject !== projectPath) { this._cancelOpenPoll(); return; }
                if (forge.workspaceModal && forge.workspaceModal.style && forge.workspaceModal.style.display === 'none') { this._cancelOpenPoll(); return; }
                if (forge.activeToolId !== kind.tool && forge.activeToolId !== from) { this._cancelOpenPoll(); return; }
                const tool = forge.activeToolId === kind.tool ? forge[kind.getter] : null;
                const open = tool && (tool.openDesign || tool._openDesign);
                if (typeof open === 'function') { this._cancelOpenPoll(); open.call(tool, added.group, added.name); }
                else if (Date.now() - started < 60000) this._openPollTimer = setTimeout(tryOpen, 300);
                else this._cancelOpenPoll();
            };
            tryOpen();
        });
        line.appendChild(document.createTextNode(' '));
        line.appendChild(button);
    }

    _add(item) {
        try {
            if (this._ownership) this.projectController.verifyProjectOwnership(this._ownership, { requireWrite: true });
            const added = RRWorkshopItems.importItem(this.projectPath, item);
            window.RRAchievements?.earn('WORKSHOP_ADD');
            const menu = RRWorkshopItems.KINDS[added.kind]?.menu;
            const builder = window.I18n && menu ? window.I18n.t(menu) : added.kind;
            this._line(this._t('{name} is in the project. Open it from Open in the {builder}, in the Workshop group.', { name: added.name, builder }), 'ok');
            this._openButton(added, builder);
        } catch (error) {
            console.error('[ForgeWorkshop] add', error);
            this._line(this._t('{name} could not be added: {error}', { name: item.name, error: (error && error.message) || String(error) }), 'error');
        }
    }
}

if (typeof module !== 'undefined' && module.exports) module.exports = ForgeWorkshop;
