/**
 * DatabaseSystem2Editor - Editor for managing System 2 settings
 * Handles menu commands, item categories, attack motions, magic skills,
 * tile/icon/face sizes, editor settings, and advanced settings
 */

class DatabaseSystem2Editor {
    constructor(databaseManager, projectManager, commonUI, parentEditor) {
        this.databaseManager = databaseManager;
        this.projectManager = projectManager;
        this.commonUI = commonUI;
        this.parentEditor = parentEditor;
    }

    showSystem2Detail(container) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const system = this.databaseManager.getSystem();
        if (!system) {
            container.innerHTML = `<p style="color: var(--color-text-muted); text-align: center; margin-top: 100px;">${tt('System data not loaded')}</p>`;
            return;
        }

        const wrapper = document.createElement('div');
        wrapper.style.cssText = `
            display: flex;
            flex-direction: column;
            height: 100%;
            overflow-y: auto;
        `;

        // Full-width title banner
        const titleBanner = document.createElement('div');
        titleBanner.style.cssText = `
            background-color: var(--color-bg-deep);
            padding: 14px 20px;
            border-bottom: 2px solid var(--color-accent-border-mid);
            font-size: 20px;
            font-weight: 600;
            color: var(--color-text-strong);
        `;
        titleBanner.textContent = tt('System 2');
        wrapper.appendChild(titleBanner);

        // 3 independent flex columns — each stacks tightly without shared row heights
        const columnsGrid = document.createElement('div');
        columnsGrid.className = 'system2-columns-grid';
        columnsGrid.style.cssText = `
            display: grid;
            gap: 16px;
            padding: 16px;
            align-items: start;
        `;

        // Col 1: Menu Commands, Item Categories, Magic Skills
        const col1 = document.createElement('div');
        col1.style.cssText = 'display: flex; flex-direction: column; gap: 16px;';
        col1.appendChild(this.createMenuCommandsSection(system));
        col1.appendChild(this.createItemCategoriesSection(system));
        col1.appendChild(this.createMagicSkillsSection(system));
        // Jumping, gravity, falls and swimming on 3D maps: game rules, drawn and kept by the Controls page's editor.
        const physics = this.parentEditor?.controlsEditor;
        if (physics && typeof physics.showPhysicsIn === 'function') {
            const host = document.createElement('div');
            host.className = 'system2-physics';
            host.style.cssText = 'display: flex; flex-direction: column; gap: 16px;';
            col1.appendChild(host);
            physics.showPhysicsIn(host);
        }
        columnsGrid.appendChild(col1);

        // Col 2: Attack Motions, Compatibility
        // (The Editor Settings card is gone: nothing reads its two message widths or its JSON
        // format level. A System.json that has `editor` keeps it as it is; the page never touches it.)
        const col2 = document.createElement('div');
        col2.style.cssText = 'display: flex; flex-direction: column; gap: 16px;';
        col2.appendChild(this.createAttackMotionsSection(system));
        // (Higher Limits, once a Limits card here, is a tick on Database › Reactor Features.)
        col2.appendChild(this.createCompatibilitySection(system));
        // The game's own Steam app (DatabaseSteamEditor; data/ReactorSteam.json, not System.json).
        const steam = this.parentEditor?.steamEditor;
        if (steam && typeof steam.createSection === 'function') col2.appendChild(steam.createSection());
        columnsGrid.appendChild(col2);

        // Col 3: Asset Sizes (horizontal), Advanced Settings
        const col3 = document.createElement('div');
        col3.style.cssText = 'display: flex; flex-direction: column; gap: 16px;';
        col3.appendChild(this.createAssetSizesSection(system));
        col3.appendChild(this.createAdvancedSettingsSection(system));
        col3.appendChild(this.createWindowTextSection(system));
        columnsGrid.appendChild(col3);

        wrapper.appendChild(columnsGrid);
        container.appendChild(wrapper);

