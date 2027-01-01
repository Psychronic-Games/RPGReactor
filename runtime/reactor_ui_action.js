/* Shared, side-effect-free Action battle and Flight HUD: node settings, drawing on a 2D canvas, the three stock layouts. */
(function(root) {
    'use strict';

    /** RPG Reactor's stock words in the game's language (reactor_text.js); as written where that file is not loaded. */
    const stockWord = text => (typeof ReactorText !== 'undefined' && ReactorText && typeof ReactorText.word === 'function' ? ReactorText.word(text) : text);

    /**
     * ReactorActionHud - the HUD of the real-time map battles (Action, in
     * third person, and First Person), the same in the game and on the
     * editor's canvas. It belongs to those two modes alone: a Tactical battle
     * has its own HUD (reactor_ui_fight.js) and a Classic battle its own
     * Battle HUD records; none of this is read by either.
     *
     * Eight interface nodes: Crosshair, Vitals (the player's HP, MP, TP and
     * states), Weapon (name, magazine, reload, melee combo), Hotbar (skills
     * and items on their keys), Target (the aimed or locked opponent), Enemy
     * Bars (bars over opponents in the world, the lock marker), Damage
     * (where a hit came from, the low-HP edge) and Action Text (objective,
     * notices). Everything draws from the battle's own HUD object
     * (`$gameFight.actionHud()`) on a canvas context, with the pen, frames
     * and clipped gauges of the Tactical HUD, so a game that changes mode
     * keeps one look.
     *
     * A third presentation, Flight, is the HUD while the player flies a
     * vehicle freely, in a battle in the air or out of one: four nodes of its
     * own (Reticle, Hull and Flight, Targets, Radar) with Damage Marks and
     * Action Text beside them. See "Flight HUD" below.
     */
    const A = {};
    const pick = name => { try { return require(name); } catch (error) { return null; } };
    const F = root.ReactorFightHud || (typeof require === 'function' ? pick('./reactor_ui_fight.js') || pick('./FightHud.js') : null);

    A.NODE_TYPES = ['actionCrosshair', 'actionVitals', 'actionWeapon', 'actionHotbar', 'actionTarget', 'actionBars', 'actionDamage', 'actionInfo'];
    /** The presentations (one per map battle mode), each with its role and System field. */
    A.MODES = {
        action: { role: 'action', field: 'reactorActionInterfaceId', name: 'Action Battle' },
        firstPerson: { role: 'firstPerson', field: 'reactorFirstPersonInterfaceId', name: 'First Person Battle' },
        flight: { role: 'flight', field: 'reactorFlightInterfaceId', name: 'Flight HUD' }
    };
    A.isMode = mode => Object.prototype.hasOwnProperty.call(A.MODES, mode);
    A.isActionNode = type => A.NODE_TYPES.includes(type);
    /** The Flight HUD's own nodes; a Flight HUD also holds the Action HUD's Damage Marks and Action Text (`FLIGHT_SHARED`). */
    A.FLIGHT_TYPES = ['flightReticle', 'flightHull', 'flightTargets', 'flightRadar', 'flightWeapons'];
    A.FLIGHT_SHARED = ['actionDamage', 'actionInfo'];
    A.isFlightNode = type => A.FLIGHT_TYPES.includes(type);
    /** A node whose settings this file keeps: an Action HUD's or a Flight HUD's. */
    A.isHudNode = type => A.isActionNode(type) || A.isFlightNode(type);
    /** Whether a node is drawn in a record of a presentation: the Action nodes in Action and First Person, the Flight ones (and two shared) in Flight. */
    A.fitsMode = (type, mode) => (mode === 'flight' ? A.isFlightNode(type) || A.FLIGHT_SHARED.includes(type) : (mode === 'action' || mode === 'firstPerson') && A.isActionNode(type));
    A.CROSS_STYLES = ['cross', 'dot', 'circle', 'chevrons'];
    A.INFOS = ['objective', 'feed'];
    A.LABELS = { reloading: 'Reloading', defeated: '%1 defeated', locked: 'Locked', speed: 'Speed', throttle: 'Throttle', altitude: 'Altitude', stall: 'Stall' };
    // A magazine of this many rounds or fewer is drawn round by round.
    A.MAGAZINE_PIPS = 12;
    A.PLAYER_COLOR = '#4aa8ff';
    A.ENEMY_COLOR = '#ff5a4a';

    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
    const finite = (value, fallback) => (Number.isFinite(Number(value)) && value !== '' && value !== null ? Number(value) : fallback);
    const isHex = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
    const oneOf = (value, options, fallback) => (options.includes(value) ? value : fallback);

    /**
     * Every setting of every node, as the editor lists it and `normalizeProps`
     * reads it: `[key, kind, label, default, ...]` with kind `select`
     * (options as [value, label]), `check`, `number` (min, max) or `color`.
     */
    A.SETTINGS = {
        actionCrosshair: [
            ['crossStyle', 'select', 'Style', 'cross', [['cross', 'Cross'], ['dot', 'Dot'], ['circle', 'Circle'], ['chevrons', 'Chevrons']]],
            ['crossColor', 'color', 'Color', '#ffffff'],
            ['targetColor', 'color', 'Over a target', A.ENEMY_COLOR],
            ['crossLength', 'number', 'Tick length', 9, 2, 40],
            ['crossThickness', 'number', 'Thickness', 2, 1, 8],
            ['hitMarker', 'check', 'Hit and kill markers', true],
            ['hideSprinting', 'check', 'Hide while dashing', true],
            ['reloadRing', 'check', 'Reload ring', true]
        ],
        actionVitals: [
            ['showPortrait', 'check', 'Portrait', false],
            ['showName', 'check', 'Name', true],
            ['showMp', 'check', 'MP', true],
            ['showTp', 'check', 'TP', true],
            ['showStates', 'check', 'States', true],
            ['gaugeStyle', 'select', 'Gauges', 'clipped', [['clipped', 'Clipped corners'], ['bar', 'Thin bar']]],
            ['accentColor', 'color', 'Color', A.PLAYER_COLOR],
            ['damageFlash', 'check', 'Flash when hurt', true]
        ],
        actionWeapon: [
            ['showWeaponName', 'check', 'Weapon name', true],
            ['showWeaponPicture', 'check', 'Weapon picture', true],
            ['showCombo', 'check', 'Melee combo steps', true],
            ['showCarried', 'check', 'Carried weapons on a switch', true],
            ['accentColor', 'color', 'Color', A.PLAYER_COLOR]
        ],
        actionHotbar: [
            ['slotSize', 'number', 'Slot size', 0, 0, 128],
            ['slotGap', 'number', 'Gap', 6, 0, 32],
            ['showKeys', 'check', 'Key labels', true],
            ['showCost', 'check', 'Cost', true],
            ['accentColor', 'color', 'Color', A.PLAYER_COLOR]
        ],
        actionTarget: [
            ['showNumbers', 'check', 'HP numbers', true],
            ['enemyColor', 'color', 'Color', A.ENEMY_COLOR]
        ],
        actionBars: [
            ['barWidth', 'number', 'Bar width', 64, 16, 240],
            ['barHeight', 'number', 'Bar height', 8, 3, 32],
            ['barFrames', 'number', 'Shown after a hit (frames)', 180, 10, 1200],
            ['lockMarker', 'check', 'Mark the locked target', true],
            ['enemyColor', 'color', 'Color', A.ENEMY_COLOR]
        ],
        actionDamage: [
            ['showDirection', 'check', 'Where a hit came from', true],
            ['showVignette', 'check', 'Low HP edge', true],
            ['lowHp', 'number', 'Low HP (%)', 30, 0, 100],
            ['enemyColor', 'color', 'Color', '#d82828']
        ],
        actionInfo: [
            ['actionInfo', 'select', 'Shows', 'objective', [['objective', 'Objective'], ['feed', 'Notices']]],
            ['feedLines', 'number', 'Most lines', 4, 1, 12],
            ['feedFrames', 'number', 'A line stays (frames)', 240, 30, 1800]
        ],
        flightReticle: [
            ['noseStyle', 'select', 'Nose mark', 'ring', [['ring', 'Ring'], ['cross', 'Cross'], ['dot', 'Dot'], ['chevrons', 'Chevrons'], ['none', 'None']]],
            ['noseColor', 'color', 'Nose color', '#ffffff'],
            ['noseSize', 'number', 'Nose size', 28, 8, 160],
            ['cursorStyle', 'select', 'Aim cursor', 'circle', [['circle', 'Circle'], ['cross', 'Cross'], ['dot', 'Dot'], ['chevrons', 'Chevrons'], ['none', 'None']]],
            ['cursorColor', 'color', 'Cursor color', '#7fe3ff'],
            ['cursorSize', 'number', 'Cursor size', 14, 4, 96],
            ['cursorReach', 'number', 'Cursor reach (% of the screen)', 30, 5, 50],
            ['reticleThickness', 'number', 'Thickness', 2, 1, 8],
            ['aimLine', 'check', 'Line from the nose to the cursor', false],
            ['targetColor', 'color', 'Over a target', A.ENEMY_COLOR],
            ['hitMarker', 'check', 'Hit and kill markers', true],
            ['reloadRing', 'check', 'Reload ring', true],
            ['showSpread', 'check', 'Spread on the aim cursor', true]
        ],
        flightWeapons: [
            ['showWeaponName', 'check', 'Weapon name', true],
            ['showWeaponPicture', 'check', 'Weapon picture', true],
            ['weaponRows', 'number', 'Most rows', 3, 1, 6],
            ['accentColor', 'color', 'Color', '#4ad0ff']
        ],
        flightHull: [
            ['showCraftName', 'check', 'Craft name', true],
            ['showMp', 'check', 'MP', true],
            ['showTp', 'check', 'TP', false],
            ['showSpeed', 'check', 'Speed', true],
            ['showThrottle', 'check', 'Throttle', true],
            ['showAltitude', 'check', 'Altitude', true],
            ['gaugeStyle', 'select', 'Gauges', 'clipped', [['clipped', 'Clipped corners'], ['bar', 'Thin bar']]],
            ['accentColor', 'color', 'Color', '#4ad0ff']
        ],
        flightTargets: [
            ['showMarkers', 'check', 'Marks over enemy craft', true],
            ['showBars', 'check', 'HP bars under the marks', true],
            ['showDistance', 'check', 'Distance', true],
            ['showArrows', 'check', 'Arrows to craft off the screen', true],
            ['showLead', 'check', 'Lead mark (where to aim)', true],
            ['showPanel', 'check', 'Target panel (name, HP, distance)', true],
            ['showNeutral', 'check', 'Mark craft that are not enemies', false],
            ['markSize', 'number', 'Mark size', 30, 12, 96],
            ['enemyColor', 'color', 'Color', A.ENEMY_COLOR],
            ['neutralColor', 'color', 'Others', '#d8d8d8'],
            ['leadColor', 'color', 'Lead color', '#ffd34a']
        ],
        flightRadar: [
            ['radarStyle', 'select', 'Style', 'disc', [['disc', 'Tilted disc with height lines'], ['globe', 'Globe'], ['flat', 'Flat, seen from above']]],
            ['radarRange', 'number', 'Range (tiles)', 150, 10, 2000],
            ['radarTurn', 'select', 'Turns', 'heading', [['heading', 'With the ship\'s heading'], ['north', 'North up']]],
            ['radarBack', 'number', 'Background opacity', 150, 0, 255],
            ['radarColor', 'color', 'Lines', '#7fd8ff'],
            ['enemyColor', 'color', 'Enemies', A.ENEMY_COLOR],
            ['allyColor', 'color', 'Allies', '#4ad08a'],
            ['neutralColor', 'color', 'Others', '#d8d8d8'],
            ['radarProps', 'select', 'Props and scenery', 'space', [['none', 'None'], ['space', 'On maps with no ground'], ['all', 'All']]],
            ['propColor', 'color', 'Props', '#8a93a6'],
            ['radarExits', 'check', 'Map edges and the ways up and down', true],
            ['exitColor', 'color', 'Exits', '#ffd34a'],
            ['radarRim', 'check', 'Enemies out of range at the rim', true],
            ['radarBlips', 'number', 'Most blips', 48, 4, 96]
        ]
    };
    A.SIZES = { actionCrosshair: [96, 96], actionVitals: [320, 84], actionWeapon: [240, 84], actionHotbar: [440, 56], actionTarget: [360, 48],
        actionBars: [64, 24], actionDamage: [320, 320], actionInfo: [320, 32],
        flightReticle: [96, 96], flightHull: [340, 112], flightTargets: [360, 54], flightRadar: [220, 220], flightWeapons: [240, 84] };

    /** What a new node of a type starts as. */
    A.defaultProps = function(type) {
        const out = {};
        if (!A.isHudNode(type)) return out;
        for (const [key, , , value] of A.SETTINGS[type]) out[key] = value;
        out.width = A.SIZES[type][0]; out.height = A.SIZES[type][1];
        out.fill = type === 'actionVitals' || type === 'actionWeapon' ? 'window' : 'none';
        out.actionLabels = {};
        if (type === 'actionInfo') Object.assign(out, { align: 'left', fontSize: 0, textColor: 0, fontBold: false });
        return out;
    };

    /** A stored node's own settings, every value in range (missing ones at their defaults). */
    A.normalizeProps = function(source, type) {
        const out = {};
        if (!A.isHudNode(type)) return out;
        source = source && typeof source === 'object' ? source : {};
        for (const [key, kind, , value, a, b] of A.SETTINGS[type]) {
            if (kind === 'check') out[key] = source[key] === undefined ? value : !!source[key];
            else if (kind === 'number') out[key] = clamp(Math.round(finite(source[key], value)), a, b);
            else if (kind === 'color') out[key] = isHex(source[key]) ? source[key] : value;
            else out[key] = oneOf(source[key], a.map(option => option[0]), value);
        }
        const labels = {};
        if (source.actionLabels && typeof source.actionLabels === 'object') {
            for (const key of Object.keys(A.LABELS)) if (typeof source.actionLabels[key] === 'string' && source.actionLabels[key]) labels[key] = source.actionLabels[key];
        }
        out.actionLabels = labels;
        return out;
    };

    A.label = (node, key) => (node && node.actionLabels && node.actionLabels[key]) || stockWord(A.LABELS[key] || '');

    /** The id System binds as a mode's HUD (0: none of its own, the mode's stock layout plays). */
    A.boundId = function(system, mode) {
        const id = system && A.isMode(mode) ? Math.floor(Number(system[A.MODES[mode].field]) || 0) : 0;
        return id > 0 ? id : 0;
    };

    /** A 32-bit mix of whole numbers: what a node shows, folded into one number to compare against the last drawing. */
    A.mix = (hash, value) => (Math.imul(hash, 31) + (value | 0)) | 0;

    //-------------------------------------------------------------------------
    // Drawing. `theme` is the Tactical HUD's (fonts, colors, terms, pictures).

    /** The crosshair's state as whole numbers: `{ gap, onTarget, hit, kill, aiming, reload (0-12, 0 none), sprinting, ranged }`. */
    A.crossState = function(hud, sprinting, out) {
        const c = hud.crosshair;
        out.gap = clamp(Math.round(c.spread / 2) * 2, 2, 40);
        out.onTarget = c.onTarget ? 1 : 0;
        out.hit = c.hit > 0 ? 1 : 0;
        out.kill = c.kill > 0 ? 1 : 0;
        out.aiming = c.aiming ? 1 : 0;
        out.reload = hud.ammo.reload > 0 ? 1 + Math.min(11, Math.floor(hud.ammo.reload * 12)) : 0;
        out.sprinting = sprinting ? 1 : 0;
        out.ranged = hud.weapon.ranged ? 1 : 0;
        return out;
    };
    A.crossKey = state => state.gap + state.onTarget * 64 + state.hit * 128 + state.kill * 256 + state.aiming * 512 + state.reload * 1024 + state.sprinting * 16384 + state.ranged * 32768;

    /** The crosshair at the middle of a `size` square. */
    A.drawCrosshair = function(ctx, size, node, state) {
        const m = size / 2, gap = state.gap, length = node.crossLength, thick = node.crossThickness;
        const color = state.onTarget ? node.targetColor : node.crossColor;
        const stroke = (width, style) => { ctx.lineWidth = width; ctx.strokeStyle = style; ctx.stroke(); };
        // A dark edge two pixels wide all round each stroke, its ends too: pale ticks alone are lost on lit stone.
        const both = draw => { ctx.lineCap = 'square'; draw(); stroke(thick + 4, 'rgba(0,0,0,0.8)'); ctx.lineCap = 'butt'; draw(); stroke(thick, color); };
        ctx.save();
        ctx.lineCap = 'butt';
        const hidden = node.hideSprinting && state.sprinting;
        // Reloading (or dashing) leaves the middle dot: the weapon is not ready to be aimed.
        if (state.reload || hidden) ctx.globalAlpha *= state.reload ? 0.35 : 0;
        if (node.crossStyle === 'none') {
            // No mark of its own (a Flight HUD's cursor set to None): the hit and kill markers and the reload ring alone.
        } else if (!state.ranged) {
            // A blade has no spread: a dot, and brackets round it over something it can reach.
            if (state.onTarget) both(() => { ctx.beginPath(); ctx.arc(m, m, 9, Math.PI * 0.75, Math.PI * 1.25); ctx.moveTo(m + 9 * Math.cos(-Math.PI / 4), m + 9 * Math.sin(-Math.PI / 4)); ctx.arc(m, m, 9, -Math.PI / 4, Math.PI / 4); });
        } else if (node.crossStyle === 'cross') {
            both(() => {
                ctx.beginPath();
                ctx.moveTo(m - gap - length, m); ctx.lineTo(m - gap, m);
                ctx.moveTo(m + gap, m); ctx.lineTo(m + gap + length, m);
                ctx.moveTo(m, m - gap - length); ctx.lineTo(m, m - gap);
                ctx.moveTo(m, m + gap); ctx.lineTo(m, m + gap + length);
            });
        } else if (node.crossStyle === 'chevrons') {
            both(() => {
                ctx.beginPath();
                const h = length * 0.6;
                for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                    const x = m + dx * gap, y = m + dy * gap;
                    ctx.moveTo(x + dx * h - dy * h, y + dy * h + dx * h); ctx.lineTo(x, y); ctx.lineTo(x + dx * h + dy * h, y + dy * h - dx * h);
                }
            });
        } else {
            // Dot and Circle: the spread is the ring.
            both(() => { ctx.beginPath(); ctx.arc(m, m, gap + (node.crossStyle === 'circle' ? 2 : 0), 0, Math.PI * 2); });
        }
        ctx.restore();
        ctx.save();
        if (!hidden || state.reload) {
            if (node.crossStyle !== 'none' && (node.crossStyle !== 'cross' || !state.ranged || state.aiming || state.reload)) {
                ctx.beginPath(); ctx.arc(m, m, thick + 0.5, 0, Math.PI * 2);
                ctx.fillStyle = 'rgba(0,0,0,0.65)'; ctx.fill();
                ctx.beginPath(); ctx.arc(m, m, thick - 0.5, 0, Math.PI * 2);
                ctx.fillStyle = color; ctx.fill();
            }
        }
        if (state.reload && node.reloadRing) {
            const r = Math.min(m - 4, 22);
            ctx.beginPath(); ctx.arc(m, m, r, 0, Math.PI * 2);
            stroke(4, 'rgba(0,0,0,0.5)');
            ctx.beginPath(); ctx.arc(m, m, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (state.reload - 1) / 11);
            stroke(3, node.crossColor);
        }
        if (node.hitMarker && (state.hit || state.kill)) {
            // A hit: four slanted ticks. A kill: the same, longer, in red, closed by a ring.
            const inner = state.kill ? 8 : 6, outer = state.kill ? 20 : 13, tint = state.kill ? node.targetColor : '#ffffff';
            const ticks = () => { ctx.beginPath(); for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) { ctx.moveTo(m + dx * inner, m + dy * inner); ctx.lineTo(m + dx * outer, m + dy * outer); } };
            ticks(); stroke(thick + 3, 'rgba(0,0,0,0.65)');
            ticks(); stroke(thick + 1, tint);
            if (state.kill) { ctx.beginPath(); ctx.arc(m, m, outer + 6, 0, Math.PI * 2); stroke(2, tint); }
        }
        ctx.restore();
    };

    /** Vitals: `[portrait]`, the name with the states beside it, HP large, MP and TP side by side under it. */
    A.vitalsLayout = function(node, width, height) {
        const size = node.showPortrait ? Math.min(height, Math.floor(width * 0.3)) : 0;
        const gap = size ? Math.round(height * 0.1) : 0;
        const x = size + gap, w = Math.max(1, width - x);
        // A pool the project turned off (System.json rrPoolsOff) is not shown, whatever the node asks.
        // The editor has no $dataSystem: it hands the project's System over as A.system while it draws.
        const off = key => { const system = A.system || (typeof $dataSystem !== 'undefined' ? $dataSystem : null); return !!system && Array.isArray(system.rrPoolsOff) && system.rrPoolsOff.includes(key); };
        const showMp = node.showMp && !off('mp'), showTp = node.showTp && !off('tp');
        const minor = showMp || showTp;
        const parts = (node.showName || node.showStates ? 0.8 : 0) + 1.25 + (minor ? 0.8 : 0);
        const unit = clamp(Math.floor(height / parts), 12, 48);
        const top = Math.max(0, Math.floor((height - Math.round(parts * unit)) / 2));
        const layout = { unit, small: clamp(Math.round(unit * 0.52), 9, 20), font: clamp(Math.round(unit * 0.62), 10, 24), portrait: size ? { x: 0, y: Math.floor((height - size) / 2), size } : null,
            header: null, hp: null, mp: null, tp: null, icon: 0 };
        let y = top;
        if (node.showName || node.showStates) {
            const h = Math.round(unit * 0.8);
            layout.header = { x, y, width: w, height: h };
            layout.icon = clamp(h - 2, 12, 32);
            y += h;
        }
        layout.hp = { key: 'hp', x, y, width: w, height: Math.round(unit * 1.25) };
        y += layout.hp.height;
        if (minor) {
            const h = Math.round(unit * 0.8), both = showMp && showTp, half = both ? Math.floor((w - 12) / 2) : w;
            if (showMp) layout.mp = { key: 'mp', x, y, width: half, height: h };
            if (showTp) layout.tp = { key: 'tp', x: both ? x + half + 12 : x, y, width: half, height: h };
        }
        return layout;
    };

    /**
     * Vitals at the origin. `unit` is a unit view of the player (the Tactical
     * HUD's: face, model, state icons). Returns false while a picture loads.
     */
    A.drawVitals = function(ctx, width, height, node, hud, unit, theme) {
        const layout = A.vitalsLayout(node, width, height);
        let ready = true;
        if (layout.portrait && unit) ready = F.drawPortrait(ctx, 0, layout.portrait.y, layout.portrait.size, unit, theme, node.accentColor, 2);
        if (layout.header) {
            const r = layout.header;
            let right = r.x + r.width;
            if (node.showStates && unit && unit.icons.length) {
                const sheet = theme.icons();
                if (sheet) {
                    const cell = theme.iconSize || 32, count = Math.min(unit.icons.length, 6);
                    right -= count * (layout.icon + 2);
                    for (let i = 0; i < count; i++) ctx.drawImage(sheet, (unit.icons[i] % 16) * cell, Math.floor(unit.icons[i] / 16) * cell, cell, cell, right + i * (layout.icon + 2), r.y, layout.icon, layout.icon);
                } else if (sheet === null) ready = false;
            }
            if (node.showName) F.text(ctx, theme, hud.name, r.x, r.y, Math.max(1, right - r.x - 6), r.height, 'left', theme.textColor, layout.font, true);
        }
        const gauge = { clipped: node.gaugeStyle !== 'bar', unit: layout.unit, small: layout.small };
        const low = hud.mhp > 0 && hud.hp / hud.mhp < 0.25;
        F.drawGauge(ctx, layout.hp, Object.assign(gauge, { small: clamp(Math.round(layout.unit * 0.66), 10, 24) }), theme.terms.hp, hud.hp + '/' + hud.mhp, hud.mhp > 0 ? hud.hp / hud.mhp : 0, theme.gauge.hp, theme.gauge.back, theme,
            hud.hp <= 0 ? theme.deathColor : low ? theme.crisisColor : theme.textColor, null, '');
        gauge.small = layout.small;
        if (layout.mp) F.drawGauge(ctx, layout.mp, gauge, theme.terms.mp, hud.mmp > 0 ? String(hud.mp) : '', hud.mmp > 0 ? hud.mp / hud.mmp : 0, theme.gauge.mp, theme.gauge.back, theme, theme.textColor, null, '');
        if (layout.tp) F.drawGauge(ctx, layout.tp, gauge, theme.terms.tp, String(hud.tp), hud.tp / 100, theme.gauge.tp, theme.gauge.back, theme, theme.textColor, null, '');
        return ready;
    };

    /**
     * The weapon at the origin: its picture and name above, the magazine's
     * count large over the magazine drawn as a bar (round by round when it
     * is small), and for a blade its combo's steps. While it reloads the bar
     * fills. The number beside the name ("2/3") is the weapon's place in the
     * switching order, `hud.weapon.index`, so it changes with each switch.
     * (No reserve is drawn: the battle keeps no reserve ammunition, and the
     * "Reserve" setting went with it; a stored `showReserve` is ignored.)
     * `extra`: `{ steps, picture, carried: [iconIndex], switching }`, the
     * carried weapons in the switching order.
     */
    A.drawWeapon = function(ctx, width, height, node, hud, theme, extra) {
        const top = Math.round(height * 0.36), big = clamp(Math.round((height - top) * 0.8), 14, 64), small = clamp(Math.round(top * 0.66), 9, 22);
        const weapon = hud.weapon, ammo = hud.ammo;
        let ready = true;
        const sheet = theme.icons(), cell = theme.iconSize || 32, icon = clamp(top - 2, 12, 40);
        if (sheet === null) ready = false;
        if (extra && extra.switching && node.showCarried && extra.carried && extra.carried.length > 1) {
            // The weapons carried, the one in hand framed: shown for a moment after a switch.
            const count = extra.carried.length, step = icon + 6, x0 = width - count * step + 6;
            for (let i = 0; i < count; i++) {
                const x = x0 + i * step;
                if (i === weapon.index) { F.roundedPath(ctx, x - 2, 0, icon + 4, icon + 2, 4); ctx.strokeStyle = node.accentColor; ctx.lineWidth = 2; ctx.stroke(); }
                else ctx.globalAlpha *= 0.5;
                if (sheet) ctx.drawImage(sheet, (extra.carried[i] % 16) * cell, Math.floor(extra.carried[i] / 16) * cell, cell, cell, x, 1, icon, icon);
                if (i !== weapon.index) ctx.globalAlpha /= 0.5;
            }
        } else {
            let right = width;
            if (weapon.count > 1) {
                const tag = (weapon.index + 1) + '/' + weapon.count;
                F.text(ctx, theme, tag, width - small * 2.2, 0, small * 2.2, top, 'right', theme.systemColor, small, false);
                right -= small * 2.6;
            }
            let left = 0;
            if (node.showWeaponPicture) {
                const picture = extra && extra.picture;
                if (picture) { ctx.drawImage(picture, 0, 0, icon, icon); left = icon + 6; }
                else if (sheet && weapon.iconIndex > 0) { ctx.drawImage(sheet, (weapon.iconIndex % 16) * cell, Math.floor(weapon.iconIndex / 16) * cell, cell, cell, 0, Math.round((top - icon) / 2), icon, icon); left = icon + 6; }
            }
            if (node.showWeaponName) F.text(ctx, theme, weapon.name, left, 0, Math.max(1, right - left), top, 'left', theme.textColor, small, true);
        }
        const bar = clamp(Math.round(height * 0.09), 5, 12);
        const y = top, h = height - top - (ammo.capacity > 0 ? bar + 4 : 0);
        if (ammo.capacity > 0) {
            // The magazine: its count large, and under it the magazine itself, one pip a round (a long one as a bar).
            const color = ammo.magazine <= 0 ? theme.deathColor : ammo.magazine <= ammo.capacity * 0.25 ? theme.crisisColor : theme.textColor;
            const reloading = ammo.reload > 0;
            if (reloading) F.text(ctx, theme, A.label(node, 'reloading'), 0, y, width * 0.5, h, 'left', theme.crisisColor, clamp(Math.round(big * 0.42), 9, 22), false);
            F.text(ctx, theme, String(ammo.magazine), 0, y, width, h, 'right', color, big, true);
            const by = height - bar, rate = reloading ? clamp(ammo.reload, 0, 1) : clamp(ammo.magazine / ammo.capacity, 0, 1);
            const fill = reloading ? node.accentColor : ammo.magazine <= ammo.capacity * 0.25 ? theme.crisisColor : theme.textColor;
            if (!reloading && ammo.capacity <= A.MAGAZINE_PIPS) {
                const space = 3, pip = (width - (ammo.capacity - 1) * space) / ammo.capacity;
                for (let i = 0; i < ammo.capacity; i++) {
                    ctx.fillStyle = i < ammo.magazine ? fill : theme.gauge.back;
                    ctx.fillRect(Math.round(i * (pip + space)), by, Math.max(1, Math.round(pip)), bar);
                }
            } else {
                F.clippedPath(ctx, 0, by, width, bar, bar * 0.5);
                ctx.fillStyle = theme.gauge.back; ctx.fill();
                ctx.save(); ctx.clip();
                ctx.fillStyle = fill;
                ctx.fillRect(0, by, Math.round(width * rate), bar);
                ctx.restore();
            }
        } else if (!weapon.ranged && node.showCombo && extra && extra.steps > 1) {
            // The combo: one clipped pip per step, lit up to the one being swung.
            const steps = extra.steps, pip = clamp(Math.floor(width * 0.6 / steps) - 6, 10, 44), ph = clamp(Math.round(h * 0.42), 6, 18);
            const x0 = width - steps * (pip + 6) + 6, py = y + Math.round((h - ph) / 2);
            for (let i = 0; i < steps; i++) {
                F.clippedPath(ctx, x0 + i * (pip + 6), py, pip, ph, ph * 0.5);
                ctx.fillStyle = i < hud.combo ? node.accentColor : theme.gauge.back;
                ctx.fill();
            }
        }
        return ready;
    };

    /** Where the hotbar's slots sit: `out.size`, `out.x0`, `out.y`, `out.step`. */
    A.hotbarLayout = function(node, width, height, count, out) {
        const gap = node.slotGap;
        const size = Math.max(16, Math.min(node.slotSize > 0 ? node.slotSize : 9999, height, Math.floor((width + gap) / Math.max(1, count)) - gap));
        out.size = size; out.step = size + gap;
        out.x0 = Math.floor((width - (count * (size + gap) - gap)) / 2);
        out.y = Math.floor((height - size) / 2);
        return out;
    };

    const hotOut = {};

    /**
     * The hotbar at the origin: one framed slot per skill or item, its icon,
     * its key at the top left, its cost at the bottom right, a shade that
     * drains from the top while it cools down; one that cannot be used is
     * dimmed. `extra`: `{ keys: [text], costs: [text], costColors: [css] }`.
     */
    A.drawHotbar = function(ctx, width, height, node, hud, theme, extra) {
        const slots = hud.hotbar, count = slots.length;
        if (!count) return true;
        const layout = A.hotbarLayout(node, width, height, count, hotOut), size = layout.size;
        const sheet = theme.icons(), cell = theme.iconSize || 32;
        // The icon at its own size, or one and a half or two times it where the slot has the room.
        const icon = size >= cell * 2 + 10 ? cell * 2 : size >= cell * 1.5 + 8 ? cell * 1.5 : size >= cell + 6 ? cell : size - 8, small = clamp(Math.round(size * 0.27), 9, 16);
        for (let i = 0; i < count; i++) {
            const slot = slots[i], x = layout.x0 + i * layout.step, y = layout.y;
            F.roundedPath(ctx, x + 1, y + 1, size - 2, size - 2, 4);
            ctx.fillStyle = 'rgba(8,10,20,0.72)'; ctx.fill();
            ctx.strokeStyle = slot.usable ? node.accentColor : 'rgba(150,156,170,0.6)'; ctx.lineWidth = 2; ctx.stroke();
            if (sheet && slot.iconIndex > 0) {
                if (!slot.usable) ctx.globalAlpha *= 0.35;
                ctx.drawImage(sheet, (slot.iconIndex % 16) * cell, Math.floor(slot.iconIndex / 16) * cell, cell, cell, x + Math.round((size - icon) / 2), y + Math.round((size - icon) / 2), icon, icon);
                if (!slot.usable) ctx.globalAlpha /= 0.35;
            }
            if (slot.cooldown > 0) {
                ctx.save();
                F.roundedPath(ctx, x + 2, y + 2, size - 4, size - 4, 3);
                ctx.clip();
                ctx.fillStyle = 'rgba(0,0,0,0.66)';
                ctx.fillRect(x, y + (size - Math.round(size * clamp(slot.cooldown, 0, 1))), size, size);
                ctx.restore();
            }
            if (node.showKeys && extra && extra.keys && extra.keys[i]) F.text(ctx, theme, extra.keys[i], x + 4, y + 2, size - 8, small + 4, 'left', theme.textColor, small, true);
            if (node.showCost && extra && extra.costs && extra.costs[i]) F.text(ctx, theme, extra.costs[i], x + 4, y + size - small - 6, size - 8, small + 4, 'right', extra.costColors[i] || theme.systemColor, small, false);
        }
        return sheet !== null;
    };

    /** The aimed or locked opponent at the origin: its name over its HP bar; a locked one sits between brackets. */
    A.drawTarget = function(ctx, width, height, node, hud, theme) {
        const target = hud.target;
        if (!target) return;
        const row = Math.round(height * 0.5), font = clamp(Math.round(row * 0.8), 10, 26), bar = clamp(Math.round(height * 0.3), 6, 22);
        const color = target.team === 'ally' ? A.PLAYER_COLOR : node.enemyColor;
        F.text(ctx, theme, target.locked ? '[ ' + target.name + ' ]' : target.name, 0, 0, width, row, 'center', target.locked ? theme.crisisColor : theme.textColor, font, true);
        const by = row + Math.round((height - row - bar) / 2), rate = target.mhp > 0 ? clamp(target.hp / target.mhp, 0, 1) : 0;
        F.clippedPath(ctx, 0, by, width, bar, bar * 0.5);
        ctx.fillStyle = theme.gauge.back; ctx.fill();
        if (rate > 0) { F.clippedPath(ctx, 0, by, Math.max(Math.round(width * rate), bar), bar, bar * 0.5); ctx.fillStyle = color; ctx.fill(); }
        if (node.showNumbers) F.text(ctx, theme, target.hp + '/' + target.mhp, bar, by, width - bar * 2, bar + 1, 'right', theme.textColor, clamp(Math.round(bar * 0.86), 9, 18), false);
    };

    /** One bar over an opponent in the world, at the origin (`rate` 0 to 1); an alerted one wears a mark above its left end. */
    A.drawWorldBar = function(ctx, width, height, node, rate, alerted) {
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = node.enemyColor;
        ctx.fillRect(1, 1, Math.round((width - 2) * clamp(rate, 0, 1)), height - 2);
        if (alerted) { ctx.fillStyle = '#ffd34a'; ctx.fillRect(0, 0, 2, height); }
    };

    /** The mark on the locked opponent: four corners of a square `size` wide. */
    A.drawLockMarker = function(ctx, size, color) {
        const arm = Math.round(size * 0.28);
        ctx.beginPath();
        for (const [x, dx] of [[2, 1], [size - 2, -1]]) for (const [y, dy] of [[2, 1], [size - 2, -1]]) { ctx.moveTo(x + dx * arm, y); ctx.lineTo(x, y); ctx.lineTo(x, y + dy * arm); }
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.stroke();
        ctx.lineWidth = 2; ctx.strokeStyle = color; ctx.stroke();
    };

    /** Where a hit came from: an arc on a ring `size` wide, drawn pointing up (the game turns it toward the hit). */
    A.drawDamageArc = function(ctx, size, color) {
        const m = size / 2, r = m - 10, gradient = ctx.createLinearGradient(0, 0, 0, m);
        gradient.addColorStop(0, color);
        gradient.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.beginPath();
        ctx.arc(m, m, r, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5);
        ctx.arc(m, m, r - 16, -Math.PI / 2 + 0.34, -Math.PI / 2 - 0.34, true);
        ctx.closePath();
        ctx.fillStyle = gradient;
        ctx.fill();
    };

    /** The low-HP edge: the screen's rim tinted, its middle clear. Drawn small once and stretched. */
    A.drawVignette = function(ctx, width, height, color) {
        const gradient = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.38, width / 2, height / 2, Math.max(width, height) * 0.72);
        gradient.addColorStop(0, 'rgba(0,0,0,0)');
        gradient.addColorStop(1, color);
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, width, height);
    };

    /** How strong the low-HP edge is (0 to 1) at an HP rate, for a node's threshold. */
    A.vignetteAlpha = function(node, hp, mhp) {
        const low = node.lowHp / 100;
        if (!node.showVignette || !(mhp > 0) || !(low > 0) || hp <= 0) return 0;
        const rate = hp / mhp;
        return rate >= low ? 0 : clamp(0.25 + 0.6 * (1 - rate / low), 0, 0.85);
    };

    /** Action Text at the origin: the objective, or the notices newest first (`lines`: `[{ text, color }]`). */
    A.drawInfo = function(ctx, width, height, node, hud, theme, lines) {
        const color = isHex(node.textColor) ? node.textColor : theme.paletteColor ? theme.paletteColor(Number(node.textColor) || 0) : theme.textColor;
        if (node.actionInfo === 'objective') {
            const size = node.fontSize > 0 ? node.fontSize : clamp(Math.round(height * 0.62), 10, 72);
            if (hud.objective) F.text(ctx, theme, hud.objective, 4, 0, width - 8, height, node.align || 'left', color, size, !!node.fontBold);
            return;
        }
        const count = Math.min(node.feedLines, lines ? lines.length : 0);
        const row = Math.floor(height / node.feedLines), size = node.fontSize > 0 ? node.fontSize : clamp(Math.round(row * 0.7), 10, 28);
        for (let i = 0; i < count; i++) F.text(ctx, theme, lines[i].text, 4, i * row, width - 8, row, node.align || 'left', lines[i].color || color, size, !!node.fontBold);
    };

    /** A key as a key cap shows it: the digit or letter, or the key's short name. */
    A.keyName = function(code) {
        code = Number(code);
        // The number pad keeps a cap's short form; every other key reads as the Tactical hints name it.
        if (code >= 96 && code <= 105) return 'N' + (code - 96);
        return F.keyName(code);
    };

    /** The key each hotbar slot answers to, from a key map (`{ code: name }`, the game's `Input.keyMapper`). */
    A.hotbarKeys = function(mapper, count, out) {
        out = out || [];
        out.length = 0;
        for (let i = 0; i < count; i++) out.push('');
        for (const code of Object.keys(mapper || {})) {
            const match = /^hotbar(\d+)$/.exec(mapper[code]);
            if (match && Number(match[1]) <= count && !out[Number(match[1]) - 1]) out[Number(match[1]) - 1] = A.keyName(code);
        }
        return out;
    };

    //-------------------------------------------------------------------------
    // The stock layouts. First person: small and against the edges. Third
    // person (Action): the same pieces, the vitals and the weapon larger with
    // the player's portrait, the locked opponent marked in the world. Nothing
    // but the crosshair near the middle of the screen.

    /**
     * The band of the stock map-name window at the top left (`Scene_Map.mapNameWindowRect`: 360 wide, one line
     * high, in the UI area), where a map's display name shows as it is entered: the stock layouts keep their top
     * nodes out of it. `metrics.mapNameHeight` is that window's height (a line and its padding; 60 at the defaults).
     */
    A.mapNameBand = function(metrics) {
        const boxX = Number(metrics && metrics.boxX) || 0, boxY = Number(metrics && metrics.boxY) || 0;
        return { right: boxX + 360, bottom: boxY + (Number(metrics && metrics.mapNameHeight) > 0 ? Number(metrics.mapNameHeight) : 60) };
    };
    /** Where a top node centered on the screen, `w` wide, starts: under the map-name band where it would reach into it. */
    A.topClear = (band, width, w, margin, gap) => (Math.round((width - w) / 2) < band.right + margin ? band.bottom + gap : margin);

    A.stockNodes = function(mode, metrics) {
        if (mode === 'flight') return A.flightStockNodes(metrics);
        const width = Number(metrics && metrics.width) || 816, height = Number(metrics && metrics.height) || 624;
        const third = mode !== 'firstPerson';
        const k = clamp(height / 720, 0.8, 1.6);
        const px = value => Math.round(value * k);
        const margin = px(12);
        const visible = { type: 'always', id: 1, on: true, op: '==', value: 0, script: '' };
        let id = 0;
        const node = (type, name, props) => Object.assign({ id: ++id, type, name, parent: 0, anchor: 'topLeft', x: 0, y: 0, opacity: 255, visible: Object.assign({}, visible) },
            A.defaultProps(type), props);
        const vitals = third ? [px(330), px(112)] : [px(280), px(88)], weapon = third ? [px(240), px(112)] : [px(200), px(88)];
        const slot = px(third ? 52 : 46), hot = 8 * (slot + 6);
        const side = Math.floor((width - margin * 2) * 0.3), band = A.mapNameBand(metrics), target = Math.min(px(360), width - side * 2 - margin * 4);
        return [
            node('actionDamage', 'Damage', { anchor: 'topLeft', x: 0, y: 0, width, height }),
            node('actionBars', 'Enemy Bars', { anchor: 'top', x: 0, y: Math.round(height * 0.28), width: px(64), height: px(8) + 16, barWidth: px(64), barHeight: Math.max(5, px(7)), lockMarker: third }),
            node('actionCrosshair', 'Crosshair', { anchor: 'center', x: 0, y: 0, width: 96, height: 96 }),
            node('actionInfo', 'Objective', { anchor: 'topLeft', x: margin, y: band.bottom + px(4), width: side, height: px(28), actionInfo: 'objective' }),
            node('actionInfo', 'Notices', { anchor: 'topRight', x: -margin, y: margin, width: side, height: px(22) * 4, actionInfo: 'feed', align: 'right' }),
            node('actionTarget', 'Target', { anchor: 'top', x: 0, y: A.topClear(band, width, target, margin, px(4)), width: target, height: px(50) }),
            node('actionVitals', 'Vitals', { anchor: 'bottomLeft', x: margin, y: -margin, width: vitals[0], height: vitals[1], showPortrait: third }),
            node('actionWeapon', 'Weapon', { anchor: 'bottomRight', x: -margin, y: -margin, width: weapon[0], height: weapon[1] }),
            node('actionHotbar', 'Hotbar', { anchor: 'bottom', x: 0, y: -margin, width: Math.min(hot, width - (Math.max(vitals[0], weapon[0]) + margin * 2) * 2), height: slot, slotSize: slot })
        ];
    };

    /** A mode's stock HUD as a whole record (what a project with none of its own gets, and what Stock Layout builds). */
    A.stockRecord = function(mode, metrics) {
        mode = A.isMode(mode) ? mode : 'action';
        return {
            name: A.MODES[mode].name, mode, background: 'none', cancel: { type: 'none' }, firstFocus: 0,
            openTransition: 'fade', closeTransition: 'fade', transitionDuration: 12, coordinateSpace: 'screen',
            nodes: A.stockNodes(mode, metrics), stock: mode, roles: [mode],
            note: mode === 'flight' ? 'Baseline Flight HUD: the nose mark and the aim cursor in the middle, the hull, speed, throttle and height lower left, the radar lower right with the guns over it, marks over enemy craft and the target on top.'
                : mode === 'firstPerson' ? 'Baseline First Person battle HUD: a crosshair, the vitals lower left, the weapon and its magazine lower right, the hotbar between them, the target on top.'
                : 'Baseline Action battle HUD (third person): as First Person, with the player\'s portrait, larger vitals and weapon, and the locked opponent marked in the world.'
        };
    };

    //-------------------------------------------------------------------------
    // A stand-in HUD object from a project's database, in the battle's own
    // shape: what the editor's canvas shows and what the tests draw.

    A.sampleHud = function(data, options) {
        data = data || {};
        options = options || {};
        const system = data.system || {};
        const actor = (options.party && options.party[0]) || (data.actors || []).find(entry => entry && entry.name) || { id: 1, name: 'Hero', classId: 0, initialLevel: 1 };
        const klass = (data.classes && data.classes[actor.classId]) || null;
        const param = id => Number(klass && klass.params && klass.params[id] && klass.params[id][Number(actor.initialLevel) || 1]) || 0;
        const weapon = (data.weapons && data.weapons[(actor.equips || [])[0]]) || (data.weapons || []).find(entry => entry && entry.name) || { id: 0, name: 'Rifle', iconIndex: 0 };
        const enemy = (data.enemies || []).find(entry => entry && entry.name) || { name: 'Enemy', params: [120] };
        const skills = (data.skills || []).filter(entry => entry && entry.id > 2 && entry.stypeId > 0 && entry.iconIndex > 0 && /^[^\s\-=_#*]/.test(entry.name || '')).slice(0, 4);
        const items = (data.items || []).filter(entry => entry && entry.name && entry.itypeId === 1 && entry.iconIndex > 0).slice(0, 2);
        const mhp = param(0) || 100, mmp = param(1) || 30, ehp = Number(enemy.params && enemy.params[0]) || 120;
        const melee = !!options.melee;
        const hotbar = [...skills.map(skill => ({ kind: 'skill', record: skill })), ...items.map(item => ({ kind: 'item', record: item }))].map((entry, index) => ({
            slot: index + 1, kind: entry.kind, id: entry.record.id, name: entry.record.name, iconIndex: entry.record.iconIndex, key: (entry.kind === 'skill' ? 's' : 'i') + entry.record.id,
            cooldown: index === 1 ? 0.6 : 0, usable: index !== 2 }));
        const hud = {
            unitId: 1, name: actor.name, hp: Math.round(mhp * 0.72), mhp, mp: Math.round(mmp * 0.8), mmp, tp: 35,
            weapon: { id: weapon.id, name: weapon.name, iconIndex: weapon.iconIndex || 0, ranged: !melee, index: 0, count: 3 },
            ammo: { magazine: melee ? 0 : 7, capacity: melee ? 0 : 10, reserve: null, reload: 0 },
            crosshair: { x: 0, y: 0, spread: 12, aiming: false, onTarget: true, hit: 0, kill: 0 },
            target: { unitId: 2, name: enemy.name, hp: Math.round(ehp * 0.6), mhp: ehp, team: 'enemy', locked: !!options.locked },
            hotbar, enemies: [{ unitId: 2, hp: Math.round(ehp * 0.6), mhp: ehp, x: 0, y: 0, visible: true, alerted: true }],
            damage: { pulse: 0.7, angle: 130 }, combo: melee ? 2 : 0, guarding: false, dodging: false,
            objective: 'Defeat all enemies'
        };
        const unit = F ? F.newUnitView() : { icons: [] };
        Object.assign(unit, { name: actor.name, team: 'ally', faceName: actor.faceName || '', faceIndex: Number(actor.faceIndex) || 0,
            characterName: actor.characterName || '', characterIndex: Number(actor.characterIndex) || 0, model: options.modelOf ? options.modelOf(actor, true) || null : null });
        for (const state of (data.states || []).filter(entry => entry && entry.iconIndex > 0).slice(0, 2)) unit.icons.push(state.iconIndex);
        const skillCost = skill => (skill.tpCost > 0 ? String(skill.tpCost) : skill.mpCost > 0 ? String(skill.mpCost) : '');
        return {
            hud, unit,
            extra: {
                steps: melee ? 3 : 0, picture: null, switching: false, carried: [weapon.iconIndex || 0],
                keys: hotbar.map((slot, index) => String(index + 1)),
                costs: hotbar.map(slot => (slot.kind === 'skill' ? skillCost((data.skills || [])[slot.id] || {}) : '')),
                costKinds: hotbar.map(slot => (slot.kind === 'skill' && ((data.skills || [])[slot.id] || {}).tpCost > 0 ? 'tp' : 'mp')),
                costColors: []
            },
            feed: [{ text: stockWord(A.LABELS.defeated).replace('%1', enemy.name), color: '' }]
        };
    };

    //-------------------------------------------------------------------------
    // Flight HUD: the HUD while the player flies a vehicle freely, in a battle
    // in the air or out of one, in place of the Action HUD. Its own nodes:
    //   Reticle         the nose mark in the middle of the view (where the
    //                   craft is going) and the aim cursor the mouse moves
    //                   (the guns aim there; the further out, the faster it
    //                   turns)
    //   Hull and Flight the craft's HP (MP and TP where it has them), its
    //                   name, speed, throttle and height
    //   Targets         marks over enemy craft in view with their HP and
    //                   distance, arrows at the edge of the screen to those
    //                   out of it, the lead mark (where to aim to hit the
    //                   target), and a panel with the target's name, HP and
    //                   distance; the target is the craft nearest the cursor
    //   Radar           the craft and the scenery round the ship in three
    //                   dimensions, turned with the ship's heading or north
    //                   up: a tilted disc with height lines (as in space
    //                   games), a globe, or a flat scope seen from above; the
    //                   map's edges (an edge that leads to another map in the
    //                   exit color) and the ways up and down (a ring at that
    //                   height, and a chevron at the corner)
    // and the Action HUD's Damage Marks (the low-HP edge, by the hull) and
    // Action Text (the battle's objective, who fell).
    //
    // Everything draws from one flight object the game fills in place each
    // frame (reactor_ui.js), the shape `A.sampleFlight` builds for the editor:
    //   { name, hp, mhp, mp, mmp, tp, hull (0/1: a battler is there), speed,
    //     top, throttle (0-1), alt, aimX, aimY (-1-1), heading: { hx, hz },
    //     objective, damage: { pulse, angle },
    //     blips: [{ side, dx, dy, dz, size }] (blipCount used; dx, dy, dz in
    //       tiles from the ship: x east, y up, z south),
    //     marks: [{ id, name, hp, mhp, dist, sx, sy (its middle on the screen), half (half
    //       its drawn height, pixels), inside, side }] (markCount),
    //     target (index into marks, -1 none), lead: { on, x, y },
    //     edges: [west, east, north, south] (tiles to each edge, NaN: none),
    //     open: [4 x 0/1] (an edge that leads to another map), up, down
    //       (tiles to the way up and down, NaN: none),
    //     cross: the aim cursor's state in the crosshair's shape (`crossState`: gap, onTarget,
    //       hit, kill, reload 0-12), spreadPx (the guns' spread on the screen),
    //     arms: [{ weapon, name, iconIndex, count, left, capacity, reload, spare }] (armCount):
    //       the guns' weapons, `groupGuns` }

    A.RADAR_STYLES = ['disc', 'globe', 'flat'];
    /** The most weapon rows the Weapons node shows (each weapon once, with how many guns fire it). */
    A.ARMS_MOST = 6;
    /** A blip's side: an enemy craft, an ally, another craft, a prop. */
    A.SIDE = { enemy: 0, ally: 1, neutral: 2, prop: 3 };
    /** The most blips a radar draws, whatever its setting. */
    A.RADAR_MOST = 96;
    /** The most craft the Targets node marks at once. */
    A.MARKS_MOST = 24;
    /** The radar's blip sheet: one cell a side (rows) and height (columns: level, above, below), and the target's ring. */
    A.BLIP_CELL = 18;
    // The tilted disc and the globe: how flat the plane looks (the sine of the view's height) and how far up a height reaches.
    const DISC_SQUASH = 0.42, DISC_LIFT = 0.5, GLOBE_LIFT = Math.sqrt(1 - DISC_SQUASH * DISC_SQUASH);

    /** Where the radar sits in a node `width` x `height`: its middle, its radius, the plane's squash and the height's scale. */
    A.radarLayout = function(node, width, height, out) {
        out = out || {};
        const side = Math.max(24, Math.min(width, height));
        out.side = side;
        out.cx = width / 2; out.cy = height / 2;
        out.radius = Math.max(4, side / 2 - Math.max(6, Math.round(side * 0.05)));
        const style = node.radarStyle;
        out.squash = style === 'flat' ? 1 : DISC_SQUASH;
        out.lift = style === 'flat' ? 0 : style === 'globe' ? GLOBE_LIFT : DISC_LIFT;
        out.blip = clamp(Math.round(side * 0.045), 5, 12);
        return out;
    };

    /**
     * The ship's heading on the ground plane from its nose and top (`fx, fy, fz`, `ux, uz`): the nose's, and pointing
     * up or down the way its top shows it would level out. Into `out` `{ hx, hz }`, a unit vector (north, -z, when unknown).
     */
    A.radarHeading = function(fx, fy, fz, ux, uz, out) {
        let hx = fx - fy * ux, hz = fz - fy * uz;
        const n = Math.sqrt(hx * hx + hz * hz);
        if (n > 1e-6 && Number.isFinite(n)) { hx /= n; hz /= n; } else { hx = 0; hz = -1; }
        out.hx = hx; out.hz = hz;
        return out;
    };

    /** A world offset from the ship (x east, y up, z south, tiles) in the radar's frame: `r` right, `f` ahead, `u` up, into `out`. */
    A.radarRelative = function(node, dx, dy, dz, heading, out) {
        const north = node.radarTurn === 'north';
        const hx = north ? 0 : heading.hx, hz = north ? -1 : heading.hz;
        out.r = -dx * hz + dz * hx;
        out.f = dx * hx + dz * hz;
        out.u = dy;
        return out;
    };

    /**
     * A point round the ship on the radar (`r`, `f`, `u` in tiles, the radar's frame) into `out`: `x, y` where its
     * blip is drawn, `baseY` the foot of its height line on the plane, `edge` 1 past the range (pinned to the rim),
     * `height` (flat: 1 above, -1 below, 0 about level) and `depth` (the globe: 0 its near side, 1 its far side).
     */
    A.radarPoint = function(node, layout, r, f, u, out) {
        const range = node.radarRange > 0 ? node.radarRange : 100, R = layout.radius;
        let nr = r / range, nf = f / range, nu = u / range;
        out.edge = 0;
        if (node.radarStyle === 'globe') {
            const d = Math.sqrt(nr * nr + nf * nf + nu * nu);
            if (d > 1) { nr /= d; nf /= d; nu /= d; out.edge = 1; }
        } else {
            const d = Math.sqrt(nr * nr + nf * nf);
            if (d > 1) { nr /= d; nf /= d; out.edge = 1; }
            nu = nu > 1 ? 1 : nu < -1 ? -1 : nu;
        }
        out.x = layout.cx + nr * R;
        out.baseY = layout.cy - nf * R * layout.squash;
        out.y = out.baseY - nu * R * layout.lift;
        const band = Math.max(2, range * 0.04);
        out.height = node.radarStyle === 'flat' ? (u > band ? 1 : u < -band ? -1 : 0) : 0;
        out.depth = node.radarStyle === 'globe' ? clamp((nf * GLOBE_LIFT - nu * DISC_SQUASH + 1) / 2, 0, 1) : 0;
        return out;
    };

    /**
     * A map edge on the radar's plane: the line `n . p = c` (`nr, nf` its unit normal in the radar's frame, `c` its
     * distance as a share of the range) as a chord of the radar's circle, into `out` `{ x1, y1, x2, y2 }`. False when
     * it lies past the rim.
     */
    A.radarChord = function(layout, nr, nf, c, out) {
        if (!(c >= 0 && c < 1)) return false;
        const t = Math.sqrt(1 - c * c), R = layout.radius, s = layout.squash;
        const pr = nr * c, pf = nf * c;
        out.x1 = layout.cx + (pr - nf * t) * R; out.y1 = layout.cy - (pf + nr * t) * R * s;
        out.x2 = layout.cx + (pr + nf * t) * R; out.y2 = layout.cy - (pf - nr * t) * R * s;
        return true;
    };

    /** The ring a way up or down draws at its height (`u` tiles over the ship), into `out` `{ y, rx, ry }`; false out of range or on a flat radar. */
    A.radarPlane = function(node, layout, u, out) {
        const range = node.radarRange > 0 ? node.radarRange : 100, nu = u / range;
        if (node.radarStyle === 'flat' || !(Math.abs(nu) < 1)) return false;
        const s = node.radarStyle === 'globe' ? Math.sqrt(1 - nu * nu) : 1;
        out.rx = layout.radius * s; out.ry = layout.radius * s * layout.squash;
        out.y = layout.cy - nu * layout.radius * layout.lift;
        return true;
    };

    /** The color of a blip's side. */
    A.sideColor = function(node, side) {
        return side === A.SIDE.enemy ? node.enemyColor : side === A.SIDE.ally ? node.allyColor : side === A.SIDE.prop ? node.propColor : node.neutralColor;
    };

    const ellipse = (ctx, cx, cy, rx, ry) => { ctx.beginPath(); ctx.ellipse(cx, cy, Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, Math.PI * 2); };

    /** The radar's back: its plate, the range rings, the axes and the forward tick. Drawn once. */
    A.drawRadarBack = function(ctx, width, height, node, layout) {
        const { cx, cy, radius: R, squash: s } = layout, line = node.radarColor;
        ctx.save();
        const globe = node.radarStyle === 'globe';
        // The plate: a circle (flat, globe) or the disc's ellipse, and for the disc a soft shadow of the heights' room.
        if (node.radarBack > 0) {
            ctx.save();
            ctx.globalAlpha *= node.radarBack / 255;
            ctx.fillStyle = '#060a12';
            if (globe || node.radarStyle === 'flat') ellipse(ctx, cx, cy, R + 4, R + 4);
            else ellipse(ctx, cx, cy, R + 6, R * s + 6);
            ctx.fill();
            ctx.restore();
        }
        ctx.strokeStyle = line;
        ctx.lineWidth = 1;
        ctx.globalAlpha *= 0.35;
        for (const share of [1 / 3, 2 / 3]) { ellipse(ctx, cx, cy, R * share, R * share * s); ctx.stroke(); }
        ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R * s); ctx.lineTo(cx, cy + R * s);
        if (globe) { ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); }
        ctx.stroke();
        ctx.globalAlpha /= 0.35;
        ctx.globalAlpha *= 0.85;
        ctx.lineWidth = 1.5;
        if (globe) { ellipse(ctx, cx, cy, R, R); ctx.stroke(); }
        ellipse(ctx, cx, cy, R, R * s); ctx.stroke();
        ctx.globalAlpha /= 0.85;
        // Ahead: a tick at the top of the rim.
        ctx.beginPath(); ctx.moveTo(cx, cy - R * s - 1); ctx.lineTo(cx, cy - R * s - 7); ctx.lineWidth = 2; ctx.stroke();
        ctx.restore();
    };

    /** A way up or down: a dashed ring (`rx`, `ry` its radii) about (`cx`, `cy`). */
    A.drawRadarRing = function(ctx, cx, cy, rx, ry, color) {
        ctx.save();
        ctx.setLineDash([4, 4]);
        ellipse(ctx, cx, cy, rx, ry);
        ctx.lineWidth = 1.5; ctx.strokeStyle = color; ctx.stroke();
        ctx.restore();
    };

    /** The ship at the radar's middle: a chevron `size` long pointing ahead (up). */
    A.drawRadarShip = function(ctx, x, y, size, color) {
        const h = size / 2;
        ctx.beginPath();
        ctx.moveTo(x, y - h); ctx.lineTo(x + h * 0.8, y + h); ctx.lineTo(x, y + h * 0.45); ctx.lineTo(x - h * 0.8, y + h); ctx.closePath();
        ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.stroke();
        ctx.fillStyle = color; ctx.fill();
    };

    /**
     * A blip `size` wide about (`x`, `y`): an enemy a diamond, an ally a dot, another craft a ring, a prop a small
     * square; `height` (flat) a tick above (1) or below (-1); `target` a ring round it.
     */
    A.drawBlip = function(ctx, x, y, size, side, color, height, target) {
        const h = size / 2;
        ctx.beginPath();
        if (side === A.SIDE.enemy) { ctx.moveTo(x, y - h - 1); ctx.lineTo(x + h + 1, y); ctx.lineTo(x, y + h + 1); ctx.lineTo(x - h - 1, y); ctx.closePath(); }
        else if (side === A.SIDE.prop) ctx.rect(x - h * 0.7, y - h * 0.7, h * 1.4, h * 1.4);
        else ctx.arc(x, y, h, 0, Math.PI * 2);
        ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.stroke();
        if (side === A.SIDE.neutral) { ctx.lineWidth = 2; ctx.strokeStyle = color; ctx.stroke(); }
        else { ctx.fillStyle = color; ctx.fill(); }
        if (height) {
            ctx.beginPath();
            const ty = height > 0 ? y - h - 2 : y + h + 2, d = height > 0 ? -1 : 1;
            ctx.moveTo(x - 3, ty); ctx.lineTo(x + 3, ty); ctx.lineTo(x, ty + d * 4); ctx.closePath();
            ctx.fillStyle = color; ctx.fill();
        }
        if (target) { ctx.beginPath(); ctx.arc(x, y, h + 4, 0, Math.PI * 2); ctx.lineWidth = 1.5; ctx.strokeStyle = '#ffffff'; ctx.stroke(); }
    };

    /** The blip sheet the game's sprites take their pictures from: a row a side (and a fifth, the target enemy), a column a height. */
    A.drawBlipSheet = function(ctx, node, size, cell) {
        cell = cell > 0 ? cell : A.BLIP_CELL;
        for (let row = 0; row < 5; row++) {
            const side = row === 4 ? A.SIDE.enemy : row, blip = Math.min(side === A.SIDE.prop ? Math.max(3, size - 3) : size, cell - 10);
            for (let column = 0; column < 3; column++) A.drawBlip(ctx, column * cell + cell / 2, row * cell + cell / 2, blip, side, A.sideColor(node, side), column === 1 ? 1 : column === 2 ? -1 : 0, row === 4);
        }
    };

    /** Where the chevron of the way up (`dir` 1) or down (-1) sits: beside the radar's rim, over or under it. */
    A.exitChevronAt = function(layout, dir, out) {
        out = out || {};
        const reach = layout.squash < 1 && layout.lift <= DISC_LIFT ? layout.radius * layout.squash : layout.radius;
        out.x = Math.round(layout.cx + layout.radius * 0.82);
        out.y = Math.round(layout.cy - dir * (reach + 4));
        return out;
    };

    /** A chevron for the way up (`dir` 1) or down (-1), `size` wide, about (`x`, `y`). */
    A.drawExitChevron = function(ctx, x, y, size, dir, color) {
        const h = size / 2;
        ctx.beginPath();
        ctx.moveTo(x - h, y + dir * h * 0.5); ctx.lineTo(x, y - dir * h * 0.5); ctx.lineTo(x + h, y + dir * h * 0.5);
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.stroke();
        ctx.lineWidth = 2; ctx.strokeStyle = color; ctx.stroke();
    };

    // Scratch for the drawing below (never kept by a caller).
    const REL = { r: 0, f: 0, u: 0 }, PT = { x: 0, y: 0, baseY: 0, edge: 0, height: 0, depth: 0 };
    const CH = { x1: 0, y1: 0, x2: 0, y2: 0 }, PL = { y: 0, rx: 0, ry: 0 };
    /** The world normals of the four edges, west, east, north, south (x east, z south). */
    A.EDGE_NORMALS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

    /** Whether a radar shows a blip: props as the node asks, craft past the range only enemies, at the rim, when it asks. */
    A.radarShows = function(node, side, edge, groundless) {
        if (side === A.SIDE.prop && (node.radarProps === 'none' || (node.radarProps === 'space' && !groundless))) return false;
        return !edge || (side === A.SIDE.enemy && node.radarRim);
    };

    /**
     * The whole radar at the origin of a `width` x `height` box, from a flight object: what the editor's canvas
     * shows. The game draws the same pieces as sprites that only move (reactor_ui.js), from the same math.
     */
    A.drawRadar = function(ctx, width, height, node, flight) {
        const layout = A.radarLayout(node, width, height, {});
        A.drawRadarBack(ctx, width, height, node, layout);
        if (node.radarExits) {
            for (let i = 0; i < 4; i++) {
                const dist = flight.edges[i], range = node.radarRange;
                if (!Number.isFinite(dist)) continue;
                A.radarRelative(node, A.EDGE_NORMALS[i][0], 0, A.EDGE_NORMALS[i][1], flight.heading, REL);
                if (!A.radarChord(layout, REL.r, REL.f, dist / range, CH)) continue;
                ctx.beginPath(); ctx.moveTo(CH.x1, CH.y1); ctx.lineTo(CH.x2, CH.y2);
                ctx.lineWidth = 2; ctx.strokeStyle = flight.open[i] ? node.exitColor : node.radarColor; ctx.stroke();
            }
            for (const [u, dir] of [[flight.up, 1], [-flight.down, -1]]) {
                if (!Number.isFinite(u)) continue;
                if (A.radarPlane(node, layout, u, PL)) A.drawRadarRing(ctx, layout.cx, PL.y, PL.rx, PL.ry, node.exitColor);
                const near = clamp(1 - Math.abs(u) / node.radarRange, 0, 1);
                if (near > 0) { const at = A.exitChevronAt(layout, dir); ctx.save(); ctx.globalAlpha *= 0.35 + 0.65 * near; A.drawExitChevron(ctx, at.x, at.y, 10, dir, node.exitColor); ctx.restore(); }
            }
        }
        const groundless = !!flight.groundless, most = Math.min(node.radarBlips, A.RADAR_MOST, flight.blipCount);
        const target = flight.target >= 0 ? flight.marks[flight.target] : null;
        for (let i = 0; i < most; i++) {
            const blip = flight.blips[i];
            A.radarRelative(node, blip.dx, blip.dy, blip.dz, flight.heading, REL);
            A.radarPoint(node, layout, REL.r, REL.f, REL.u, PT);
            if (!A.radarShows(node, blip.side, PT.edge, groundless)) continue;
            const color = A.sideColor(node, blip.side);
            ctx.save();
            if (PT.depth > 0.5) ctx.globalAlpha *= 1 - (PT.depth - 0.5) * 0.9;
            if (node.radarStyle === 'disc' && Math.abs(PT.y - PT.baseY) >= 1) {
                ctx.beginPath(); ctx.moveTo(PT.x, PT.baseY); ctx.lineTo(PT.x, PT.y); ctx.lineWidth = 1.5; ctx.strokeStyle = color; ctx.stroke();
                ctx.beginPath(); ctx.arc(PT.x, PT.baseY, 1.5, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
            }
            A.drawBlip(ctx, PT.x, PT.y, blip.side === A.SIDE.prop ? Math.max(3, layout.blip - 3) : layout.blip, blip.side, color, PT.height, !!target && target.id === blip.id);
            ctx.restore();
        }
        ctx.save();
        if (node.radarTurn === 'north') { ctx.translate(layout.cx, layout.cy); ctx.rotate(Math.atan2(flight.heading.hx, -flight.heading.hz)); ctx.translate(-layout.cx, -layout.cy); }
        A.drawRadarShip(ctx, layout.cx, layout.cy, layout.blip + 4, '#ffffff');
        ctx.restore();
        return layout;
    };

    /** The nose mark or the aim cursor, `mark` wide, in the middle of a `size` square, with a dark edge as the crosshair has. */
    A.drawFlightMark = function(ctx, size, style, mark, color, thick) {
        if (style === 'none') return;
        const m = size / 2, r = mark / 2;
        const stroke = (width, colour) => { ctx.lineWidth = width; ctx.strokeStyle = colour; ctx.stroke(); };
        const both = draw => { ctx.lineCap = 'square'; draw(); stroke(thick + 3, 'rgba(0,0,0,0.65)'); ctx.lineCap = 'butt'; draw(); stroke(thick, color); };
        ctx.save();
        if (style === 'ring' || style === 'circle') both(() => {
            ctx.beginPath(); ctx.arc(m, m, r, 0, Math.PI * 2);
            // The nose ring wears four ticks outside it.
            if (style === 'ring') { const a = r + 4, b = r + Math.max(6, r * 0.45); ctx.moveTo(m - b, m); ctx.lineTo(m - a, m); ctx.moveTo(m + a, m); ctx.lineTo(m + b, m); ctx.moveTo(m, m - b); ctx.lineTo(m, m - a); ctx.moveTo(m, m + a); ctx.lineTo(m, m + b); }
        });
        else if (style === 'cross') both(() => {
            const gap = Math.max(2, r * 0.3);
            ctx.beginPath(); ctx.moveTo(m - r, m); ctx.lineTo(m - gap, m); ctx.moveTo(m + gap, m); ctx.lineTo(m + r, m); ctx.moveTo(m, m - r); ctx.lineTo(m, m - gap); ctx.moveTo(m, m + gap); ctx.lineTo(m, m + r);
        });
        else if (style === 'chevrons') both(() => {
            ctx.beginPath();
            const h = Math.max(3, r * 0.45);
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const x = m + dx * r, y = m + dy * r; ctx.moveTo(x + dx * h - dy * h, y + dy * h + dx * h); ctx.lineTo(x, y); ctx.lineTo(x + dx * h + dy * h, y + dy * h - dx * h); }
        });
        // A dot in the middle of every style but the cross.
        if (style !== 'cross') {
            const dot = style === 'dot' ? Math.max(2, Math.min(r, thick + 2)) : Math.max(1.5, thick * 0.75);
            ctx.beginPath(); ctx.arc(m, m, dot + 1.5, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,0.65)'; ctx.fill();
            ctx.beginPath(); ctx.arc(m, m, dot, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
        }
        ctx.restore();
    };

    /** The square a reticle's mark is drawn in: room for the mark, its ticks and its edge. */
    A.markBox = (mark, thick) => Math.ceil(mark * 1.5 + thick * 2 + 16);

    /** Where the aim cursor is on a `width` x `height` screen, from the flight's aim (-1 to 1), into `out` `{ x, y }`. */
    A.cursorAt = function(node, width, height, aimX, aimY, out) {
        const reach = Math.min(width, height) * node.cursorReach / 100;
        out.x = width / 2 + clamp(aimX, -1, 1) * reach;
        out.y = height / 2 + clamp(aimY, -1, 1) * reach;
        return out;
    };

    /**
     * Hull and Flight at the origin: the craft's name, its HP large, MP and TP under it where it has them, then its
     * speed, throttle and height side by side. Returns the rows it laid out.
     */
    A.drawFlightHull = function(ctx, width, height, node, flight, theme) {
        const showMp = node.showMp && flight.mmp > 0, showTp = node.showTp;
        const readouts = (node.showSpeed ? 1 : 0) + (node.showThrottle ? 1 : 0) + (node.showAltitude ? 1 : 0);
        const hull = !!flight.hull, minor = hull && (showMp || showTp);
        const parts = (node.showCraftName ? 0.75 : 0) + (hull ? 1.1 : 0) + (minor ? 0.75 : 0) + (readouts ? 1.25 : 0);
        if (!(parts > 0)) return;
        const unit = clamp(Math.floor(height / parts), 10, 48);
        let y = Math.max(0, Math.floor((height - Math.round(parts * unit)) / 2));
        const small = clamp(Math.round(unit * 0.55), 9, 20), font = clamp(Math.round(unit * 0.62), 10, 24);
        if (node.showCraftName && flight.name) F.text(ctx, theme, flight.name, 0, y, width, Math.round(unit * 0.75), 'left', theme.textColor, font, true);
        if (node.showCraftName) y += Math.round(unit * 0.75);
        const gauge = { clipped: node.gaugeStyle !== 'bar', unit, small: clamp(Math.round(unit * 0.62), 10, 22) };
        if (hull) {
            const hp = { x: 0, y, width, height: Math.round(unit * 1.1) };
            const low = flight.mhp > 0 && flight.hp / flight.mhp < 0.25;
            F.drawGauge(ctx, hp, gauge, theme.terms.hp, flight.mhp > 0 ? flight.hp + '/' + flight.mhp : '', flight.mhp > 0 ? flight.hp / flight.mhp : 0,
                low ? [theme.crisisColor, theme.deathColor] : [node.accentColor, node.accentColor], theme.gauge.back, theme,
                flight.hp <= 0 && flight.mhp > 0 ? theme.deathColor : low ? theme.crisisColor : theme.textColor, null, '');
            y += hp.height;
        }
        if (minor) {
            const h = Math.round(unit * 0.75), both = showMp && showTp, half = both ? Math.floor((width - 12) / 2) : width;
            gauge.small = small;
            if (showMp) F.drawGauge(ctx, { x: 0, y, width: half, height: h }, gauge, theme.terms.mp, String(flight.mp), flight.mp / flight.mmp, theme.gauge.mp, theme.gauge.back, theme, theme.textColor, null, '');
            if (showTp) F.drawGauge(ctx, { x: both ? half + 12 : 0, y, width: half, height: h }, gauge, theme.terms.tp, String(flight.tp), flight.tp / 100, theme.gauge.tp, theme.gauge.back, theme, theme.textColor, null, '');
            y += h;
        }
        if (readouts) {
            const h = Math.round(unit * 1.25), column = Math.floor(width / readouts), label = Math.round(h * 0.38);
            let x = 0;
            const readout = (key, value, rate, color) => {
                F.text(ctx, theme, A.label(node, key), x, y, column - 6, label, 'left', color || theme.systemColor, clamp(Math.round(label * 0.9), 8, 18), !!color);
                F.text(ctx, theme, value, x, y + label, column - 6, h - label - (rate >= 0 ? 5 : 0), 'left', color || theme.textColor, clamp(Math.round((h - label) * 0.72), 10, 30), true);
                if (rate >= 0) {
                    ctx.fillStyle = theme.gauge.back; ctx.fillRect(x, y + h - 4, column - 12, 4);
                    ctx.fillStyle = color || node.accentColor; ctx.fillRect(x, y + h - 4, Math.round((column - 12) * clamp(rate, 0, 1)), 4);
                }
                x += column;
            };
            // (Fixed wings near their stall speed, and under it: the speed says so.)
            if (node.showSpeed) readout(flight.warn === 2 ? 'stall' : 'speed', String(Math.round(flight.speed)), flight.top > 0 ? flight.speed / flight.top : -1,
                flight.warn === 2 ? theme.deathColor : flight.warn === 1 ? theme.crisisColor : null);
            if (node.showThrottle) readout('throttle', Math.round(flight.throttle * 100) + '%', flight.throttle);
            if (node.showAltitude) readout('altitude', String(Math.round(flight.alt)), -1);
        }
    };

    /** A mark over a craft, `size` square: four corners, and for the target a diamond inside. */
    A.drawTargetMark = function(ctx, size, color, target) {
        A.drawLockMarker(ctx, size, color);
        if (target) A.drawFocusMark(ctx, size, color);
    };

    /** The target's diamond in the middle of a `size` square. */
    A.drawFocusMark = function(ctx, size, color) {
        const m = size / 2, h = Math.max(3, size * 0.14);
        ctx.beginPath(); ctx.moveTo(m, m - h); ctx.lineTo(m + h, m); ctx.lineTo(m, m + h); ctx.lineTo(m - h, m); ctx.closePath();
        ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.stroke();
        ctx.lineWidth = 1.5; ctx.strokeStyle = color; ctx.stroke();
    };

    /** One corner of a mark: an L with arms `arm` long, its point at (`MARK_TIP`, `MARK_TIP`), opening down and right. */
    A.MARK_TIP = 3;
    A.drawMarkCorner = function(ctx, arm, color) {
        const t = A.MARK_TIP;
        ctx.beginPath(); ctx.moveTo(t, t + arm); ctx.lineTo(t, t); ctx.lineTo(t + arm, t);
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.stroke();
        ctx.lineWidth = 2; ctx.strokeStyle = color; ctx.stroke();
    };

    /** How far from a mark's middle its corners sit: round the craft as it is drawn (`half`, pixels), never smaller than the node's mark. */
    A.markHalf = (node, half, height) => clamp(Math.round(Math.max(node.markSize / 2, (Number(half) || 0) * 0.85)), Math.round(node.markSize / 2), Math.max(node.markSize, Math.round(height * 0.3)));

    /** An arrow at the screen's edge, `size` square, pointing right (the game turns it toward the craft). */
    A.drawEdgeArrow = function(ctx, size, color) {
        const m = size / 2, h = size * 0.38;
        ctx.beginPath(); ctx.moveTo(m + h, m); ctx.lineTo(m - h * 0.7, m - h * 0.8); ctx.lineTo(m - h * 0.25, m); ctx.lineTo(m - h * 0.7, m + h * 0.8); ctx.closePath();
        ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.stroke();
        ctx.fillStyle = color; ctx.fill();
    };

    /** A mark round a craft at (`x`, `y`): its four corners `half` from the middle, and for the target the diamond. As the game places them. */
    A.drawCraftMark = function(ctx, x, y, half, node, color, target) {
        const arm = Math.max(5, Math.round(node.markSize * 0.28)), t = A.MARK_TIP;
        for (let k = 0; k < 4; k++) {
            ctx.save();
            ctx.translate(k === 0 || k === 3 ? x - half : x + half, k < 2 ? y - half : y + half);
            ctx.rotate(k * Math.PI / 2);
            ctx.translate(-t, -t);
            A.drawMarkCorner(ctx, arm, color);
            ctx.restore();
        }
        if (target) { ctx.save(); ctx.translate(x - node.markSize / 2, y - node.markSize / 2); A.drawFocusMark(ctx, node.markSize, color); ctx.restore(); }
    };

    /** The lead mark, `size` square: a small ring with a dot, where to aim for the bolts to meet the target. */
    A.drawLeadMark = function(ctx, size, color) {
        const m = size / 2, r = size * 0.32;
        ctx.beginPath(); ctx.arc(m, m, r, 0, Math.PI * 2);
        ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(0,0,0,0.65)'; ctx.stroke();
        ctx.lineWidth = 1.5; ctx.strokeStyle = color; ctx.stroke();
        ctx.beginPath(); ctx.arc(m, m, 1.5, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
    };

    /** A mark's distance as it is written under it: whole tiles. */
    A.distanceText = dist => String(Math.max(0, Math.round(dist)));
    /** The distance under a mark, in the middle of a `width` x `height` picture. */
    A.drawDistance = function(ctx, width, height, dist, theme) {
        F.text(ctx, theme, A.distanceText(dist), 0, 0, width, height, 'center', theme.textColor, clamp(Math.round(height * 0.7), 9, 20), false);
    };

    /** The target panel at the origin: the target's name and distance over its HP bar (`mark` one of the flight's marks). */
    A.drawFlightTarget = function(ctx, width, height, node, mark, theme) {
        if (!mark) return;
        const row = Math.round(height * 0.5), font = clamp(Math.round(row * 0.78), 10, 26), bar = clamp(Math.round(height * 0.2), 5, 14);
        const color = mark.side === A.SIDE.enemy ? node.enemyColor : node.neutralColor;
        const tag = node.showDistance ? A.distanceText(mark.dist) : '';
        if (tag) F.text(ctx, theme, tag, width * 0.75, 0, width * 0.25, row, 'right', theme.systemColor, clamp(Math.round(font * 0.8), 9, 22), false);
        F.text(ctx, theme, mark.name, 0, 0, tag ? width * 0.75 : width, row, tag ? 'left' : 'center', theme.textColor, font, true);
        const by = row + Math.round((height - row - bar) / 2), rate = mark.mhp > 0 ? clamp(mark.hp / mark.mhp, 0, 1) : 0;
        F.clippedPath(ctx, 0, by, width, bar, bar * 0.5);
        ctx.fillStyle = theme.gauge.back; ctx.fill();
        if (rate > 0) { F.clippedPath(ctx, 0, by, Math.max(Math.round(width * rate), bar), bar, bar * 0.5); ctx.fillStyle = color; ctx.fill(); }
    };

    /**
     * Where an arrow to a point off the screen sits: on the box `inset` inside the screen's edge, on the line from
     * the middle toward (`sx`, `sy`), into `out` `{ x, y, angle }` (radians, 0 pointing right).
     */
    A.edgePoint = function(sx, sy, width, height, inset, out) {
        const cx = width / 2, cy = height / 2;
        let dx = sx - cx, dy = sy - cy;
        if (!(Math.abs(dx) > 1e-6 || Math.abs(dy) > 1e-6)) { dx = 0; dy = 1; }
        const hx = Math.max(1, cx - inset), hy = Math.max(1, cy - inset);
        const k = Math.min(Math.abs(dx) > 1e-9 ? hx / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? hy / Math.abs(dy) : Infinity);
        out.x = cx + dx * k; out.y = cy + dy * k;
        out.angle = Math.atan2(dy, dx);
        return out;
    };

    /** The Flight HUD's stock layout: the radar lower right, the hull lower left, the target panel on top, the reticle in the middle. */
    A.flightStockNodes = function(metrics) {
        const width = Number(metrics && metrics.width) || 816, height = Number(metrics && metrics.height) || 624;
        const k = clamp(height / 720, 0.8, 1.6);
        const px = value => Math.round(value * k);
        const margin = px(12);
        const visible = { type: 'always', id: 1, on: true, op: '==', value: 0, script: '' };
        let id = 0;
        const node = (type, name, props) => Object.assign({ id: ++id, type, name, parent: 0, anchor: 'topLeft', x: 0, y: 0, opacity: 255, visible: Object.assign({}, visible) },
            A.defaultProps(type), props);
        const side = Math.floor((width - margin * 2) * 0.3), band = A.mapNameBand(metrics), target = Math.min(px(360), width - side * 2 - margin * 4);
        const radar = Math.min(px(230), Math.floor(height * 0.36), Math.floor(width * 0.3));
        const hull = [Math.min(px(340), Math.floor(width * 0.4)), px(116)];
        return [
            node('actionDamage', 'Damage', { anchor: 'topLeft', x: 0, y: 0, width, height, showDirection: false }),
            node('flightReticle', 'Reticle', { anchor: 'center', x: 0, y: 0, width: 96, height: 96, noseSize: px(30), cursorSize: px(15) }),
            node('flightTargets', 'Targets', { anchor: 'top', x: 0, y: A.topClear(band, width, target, margin, px(4)), width: target, height: px(48) }),
            node('actionInfo', 'Objective', { anchor: 'topLeft', x: margin, y: band.bottom + px(4), width: side, height: px(28), actionInfo: 'objective' }),
            node('actionInfo', 'Notices', { anchor: 'topRight', x: -margin, y: margin, width: side, height: px(22) * 4, actionInfo: 'feed', align: 'right' }),
            node('flightHull', 'Hull and Flight', { anchor: 'bottomLeft', x: margin, y: -margin, width: hull[0], height: hull[1] }),
            node('flightRadar', 'Radar', { anchor: 'bottomRight', x: -margin, y: -margin, width: radar, height: radar }),
            node('flightWeapons', 'Weapons', { anchor: 'bottomRight', x: -margin, y: -margin - radar - px(8), width: radar, height: px(78) })
        ];
    };

    /**
     * The aim cursor as the Action HUD's crosshair draws it (`drawCrosshair`): the node's cursor style, color and
     * size as a crosshair's, into `out` (made once by the caller). Its gap is `gap` (the guns' spread on the screen).
     */
    A.cursorNode = function(node, out) {
        out.crossStyle = node.cursorStyle; out.crossColor = node.cursorColor; out.targetColor = node.targetColor;
        out.crossLength = Math.max(3, Math.round(node.cursorSize * 0.45)); out.crossThickness = node.reticleThickness;
        out.hitMarker = node.hitMarker; out.reloadRing = node.reloadRing; out.hideSprinting = false;
        return out;
    };
    /** The square the cursor is drawn in: room for the widest gap (40), its ticks, the kill ring. */
    A.cursorBox = node => Math.max(96, 2 * (40 + Math.max(3, Math.round(node.cursorSize * 0.45))) + 16);
    /** The cursor's gap for a node: its own size, or the guns' spread on the screen (`spreadPx`) where wider and shown. */
    A.cursorGap = (node, spreadPx) => clamp(Math.round(Math.max(node.cursorSize * 0.5, node.showSpread ? spreadPx : 0)), 2, 40);

    /**
     * The guns of the player's craft (reactor_vehicles_combat.js `playerGuns`) as rows into `flight.arms`: each
     * weapon once, `count` the guns that fire it, their rounds and magazines added up, `reload` the least done of
     * those reloading (0: none); then each weapon equipped that no gun fires (`spare`). `weapons` the database's
     * weapons (names and icons). Returns `{ reload, spread }` in `out`: the least reload done of every gun (0 none)
     * and the widest spread in degrees.
     */
    A.groupGuns = function(guns, weapons, flight, out) {
        flight.armCount = 0;
        out.reload = 0; out.spread = 0;
        for (let i = 0; i < guns.n; i++) {
            if (!guns.on[i]) continue;
            const id = guns.weapon[i];
            let arm = null;
            for (let j = 0; j < flight.armCount; j++) if (flight.arms[j].weapon === id && !flight.arms[j].spare) { arm = flight.arms[j]; break; }
            if (!arm) {
                if (flight.armCount >= A.ARMS_MOST) continue;
                arm = flight.arms[flight.armCount++];
                const record = weapons && id > 0 ? weapons[id] : null;
                arm.weapon = id; arm.name = record ? record.name : ''; arm.iconIndex = record ? record.iconIndex || 0 : 0;
                arm.count = 0; arm.left = 0; arm.capacity = 0; arm.reload = 0; arm.spare = 0;
            }
            arm.count++; arm.left += guns.left[i]; arm.capacity += guns.magazine[i];
            const done = guns.reload[i];
            if (done > 0) {
                arm.reload = arm.reload > 0 ? Math.min(arm.reload, done) : done;
                out.reload = out.reload > 0 ? Math.min(out.reload, done) : done;
            }
            if (guns.spread[i] > out.spread) out.spread = guns.spread[i];
        }
        for (let i = 0; i < guns.spareN && flight.armCount < A.ARMS_MOST; i++) {
            const id = guns.spare[i], record = weapons && id > 0 ? weapons[id] : null, arm = flight.arms[flight.armCount++];
            arm.weapon = id; arm.name = record ? record.name : ''; arm.iconIndex = record ? record.iconIndex || 0 : 0;
            arm.count = 1; arm.left = 0; arm.capacity = 0; arm.reload = 0; arm.spare = 1;
        }
        return out;
    };

    // What one row of the Weapons node hands the Action HUD's weapon drawing (`drawWeapon`), filled in turn.
    const ROW = { weapon: { id: 0, name: '', iconIndex: 0, ranged: true, index: 0, count: 1 }, ammo: { magazine: 0, capacity: 0, reserve: null, reload: 0 }, combo: 0 };

    /**
     * The Weapons node at the origin: a row per weapon of the craft's guns, drawn as the Action HUD's Weapon node
     * draws one (its picture and name, "×2" for two guns, the rounds left large over the magazine, round by round
     * when it is small, the reload as the bar fills). Returns false while a picture loads.
     */
    A.drawFlightWeapons = function(ctx, width, height, node, flight, theme) {
        const rows = Math.min(flight.armCount, node.weaponRows);
        if (!rows) return true;
        const row = Math.floor(height / rows);
        let ready = true;
        for (let i = 0; i < rows; i++) {
            const arm = flight.arms[i];
            ROW.weapon.id = arm.weapon; ROW.weapon.iconIndex = arm.iconIndex;
            ROW.weapon.name = arm.count > 1 ? arm.name + ' \u00d7' + arm.count : arm.name;
            ROW.ammo.magazine = arm.left; ROW.ammo.capacity = arm.capacity; ROW.ammo.reload = arm.reload;
            ctx.save();
            ctx.translate(0, i * row);
            if (arm.spare) ctx.globalAlpha *= 0.55;
            if (A.drawWeapon(ctx, width, row - (i < rows - 1 ? 6 : 0), node, ROW, theme, null) === false) ready = false;
            ctx.restore();
        }
        return ready;
    };

    /** A new flight object, every pool made (the game fills it in place each frame). */
    A.newFlight = function() {
        const flight = { name: '', hp: 0, mhp: 0, mp: 0, mmp: 0, tp: 0, hull: 0, speed: 0, top: 0, throttle: 0, alt: 0, aimX: 0, aimY: 0, heading: { hx: 0, hz: -1 },
            objective: '', warn: 0, damage: { pulse: 0, angle: null }, blips: [], blipCount: 0, marks: [], markCount: 0, target: -1, lead: { on: false, x: 0, y: 0 },
            edges: [NaN, NaN, NaN, NaN], open: [0, 0, 0, 0], up: NaN, down: NaN, groundless: false,
            cross: { gap: 2, onTarget: 0, hit: 0, kill: 0, aiming: 0, reload: 0, sprinting: 0, ranged: 1 }, spreadPx: 0, arms: [], armCount: 0 };
        for (let i = 0; i < A.ARMS_MOST; i++) flight.arms.push({ weapon: 0, name: '', iconIndex: 0, count: 0, left: 0, capacity: 0, reload: 0, spare: 0 });
        for (let i = 0; i < A.RADAR_MOST; i++) flight.blips.push({ id: 0, side: A.SIDE.neutral, dx: 0, dy: 0, dz: 0, size: 1 });
        for (let i = 0; i < A.MARKS_MOST; i++) flight.marks.push({ id: 0, name: '', hp: 0, mhp: 0, dist: 0, sx: 0, sy: 0, half: 0, inside: false, side: A.SIDE.enemy, battler: null, craft: null });
        return flight;
    };

    /** A stand-in flight for the editor's canvas and the tests: a craft from the database's vehicles, enemies round it, a way up. */
    A.sampleFlight = function(data, metrics) {
        data = data || {};
        const width = Number(metrics && metrics.width) || 1280, height = Number(metrics && metrics.height) || 720;
        const flight = A.newFlight();
        const vehicle = (Array.isArray(data.vehicles) ? data.vehicles : []).find(entry => entry && entry.name);
        const enemies = (data.enemies || []).filter(entry => entry && entry.name);
        Object.assign(flight, { name: vehicle ? vehicle.name : 'Shuttle', hp: 720, mhp: 1000, mp: 40, mmp: 60, tp: 0, hull: 1, speed: 34, top: 60, throttle: 0.6, alt: 42,
            aimX: 0.35, aimY: -0.2, objective: 'Defeat all enemies', groundless: true });
        const blips = [
            [1, A.SIDE.enemy, -40, 18, -70, 4], [2, A.SIDE.enemy, 55, -22, -40, 4], [3, A.SIDE.enemy, 20, 6, 85, 4], [4, A.SIDE.ally, -60, -4, 30, 4],
            [5, A.SIDE.neutral, 90, 30, -95, 6], [0, A.SIDE.prop, -95, -12, -20, 20], [0, A.SIDE.prop, 30, -30, 60, 30], [0, A.SIDE.prop, 70, 14, 40, 12]];
        blips.forEach(([id, side, dx, dy, dz, size], i) => Object.assign(flight.blips[i], { id, side, dx, dy, dz, size }));
        flight.blipCount = blips.length;
        const name = i => (enemies[i] || enemies[0] || { name: 'Raider' }).name;
        Object.assign(flight.marks[0], { id: 1, name: name(0), hp: 140, mhp: 200, dist: 81, sx: Math.round(width * 0.36), sy: Math.round(height * 0.34), half: Math.round(height * 0.03), inside: true, side: A.SIDE.enemy });
        Object.assign(flight.marks[1], { id: 2, name: name(1), hp: 200, mhp: 200, dist: 72, sx: Math.round(width * 0.7), sy: Math.round(height * 0.58), inside: true, side: A.SIDE.enemy });
        Object.assign(flight.marks[2], { id: 3, name: name(2), hp: 200, mhp: 200, dist: 87, sx: Math.round(width * 0.5), sy: height * 3, inside: false, side: A.SIDE.enemy });
        flight.markCount = 3;
        flight.target = 0;
        Object.assign(flight.lead, { on: true, x: Math.round(width * 0.36) - 26, y: Math.round(height * 0.34) + 10 });
        flight.edges[2] = 60; flight.open[2] = 1;
        flight.up = 50;
        // The guns: the database's first weapon with a magazine, two of them, part fired; a hit on the cursor.
        const gun = (data.weapons || []).find(entry => entry && entry.name && entry.rrBattle && entry.rrBattle.magazine > 0);
        const magazine = gun ? Math.floor(gun.rrBattle.magazine) : 40;
        Object.assign(flight.arms[0], { weapon: gun ? gun.id : 0, name: gun ? gun.name : 'Railgun Cannons', iconIndex: gun ? gun.iconIndex || 0 : 0, count: 2, left: Math.round(magazine * 1.3), capacity: magazine * 2, reload: 0, spare: 0 });
        flight.armCount = 1;
        flight.spreadPx = 10;
        Object.assign(flight.cross, { gap: 10, onTarget: 0, hit: 1, kill: 0, reload: 0 });
        return flight;
    };

    /**
     * Modular Vehicle HUD presets (Motorcycle, Tank Combat, Car Dashboard) built on the same
     * Flight/Vehicle HUD system + `{vehicle.*}` tokens, `vehicle*` gauges, and `inVehicle` conditions.
     */
    A.VEHICLE_PRESETS = {
        vehicleMotorcycle: { name: 'Motorcycle HUD', note: 'Sleek ground-bike HUD: hull and speedometer lower left, compass top center, and armed cannon reticle + weapons when equipped.' },
        vehicleTank: { name: 'Tank Combat HUD', note: 'Heavy armored combat HUD: cannon crosshair, target lock, armor & drive telemetry lower left, tactical ground radar and cannons lower right.' },
        vehicleCar: { name: 'Car Dashboard HUD', note: 'Clean civilian driving HUD: vehicle integrity and speedometer lower left, compass, passenger count, and speed gauge lower right (no weapons/reticle).' }
    };

    A.vehiclePresetRecord = function(preset, metrics) {
        const meta = A.VEHICLE_PRESETS[preset];
        if (!meta) return null;
        metrics = metrics || {};
        const width = Math.max(320, Math.round(Number(metrics.width) || 1280));
        const height = Math.max(240, Math.round(Number(metrics.height) || 720));
        const scale = Math.min(width / 1280, height / 720), px = n => Math.max(1, Math.round(n * scale));
        const margin = Math.max(10, Math.round(Math.min(width, height) * 0.017));
        const band = A.mapNameBand(metrics, width, margin);
        const hull = [Math.min(px(330), Math.round(width * 0.32)), px(108)];
        const radar = clamp(px(210), 140, Math.round(Math.min(width * 0.24, height * 0.34)));
        const target = Math.min(px(340), Math.round(width * 0.38));
        let id = 1;
        const hudNode = (type, name, props) => Object.assign({ id: id++, type, name, parent: 0, opacity: 255 }, A.defaultProps(type), props);
        const uiNode = (type, name, props) => Object.assign({ id: id++, type, name, parent: 0, opacity: 255, fill: 'none', borderWidth: 0, radius: 0 }, props);
        const armedCond = { type: 'inVehicle', id: 0, on: true, op: '==', value: 0, vehicleFilter: 'armed', script: '' };

        let nodes;
        if (preset === 'vehicleMotorcycle') {
            nodes = [
                hudNode('actionDamage', 'Damage', { anchor: 'topLeft', x: 0, y: 0, width, height, showDirection: false }),
                uiNode('text', 'Compass', {
                    anchor: 'top', x: 0, y: A.topClear(band, width, px(170), margin, px(4)),
                    width: px(170), height: px(32), align: 'center', fontSize: px(18), fontBold: true,
                    fill: 'solid', color: '#0c121a', fillOpacity: 155, borderWidth: 1, borderColor: '#ff6b35', radius: 6,
                    text: '{vehicle.compass}  {vehicle.heading}°'
                }),
                hudNode('flightReticle', 'Reticle', {
                    anchor: 'center', x: 0, y: 0, width: 96, height: 96,
                    noseStyle: 'dot', noseColor: '#ff6b35', noseSize: px(22),
                    cursorStyle: 'circle', cursorColor: '#ffd34a', cursorSize: px(14),
                    visible: armedCond
                }),
                hudNode('flightHull', 'Bike Telemetry', {
                    anchor: 'bottomLeft', x: margin, y: -margin, width: hull[0], height: hull[1],
                    showCraftName: true, showMp: false, showTp: false, showSpeed: true, showThrottle: true, showAltitude: false,
                    accentColor: '#ff6b35'
                }),
                hudNode('flightWeapons', 'Weapons', {
                    anchor: 'bottomRight', x: -margin, y: -margin, width: px(240), height: px(82),
                    accentColor: '#ff6b35', visible: armedCond
                })
            ];
        } else if (preset === 'vehicleTank') {
            nodes = [
                hudNode('actionDamage', 'Damage', { anchor: 'topLeft', x: 0, y: 0, width, height, showDirection: false }),
                hudNode('flightReticle', 'Cannon Reticle', {
                    anchor: 'center', x: 0, y: 0, width: 96, height: 96,
                    noseStyle: 'cross', noseColor: '#ffb833', noseSize: px(34),
                    cursorStyle: 'bracket', cursorColor: '#ffb833', cursorSize: px(18),
                    targetColor: '#ff4a3a', aimLine: false
                }),
                hudNode('flightTargets', 'Targets', {
                    anchor: 'top', x: 0, y: A.topClear(band, width, target, margin, px(4)),
                    width: target, height: px(48), showLead: false, enemyColor: '#ff4a3a'
                }),
                uiNode('text', 'Heading and Crew', {
                    anchor: 'topLeft', x: margin, y: band.bottom + px(4),
                    width: px(220), height: px(30), align: 'left', fontSize: px(16), fontBold: true,
                    fill: 'solid', color: '#14120c', fillOpacity: 165, borderWidth: 1, borderColor: '#ffb833', radius: 4,
                    text: ' {vehicle.compass} {vehicle.heading}°  ·  {vehicle.riders}/{vehicle.seats}'
                }),
                hudNode('flightHull', 'Armor and Drive', {
                    anchor: 'bottomLeft', x: margin, y: -margin, width: hull[0], height: px(116),
                    showCraftName: true, showMp: true, showTp: false, showSpeed: true, showThrottle: true, showAltitude: false,
                    accentColor: '#ffb833'
                }),
                hudNode('flightRadar', 'Tactical Radar', {
                    anchor: 'bottomRight', x: -margin, y: -margin, width: radar, height: radar,
                    radarRange: 120, radarProps: 'none', radarColor: '#ffb833', enemyColor: '#ff4a3a'
                }),
                hudNode('flightWeapons', 'Cannons', {
                    anchor: 'bottomRight', x: -margin, y: -margin - radar - px(8), width: radar, height: px(78),
                    accentColor: '#ffb833'
                })
            ];
        } else {
            // vehicleCar — clean civilian driving dashboard (no reticle, no weapons, no combat radar)
            nodes = [
                hudNode('actionDamage', 'Damage', { anchor: 'topLeft', x: 0, y: 0, width, height, showDirection: false }),
                hudNode('flightHull', 'Dashboard', {
                    anchor: 'bottomLeft', x: margin, y: -margin, width: hull[0], height: hull[1],
                    showCraftName: true, showMp: false, showTp: false, showSpeed: true, showThrottle: true, showAltitude: false,
                    accentColor: '#38d9a9'
                }),
                uiNode('text', 'Compass and Seats', {
                    anchor: 'bottomRight', x: -margin, y: -margin - px(44),
                    width: px(230), height: px(32), align: 'center', fontSize: px(16), fontBold: true,
                    fill: 'solid', color: '#0c1618', fillOpacity: 160, borderWidth: 1, borderColor: '#38d9a9', radius: 6,
                    text: '{vehicle.compass} {vehicle.heading}°  ·  {vehicle.riders}/{vehicle.seats}'
                }),
                uiNode('gauge', 'Speed Gauge', {
                    anchor: 'bottomRight', x: -margin, y: -margin,
                    width: px(230), height: px(36),
                    gauge: 'vehicleSpeed', label: 'SPD', showLabel: true, valueFormat: 'currentMax',
                    gaugeColor1: '#20c997', gaugeColor2: '#63e6be', gaugeBackColor: '#102026', gaugeHeight: px(14)
                })
            ];
        }

        return {
            name: meta.name, mode: 'flight', background: 'none', cancel: { type: 'none' }, firstFocus: 0,
            openTransition: 'fade', closeTransition: 'fade', transitionDuration: 12,
            coordinateSpace: 'screen', nodes, stock: preset, roles: [], note: meta.note
        };
    };

    root.ReactorActionHud = A;
    if (typeof module !== 'undefined' && module.exports) module.exports = A;
})(typeof window !== 'undefined' ? window : globalThis);
