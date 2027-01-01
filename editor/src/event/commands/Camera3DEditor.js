/**
 * Change 3D Camera — a Reactor event command.
 *
 * Stored as an MZ plugin command (code 357, plugin "RPGReactor", command
 * "ChangeCamera3D"), so the data stays loadable everywhere and a stock MZ
 * runtime ignores it. The runtime (`reactor_3d.js`) moves the 3D map
 * camera to the chosen mode, eased over the duration. A blank number means
 * the mode's own value.
 */
class Camera3DEditor {
    constructor() {
        this.modes = ['fixed', 'topDown', 'isometric', 'thirdPerson', 'firstPerson'];
    }

    _t(key, params) {
        return window.I18n ? window.I18n.t(key, params) : key;
    }

    static modeLabelKey(mode) {
        return `cam3d.mode.${mode}`;
    }

    /** The mode defaults the runtime uses, for placeholders. */
    static modeDefaults(mode) {
        const table = {
            fixed: { pitch: 55, yaw: 0, fov: 30, distance: '' },
            topDown: { pitch: 89, yaw: 0, fov: 30, distance: '' },
            isometric: { pitch: 35.264, yaw: 45, fov: 15, distance: '' },
            thirdPerson: { pitch: 25, yaw: 0, fov: 45, distance: 8 },
            firstPerson: { pitch: 0, yaw: 0, fov: 70, distance: 0 }
        };
        return table[mode] || table.fixed;
    }

    static normalizeMode(value) {
        const modes = ['fixed', 'topDown', 'isometric', 'thirdPerson', 'firstPerson'];
        const key = String(value || '').toLowerCase().replace(/[\s_-]/g, '');
        return modes.find(mode => mode.toLowerCase() === key) || 'fixed';
    }

    mapEvents() {
        const map = window.reactor && window.reactor.eventManager && window.reactor.eventManager.currentMap;
        const events = [];
        for (const event of (map && map.events) || []) {
            if (event) events.push({ id: event.id, name: event.name || '' });
        }
        return events;
    }

    /** The command an argument object builds, for saving and for tests. */
    static build(args, indent = 0) {
        const number = value => {
            if (value === '' || value === null || value === undefined) return '';
            const parsed = Number(value);
            return Number.isFinite(parsed) ? String(parsed) : '';
        };
        return {
            code: 357,
            indent: indent || 0,
            parameters: [
                'RPGReactor',
                'ChangeCamera3D',
                'Change 3D Camera',
                {
                    mode: Camera3DEditor.normalizeMode(args.mode),
                    pitch: number(args.pitch),
                    yaw: number(args.yaw),
                    distance: number(args.distance),
                    fov: number(args.fov),
                    focus: String(args.focus || 'auto'),
                    eventId: args.focus === 'event' ? number(args.eventId) || '0' : '0',
                    duration: String(Math.max(0, Math.min(6000, Math.round(Number(args.duration) || 0)))),
                    wait: args.wait ? 'true' : 'false',
                    keep: args.keep ? 'true' : 'false',
                    // Added 2026-12-13 (cutscene cameras); a command saved before has none and plays as it did.
                    height: number(args.height),
                    angleFrom: args.angleFrom === 'target' ? 'target' : 'world',
                    move: Camera3DEditor.MOVES.includes(args.move) ? args.move : 'ease',
                    spin: Number(args.spin) < 0 ? '-1' : '1',
                    turns: String(Math.max(0, Math.min(20, Math.round(Number(args.turns) || 0)))),
                    easing: args.easing === 'linear' ? 'linear' : 'smooth'
                }
            ]
        };
    }

    static get MOVES() { return ['ease', 'cut', 'sweep', 'orbit']; }

    /**
     * Ready-made shots of the target, counted from the way it faces (yaw 0: behind it looking where it looks, 180:
     * at its face), sized by how tall it is (`size`, tiles): a front close-up of a figure three tiles tall stands
     * further back than one of a figure of two.
     */
    static shots(size) {
        const h = Math.max(1, Number(size) || 2);
        return [
            { id: 'closeUp', label: 'Front close-up', yaw: 180, pitch: 6, distance: 1.5 * h, height: 0.8 * h, fov: 35 },
            { id: 'front', label: 'Front wide', yaw: 180, pitch: 18, distance: 3.5 * h, height: 0.5 * h, fov: 40 },
            { id: 'shoulder', label: 'Over the shoulder', yaw: 18, pitch: 10, distance: 1.4 * h, height: 0.9 * h, fov: 40 },
            { id: 'left', label: 'Side, left', yaw: -90, pitch: 6, distance: 2.2 * h, height: 0.6 * h, fov: 35 },
            { id: 'right', label: 'Side, right', yaw: 90, pitch: 6, distance: 2.2 * h, height: 0.6 * h, fov: 35 },
            { id: 'low', label: 'Low angle', yaw: 165, pitch: -12, distance: 2.2 * h, height: 0.75 * h, fov: 40 },
            { id: 'high', label: 'High angle', yaw: 180, pitch: 55, distance: 3.2 * h, height: 0.4 * h, fov: 40 },
            { id: 'wide', label: 'Wide shot', yaw: 200, pitch: 32, distance: 7 * h, height: 0.3 * h, fov: 40 },
            { id: 'bird', label: "Bird's-eye", yaw: 180, pitch: 85, distance: 5 * h, height: 0, fov: 40 }
        ];
    }

