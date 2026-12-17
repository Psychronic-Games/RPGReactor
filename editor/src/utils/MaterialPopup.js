/**
 * MaterialPopup - a material shown large, and chosen from pictures.
 *
 * A panel shows the material in use as a tile (`tile`): its picture, its
 * name, and a mark that it can be swapped. A click on the tile opens the
 * project's materials as a grid (`open`); a click there chooses one, the
 * pointer over one may show it first (`onHover`), and Escape or a click
 * elsewhere closes the grid with what was shown taken back
 * (`onHover(null)`). Used by the Build bar's panel and Database >
 * Structures, so a material is picked the same way in both.
 *
 * Given the map's tileset sheets (`tilesets`), the grid has a second tab,
 * Tileset: a tile of a sheet, clicked on the sheet itself (A5 and B to E) or
 * chosen among the autotiles (A2 to A4, each as its seamless middle), is worn
 * as a material. It is kept as `tile:<sheet>:<x>,<y>,<w>,<h>` (the runtime's
 * Reactor3D.tileMaterial), shown everywhere as its picture and as
 * "<sheet> · <column>, <row>", never as that text.
 */
(function(root) {
    'use strict';

    const escape = text => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const cssUrl = url => `url('${escape(String(url).replace(/'/g, '%27'))}')`;
    const face = url => url ? ` style="background-image:${cssUrl(url)};"` : '';
    const SWAP = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 6l4-4 4 4M4 10l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    // ---- Tileset tiles as materials -------------------------------------------------------------

    const TILE = /^tile:([^:/\\]+):(\d+),(\d+),(\d+),(\d+)$/;
    /** The sheets seen so far, by name: `{ url, width, height }`, so a tile can be shown wherever its name is. */
    const sheets = new Map();

    /** A tile material's sheet and square, or null for any other name. */
    function tileOf(name) {
        const found = TILE.exec(String(name || ''));
        if (!found) return null;
        const [x, y, w, h] = found.slice(2).map(Number);
        return w > 0 && h > 0 ? { sheet: found[1], x, y, w, h } : null;
    }
    function tileName(sheet, x, y, w, h) { return `tile:${sheet}:${[x, y, w, h].map(v => Math.max(0, Math.round(v))).join(',')}`; }
    function knowSheet(sheet, url, width, height) { if (sheet && url && width > 0 && height > 0) sheets.set(sheet, { url, width, height }); }

    /** What a material is called where it is shown: a tile by its sheet, column and row. */
    function label(name) {
        const tile = tileOf(name);
        return tile ? `${tile.sheet} · ${Math.floor(tile.x / tile.w) + 1}, ${Math.floor(tile.y / tile.h) + 1}` : String(name ?? '');
    }

    /** The style that fills a face with one tile of its sheet, or '' when the sheet is not known. */
    function tileFace(tile) {
        const sheet = tile && sheets.get(tile.sheet);
        if (!sheet) return '';
        const across = sheet.width > tile.w ? tile.x / (sheet.width - tile.w) * 100 : 0;
        const down = sheet.height > tile.h ? tile.y / (sheet.height - tile.h) * 100 : 0;
        return ` style="background-image:${cssUrl(sheet.url)};background-size:${sheet.width / tile.w * 100}% ${sheet.height / tile.h * 100}%;background-position:${across}% ${down}%;image-rendering:pixelated;"`;
    }
    /** The face of any material: its picture, or its tile. */
    function faceOf(name, url) { const tile = tileOf(name); return tile ? tileFace(tile) : face(url); }
    function hasFace(name, url) { const tile = tileOf(name); return tile ? sheets.has(tile.sheet) : !!(name && url); }

    /** A sheet's slot (A1 to E) and its tile size in pixels: A5 is eight tiles across, the others sixteen. */
    function tileSize(slot, sheet) { return sheet.width / (slot === 'A5' ? 8 : 16); }

    /**
     * The autotiles of an A2, A3 or A4 sheet, each as its seamless middle: a floor kind's (A2, A4's odd rows) is the
     * middle of the 2-by-2 block under its swatch, a wall kind's (A3, A4's even rows) the middle of its block.
     */
    function autotiles(slot, sheet) {
        const T = sheet.width / 16, out = [];
        if (!(T > 0)) return out;
        const add = (bx, by, floor) => out.push({ x: bx + T / 2, y: by + (floor ? T + T / 2 : T / 2), w: T, h: T });
        if (slot === 'A2') { for (let r = 0; r < 4; r++) for (let c = 0; c < 8; c++) add(c * 2 * T, r * 3 * T, true); }
        else if (slot === 'A3') { for (let r = 0; r < 4; r++) for (let c = 0; c < 8; c++) add(c * 2 * T, r * 2 * T, false); }
        else if (slot === 'A4') {
            let y = 0;
            for (let r = 0; r < 6; r++) { const floor = r % 2 === 0; for (let c = 0; c < 8; c++) add(c * 2 * T, y, floor); y += (floor ? 3 : 2) * T; }
        }
        return out.filter(tile => tile.x + tile.w <= sheet.width && tile.y + tile.h <= sheet.height);
    }

    // ---- The tile and the grid ------------------------------------------------------------------

    let live = null;
    // The tab and sheet last looked at, for the next time the grid opens.
    let lastTab = 'materials', lastSheet = '';

    /**
     * The material in use, large: `value` its name ('' is none), `url` its picture,
     * `blank` what none is called here, `cls` and `attrs` the caller's own.
     */
    function tile({ cls = '', value = '', url = '', blank = '', attrs = '' } = {}) {
        return `<button type="button" class="rr-material-tile ${cls}" data-value="${escape(value)}" data-blank="${escape(blank)}" aria-haspopup="listbox" ${attrs}>`
            + `<span class="rr-material-tile-face${hasFace(value, url) ? '' : ' is-plain'}"${value ? faceOf(value, url) : ''}></span>`
            + `<span class="rr-material-tile-name${tileOf(value) ? ' is-tile' : ''}">${escape(value ? label(value) : blank)}</span>`
            + `<span class="rr-material-tile-swap">${SWAP}</span></button>`;
    }

    /** Close the grid. `kept` is false when nothing was chosen: what the pointer was showing is taken back. */
    function close(kept = false) {
        const popup = live;
        if (!popup) return;
        live = null;
        document.removeEventListener('pointerdown', popup.away, true);
        document.removeEventListener('keydown', popup.key, true);
        popup.grid.remove();
        popup.anchor.setAttribute('aria-expanded', 'false');
        if (!kept && popup.onHover) popup.onHover(null);
    }

    /**
     * The grid under (or over) `anchor`: `materials` as `[{ name, url }]`, `current` lit,
     * `blank` the name of the empty choice (left out when not given), `note` a line under the grid.
     * `onAdd` (with `addLabel`) puts a last tile that adds a material of the author's own: it returns the new
     * name (or a promise of it, null when nothing was added), which is then picked as a click on it would be.
     * `tilesets` (`[{ slot, sheet, url, width, height }]`, the map's sheets) adds the Tileset tab; `labels`
     * names its parts (`materials`, `tileset`, `tilesetNote`), in the editor's language.
     */
    function open(anchor, { materials = [], current = '', blank = null, note = '', onPick, onHover = null, onAdd = null, addLabel = '+', tilesets = [], labels = {} } = {}) {
        close();
        for (const entry of tilesets) knowSheet(entry.sheet, entry.url, entry.width, entry.height);
        // Animated water (A1) is no material: the sheets offered are A2 to E.
        const offered = tilesets.filter(entry => entry.slot !== 'A1' && sheets.has(entry.sheet));
        const grid = document.createElement('div');
        grid.className = 'rr-material-popup';
        grid.setAttribute('role', 'listbox');
        const option = (name, url, text) => `<button type="button" class="rr-material-option" role="option" data-name="${escape(name)}" aria-selected="${name === current}" title="${escape(text)}">`
            + `<span class="rr-material-option-face${hasFace(name, url) ? '' : ' is-plain'}"${name ? faceOf(name, url) : ''}></span><span class="rr-material-option-name">${escape(text)}</span></button>`;
        // Every name and address is escaped in `option`.
        const options = (blank === null ? '' : option('', '', blank)) + materials.map(entry => option(entry.name, entry.url, entry.name)).join('');
        const add = onAdd ? `<button type="button" class="rr-material-option rr-material-add" title="${escape(addLabel)}"><span class="rr-material-option-face is-plain rr-material-add-face">+</span><span class="rr-material-option-name">${escape(addLabel)}</span></button>` : '';
        const materialsPane = `<div class="rr-material-options">${options}${add}</div>` + (note ? `<div class="rr-material-popup-note">${escape(note)}</div>` : '');
        const popup = { grid, anchor, onHover, away: null, key: null };

        const pick = name => { close(true); if (onHover) onHover(null); if (onPick) onPick(name); };
        const wireOptions = host => {
            host.querySelector('.rr-material-add')?.addEventListener('click', () => {
                close(true);
                if (onHover) onHover(null);
                Promise.resolve().then(() => onAdd()).then(name => { if (name && onPick) onPick(name); }, error => console.warn('A material could not be added.', error));
            });
            for (const el of host.querySelectorAll('.rr-material-option')) {
                if (el.classList.contains('rr-material-add')) continue;
                el.addEventListener('click', () => pick(el.dataset.name));
                if (onHover) { el.addEventListener('pointerenter', () => onHover(el.dataset.name)); el.addEventListener('focus', () => onHover(el.dataset.name)); }
            }
        };

        // Under the tile when there is room, else over it; never off the window. Again when a tab changes its size.
        const place = () => {
            const rect = anchor.getBoundingClientRect(), box = grid.getBoundingClientRect();
            const view = grid.ownerDocument?.defaultView || window;
            const left = Math.max(8, Math.min(view.innerWidth - box.width - 8, rect.left));
            const below = rect.bottom + 4 + box.height <= view.innerHeight - 8;
            const top = below ? rect.bottom + 4 : Math.max(8, rect.top - 4 - box.height);
            grid.style.left = Math.round(left) + 'px';
            grid.style.top = Math.round(top) + 'px';
        };

        if (!offered.length) {
            grid.innerHTML = materialsPane;
            wireOptions(grid);
        } else {
            const chosenTile = tileOf(current);
            let tab = chosenTile ? 'tileset' : lastTab;
            let sheetName = chosenTile && offered.some(entry => entry.sheet === chosenTile.sheet) ? chosenTile.sheet
                : offered.some(entry => entry.sheet === lastSheet) ? lastSheet : offered[0].sheet;
            const tabButton = (id, text) => `<button type="button" class="rr-material-tab" role="tab" data-tab="${id}">${escape(text)}</button>`;
            grid.innerHTML = `<div class="rr-material-tabs" role="tablist">${tabButton('materials', labels.materials || 'Materials')}${tabButton('tileset', labels.tileset || 'Tileset')}</div>`
                + `<div class="rr-material-pane" data-pane="materials">${materialsPane}</div>`
                + `<div class="rr-material-pane rr-tileset-pane" data-pane="tileset"></div>`;
            wireOptions(grid.querySelector('[data-pane="materials"]'));
            const tilesetPane = grid.querySelector('[data-pane="tileset"]');

            const renderSheet = () => {
                const entry = offered.find(item => item.sheet === sheetName) || offered[0];
                sheetName = lastSheet = entry.sheet;
                const sheet = sheets.get(entry.sheet);
                // A short tab a sheet (its slot, A2 to E), the chosen sheet's name once under them.
                const chips = offered.map(item => `<button type="button" class="rr-tileset-sheet" data-sheet="${escape(item.sheet)}" aria-pressed="${item.sheet === entry.sheet}" title="${escape(item.sheet)}">${escape(item.slot)}</button>`).join('');
                let body;
                if (/^A[234]$/.test(entry.slot)) {
                    // One swatch per autotile, its seamless middle.
                    body = `<div class="rr-material-options rr-tileset-autotiles">` + autotiles(entry.slot, sheet).map(t => {
                        const name = tileName(entry.sheet, t.x, t.y, t.w, t.h);
                        return option(name, '', label(name));
                    }).join('') + `</div>`;
                } else {
                    // The sheet itself, a tile a click.
                    const T = tileSize(entry.slot, sheet), cols = Math.round(sheet.width / T), rows = Math.round(sheet.height / T);
                    const cell = Math.max(16, Math.min(48, Math.floor(512 / cols)));
                    const chosen = chosenTile && chosenTile.sheet === entry.sheet ? chosenTile : null;
                    const mark = chosen ? `<span class="rr-tileset-chosen" style="left:${chosen.x / T * cell}px;top:${chosen.y / T * cell}px;width:${chosen.w / T * cell}px;height:${chosen.h / T * cell}px;"></span>` : '';
                    body = `<div class="rr-tileset-scroll"><div class="rr-tileset-sheetview" data-cell="${cell}" data-size="${T}" style="width:${cols * cell}px;height:${rows * cell}px;background-image:${cssUrl(sheet.url)};">`
                        + `${mark}<span class="rr-tileset-hover" hidden style="width:${cell}px;height:${cell}px;"></span></div></div>`;
                }
                tilesetPane.innerHTML = `<div class="rr-tileset-sheets" role="group">${chips}</div><div class="rr-tileset-sheetname">${escape(entry.sheet)}</div>${body}`
                    + (labels.tilesetNote ? `<div class="rr-material-popup-note">${escape(labels.tilesetNote)}</div>` : '');
                for (const chip of tilesetPane.querySelectorAll('.rr-tileset-sheet')) chip.addEventListener('click', () => { sheetName = chip.dataset.sheet; renderSheet(); place(); });
                wireOptions(tilesetPane);
                hideEmpty(tilesetPane, entry.sheet);
                const view = tilesetPane.querySelector('.rr-tileset-sheetview');
                if (view) {
                    const cell = Number(view.dataset.cell), T = Number(view.dataset.size), hover = view.querySelector('.rr-tileset-hover');
                    let shown = '';
                    const at = event => {
                        const box = view.getBoundingClientRect();
                        const c = Math.floor((event.clientX - box.left) / cell), r = Math.floor((event.clientY - box.top) / cell);
                        if (c < 0 || r < 0 || (c + 1) * T > sheet.width || (r + 1) * T > sheet.height) return null;
                        return { c, r, name: tileName(entry.sheet, c * T, r * T, T, T) };
                    };
                    view.addEventListener('pointermove', event => {
                        const spot = at(event);
                        hover.hidden = !spot;
                        if (!spot) return;
                        hover.style.left = spot.c * cell + 'px'; hover.style.top = spot.r * cell + 'px';
                        if (spot.name !== shown) { shown = spot.name; if (onHover) onHover(spot.name); }
                    });
                    view.addEventListener('pointerleave', () => { hover.hidden = true; shown = ''; if (onHover) onHover(null); });
                    view.addEventListener('click', event => { const spot = at(event); if (spot) pick(spot.name); });
                }
            };
            const showTab = id => {
                tab = lastTab = id;
                for (const button of grid.querySelectorAll('.rr-material-tab')) button.setAttribute('aria-selected', String(button.dataset.tab === id));
                for (const pane of grid.querySelectorAll('.rr-material-pane')) pane.hidden = pane.dataset.pane !== id;
                if (id === 'tileset' && !tilesetPane.firstChild) renderSheet();
                place();
            };
            for (const button of grid.querySelectorAll('.rr-material-tab')) button.addEventListener('click', () => showTab(button.dataset.tab));
            document.body.appendChild(grid);
            showTab(tab);
        }
        if (!grid.isConnected) document.body.appendChild(grid);
        place();
        anchor.setAttribute('aria-expanded', 'true');
        if (onHover) grid.addEventListener('pointerleave', () => onHover(null));
        popup.away = event => { if (!grid.contains(event.target) && !anchor.contains(event.target)) close(); };
        popup.key = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); anchor.focus?.({ preventScroll: true }); } };
        live = popup;
        // After this click has finished, so the click that opened it does not close it.
        setTimeout(() => { if (live !== popup) return; document.addEventListener('pointerdown', popup.away, true); document.addEventListener('keydown', popup.key, true); }, 0);
        return grid;
    }

    /** An autotile slot a sheet leaves empty is not offered: its swatches whose middle is wholly clear are hidden. */
    function hideEmpty(host, sheetName) {
        const swatches = [...host.querySelectorAll('.rr-tileset-autotiles .rr-material-option')];
        const sheet = sheets.get(sheetName);
        if (!swatches.length || !sheet || typeof Image === 'undefined') return;
        const image = new Image();
        image.onload = () => {
            try {
                const canvas = document.createElement('canvas');
                canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
                const context = canvas.getContext('2d', { willReadFrequently: true });
                context.drawImage(image, 0, 0);
                for (const el of swatches) {
                    const t = tileOf(el.dataset.name);
                    if (!t) continue;
                    const data = context.getImageData(t.x, t.y, t.w, t.h).data;
                    let filled = false;
                    for (let i = 3; i < data.length && !filled; i += 4) filled = data[i] > 0;
                    if (!filled) el.hidden = true;
                }
            } catch (error) { /* a picture the page may not read: every swatch stays */ }
        };
        image.src = sheet.url;
    }

    const api = { tile, open, close, isOpen: () => !!live, tileOf, tileName, label, knowSheet, autotiles };
    root.RRMaterialPopup = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
