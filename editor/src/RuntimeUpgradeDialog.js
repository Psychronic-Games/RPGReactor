/**
 * RuntimeUpgradeDialog - asked when an RPG Maker MV or MZ project opens that still plays on
 * RPG Maker's runtime (and from Build › Install Reactor Runtime… on one). It offers the
 * RPG Reactor runtime, says what keeping RPG Maker's costs, and offers a backup of the whole
 * project first: a zip beside the project folder, a copy of the folder, or none. The backup
 * and the install run inside the dialog with a progress bar; a backup can be stopped.
 *
 *   await RRRuntimeUpgradeDialog.show({ projectName, engine, zipPath, folderPath, measure, upgrade, declineLabel })
 *     -> { upgraded: true, result } | { upgraded: false }
 *
 * measure()                         resolves { files, bytes } for the size line, or null
 * upgrade(backup, report, stopped)  does the work: backup is "zip", "folder" or "none";
 *                                   report(fraction, status) moves the bar; stopped() is true
 *                                   once Stop was pressed. Resolves { ok, error, stopped, ... }.
 */
(function (root) {
    'use strict';

    const tt = text => (root.I18n && typeof root.I18n.tText === 'function') ? root.I18n.tText(text) : text;
    const fill = (text, values) => Object.keys(values).reduce((out, key) => out.split(`{${key}}`).join(values[key]), text);

    /** 1.7 GB, 312 MB, 48 KB. */
    function formatBytes(bytes) {
        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        let value = Math.max(0, Number(bytes) || 0), unit = 0;
        while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
        return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
    }

    function show(options = {}) {
        const doc = root.document;
        const engine = options.engine || 'RPG Maker';
        const project = options.projectName || '';
        const previouslyFocused = doc.activeElement;

        const overlay = doc.createElement('div');
        overlay.id = 'rr-runtime-upgrade-dialog';
        overlay.className = 'rr-modal-overlay rr-dialog-overlay';
        const modal = doc.createElement('div');
        modal.className = 'rr-modal rr-runtime-upgrade';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'rr-runtime-upgrade-title');

        const header = doc.createElement('div');
        header.className = 'rr-modal-header';
        const titleEl = doc.createElement('div');
        titleEl.id = 'rr-runtime-upgrade-title';
        titleEl.className = 'rr-modal-title';
        titleEl.textContent = tt('Upgrade to the RPG Reactor Runtime?');
        const closeButton = doc.createElement('button');
        closeButton.type = 'button';
        closeButton.className = 'rr-modal-close';
        closeButton.textContent = '×';
        header.append(titleEl, closeButton);

        const body = doc.createElement('div');
        body.className = 'rr-modal-body rr-accent-scrollbar';
        const paragraph = (text, className) => {
            const p = doc.createElement('p');
            p.className = className || 'rr-runtime-upgrade-text';
            p.textContent = text;
            return p;
        };
        const intro = paragraph(fill(tt('{project} still plays on the {engine} runtime. RPG Reactor can install its own runtime in its place, so playtests and exported games run on the RPG Reactor engine. Your maps, database, plugins and other files stay as they are.'), { project, engine }));
        const warning = paragraph(fill(tt('If you keep the {engine} runtime, you can still edit the project, but playtests and exported games run on RPG Maker\'s engine, and features that need RPG Reactor\'s will not work in them: 3D maps, lighting and shadows, image layers and the rest. You can upgrade later with {menu}.'), { engine, menu: options.menuPath || 'Build › Install Reactor Runtime' }), 'rr-runtime-upgrade-warning');

        const fieldset = doc.createElement('fieldset');
        fieldset.className = 'rr-runtime-upgrade-backup';
        const legend = doc.createElement('legend');
        legend.textContent = tt('Back up the project first');
        fieldset.appendChild(legend);
        const sizeEl = doc.createElement('div');
        sizeEl.className = 'rr-runtime-upgrade-note';
        sizeEl.textContent = tt('Measuring the project…');
        const radios = {};
        const choice = (value, label, note) => {
            const row = doc.createElement('label');
            row.className = 'rr-runtime-upgrade-choice';
            const radio = doc.createElement('input');
            radio.type = 'radio';
            radio.name = 'rr-runtime-upgrade-backup';
            radio.value = value;
            radio.id = `rr-runtime-upgrade-${value}`;
            radios[value] = radio;
            const text = doc.createElement('span');
            const strong = doc.createElement('span');
            strong.className = 'rr-runtime-upgrade-choice-label';
            strong.textContent = label;
            const small = doc.createElement('span');
            small.className = 'rr-runtime-upgrade-note';
            small.textContent = note;
            text.append(strong, small);
            row.append(radio, text);
            fieldset.appendChild(row);
        };
        choice('zip', tt('Save a zip of the whole project'), options.zipPath || '');
        choice('folder', tt('Copy the project folder'), options.folderPath || '');
        choice('none', tt('No backup'), tt('RPG Maker\'s runtime files are still kept in rpgmaker-runtime-backup.zip in the project folder.'));
        radios.zip.checked = true;
        fieldset.appendChild(sizeEl);

        const progress = doc.createElement('div');
        progress.className = 'rr-runtime-upgrade-progress';
        progress.hidden = true;
        const statusEl = doc.createElement('div');
        statusEl.className = 'rr-runtime-upgrade-status';
        statusEl.setAttribute('role', 'status');
        const track = doc.createElement('div');
        track.className = 'rr-runtime-upgrade-track';
        track.setAttribute('role', 'progressbar');
        track.setAttribute('aria-valuemin', '0');
        track.setAttribute('aria-valuemax', '100');
        const bar = doc.createElement('div');
        bar.className = 'rr-runtime-upgrade-bar';
        track.appendChild(bar);
        progress.append(statusEl, track);

        const errorEl = doc.createElement('div');
        errorEl.className = 'rr-dialog-problem rr-runtime-upgrade-error';
        errorEl.setAttribute('role', 'alert');

        body.append(intro, warning, fieldset, progress, errorEl);

        const footer = doc.createElement('div');
        footer.className = 'rr-modal-footer';
        const keepButton = doc.createElement('button');
        keepButton.type = 'button';
        keepButton.id = 'rr-runtime-upgrade-keep';
        keepButton.className = 'rr-btn-secondary';
        const keepLabel = options.declineLabel || fill(tt('Keep the {engine} Runtime'), { engine });
        keepButton.textContent = keepLabel;
        const upgradeButton = doc.createElement('button');
        upgradeButton.type = 'button';
        upgradeButton.id = 'rr-runtime-upgrade-run';
        upgradeButton.className = 'rr-button-primary';
        upgradeButton.textContent = tt('Upgrade');
        footer.append(keepButton, upgradeButton);
        closeButton.setAttribute('aria-label', keepLabel);

        modal.append(header, body, footer);
        overlay.appendChild(modal);

        return new Promise(resolve => {
            let settled = false, working = false, stopRequested = false, trap = null;
            const finish = value => {
                if (settled) return;
                settled = true;
                doc.removeEventListener('keydown', onKey, true);
                overlay.remove();
                if (trap) { trap.leave?.(); trap.dispose?.(); }
                else if (previouslyFocused && previouslyFocused.isConnected !== false && typeof previouslyFocused.focus === 'function') previouslyFocused.focus();
                resolve(value);
            };
            const setWorking = on => {
                working = on;
                upgradeButton.disabled = on;
                closeButton.disabled = on;
                for (const radio of Object.values(radios)) radio.disabled = on;
                keepButton.textContent = on ? tt('Stop') : keepLabel;
                keepButton.disabled = false;
            };
            const report = (fraction, status) => {
                const percent = Math.max(0, Math.min(100, Math.round((Number(fraction) || 0) * 100)));
                bar.style.width = `${percent}%`;
                track.setAttribute('aria-valuenow', String(percent));
                if (status) statusEl.textContent = status;
            };
            const decline = () => {
                if (working) {
                    // Stops a backup; the install itself is a few seconds of copying and runs to its end.
                    stopRequested = true;
                    keepButton.disabled = true;
                    statusEl.textContent = tt('Stopping…');
                    return;
                }
                finish({ upgraded: false });
            };
            const run = async () => {
                if (working) return;
                const backup = Object.keys(radios).find(key => radios[key].checked) || 'zip';
                errorEl.textContent = '';
                stopRequested = false;
                progress.hidden = false;
                report(0, '');
                setWorking(true);
                let result;
                try {
                    result = await options.upgrade(backup, report, () => stopRequested);
                } catch (error) {
                    result = { ok: false, error: error.message || String(error) };
                }
                if (result && result.ok) { finish({ upgraded: true, result }); return; }
                setWorking(false);
                progress.hidden = true;
                errorEl.textContent = result && result.stopped
                    ? tt('The backup was stopped. Nothing was changed.')
                    : (result && result.error) || tt('The upgrade did not finish.');
                upgradeButton.focus();
            };
            function onKey(event) {
                if (event.key !== 'Escape' || settled) return;
                event.preventDefault();
                event.stopImmediatePropagation();
                if (!working && !event.repeat) decline();
            }

            closeButton.addEventListener('click', () => { if (!working) decline(); });
            keepButton.addEventListener('click', decline);
            upgradeButton.addEventListener('click', run);
            doc.addEventListener('keydown', onKey, true);
            doc.body.appendChild(overlay);
            const keys = root.RRKeyboardNavigation;
            if (keys && typeof keys.modal === 'function') {
                trap = keys.modal(overlay, { container: () => modal });
                trap?.enter?.(upgradeButton);
            } else {
                upgradeButton.focus();
            }

            if (typeof options.measure === 'function') {
                Promise.resolve().then(options.measure).then(size => {
                    if (settled) return;
                    sizeEl.textContent = size
                        ? fill(tt('The project holds {count} files, {size} in all.'), { count: Number(size.files).toLocaleString(), size: formatBytes(size.bytes) })
                        : '';
                }, () => { if (!settled) sizeEl.textContent = ''; });
            } else {
                sizeEl.textContent = '';
            }
        });
    }

    const api = { show, formatBytes };
    root.RRRuntimeUpgradeDialog = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