    /**
     * Where the map's events and the player stand and face when the command at `index` runs, as far as the commands
     * before it say: each Set Movement Route's steps (moves, moves toward or away from the player, jumps, turns) and
     * each Set Event Location to a place, played in order, the event's own page first, the player from `player`.
     * Passability is not checked; random moves are left out. (Owner, 2026-12-13: the Mascot walks ten steps at the
     * player and turns to it before the later shots, and the preview showed it where the map puts it.)
     * Returns { events: Map(id -> { x, y, direction }), player: { x, y, direction } }.
     */
    static simulateCast(list, index, map, player, thisEvent) {
        const events = new Map();
        for (const event of (map && map.events || []).filter(Boolean)) {
            const page = (event.pages || [])[0];
            events.set(event.id, { x: event.x, y: event.y, direction: (page && page.image && page.image.direction) || 2 });
        }
        const hero = Object.assign({ direction: 2 }, player);
        const who = id => (Number(id) < 0 ? hero : events.get(Number(id) > 0 ? Number(id) : thisEvent));
        const right = { 2: 4, 4: 8, 8: 6, 6: 2 }, left = { 2: 6, 6: 8, 8: 4, 4: 2 }, back = { 2: 8, 8: 2, 4: 6, 6: 4 };
        const step = (c, d) => {
            const dx = { 1: -1, 3: 1, 4: -1, 6: 1, 7: -1, 9: 1 }[d] || 0, dy = { 1: 1, 2: 1, 3: 1, 7: -1, 8: -1, 9: -1 }[d] || 0;
            c.x += dx; c.y += dy;
            if ([2, 4, 6, 8].includes(d)) { c.direction = d; return; }
            const horz = dx < 0 ? 4 : 6, vert = dy < 0 ? 8 : 2;
            if (c.direction === back[horz]) c.direction = horz;
            if (c.direction === back[vert]) c.direction = vert;
        };
        const toward = (c, away) => {
            const sx = (hero.x - c.x) * (away ? -1 : 1), sy = (hero.y - c.y) * (away ? -1 : 1);
            if (!sx && !sy) return 0;
            return Math.abs(sx) > Math.abs(sy) ? (sx > 0 ? 6 : 4) : (sy > 0 ? 2 : 8);
        };
        for (let i = 0; i < Math.min(index, (list || []).length); i++) {
            const command = list[i];
            if (!command) continue;
            if (command.code === 203 && command.parameters && command.parameters[1] === 0) {
                const c = who(command.parameters[0]);
                if (c) { c.x = Number(command.parameters[2]) || c.x; c.y = Number(command.parameters[3]) || c.y; if (command.parameters[4] > 0) c.direction = command.parameters[4]; }
            }
            if (command.code !== 205 || !command.parameters) continue;
            const c = who(command.parameters[0]), route = command.parameters[1];
            if (!c || !route) continue;
            for (const move of route.list || []) {
                const code = move && move.code, p = move && move.parameters || [];
                if (code >= 1 && code <= 8) step(c, { 1: 2, 2: 4, 3: 6, 4: 8, 5: 1, 6: 3, 7: 7, 8: 9 }[code]);
                else if (code === 10 || code === 11) {
                    // On a 3D map a step toward or away from someone goes diagonally when they are off the straight lines
                    // by more than 22.5° (Game_Character.rrDiagonalStep), keeping its facing unless that faced away from
                    // either way it moves (MZ's moveDiagonally).
                    const sign = code === 11 ? -1 : 1, sx = (hero.x - c.x) * sign, sy = (hero.y - c.y) * sign, ax = Math.abs(sx), ay = Math.abs(sy);
                    if (ax && ay && Math.min(ax, ay) >= Math.max(ax, ay) * Math.tan(Math.PI / 8)) {
                        const horz = sx > 0 ? 6 : 4, vert = sy > 0 ? 2 : 8;
                        c.x += Math.sign(sx); c.y += Math.sign(sy);
                        if (c.direction === back[horz]) c.direction = horz;
                        if (c.direction === back[vert]) c.direction = vert;
                    } else { const d = toward(c, code === 11); if (d) step(c, d); }
                }
                else if (code === 12) step(c, c.direction);
                else if (code === 13) { const d = c.direction; step(c, back[d]); c.direction = d; }
                else if (code === 14) { c.x += Number(p[0]) || 0; c.y += Number(p[1]) || 0; }
                else if (code >= 16 && code <= 19) c.direction = { 16: 2, 17: 4, 18: 6, 19: 8 }[code];
                else if (code === 20) c.direction = right[c.direction] || c.direction;
                else if (code === 21) c.direction = left[c.direction] || c.direction;
                else if (code === 22) c.direction = back[c.direction] || c.direction;
                else if (code === 25 || code === 26) { const d = toward(c, code === 26); if (d) c.direction = d; }
            }
        }
        return { events, player: hero };
    }