        // Wire event listeners after DOM insertion
        setTimeout(() => {
            this.wireEventListeners(container, system);
        }, 0);
    }

    createMenuCommandsSection(system) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        if (!system.menuCommands) system.menuCommands = [true, true, true, true, true, true];
        const menuLabels = ['Item', 'Skill', 'Equip', 'Status', 'Formation', 'Save'];
        // A main menu handed to a User Interface lists the commands it was built with: the game never opens
        // Scene_Menu, so these ticks reach nothing. The card says so and the ticks stand down.
        const bound = typeof DatabaseSystem1Editor !== 'undefined'
            ? DatabaseSystem1Editor.boundInterface(system, this.databaseManager.data?.userInterfaces, 'menu') : null;
        let html = bound ? DatabaseSystem1Editor.boundNote('menu', bound) : '';
        html += `<div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px;${bound ? ' opacity: 0.5;' : ''}">`;
        menuLabels.forEach((label, idx) => {
            html += `
                <label style="display: flex; align-items: center; gap: 8px; color: var(--color-text); font-size: 12px; cursor: ${bound ? 'default' : 'pointer'};">
                    <input type="checkbox" class="system-checkbox sys2-menu-cmd" data-idx="${idx}" ${system.menuCommands[idx] ? 'checked' : ''}${bound ? ' disabled' : ''}>
                    ${tt(label)}
                </label>`;
        });
        html += '</div>';
        return this.keyedSection('menu-commands', tt('Menu Commands'), html);
    }

    createItemCategoriesSection(system) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        if (!system.itemCategories) system.itemCategories = [true, true, true, true];
        const catLabels = ['Item', 'Weapon', 'Armor', 'Key Item'];
        let html = '<div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px;">';
        catLabels.forEach((label, idx) => {
            html += `
                <label style="display: flex; align-items: center; gap: 8px; color: var(--color-text); font-size: 12px; cursor: pointer;">
                    <input type="checkbox" class="system-checkbox sys2-item-cat" data-idx="${idx}" ${system.itemCategories[idx] ? 'checked' : ''}>
                    ${tt(label)}
                </label>`;
        });
        html += '</div>';
        return this.keyedSection('item-categories', tt('Item Categories'), html);
    }

    createMagicSkillsSection(system) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const skillTypes = system.skillTypes || [''];
        const magicSkills = Array.isArray(system.magicSkills) ? system.magicSkills : [];
        const optionHtml = selectedId => {
            let options = `<option value="0">${tt('(None)')}</option>`;
            for (let id = 1; id < skillTypes.length; id++) {
                const name = skillTypes[id] || `${tt('(Unnamed)')} #${id}`;
                options += `<option value="${id}" ${id === selectedId ? 'selected' : ''}>${rrEscapeHtml(name)}</option>`;
            }
            if (selectedId > 0 && selectedId >= skillTypes.length) {
                options += `<option value="${selectedId}" selected>${tt('Missing Skill Type')} #${selectedId}</option>`;
            }
            return options;
        };
        const rowHtml = (id, row) => `
            <div class="sys2-magic-skill-row" data-row="${row}">
                <span>${String(row + 1).padStart(2, '0')}</span>
                <select class="database-field-value sys2-magic-skill" data-row="${row}">${optionHtml(id)}</select>
            </div>`;

        let html = '<div class="sys2-magic-skills-list">';
        magicSkills.forEach((id, row) => { html += rowHtml(Number(id), row); });
        html += rowHtml(0, magicSkills.length);
        html += `</div><div class="sys2-magic-skills-hint">${tt('Choose the skill types that use the side-view casting motion. Select None to remove a row.')}</div>`;
        return this.keyedSection('sv-magic-skills', tt('[SV] Magic Skills'), html);
    }

    setMagicSkillIds(system, values) {
        if (!system || !Array.isArray(values)) return false;
        const ids = [];
        values.forEach(value => {
            const id = Number(value);
            if (Number.isInteger(id) && id > 0 && !ids.includes(id)) ids.push(id);
        });
        system.magicSkills = ids;
        return true;
    }

    /**
     * The weapon pictures MZ draws: ids 1-12 from Weapons1, 13-24 from Weapons2, 25-36 from Weapons3
     * (Sprite_Weapon). Only 0-12 were offered, and a row using 13 or more was saved back as None.
     */
    static weaponImageNames() {
        const names = ['None', 'Dagger', 'Sword', 'Flail', 'Axe', 'Whip', 'Staff', 'Bow', 'Crossbow', 'Gun', 'Claw', 'Glove', 'Spear'];
        for (let id = 13; id <= 36; id++) names.push(`Weapons${Math.floor((id - 1) / 12) + 1} #${(id - 1) % 12 + 1}`);
        return names;
    }

    createAttackMotionsSection(system) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const motionNames = ['Thrust', 'Swing', 'Missile'];
        const weaponImageNames = DatabaseSystem2Editor.weaponImageNames();
        const weaponTypes = system.weaponTypes || [''];
        const attackMotions = system.attackMotions || [];

        let html = `
            <div style="overflow-y: auto; border: 1px solid var(--color-border); border-radius: 3px;">
                <table class="traits-table" style="width: 100%; margin-top: 0;">
                    <thead>
                        <tr>
                            <th>${tt('Type')}</th>
                            <th>${tt('Motion')}</th>
                            <th>${tt('Image')}</th>
                        </tr>
                    </thead>
                    <tbody>`;

        // A row for every weapon type (a type added in Types had none, and the game drew no swing for it).
        const rows = Math.max(attackMotions.length, weaponTypes.length);
        for (let i = 0; i < rows; i++) {
            const typeName = weaponTypes[i] !== undefined ? weaponTypes[i] : `${tt('Type')} ${i}`;
            const motion = attackMotions[i] || { type: 0, weaponImageId: 0 };
            html += `
                <tr class="attack-motion-row" data-idx="${i}" style="cursor: pointer;">
                    <td style="color: var(--color-text); font-size: 12px;">${this.commonUI.nameHtml(typeName || tt('(Bare Hands)'))}</td>
                    <td style="color: var(--color-text-muted); font-size: 12px;">${tt(motionNames[motion.type] || 'Thrust')}</td>
                    <td style="color: var(--color-text-muted); font-size: 12px;">${tt(weaponImageNames[motion.weaponImageId] || 'None')}</td>
                </tr>`;
        }

        html += `
                    </tbody>
                </table>
            </div>`;
        return this.keyedSection('sv-attack-motions', tt('[SV] Attack Motions'), html);
    }

    createAssetSizesSection(system) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const groups = [
            { title: 'Tile', field: 'tileSize', current: system.tileSize || 48, sizes: [64, 48, 32, 24, 16, 8], css: 'sys2-tile-size' },
            { title: 'Icon', field: 'iconSize', current: system.iconSize || 32, sizes: [48, 32, 24, 16, 12, 8], css: 'sys2-icon-size' },
            { title: 'Face', field: 'faceSize', current: system.faceSize || 144, sizes: [288, 144, 96, 48, 40, 32], css: 'sys2-face-size' },
        ];
        let html = '<div style="display: flex; gap: 16px;">';
        for (const g of groups) {
            html += `<div style="flex: 1; min-width: 0;">
                <div style="color: var(--color-text-muted); font-size: 11px; font-weight: 600; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.5px;">${tt(g.title)}</div>`;
            for (const size of g.sizes) {
                html += `<label style="display: flex; align-items: center; gap: 6px; color: var(--color-text); font-size: 11px; cursor: pointer; margin-bottom: 2px;">
                    <input type="radio" class="system-radio ${g.css}" name="${g.field}" value="${size}" ${g.current === size ? 'checked' : ''}>
                    ${size}x${size}
                </label>`;
            }
            html += '</div>';
        }
        html += '</div>';
        return this.keyedSection('asset-sizes', tt('Asset Sizes'), html);
    }

    /** The font files of the project's fonts folder (ttf, otf, woff, woff2), by name. */
    projectFonts() {
        const project = this.projectManager && this.projectManager.getCurrentProject ? this.projectManager.getCurrentProject() : null;
        if (!project || !project.path) return [];
        try {
            const fs = require('fs'), path = require('path'), dir = path.join(project.path, 'fonts');
            return fs.readdirSync(dir).filter(name => /\.(ttf|otf|woff2?)$/i.test(name) && fs.statSync(path.join(dir, name)).isFile())
                .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
        } catch (_) { return []; }
    }

    /**
     * A font field's choices: none (the game then draws with the Fallback Fonts), each file of the fonts folder, and
     * the file set now when the folder no longer has it, kept and marked so nothing changes until another is chosen.
     */
    fontOptions(current) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const files = this.projectFonts();
        const options = [['', tt('None (the Fallback Fonts)')], ...files.map(name => [name, name])];
        if (current && !files.includes(current)) options.push([current, tt('{file} (not in the fonts folder)').replace('{file}', current)]);
        return options;
    }

    /**
     * A font field's preview line, drawn in the chosen file. This page is drawn in the editor's window and then shown
     * in the Database's own, and a font loaded through a window's font list stays in that window (measured 2026-12-16:
     * the Database window had none). So the font is declared by a style element beside the line, which goes where the
     * line goes, from the file's bytes (a blob address, made once per file).
     */
    showFontPreview(preview, file) {
        if (!preview) return;
        const style = preview.previousElementSibling && preview.previousElementSibling.tagName === 'STYLE' ? preview.previousElementSibling : null;
        if (!file) { if (style) style.remove(); preview.style.fontFamily = ''; preview.style.opacity = '0.5'; return; }
        const project = this.projectManager && this.projectManager.getCurrentProject ? this.projectManager.getCurrentProject() : null;
        try {
            DatabaseSystem2Editor._fontUrls = DatabaseSystem2Editor._fontUrls || new Map();
            const fullPath = require('path').join(project.path, 'fonts', file);
            let url = DatabaseSystem2Editor._fontUrls.get(fullPath);
            if (!url) { url = URL.createObjectURL(new Blob([require('fs').readFileSync(fullPath)])); DatabaseSystem2Editor._fontUrls.set(fullPath, url); }
            const family = 'rr-sys2-font-' + file.replace(/[^A-Za-z0-9]+/g, '-');
            const css = `@font-face { font-family: "${family}"; src: url("${url}"); }`;
            const el = style || preview.ownerDocument.createElement('style');
            if (el.textContent !== css) el.textContent = css;
            if (!style) preview.before(el);
            preview.style.fontFamily = `"${family}", sans-serif`;
            preview.style.opacity = '';
        } catch (_) {
            preview.style.fontFamily = '';
            preview.style.opacity = '0.5';
        }
    }

    /** Concise compatibility warning when a Windows ANGLE backend disables WebGPU. */
    static graphicsCompatibilityWarning(renderer3d, graphicsBackend) {
        if (renderer3d === 'webgl') return '';
        if (graphicsBackend === 'vulkan') return 'Vulkan disables WebGPU on Windows (falls back to WebGL2). Use Auto or Direct3D 11 for WebGPU.';
        if (graphicsBackend === 'gl') return 'OpenGL disables WebGPU on Windows (falls back to WebGL2). Use Auto or Direct3D 11 for WebGPU.';
        return '';
    }

    createAdvancedSettingsSection(system) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const adv = system.advanced || {};
        const fields = [
            { label: 'Game ID', field: 'gameId', value: adv.gameId || 0, type: 'number' },
            { label: 'Screen Width', field: 'screenWidth', value: adv.screenWidth || 816, type: 'number' },
            { label: 'Screen Height', field: 'screenHeight', value: adv.screenHeight || 624, type: 'number' },
            { label: 'UI Area Width', field: 'uiAreaWidth', value: adv.uiAreaWidth || 816, type: 'number' },
            { label: 'UI Area Height', field: 'uiAreaHeight', value: adv.uiAreaHeight || 624, type: 'number' },
            { label: 'Pixelated Rendering', field: 'pixelatedRendering', value: adv.pixelatedRendering === true, type: 'checkbox' },
            { label: 'Screen Scale', field: 'screenScale', value: adv.screenScale ?? 1, type: 'number', step: '0.1' },
            { label: '2D Camera Zoom', field: 'camera2DZoom', value: adv.camera2DZoom ?? 1, type: 'number', step: '0.25', min: 1, max: 8 },
            { label: '2D Camera Offset X (px)', field: 'camera2DOffsetX', value: adv.camera2DOffsetX ?? 0, type: 'number' },
            { label: '2D Camera Offset Y (px)', field: 'camera2DOffsetY', value: adv.camera2DOffsetY ?? 0, type: 'number' },
            { label: 'Font Size', field: 'fontSize', value: adv.fontSize ?? 26, type: 'number' },
            { label: 'Window Opacity', field: 'windowOpacity', value: adv.windowOpacity ?? 192, type: 'number' },
            { label: 'Pictures Limit', field: 'picturesUpperLimit', value: adv.picturesUpperLimit ?? 100, type: 'number' },
            // Chosen from the project's fonts folder (owner, 2026-12-16: typing the file name was a manual chore).
            { label: 'Main Font', field: 'mainFontFilename', type: 'select', font: true, value: adv.mainFontFilename || '',
                title: 'A font file in the project\'s fonts folder. Put .ttf, .otf, .woff or .woff2 files there to choose them.', options: this.fontOptions(adv.mainFontFilename || '') },
            { label: 'Number Font', field: 'numberFontFilename', type: 'select', font: true, value: adv.numberFontFilename || '',
                title: 'A font file in the project\'s fonts folder. Put .ttf, .otf, .woff or .woff2 files there to choose them.', options: this.fontOptions(adv.numberFontFilename || '') },
            { label: 'Fallback Fonts', field: 'fallbackFonts', value: adv.fallbackFonts || '', type: 'text' },
            // Frames shown whole, in step with the monitor (no tearing), for a frame of delay; off, each frame is shown the
            // moment it is drawn. On unless unticked. Carried into the manifest as reactorVsync (ProjectManager.projectVsync).
            { label: 'V-Sync', field: 'vsync', value: adv.vsync !== false, type: 'checkbox' },
            // Pictures a second of the Database's animations in play (runtime Sprite_AnimationMV.frameRate). None set is
            // RPG Maker's 15, so an imported game keeps its timing; new projects start at 30.
            { label: 'Animation Frame Rate', field: 'animationFps', type: 'select', number: true,
                value: String([15, 20, 30, 60].includes(Number(adv.animationFps)) ? Number(adv.animationFps) : 15),
                title: 'How fast the Database\'s animations play in the game. RPG Maker plays them at 15 frames a second; 30 looks smoother. Faster also makes them end sooner, so events that wait for an animation wait less.',
                options: [['15', '15 fps (RPG Maker)'], ['20', '20 fps'], ['30', '30 fps'], ['60', '60 fps']] },
            // How the game reaches the graphics card under Windows. Auto: each player's machine finds its own by
            // playing (the game's ReactorBackend); a named one is carried into the manifest (ProjectManager.GRAPHICS_BACKENDS).
            { label: 'Graphics Backend (Windows)', field: 'graphicsBackend', type: 'select',
                value: ['d3d11', 'd3d11on12', 'gl', 'vulkan'].includes(adv.graphicsBackend) ? adv.graphicsBackend : 'auto',
                title: 'Auto lets each machine find its fastest by playing: a strong graphics card stays on Direct3D 11, a weak one is tried on OpenGL. A named backend is used on every machine.',
                options: [['auto', 'Auto (best for each machine)'], ['d3d11', 'Direct3D 11'], ['d3d11on12', 'Direct3D 11 on 12'], ['gl', 'OpenGL'], ['vulkan', 'Vulkan']] },
            // 3D renderer API: WebGPU is on by default with automatic WebGL2 fallback on older hardware.
            { label: '3D Renderer', field: 'renderer3d', type: 'select',
                value: adv.renderer3d === 'webgl' ? 'webgl' : 'webgpu',
                title: 'WebGPU renders 3D maps directly on modern graphics hardware with automatic WebGL2 fallback on older devices. Choose WebGL2 to use the classic renderer.',
                options: [['webgpu', 'WebGPU (Default, WebGL2 fallback)'], ['webgl', 'WebGL2']] },
        ];
        let rows = '';
        for (const f of fields) {
            const ro = f.readonly ? ` readonly title="${tt('Read-only')}"` : '';
            const step = f.step ? ` step="${f.step}"` : '';
            const bounds = f.min !== undefined ? ` min="${f.min}" max="${f.max}"` : '';
            const inputClass = f.type === 'checkbox' ? 'system-checkbox' : 'database-field-value';
            const inputStyle = f.type === 'checkbox' ? '' : 'width: 100%; font-size: 12px; box-sizing: border-box;';
            if (f.type === 'select') {
                // The editor's dropdowns are as wide as the choice they show, and this table's Value column took its width
                // from that: every field above changed width with each choice (Auto's name is the longest). Held in a box
                // that gives the column no width of its own, the dropdown fills the column the fields make.
                rows += `<tr>
                <td style="color: var(--color-text); font-size: 12px; width: 42%;">${tt(f.label)}</td>
                <td><div style="contain: inline-size;"><select class="database-field-value sys2-advanced-field" aria-label="${rrEscapeHtml(tt(f.label))}" data-advanced-field="${f.field}" title="${rrEscapeHtml(tt(f.title || ''))}" style="${inputStyle}">${f.options.map(([value, label]) => `<option value="${rrEscapeHtml(value)}"${value === f.value ? ' selected' : ''}>${rrEscapeHtml(f.font ? label : tt(label))}</option>`).join('')}</select>${f.font ? `<div class="sys2-font-preview" data-font-for="${f.field}" aria-hidden="true">Aa Bb Cc 0123456789</div>` : ''}</div></td>
            </tr>`;
                continue;
            }
            rows += `<tr>
                <td style="color: var(--color-text); font-size: 12px; width: 42%;">${tt(f.label)}</td>
                <td><input type="${f.type}" class="${inputClass} sys2-advanced-field" aria-label="${rrEscapeHtml(tt(f.label))}" data-advanced-field="${f.field}" value="${rrEscapeHtml(f.value)}" style="${inputStyle}"${step}${bounds}${ro}${f.type === 'checkbox' && f.value ? ' checked' : ''}></td>
            </tr>`;
        }
        const graphicsBackend = ['d3d11', 'd3d11on12', 'gl', 'vulkan'].includes(adv.graphicsBackend) ? adv.graphicsBackend : 'auto';
        const renderer3d = adv.renderer3d === 'webgl' ? 'webgl' : 'webgpu';
        const graphicsWarn = DatabaseSystem2Editor.graphicsCompatibilityWarning(renderer3d, graphicsBackend);
        const advHTML = `
            <table class="traits-table" style="width: 100%;">
                <thead><tr><th>${tt('Setting')}</th><th>${tt('Value')}</th></tr></thead>
                <tbody>${rows}</tbody>
            </table>
            <div class="sys2-graphics-warning" role="status" style="display: ${graphicsWarn ? 'block' : 'none'}; margin-top: 8px; padding: 6px 8px; border: 1px solid var(--color-warning-border); border-radius: 4px; background: color-mix(in srgb, var(--color-warning) 14%, transparent); color: var(--color-warning-text); font-size: 11px; line-height: 1.4;">${rrEscapeHtml(graphicsWarn ? tt(graphicsWarn) : '')}</div>`;
        return this.keyedSection('advanced-settings', tt('Advanced Settings'), advHTML);
    }

    /**
     * Window & Text: the frame an imported game was drawn in (line height,
     * padding, margin, outline, \\{ \\} step, balloon size, a message script's
     * name box, multi-frame sheets, a title the game skips). A blank field is
     * the stock behaviour and stores nothing, so a stock project stays stock;
     * an import fills them in, and here they are seen and changed.
     */
    createWindowTextSection(system) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const adv = system.advanced || {};
        const box = adv.rrNameBox || {};
        const fields = [
            { label: 'Line Height', path: 'advanced.lineHeight', value: adv.lineHeight, placeholder: 36 },
            { label: 'Window Padding', path: 'advanced.windowPadding', value: adv.windowPadding, placeholder: 12 },
            { label: 'Window Margin', path: 'advanced.windowMargin', value: adv.windowMargin, placeholder: 4 },
            { label: 'Text Outline Width', path: 'advanced.textOutlineWidth', value: adv.textOutlineWidth, placeholder: 3 },
            { label: 'Font Size Step', path: 'advanced.fontSizeStep', value: adv.fontSizeStep, placeholder: 12, step: '0.1' },
            { label: 'Balloon Size', path: 'rrBalloonSize', value: system.rrBalloonSize, placeholder: 48 },
            { label: 'Name Box Opacity', path: 'advanced.rrNameBox.opacity', value: box.opacity, placeholder: '' },
            { label: 'Name Box Offset X', path: 'advanced.rrNameBox.offsetX', value: box.offsetX, placeholder: '' },
            { label: 'Name Box Offset Y', path: 'advanced.rrNameBox.offsetY', value: box.offsetY, placeholder: '' }
        ];
        return this.keyedSection('window-text', tt('Window & Text'), this.windowTextTable(fields,
            tt('Blank uses the standard value. Imported games fill these in to keep their original look.')));
    }

    /**
     * Compatibility: the rules an older engine's game needs (2000/2003
     * passability, event order, movement and arithmetic, panoramas, the
     * 2003 save screen, skipped missing files, ...). The importer turns on
     * the ones a game needs. Multi-frame sheets follow their default-on
     * feature setting; the older engine-specific rules stay opt-in.
     */
    createCompatibilitySection(system) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const fields = [
            { label: 'Multi-frame Sheets ([NF])', path: 'rrMultiFrames', value: system.rrMultiFrames == null || !!system.rrMultiFrames, type: 'checkbox' },
            { label: 'Skip Title Screen', path: 'rrSkipTitle', value: system.rrSkipTitle === true, type: 'checkbox' },
            { label: 'RPG Maker 2000/2003 Title Menu', path: 'rrLegacyTitle', value: system.rrLegacyTitle === true, type: 'checkbox' },
            { label: 'Erase Pictures on Map Change', path: 'rrPicturesEraseOnMapChange', value: system.rrPicturesEraseOnMapChange === true, type: 'checkbox' },
            { label: 'RPG Maker 2000/2003 Passability', path: 'rrLegacyPassage', value: system.rrLegacyPassage === true, type: 'checkbox' },
            { label: 'Common Events Before Map Events', path: 'rrLegacyEventOrder', value: system.rrLegacyEventOrder === true, type: 'checkbox' },
            { label: 'Page Change Resets Transparency', path: 'rrLegacyPageOpacity', value: system.rrLegacyPageOpacity === true, type: 'checkbox' },
            { label: 'RPG Maker 2000/2003 Panoramas', path: 'rrLegacyParallax', value: system.rrLegacyParallax === true, type: 'checkbox' },
            { label: 'Choices Inside the Message', path: 'rrChoicesInMessage', value: system.rrChoicesInMessage === true, type: 'checkbox' },
            { label: 'RPG Maker 2000/2003 Movement Speed', path: 'rrLegacyMotion', value: system.rrLegacyMotion === true, type: 'checkbox' },
            { label: 'Skip Missing Sounds', path: 'rrSkipMissingAudio', value: system.rrSkipMissingAudio === true, type: 'checkbox' },
            { label: 'Skip Missing Images', path: 'rrSkipMissingImages', value: system.rrSkipMissingImages === true, type: 'checkbox' },
            { label: 'RPG Maker 2003 Save Screen', path: 'rrLegacySaveScreen', value: !!system.rrLegacySaveScreen, type: 'checkbox' },
            { label: 'Variable Limit (2000/2003 Arithmetic)', path: 'rrLegacyVariableLimit', value: system.rrLegacyVariableLimit, placeholder: '' },
            { label: 'Character Lift', path: 'rrCharacterShiftY', value: system.rrCharacterShiftY, placeholder: 6 }
        ];
        return this.keyedSection('compatibility', tt('Compatibility'), this.windowTextTable(fields,
            tt('Rules for games imported from older RPG Maker versions. Multi-frame sheets are on by default; other legacy rules are enabled as needed.')));
    }

    /** A Setting | Value table of Window & Text style fields (blank or unticked stores nothing). */
    windowTextTable(fields, note) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const rows = fields.map(f => {
            const input = f.type === 'checkbox'
                ? `<input type="checkbox" class="system-checkbox sys2-window-text-field" data-path="${f.path}" aria-label="${rrEscapeHtml(tt(f.label))}"${f.value ? ' checked' : ''}>`
                : `<input type="number" class="database-field-value sys2-window-text-field" data-path="${f.path}" aria-label="${rrEscapeHtml(tt(f.label))}" value="${f.value === undefined || f.value === null ? '' : rrEscapeHtml(f.value)}" placeholder="${rrEscapeHtml(f.placeholder)}"${f.step ? ` step="${f.step}"` : ''} style="width: 100%; font-size: 12px; box-sizing: border-box;">`;
            return `<tr><td style="color: var(--color-text); font-size: 12px; white-space: nowrap;">${tt(f.label)}</td><td>${input}</td></tr>`;
        }).join('');
        return `
            <div style="font-size: 11px; color: var(--color-text-muted); margin-bottom: 6px;">${note}</div>
            <table class="traits-table" style="width: 100%;">
                <thead><tr><th>${tt('Setting')}</th><th>${tt('Value')}</th></tr></thead>
                <tbody>${rows}</tbody>
            </table>`;
    }

    /** Set or clear a Window & Text value by its path; an empty object left behind goes too. */
    static setWindowTextValue(system, path, value) {
        if (path === 'rrMultiFrames') {
            if (value === false) system.rrMultiFrames = false;
            else delete system.rrMultiFrames;
            return;
        }
        const keys = path.split('.');
        let owner = system;
        for (const key of keys.slice(0, -1)) owner = owner[key] = owner[key] && typeof owner[key] === 'object' ? owner[key] : {};
        const last = keys[keys.length - 1];
        if (value === null || value === false) delete owner[last]; else owner[last] = value;
        if (keys.length === 3 && Object.keys(owner).length === 0) delete system[keys[0]][keys[1]];
        // A value typed and cleared again in data that had no `advanced` block leaves none behind.
        if (keys[0] === 'advanced' && system.advanced && Object.keys(system.advanced).length === 0) delete system.advanced;
    }

    /** A card that is named for the folding of the page's sections: `key` is the same in every language. */
    keyedSection(key, title, content) {
        return this.createSection(title, content, key);
    }

    createSection(title, content, key = '') {
        const section = document.createElement('div');
        section.className = 'database-section';
        section.innerHTML = `
            <div class="database-section-header"${key ? ` data-section-key="${key}"` : ''}>${title}</div>
            <div class="database-section-content">
                ${content}
            </div>
        `;
        return section;
    }

    wireEventListeners(container, system) {
        if (typeof DatabaseSystem1Editor !== 'undefined') DatabaseSystem1Editor.wireBoundNotes(container, this.parentEditor);
        // Menu Commands checkboxes
        container.querySelectorAll('.sys2-menu-cmd').forEach(cb => {
            cb.addEventListener('change', (e) => {
                const idx = parseInt(e.target.dataset.idx);
                if (!system.menuCommands) system.menuCommands = [true, true, true, true, true, true];
                system.menuCommands[idx] = e.target.checked;
                console.debug(`Updated menuCommands[${idx}] to:`, e.target.checked);
            });
        });

        // Item Categories checkboxes
        container.querySelectorAll('.sys2-item-cat').forEach(cb => {
            cb.addEventListener('change', (e) => {
                const idx = parseInt(e.target.dataset.idx);
                if (!system.itemCategories) system.itemCategories = [true, true, true, true];
                system.itemCategories[idx] = e.target.checked;
                console.debug(`Updated itemCategories[${idx}] to:`, e.target.checked);
            });
        });

        // Attack Motion rows
        container.querySelectorAll('.attack-motion-row').forEach(row => {
            row.addEventListener('click', () => {
                const idx = parseInt(row.dataset.idx);
                this.showAttackMotionEditor(system, idx, container);
            });
            row.addEventListener('mouseenter', () => { row.style.backgroundColor = 'var(--color-bg-button)'; });
            row.addEventListener('mouseleave', () => { row.style.backgroundColor = ''; });
        });

        // Magic Skills are an ordered list of Skill Type IDs, not booleans.
        const magicList = container.querySelector('.sys2-magic-skills-list');
        if (magicList) {
            const updateRows = changedSelect => {
                let rows = [...magicList.querySelectorAll('.sys2-magic-skill-row')];
                if (changedSelect.value === '0' && rows.length > 1) {
                    changedSelect.closest('.sys2-magic-skill-row')?.remove();
                    rows = [...magicList.querySelectorAll('.sys2-magic-skill-row')];
                }

                const seen = new Set();
                [...magicList.querySelectorAll('.sys2-magic-skill')].forEach(select => {
                    const id = Number(select.value);
                    if (id > 0 && seen.has(id)) select.closest('.sys2-magic-skill-row')?.remove();
                    else if (id > 0) seen.add(id);
                });

                let selects = [...magicList.querySelectorAll('.sys2-magic-skill')];
                const lastSelect = selects[selects.length - 1];
                if (!lastSelect || lastSelect.value !== '0') {
                    const sourceRow = changedSelect.closest('.sys2-magic-skill-row');
                    const blankRow = sourceRow.cloneNode(true);
                    const blankSelect = blankRow.querySelector('.sys2-magic-skill');
                    blankSelect.value = '0';
                    magicList.appendChild(blankRow);
                    wireMagicSelect(blankSelect);
                    selects = [...magicList.querySelectorAll('.sys2-magic-skill')];
                }

                [...magicList.querySelectorAll('.sys2-magic-skill-row')].forEach((row, index) => {
                    row.dataset.row = index;
                    row.querySelector('span').textContent = String(index + 1).padStart(2, '0');
                    row.querySelector('.sys2-magic-skill').dataset.row = index;
                });
                this.setMagicSkillIds(system, selects.map(select => select.value));
            };
            const wireMagicSelect = select => {
                select.addEventListener('change', () => updateRows(select));
            };
            magicList.querySelectorAll('.sys2-magic-skill').forEach(wireMagicSelect);
        }

        // Tile Size radios
        container.querySelectorAll('.sys2-tile-size').forEach(radio => {
            radio.addEventListener('change', (e) => {
                system.tileSize = parseInt(e.target.value);
                console.debug('Updated tileSize to:', system.tileSize);
                // Every surface that draws tiles measures in this, and each
                // reads it once when a project loads. Without telling them, the
                // open map keeps drawing at the old size until a reload, which
                // looks exactly like the setting having done nothing.
                if (typeof window !== 'undefined' && typeof window.rpgReactorTileSizeChanged === 'function') {
                    window.rpgReactorTileSizeChanged();
                }
            });
        });

        // Icon Size radios
        container.querySelectorAll('.sys2-icon-size').forEach(radio => {
            radio.addEventListener('change', (e) => {
                system.iconSize = parseInt(e.target.value);
                console.debug('Updated iconSize to:', system.iconSize);
            });
        });

        // Face Size radios
        container.querySelectorAll('.sys2-face-size').forEach(radio => {
            radio.addEventListener('change', (e) => {
                system.faceSize = parseInt(e.target.value);
                console.debug('Updated faceSize to:', system.faceSize);
            });
        });

        container.querySelectorAll('.sys2-window-text-field').forEach(field => {
            field.addEventListener('change', (e) => {
                const value = e.target.type === 'checkbox' ? e.target.checked : (e.target.value === '' ? null : parseFloat(e.target.value));
                if (value !== null && value !== true && value !== false && !Number.isFinite(value)) return;
                if (e.target.dataset.path === 'rrLegacySaveScreen' && value === true) {
                    system.rrLegacySaveScreen = system.rrLegacySaveScreen || this._rrSaveScreenKept || { background: '#000000' };
                } else {
                    if (e.target.dataset.path === 'rrLegacySaveScreen' && system.rrLegacySaveScreen) this._rrSaveScreenKept = system.rrLegacySaveScreen;
                    DatabaseSystem2Editor.setWindowTextValue(system, e.target.dataset.path, value);
                }
                this.databaseManager.mutationGeneration = (this.databaseManager.mutationGeneration || 0) + 1;
            });
        });

        // Advanced Settings fields. MV-era System.json has no `advanced`
        // object — create it on first edit instead of silently dropping the
        // change, with the screen and UI size the card shows: the game reads
        // those from the block and has nothing to fall back on.
        // The font fields: a preview of the chosen file, and the fonts folder read again each time one is opened, so a
        // font added while the Database is open is there to choose.
        container.querySelectorAll('.sys2-font-preview').forEach(preview => {
            const select = preview.parentElement.querySelector('select');
            if (!select) return;
            this.showFontPreview(preview, select.value);
            select.addEventListener('change', () => this.showFontPreview(preview, select.value));
            select.addEventListener('mousedown', () => {
                const value = select.value, options = this.fontOptions(value);
                if (options.map(o => o[0]).join('\n') === [...select.options].map(o => o.value).join('\n')) return;
                select.innerHTML = options.map(([v, label]) => `<option value="${rrEscapeHtml(v)}"${v === value ? ' selected' : ''}>${rrEscapeHtml(label)}</option>`).join('');
            });
        });
        const syncGraphicsWarning = () => {
            const warnEl = container.querySelector('.sys2-graphics-warning');
            if (!warnEl) return;
            const tt = text => window.I18n ? window.I18n.tText(text) : text;
            const adv = system.advanced || {};
            const msg = DatabaseSystem2Editor.graphicsCompatibilityWarning(
                adv.renderer3d === 'webgl' ? 'webgl' : 'webgpu',
                ['d3d11', 'd3d11on12', 'gl', 'vulkan'].includes(adv.graphicsBackend) ? adv.graphicsBackend : 'auto'
            );
            warnEl.textContent = msg ? tt(msg) : '';
            warnEl.style.display = msg ? 'block' : 'none';
        };
        container.querySelectorAll('.sys2-advanced-field').forEach(field => {
            field.addEventListener('change', (e) => {
                const advField = e.target.dataset.advancedField;
                if (advField) {
                    if (!system.advanced) system.advanced = { screenWidth: 816, screenHeight: 624, uiAreaWidth: 816, uiAreaHeight: 624 };
                    const val = e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'number' || advField === 'animationFps' ? parseFloat(e.target.value) : e.target.value;
                    if (advField.startsWith('camera2D')) {
                        if (!Number.isFinite(val)) {
                            e.target.value = system.advanced[advField] ?? (advField === 'camera2DZoom' ? 1 : 0);
                            return;
                        }
                        system.advanced[advField] = advField === 'camera2DZoom' ? Math.max(1, Math.min(8, val)) : val;
                        e.target.value = system.advanced[advField];
                    } else if (e.target.type === 'number' && !Number.isFinite(val)) {
                        // A cleared screen size or font size would be saved as null, and the game could not start.
                        e.target.value = system.advanced[advField] ?? '';
                    } else system.advanced[advField] = val;
                    if (advField === 'graphicsBackend' || advField === 'renderer3d') syncGraphicsWarning();
                }
            });
        });
    }

    showAttackMotionEditor(system, index, parentContainer) {
        const tt = text => window.I18n ? window.I18n.tText(text) : text;
        const motionNames = ['Thrust', 'Swing', 'Missile'];
        const weaponImageNames = DatabaseSystem2Editor.weaponImageNames();
        const weaponTypes = system.weaponTypes || [''];
        const motion = (system.attackMotions || [])[index] || { type: 0, weaponImageId: 0 };
        const typeName = weaponTypes[index] !== undefined ? weaponTypes[index] : `${tt('Type')} ${index}`;

        const overlay = document.createElement('div');
        overlay.style.cssText = `
            position: fixed; top: 0; left: 0; right: 0; bottom: 0;
            background-color: rgba(0, 0, 0, 0.8);
            display: flex; justify-content: center; align-items: center;
            z-index: 2000;
        `;

        const modal = document.createElement('div');
        modal.style.cssText = `
            background-color: var(--color-bg-surface); border: 1px solid var(--color-border); border-radius: 8px;
            width: 380px; padding: 0;
        `;

        modal.innerHTML = `
            <div style="background-color: var(--color-bg-panel); padding: 12px 16px; border-bottom: 1px solid var(--color-border); border-radius: 8px 8px 0 0; display: flex; justify-content: space-between; align-items: center;">
                <div style="font-size: 16px; font-weight: 600; color: var(--color-text);">${tt('Edit Attack Motion')} — ${this.commonUI.nameHtml(typeName || tt('(Bare Hands)'))}</div>
                <button class="atk-modal-close" style="background: none; border: none; color: var(--color-text-muted); font-size: 24px; cursor: pointer;">×</button>
            </div>
            <div style="padding: 16px; display: flex; flex-direction: column; gap: 12px;">
                <div class="form-row">
                    <label class="database-field-label">${tt('Motion:')}</label>
                    <select id="atk-motion-type" class="database-field-value" style="width: 100%;">
                        ${motionNames.map((name, i) => `<option value="${i}" ${motion.type === i ? 'selected' : ''}>${tt(name)}</option>`).join('')}
                    </select>
                </div>
                <div class="form-row">
                    <label class="database-field-label">${tt('Weapon Image:')}</label>
                    <select id="atk-weapon-image" class="database-field-value" style="width: 100%;">
                        ${weaponImageNames.map((name, i) => `<option value="${i}" ${motion.weaponImageId === i ? 'selected' : ''}>${tt(name)}</option>`).join('')}
                    </select>
                </div>
            </div>
            <div style="padding: 12px 16px; border-top: 1px solid var(--color-border); display: flex; justify-content: flex-end; gap: 8px; background-color: var(--color-bg-panel);">
                <button class="atk-modal-cancel rr-btn-secondary">${tt('Cancel')}</button>
                <button class="atk-modal-ok rr-button-primary">${tt('OK')}</button>
            </div>
        `;

        const close = () => overlay.remove();

        modal.querySelector('.atk-modal-close').addEventListener('click', close);
        modal.querySelector('.atk-modal-cancel').addEventListener('click', close);
        const atkCancelBtn = modal.querySelector('.atk-modal-cancel');
        atkCancelBtn.addEventListener('mouseenter', () => { atkCancelBtn.style.backgroundColor = 'var(--color-accent-tint-25)'; atkCancelBtn.style.borderColor = 'var(--color-accent)'; });
        atkCancelBtn.addEventListener('mouseleave', () => { atkCancelBtn.style.backgroundColor = 'var(--color-bg-button)'; atkCancelBtn.style.borderColor = 'var(--color-border-input)'; });
        const atkOkBtn = modal.querySelector('.atk-modal-ok');
        atkOkBtn.addEventListener('mouseenter', () => { atkOkBtn.style.backgroundColor = 'var(--color-accent-muted)'; });
        atkOkBtn.addEventListener('mouseleave', () => { atkOkBtn.style.backgroundColor = 'var(--color-accent)'; });
        modal.querySelector('.atk-modal-ok').addEventListener('click', () => {
            const newType = parseInt(modal.querySelector('#atk-motion-type').value);
            const newImage = parseInt(modal.querySelector('#atk-weapon-image').value);
            if (!Array.isArray(system.attackMotions)) system.attackMotions = [];
            // Rows past the stored list (newer weapon types) fill the gap with plain thrusts, so no hole is saved as null.
            for (let i = system.attackMotions.length; i < index; i++) system.attackMotions[i] = { type: 0, weaponImageId: 0 };
            system.attackMotions[index] = { type: newType, weaponImageId: newImage };
            console.debug(`Updated attackMotions[${index}]:`, system.attackMotions[index]);
            close();

            // Refresh the System 2 display
            const detailEl = document.getElementById('database-detail');
            if (detailEl) {
                detailEl.innerHTML = '';
                this.showSystem2Detail(detailEl);
            }
        });

        overlay.appendChild(modal);
        document.body.appendChild(overlay);
        this.commonUI?.databaseEditor?.registerDetailModal(overlay);
    }
}

if (typeof module !== 'undefined' && module.exports) module.exports = DatabaseSystem2Editor;