    /** The player stood in the preview, kept per map while the editor runs: placed by the author, else before "This event". */
    static standIn(map, thisEvent) {
        const kept = Camera3DEditor.standIns && Camera3DEditor.standIns[map && map.id];
        if (kept) return Object.assign({}, kept);
        const event = (map && map.events || [])[thisEvent];
        if (event) {
            const page = (event.pages || [])[0], d = (page && page.image && page.image.direction) || 2;
            const ahead = { 2: [0, 3], 4: [-3, 0], 6: [3, 0], 8: [0, -3] }[d];
            return { x: event.x + ahead[0], y: event.y + ahead[1], direction: { 2: 8, 8: 2, 4: 6, 6: 4 }[d] };
        }
        return { x: Math.floor(((map && map.width) || 20) / 2), y: Math.floor(((map && map.height) || 15) / 2), direction: 2 };
    }

    /** The command before `index` in `list` that changes the 3D camera, as its arguments, or null. */
    static previousCamera(list, index) {
        for (let i = Math.min(index, (list || []).length) - 1; i >= 0; i--) {
            const command = list[i];
            if (command && command.code === 357 && command.parameters && command.parameters[0] === 'RPGReactor'
                && command.parameters[1] === 'ChangeCamera3D') return command.parameters[3] || {};
        }
        return null;
    }

    show(command, callback) {
        const args = (command && command.parameters && command.parameters[3]) || {};
        const context = this.listContext || {};
        this.listContext = null;
        const tt = text => (window.I18n && window.I18n.tText ? window.I18n.tText(text) : text);
        const mode = Camera3DEditor.normalizeMode(args.mode);
        const focus = ['auto', 'display', 'player', 'event'].includes(String(args.focus)) ? String(args.focus) : 'auto';
        const eventId = String(args.eventId || '0');
        const value = key => (args[key] === undefined || args[key] === null ? '' : String(args[key]));
        const escape = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
        const events = this.mapEvents();
        const move = Camera3DEditor.MOVES.includes(args.move) ? args.move : 'ease';

        const modal = document.createElement('div');
        modal.className = 'rr-modal-overlay rr-command-editor-modal';
        modal.style.zIndex = '21000';
        const row = (label, control, labelWidth = 96) => `
            <label style="display:flex;align-items:center;gap:8px;min-width:0;font-size:12px;color:var(--color-text);">
                <span style="flex:0 0 ${labelWidth}px;">${escape(label)}</span>${control}
            </label>`;
        const select = (cls, options, current) => `<select class="${cls}" style="flex:1;min-width:0;padding:4px 6px;background:var(--color-bg-surface);color:var(--color-text);border:1px solid var(--color-border-input);border-radius:4px;">${options.map(([id, label]) => `<option value="${escape(id)}"${String(id) === String(current) ? ' selected' : ''}>${escape(label)}</option>`).join('')}</select>`;
        // Themed step buttons stand in for the browser spinner.
        const input = (cls, current, placeholder, step = '1') =>
            `<div class="rr-number-stepper" style="flex:1;min-width:0;">
                <input type="number" step="${step}" class="${cls} rr-number-stepper-input" value="${escape(current)}" placeholder="${escape(placeholder)}"
                    style="flex:1;min-width:0;width:100%;box-sizing:border-box;padding:5px 6px;border:0;background:transparent;color:var(--color-text);">
                <div class="rr-number-stepper-buttons">
                    <button type="button" tabindex="-1" class="cam3d-step" data-direction="1" aria-label="+">&#9650;</button>
                    <button type="button" tabindex="-1" class="cam3d-step" data-direction="-1" aria-label="-">&#9660;</button>
                </div>
            </div>`;
        const heading = text => `<div class="cam3d-heading" style="font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--color-accent-bright);margin-top:4px;">${escape(text)}</div>`;
        const modeOptions = this.modes.map(name => [name, this._t(Camera3DEditor.modeLabelKey(name))]);
        const focusOptions = [['auto', this._t('cam3d.focus.auto')], ['display', this._t('cam3d.focus.display')], ['player', this._t('cam3d.focus.player')], ['event', this._t('cam3d.focus.event')]];
        // A stored event this map does not have (a common event edited with another map open) stays
        // its own choice: with no option for it, OK turned it into "This event".
        const eventOptions = [['0', this._t('cam3d.thisEvent')]]
            .concat(events.map(event => [String(event.id), String(event.id).padStart(3, '0') + (event.name ? ': ' + event.name : '')]))
            .concat(eventId !== '0' && !events.some(event => String(event.id) === eventId) ? [[eventId, String(eventId).padStart(3, '0')]] : []);
        const shots = Camera3DEditor.shots(2);
        modal.innerHTML = `
            <div class="rr-modal cam3d-modal" style="width:min(1120px,96vw);max-height:94vh;display:flex;flex-direction:column;">
                <div class="rr-modal-header">
                    <div class="rr-modal-title">${escape(window.I18n && window.I18n.tEventCommandName ? window.I18n.tEventCommandName('Change 3D Camera') : 'Change 3D Camera')}</div>
                    <button type="button" class="rr-modal-close cam3d-cancel">&times;</button>
                </div>
                <div class="rr-modal-body cam3d-body" style="display:flex;flex-direction:row;flex-wrap:wrap;align-items:flex-start;gap:14px;min-height:0;overflow:auto;">
                    <div class="cam3d-preview-column" style="flex:1 1 480px;min-width:0;display:flex;flex-direction:column;gap:6px;">
                        <div class="cam3d-stage" style="position:relative;width:100%;background:#0d0f14;border:1px solid var(--color-border-input);border-radius:4px;overflow:hidden;">
                            <div class="cam3d-status" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--color-text-muted);font-size:12px;text-align:center;padding:12px;">${escape(tt('Loading the map…'))}</div>
                        </div>
                        <div style="display:flex;align-items:center;gap:8px;">
                            <button type="button" class="rr-btn-secondary cam3d-play">${escape(tt('Play'))}</button>
                            <div class="cam3d-progress" style="flex:1;height:4px;background:var(--color-border-input);border-radius:2px;overflow:hidden;"><div class="cam3d-progress-bar" style="width:0;height:100%;background:var(--color-accent-bright);"></div></div>
                        </div>
                        <div class="cam3d-preview-hint" style="font-size:11px;color:var(--color-text-muted);line-height:1.4;">${escape(tt('Drag in the preview to aim the camera; scroll to move it closer or further. Play runs the move from the camera before this command.'))} ${escape(tt("The characters stand where this event's movement routes before this command take them, from where you place the player."))}</div>
                    </div>
                    <div class="cam3d-controls" style="flex:0 1 340px;min-width:300px;display:flex;flex-direction:column;gap:8px;">
                        ${heading(tt('Look at'))}
                        ${row(this._t('cam3d.focus'), select('cam3d-focus', focusOptions, focus))}
                        ${row(this._t('cam3d.event'), select('cam3d-event', eventOptions, eventId))}
                        ${row(tt('Look height'), input('cam3d-height', value('height'), this._t('cam3d.auto'), '0.1'))}
                        <label style="display:flex;align-items:center;gap:8px;min-width:0;font-size:12px;color:var(--color-text);">
                            <span style="flex:0 0 96px;">${escape(tt('Player stand-in'))}</span>
                            <button type="button" class="rr-btn-secondary cam3d-place" style="flex:0 0 auto;padding:4px 8px;font-size:11px;">${escape(tt('Place in preview'))}</button>
                            ${select('cam3d-player-facing', [['2', tt('Down')], ['4', tt('Left')], ['6', tt('Right')], ['8', tt('Up')]], '2')}
                        </label>
                        ${heading(tt('Shot'))}
                        <div class="cam3d-shots" style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:4px;">
                            ${shots.map(shot => `<button type="button" class="rr-btn-secondary cam3d-shot" data-shot="${shot.id}" style="padding:4px 6px;font-size:11px;white-space:normal;">${escape(tt(shot.label))}</button>`).join('')}
                        </div>
                        <label style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--color-text);">
                            <input type="checkbox" class="cam3d-from-target"${args.angleFrom === 'target' ? ' checked' : ''}>
                            <span>${escape(tt("Angle from the target's facing"))}</span>
                        </label>
                        ${heading(tt('Camera'))}
                        ${row(this._t('cam3d.mode'), select('cam3d-mode', modeOptions, mode))}
                        <div class="cam3d-hint" style="font-size:11px;color:var(--color-text-muted);line-height:1.4;"></div>
                        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px 10px;">
                            ${row(this._t('cam3d.pitch'), input('cam3d-pitch', value('pitch'), ''), 58)}
                            ${row(this._t('cam3d.yaw'), input('cam3d-yaw', value('yaw'), ''), 58)}
                            ${row(this._t('cam3d.distance'), input('cam3d-distance', value('distance'), '', '0.1'), 58)}
                            ${row(this._t('cam3d.fov'), input('cam3d-fov', value('fov'), ''), 58)}
                        </div>
                        <div style="font-size:11px;color:var(--color-text-muted);">${escape(this._t('cam3d.blankHint'))}</div>
                        ${heading(tt('Move'))}
                        ${row(tt('Move'), select('cam3d-move', [['cut', tt('Cut')], ['ease', tt('Smooth')], ['sweep', tt('Sweep')], ['orbit', tt('Circle around')]], move))}
                        ${row(tt('Direction'), select('cam3d-spin', [['1', tt('To the right')], ['-1', tt('To the left')]], Number(args.spin) < 0 ? '-1' : '1'))}
                        ${row(tt('Extra turns'), input('cam3d-turns', value('turns') || '0', '0'))}
                        ${row(tt('Pace'), select('cam3d-easing', [['smooth', tt('Slow in and out')], ['linear', tt('Even')]], args.easing === 'linear' ? 'linear' : 'smooth'))}
                        ${row(this._t('cam3d.duration'), input('cam3d-duration', value('duration') || '0', '0'))}
                        <label style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--color-text);">
                            <input type="checkbox" class="cam3d-wait"${args.wait === 'true' || args.wait === true ? ' checked' : ''}>
                            <span>${escape(this._t('cam3d.wait'))}</span>
                        </label>
                        <label style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--color-text);">
                            <input type="checkbox" class="cam3d-keep"${args.keep === 'true' || args.keep === true ? ' checked' : ''}>
                            <span>${escape(this._t('cam3d.keep'))}</span>
                        </label>
                    </div>
                </div>
                <div class="rr-modal-footer" style="display:flex;justify-content:flex-end;gap:8px;padding:10px 14px;">
                    <button type="button" class="rr-btn-secondary cam3d-cancel">${escape(this._t('common.cancel'))}</button>
                    <button type="button" class="rr-button-primary cam3d-ok">${escape(this._t('common.ok'))}</button>
                </div>
            </div>`;
        document.body.appendChild(modal);
        const q = selector => modal.querySelector(selector);

        const current = () => ({
            mode: q('.cam3d-mode').value, pitch: q('.cam3d-pitch').value, yaw: q('.cam3d-yaw').value,
            distance: q('.cam3d-distance').value, fov: q('.cam3d-fov').value, focus: q('.cam3d-focus').value,
            eventId: q('.cam3d-event').value, duration: q('.cam3d-duration').value, wait: q('.cam3d-wait').checked,
            keep: q('.cam3d-keep').checked, height: q('.cam3d-height').value,
            angleFrom: q('.cam3d-from-target').checked ? 'target' : 'world', move: q('.cam3d-move').value,
            spin: q('.cam3d-spin').value, turns: q('.cam3d-turns').value, easing: q('.cam3d-easing').value
        });
        let preview = null;
        // Placeholders show what a blank field means for the chosen mode, and the event row only matters
        // when the focus is an event; a circle's direction and turns only for a circle, the pace not for a cut.
        const sync = () => {
            const chosen = Camera3DEditor.normalizeMode(q('.cam3d-mode').value);
            const defaults = Camera3DEditor.modeDefaults(chosen);
            q('.cam3d-pitch').placeholder = String(defaults.pitch);
            q('.cam3d-yaw').placeholder = String(defaults.yaw);
            q('.cam3d-distance').placeholder = defaults.distance === '' ? this._t('cam3d.auto') : String(defaults.distance);
            q('.cam3d-fov').placeholder = String(defaults.fov);
            q('.cam3d-hint').textContent = this._t(`cam3d.hint.${chosen}`);
            q('.cam3d-event').closest('label').style.display = q('.cam3d-focus').value === 'event' ? 'flex' : 'none';
            const moveKind = q('.cam3d-move').value;
            q('.cam3d-spin').closest('label').style.display = moveKind === 'orbit' ? 'flex' : 'none';
            q('.cam3d-turns').closest('label').style.display = moveKind === 'orbit' ? 'flex' : 'none';
            q('.cam3d-easing').closest('label').style.display = moveKind === 'cut' ? 'none' : 'flex';
            q('.cam3d-duration').closest('label').style.display = moveKind === 'cut' ? 'none' : 'flex';
            if (preview) preview.changed();
        };
        modal.querySelectorAll('.cam3d-step').forEach(button => button.addEventListener('click', () => {
            const field = button.closest('.rr-number-stepper').querySelector('input');
            const direction = Number(button.dataset.direction) > 0 ? 1 : -1;
            // A blank field steps from the mode's own value, which the placeholder shows, rather than from zero.
            if (field.value === '' && field.placeholder && Number.isFinite(Number(field.placeholder))) field.value = field.placeholder;
            try { direction > 0 ? field.stepUp() : field.stepDown(); } catch (error) { field.value = (Number(field.value) || 0) + direction * (Number(field.step) || 1); }
            field.dispatchEvent(new Event('input', { bubbles: true }));
        }));
        // A new mode starts from its own view: the numbers, the look height and the angle from the target are its own
        // again. Kept from a close-up, a Third Person camera stood 2.8 tiles off the player turned 18° (owner, 2026-12-13:
        // after the battle the keys walked the wrong way and the view was much nearer than the default).
        q('.cam3d-mode').addEventListener('change', () => {
            for (const key of ['pitch', 'yaw', 'distance', 'fov', 'height']) q('.cam3d-' + key).value = '';
            q('.cam3d-from-target').checked = false;
            const relative = ['thirdPerson', 'firstPerson'].includes(q('.cam3d-mode').value);
            if (relative) q('.cam3d-focus').value = 'auto';
        });
        modal.querySelectorAll('select').forEach(el => el.addEventListener('change', sync));
        modal.querySelectorAll('input').forEach(el => el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', sync));
        // A shot: the target's own framing, sized to it, the angle counted from its facing.
        modal.querySelectorAll('.cam3d-shot').forEach(button => button.addEventListener('click', () => {
            const size = preview ? preview.targetSize() : 2;
            const shot = Camera3DEditor.shots(size).find(entry => entry.id === button.dataset.shot);
            if (!shot) return;
            if (!['event', 'player'].includes(q('.cam3d-focus').value)) q('.cam3d-focus').value = 'event';
            q('.cam3d-mode').value = 'fixed';
            q('.cam3d-from-target').checked = true;
            const round = (number, places = 1) => String(Math.round(number * 10 ** places) / 10 ** places);
            q('.cam3d-yaw').value = round(shot.yaw, 0); q('.cam3d-pitch').value = round(shot.pitch, 0);
            q('.cam3d-distance').value = round(shot.distance); q('.cam3d-height').value = round(shot.height); q('.cam3d-fov').value = round(shot.fov, 0);
            sync();
        }));
        sync();

        const close = () => {
            if (preview) preview.dispose();
            preview = null;
            if (modal.parentNode) modal.parentNode.removeChild(modal);
        };
        modal.querySelectorAll('.cam3d-cancel').forEach(btn => btn.addEventListener('click', () => { close(); callback(null); }));
        q('.cam3d-ok').addEventListener('click', () => {
            const result = Camera3DEditor.build(current(), (command && command.indent) || 0);
            close();
            callback(result);
        });
        preview = this.startPreview(modal, q, current, context, tt);
    }

    /**
     * The command's camera on the map it runs on, as the game places it (Reactor3D.Camera's resolve and place), in a
     * view of that map with its events' models (the Battle Room's view, ReactorBattleRoomView): its last shot, or Play
     * for the move from the camera before it (the command before it in the list that changes the camera, else the
     * map's own). Dragging aims it; the wheel moves it in and out. Returns { changed, targetSize, dispose }.
     */
    startPreview(modal, q, current, context, tt) {
        const R = window.Reactor3D, Camera = R && R.Camera, presentation = window.reactor && window.reactor.databaseEditorUI && window.reactor.databaseEditorUI.battlePresentationEditor;
        const stage = q('.cam3d-stage'), status = q('.cam3d-status'), bar = q('.cam3d-progress-bar');
        const map = window.reactor && window.reactor.eventManager && window.reactor.eventManager.currentMap;
        const system = (window.reactor && window.reactor.databaseManager && window.reactor.databaseManager.getSystem && window.reactor.databaseManager.getSystem()) || {};
        const screenWidth = Number(system.advanced && system.advanced.screenWidth) || 816, screenHeight = Number(system.advanced && system.advanced.screenHeight) || 624;
        const tile = Number(system.tileSize) || 48;
        stage.style.aspectRatio = `${screenWidth} / ${screenHeight}`;
        let view = null, raf = 0, disposed = false, overlay = null, play = null, dirty = true;
        const sizes = new Map();
        const api = { changed: () => { dirty = true; play = null; bar.style.width = '0'; }, targetSize: () => 2, dispose: () => { disposed = true; cancelAnimationFrame(raf); observer && observer.disconnect(); if (view) view.dispose(); view = null; } };
        let observer = null;
        const fail = text => { status.textContent = text; status.style.display = 'flex'; };
        if (!Camera || !presentation || typeof ReactorBattleData === 'undefined') { fail(tt('The preview needs the 3D map editor.')); return api; }
        if (!map || !(R.isMap3D ? R.isMap3D(map) : true)) { fail(tt('This map is not 3D: the 3D camera does not apply.')); return api; }
        const thisEvent = Number(context.eventId) || 0;
        const facingYaw = { 2: 0, 6: 90, 8: 180, 4: -90, 1: -45, 3: 45, 7: -135, 9: 135 };
        const ground = (x, y) => { try { const g = R.groundHeightAt ? R.groundHeightAt(map, x + 0.5, y + 0.5) : 0; return Number.isFinite(g) ? g : 0; } catch (error) { return 0; } };
        // The cast as the commands before this one leave it, from where the player stands in (Camera3DEditor.simulateCast).
        let standIn = Camera3DEditor.standIn(map, thisEvent), cast = null;
        const facingSelect = q('.cam3d-player-facing');
        facingSelect.value = String(standIn.direction);
        const simulate = () => { cast = Camera3DEditor.simulateCast(context.list, context.index, map, standIn, thisEvent); };
        simulate();
        const eventAt = id => {
            const key = id > 0 ? id : thisEvent, at = cast.events.get(key);
            return at ? { id: key, x: at.x, y: at.y, elevation: ground(at.x, at.y), direction: at.direction } : null;
        };
        const player = () => ({ x: cast.player.x, y: cast.player.y, elevation: ground(cast.player.x, cast.player.y), direction: cast.player.direction });
        const contextFor = { eventPosition: id => eventAt(id), playerPosition: player, displayPosition: player, playerDirection: () => 2 };
        // The game's own placing of a command's state: a target-relative angle turned by the target's facing now.
        const resolveArgs = args => {
            const state = Camera.normalizeState(args);
            const target = state.focus === 'event' ? eventAt(state.eventId) : state.focus === 'player' ? player() : null;
            if (args.angleFrom === 'target' && state.yaw !== null && target && !['thirdPerson', 'firstPerson'].includes(state.mode)) state.yaw = Camera.fromFacing(state.yaw, target.direction);
            const resolved = Camera.resolve(state, contextFor);
            if (state.distance === null && !resolved.playerRelative) resolved.distance = screenHeight / (2 * tile * Math.tan(resolved.fov * Math.PI / 360));
            return resolved;
        };
        const before = () => {
            const prior = Camera3DEditor.previousCamera(context.list, context.index);
            return resolveArgs(prior || (Camera.mapDefault ? Camera.mapDefault(map) : {}));
        };
        const motionOf = args => ({ move: args.move, spin: Number(args.spin) < 0 ? -1 : 1, turns: Math.max(0, Math.round(Number(args.turns) || 0)), easing: args.easing });
        api.targetSize = () => {
            const args = current(), target = args.focus === 'event' ? eventAt(Number(args.eventId)) : null;
            return target && sizes.get(target.id) || 2;
        };
        // Play: from the camera before over the duration (a cut at once), the last shot held a moment after.
        q('.cam3d-play').addEventListener('click', () => {
            const args = current(), frames = args.move === 'cut' ? 1 : Math.max(1, Math.round(Number(args.duration) || 0));
            play = { start: performance.now(), frames, from: before(), args };
        });
        (async () => {
            try {
                const assets = await presentation.assets();
                if (disposed) return;
                const settings = { type: 'room', mapId: map.id, cameraSource: 'custom', camera: { mode: 'fixed' }, actors: [], enemies: [] };
                view = new ReactorBattleRoomView(map, presentation.db.getTileset(map.tilesetId), settings, assets);
                await view.build();
                if (disposed) { view.dispose(); return; }
                for (const event of (map.events || []).filter(Boolean)) {
                    const spec = R.eventModelSpec ? R.eventModelSpec(map, event.id, 0) : null;
                    if (!spec) continue;
                    const page = (event.pages || [])[0];
                    sizes.set(event.id, Math.max(1, Number(spec.size) || 2) * (Number(spec.scale) || 1));
                    await view.addModel('event:' + event.id, spec, { x: event.x, y: event.y, z: ground(event.x, event.y), facing: facingYaw[page?.image?.rrDir8 || page?.image?.direction || 2] || 0 });
                    if (disposed) return;
                }
                // The player: the party leader's map model (Database › Actors, 3D), else a dot drawn over the picture.
                let playerModel = false;
                try {
                    const fs = require('fs'), path = require('path'), project = presentation.project && presentation.project();
                    const leader = (system.partyMembers || [])[0], sidecar = project ? JSON.parse(fs.readFileSync(path.join(project.path, 'data', 'Database.r3d.json'), 'utf8')) : null;
                    const entry = sidecar && sidecar.actors && sidecar.actors[String(leader)];
                    const spec = entry && R.normalizeModelSpec ? R.normalizeModelSpec(R.actorEntrySlots ? R.actorEntrySlots(entry).character : entry.character) : null;
                    if (spec) { await view.addModel('stand-in:player', spec, { x: 0, y: 0, z: 0, facing: 0 }); playerModel = !!view.models.get('stand-in:player'); }
                } catch (error) { playerModel = false; }
                if (disposed) return;
                const placeCast = () => {
                    for (const [id, at] of cast.events) if (view.models.has('event:' + id)) view.place('event:' + id, { x: at.x, y: at.y, z: ground(at.x, at.y), facing: facingYaw[at.direction] || 0 });
                    if (playerModel) view.place('stand-in:player', { x: cast.player.x, y: cast.player.y, z: ground(cast.player.x, cast.player.y), facing: facingYaw[cast.player.direction] || 0 });
                };
                placeCast();
                const restage = () => { simulate(); placeCast(); api.changed(); };
                facingSelect.addEventListener('change', () => { standIn.direction = Number(facingSelect.value) || 2; Camera3DEditor.standIns = Object.assign(Camera3DEditor.standIns || {}, { [map.id]: Object.assign({}, standIn) }); restage(); });
                let placing = false;
                q('.cam3d-place').addEventListener('click', () => { placing = !placing; q('.cam3d-place').classList.toggle('is-active', placing); overlay.style.cursor = placing ? 'crosshair' : 'grab'; });
                let shown = null;
                view.cameraOverride = camera => { if (shown) Camera.place(camera, shown, 1); };
                status.style.display = 'none';
                stage.insertBefore(view.renderer.domElement, status);
                Object.assign(view.renderer.domElement.style, { position: 'absolute', inset: '0', width: '100%', height: '100%' });
                overlay = document.createElement('canvas');
                Object.assign(overlay.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', cursor: 'grab' });
                stage.appendChild(overlay);
                let size = null;
                observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { size = null; dirty = true; }) : null;
                if (observer) observer.observe(stage);
                // Dragging turns the camera round its focus and tips it; the wheel moves it in and out. Each fills the
                // numbers from what is shown when they were blank (the mode's own).
                const fill = () => {
                    const args = current(), shownNow = resolveArgs(args);
                    const target = args.focus === 'event' ? eventAt(Number(args.eventId)) : args.focus === 'player' ? player() : null;
                    const base = args.angleFrom === 'target' && target ? Camera.fromFacing(0, target.direction) : 0;
                    if (q('.cam3d-yaw').value === '') q('.cam3d-yaw').value = String(Math.round(shownNow.yaw - base));
                    if (q('.cam3d-pitch').value === '') q('.cam3d-pitch').value = String(Math.round(shownNow.pitch));
                    if (q('.cam3d-distance').value === '') q('.cam3d-distance').value = String(Math.round(shownNow.distance * 10) / 10);
                };
                let drag = null;
                overlay.addEventListener('pointerdown', event => {
                    // Placing the player: where the click meets the ground.
                    if (placing) {
                        const r = overlay.getBoundingClientRect(), px = (event.clientX - r.left) * view.width / r.width, py = (event.clientY - r.top) * view.height / r.height;
                        const hit = view.pick(px, py, ground(cast.player.x, cast.player.y));
                        if (hit) { standIn = { x: Math.round(hit.x), y: Math.round(hit.y), direction: Number(facingSelect.value) || 2 }; Camera3DEditor.standIns = Object.assign(Camera3DEditor.standIns || {}, { [map.id]: Object.assign({}, standIn) }); restage(); }
                        placing = false; q('.cam3d-place').classList.remove('is-active'); overlay.style.cursor = 'grab';
                        return;
                    }
                    fill(); drag = { x: event.clientX, y: event.clientY }; overlay.setPointerCapture(event.pointerId); overlay.style.cursor = 'grabbing';
                });
                overlay.addEventListener('pointermove', event => {
                    if (!drag) return;
                    const dx = event.clientX - drag.x, dy = event.clientY - drag.y; drag = { x: event.clientX, y: event.clientY };
                    let yaw = (Number(q('.cam3d-yaw').value) || 0) - dx * 0.4;
                    yaw = ((yaw + 540) % 360 + 360) % 360 - 180;
                    q('.cam3d-yaw').value = String(Math.round(yaw));
                    q('.cam3d-pitch').value = String(Math.round(Math.max(-60, Math.min(89, (Number(q('.cam3d-pitch').value) || 0) + dy * 0.3))));
                    api.changed();
                });
                const release = () => { drag = null; overlay.style.cursor = 'grab'; };
                overlay.addEventListener('pointerup', release); overlay.addEventListener('pointercancel', release);
                overlay.addEventListener('wheel', event => {
                    event.preventDefault(); fill();
                    const distance = Math.max(0.5, Math.min(200, (Number(q('.cam3d-distance').value) || 10) * (event.deltaY > 0 ? 1.1 : 1 / 1.1)));
                    q('.cam3d-distance').value = String(Math.round(distance * 10) / 10);
                    api.changed();
                }, { passive: false });
                const draw = now => {
                    if (disposed || !view) return;
                    raf = requestAnimationFrame(draw);
                    if (!size) { size = { w: Math.max(1, stage.clientWidth), h: Math.max(1, stage.clientHeight) }; view.resize(size.w, size.h); overlay.width = size.w; overlay.height = size.h; dirty = true; }
                    const args = current();
                    if (play) {
                        const t = Math.min(1, (now - play.start) / (play.frames * 1000 / 60));
                        shown = play.args.move === 'cut' ? resolveArgs(play.args) : Camera.blend(play.from, resolveArgs(play.args), t, motionOf(play.args));
                        bar.style.width = `${Math.round(t * 100)}%`;
                        if (t >= 1 && now - play.start > play.frames * 1000 / 60 + 600) { play = null; dirty = true; }
                    } else if (dirty) shown = resolveArgs(args);
                    else return;
                    dirty = false;
                    view.render();
                    // The target, ringed where it stands.
                    const ctx = overlay.getContext('2d'); ctx.clearRect(0, 0, overlay.width, overlay.height);
                    const target = args.focus === 'event' ? eventAt(Number(args.eventId)) : args.focus === 'player' ? player() : null;
                    if (target) {
                        const p = view.project({ x: target.x, y: target.y, z: target.elevation });
                        if (p.visible) { ctx.strokeStyle = 'rgba(255,204,51,0.9)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(p.x, p.y, 16, 7, 0, 0, Math.PI * 2); ctx.stroke(); }
                    }
                    // The player stand-in with no model of its own: a blue dot with its facing.
                    if (!playerModel) {
                        const at = player(), p = view.project({ x: at.x, y: at.y, z: at.elevation });
                        if (p.visible) { ctx.fillStyle = '#5fb8ff'; ctx.beginPath(); ctx.arc(p.x, p.y, 7, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#fff'; ctx.font = '11px sans-serif'; ctx.fillText(tt('Player'), p.x + 10, p.y + 4); }
                    }
                };
                raf = requestAnimationFrame(draw);
            } catch (error) {
                fail(String(error && error.message || error));
            }
        })();
        return api;
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = Camera3DEditor;
}
