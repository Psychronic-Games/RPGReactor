/**
 * MvMzGeneratorCatalog - Directory linker, scanner, and layer compositor for
 * external RPG Maker MV and RPG Maker MZ Character Generator folders and
 * community part packs.
 *
 * Users link one or more local directories (either an MV/MZ install root
 * containing `Generator/`, a `Generator/` folder directly, or any custom parts
 * pack matching MV/MZ's Face / TV / TVD / SV / Variation layout). No copyrighted
 * generator assets are bundled with RPG Reactor; everything is read directly
 * from the user's linked directories.
 */
(function(root) {
    'use strict';

    const STORAGE_KEY = 'rr-mvmz-generator-dirs';
    const BODY_TYPES = Object.freeze(['Female', 'Male', 'Kid']);
    const SHEET_KINDS = Object.freeze({
        Face: { folder: 'Face', prefix: 'FG', width: 144, height: 144, projectFolder: 'faces' },
        TV: { folder: 'TV', prefix: 'TV', width: 144, height: 192, projectFolder: 'characters' },
        TVD: { folder: 'TVD', prefix: 'TVD', width: 144, height: 48, projectFolder: 'characters' },
        SV: { folder: 'SV', prefix: 'SV', width: 576, height: 384, projectFolder: 'sv_actors' }
    });

    const CATEGORIES = Object.freeze([
        'Body', 'Face', 'Eyes', 'Eyebrows', 'Nose', 'Mouth', 'Ears',
        'FrontHair', 'RearHair', 'Beard', 'FacialMark', 'BeastEars',
        'Clothing', 'Cloak', 'AccA', 'AccB', 'Glasses', 'Wing', 'Tail'
    ]);

    /** The parts a character starts with, and Randomize always gives one. */
    const BASIC_CATEGORIES = Object.freeze([
        'Body', 'Face', 'Ears', 'Eyes', 'Eyebrows', 'Nose', 'Mouth', 'FrontHair', 'RearHair', 'Clothing'
    ]);

    /**
     * RPG Maker's draw order for each sheet, back to front. A layer "X1" is listed as "X", and a back layer
     * ("X2") that isn't listed goes right behind the body (see layerDepth).
     */
    const LAYER_ORDER = Object.freeze({
        Face: ['Wing2', 'Tail2', 'RearHair2', 'Cloak2', 'Body', 'Clothing2', 'Face', 'Mouth', 'Nose', 'FacialMark',
            'Eyes', 'Eyebrows', 'RearHair', 'Ears', 'Clothing', 'Beard', 'BeastEars', 'AccA', 'Cloak', 'FrontHair',
            'Glasses', 'AccB', 'Tail', 'Wing'],
        TV: ['Wing2', 'Cloak2', 'Tail2', 'FrontHair2', 'Beard2', 'Body', 'FacialMark', 'RearHair2', 'Clothing2',
            'Beard', 'Clothing', 'Tail', 'Cloak', 'Ears', 'BeastEars', 'Glasses', 'RearHair', 'AccA', 'FrontHair',
            'AccB', 'Wing'],
        TVD: ['Body', 'FacialMark', 'Clothing2', 'Clothing', 'Beard', 'Tail', 'Cloak', 'Ears', 'Glasses', 'Wing',
            'RearHair', 'BeastEars', 'AccA', 'FrontHair', 'AccB'],
        SV: ['Wing', 'Cloak2', 'Tail', 'Body', 'FacialMark', 'RearHair', 'Clothing2', 'Beard', 'Clothing', 'Cloak',
            'Ears', 'BeastEars', 'Glasses', 'AccA', 'FrontHair', 'AccB']
    });

    /**
     * RPG Maker's colour slots. A face layer names its slot by number (`_m003`: hair); the walk, downed and
     * battler sheets mark it with this colour in the part's `_c.png` mask, where white means "as drawn".
     * Slots are shared: every hair part follows `hair`.
     */
    const COLOR_SLOTS = Object.freeze([
        ['skin', 1, 0xf9c19d], ['eyes', 2, 0x2c80cb], ['hair', 3, 0xfccb0a], ['hair2', 4, 0xb892c5],
        ['facialMark', 5, 0x009296], ['beastEars', 6, 0xd3cec7],
        ['clothing', 7, 0xae8682], ['clothing2', 8, 0xfe9d1e], ['clothing3', 9, 0x1c76d0], ['clothing4', 10, 0xd9a404],
        ['cloak', 11, 0xd8ac00], ['cloak2', 12, 0xa30708],
        ['accA', 13, 0xd3cec2], ['accA2', 14, 0xda346e], ['accA3', 15, 0xa4c911],
        ['accB', 16, 0xc78407], ['accB2', 17, 0xc0d3d2], ['accB3', 18, 0x4155b6], ['accB4', 19, 0xba3b45],
        ['glasses', 20, 0x999999], ['glasses2', 21, 0xccbad2], ['glasses3', 22, 0x607e4b],
        ['underwear', 0, 0x4f413c], ['tail', 0, 0xe6d6bd], ['wing', 0, 0xa7d6d6]
    ].map(([id, number, rgb]) => Object.freeze({ id, number, rgb })));
    const SLOT_BY_NUMBER = new Map(COLOR_SLOTS.filter(s => s.number).map(s => [s.number, s.id]));

    const FILE_RE = /^(FG|TV|TVD|SV|icon)_([A-Za-z0-9]+)_p(\d+)(?:_c(\d*))?(?:_m(\d+))?\.png$/i;
    const RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

    /** Map a split layer name (e.g. RearHair2, Wing1, Clothing2) to its picker category. */
    function baseCategory(rawName) {
        const clean = String(rawName || '').trim();
        const stripped = clean.replace(/[12]$/, '');
        const match = CATEGORIES.find(c => c.toLowerCase() === stripped.toLowerCase());
        return match || clean;
    }

    /**
     * Parse one official MV/MZ generator part filename. On a face, `_c<N>` is one of the part's layers and
     * `_m<NNN>` the colour slot it follows; on the other sheets `_c` is the part's colour mask.
     */
    function parsePartFilename(filename) {
        const m = FILE_RE.exec(String(filename || ''));
        if (!m) return null;
        const prefix = m[1].toUpperCase() === 'ICON' ? 'icon' : m[1].toUpperCase();
        const layerName = m[2];
        return {
            prefix,
            layerName,
            category: baseCategory(layerName),
            partNumber: String(parseInt(m[3], 10)).padStart(2, '0'),
            cell: prefix === 'FG' ? parseInt(m[4], 10) || 1 : 0,
            slot: (m[5] && SLOT_BY_NUMBER.get(parseInt(m[5], 10))) || '',
            isMask: prefix !== 'FG' && m[4] !== undefined
        };
    }

    /** Where a layer goes in its sheet's draw order, 0 at the back. */
    function layerDepth(sheetKind, layerName, category) {
        const order = LAYER_ORDER[sheetKind].map(name => name.toLowerCase());
        const name = String(layerName).toLowerCase().replace(/1$/, '');
        const at = order.indexOf(name);
        if (at >= 0) return at;
        if (name.endsWith('2')) return order.indexOf('body') - 0.5;
        const base = order.indexOf(String(category).toLowerCase());
        return base >= 0 ? base : order.length;
    }

    /** A folder's entries, or none when it can't be read. */
    function entriesOf(dir, fsMod) {
        try { return fsMod.readdirSync(dir, { withFileTypes: true }); } catch (_) { return []; }
    }

    /** Real files only: a link could lead out of the linked folder. */
    const filesIn = (dir, fsMod) => (dir ? entriesOf(dir, fsMod).filter(e => e.isFile()).map(e => e.name) : []);

    /** The folder `name` in `dir` in any letter case (MZ writes `generator`, MV `Generator`), or null. */
    function childFolder(dir, name, fsMod, pathMod) {
        const folders = dir ? entriesOf(dir, fsMod).filter(e => e.isDirectory()).map(e => e.name) : [];
        const found = folders.includes(name) ? name : folders.find(f => f.toLowerCase() === name.toLowerCase());
        return found ? pathMod.join(dir, found) : null;
    }

    /**
     * Resolve a user-selected directory to the actual Generator root folder.
     * Accepts either `<dir>` containing Face/TV/SV/Variation, or `<dir>/Generator`.
     */
    function resolveGeneratorRoot(dirPath, fsMod, pathMod) {
        if (!dirPath || typeof dirPath !== 'string' || !fsMod || !pathMod) return null;
        const trimmed = dirPath.trim();
        if (!trimmed) return null;
        const hasSheetFolder = base =>
            ['Face', 'TV', 'TVD', 'SV', 'Variation'].some(sub => childFolder(base, sub, fsMod, pathMod));
        if (hasSheetFolder(trimmed)) return trimmed;
        const nested = childFolder(trimmed, 'Generator', fsMod, pathMod);
        if (nested && hasSheetFolder(nested)) return nested;
        return null;
    }

    /** Guess whether a linked directory is MV, MZ, or a Custom pack. */
    function detectSourceKind(rootPath, originalPath, fsMod, pathMod) {
        const hint = `${originalPath || ''} ${rootPath || ''}`.toLowerCase();
        if (hint.includes('rmmz') || hint.includes('rpg maker mz') || hint.includes('rpgmakermz')) return 'MZ';
        if (hint.includes('rmmv') || hint.includes('rpg maker mv') || hint.includes('rpgmakermv')) return 'MV';
        if (fsMod && pathMod && rootPath) {
            const parent = pathMod.dirname(rootPath);
            if (fsMod.existsSync(pathMod.join(parent, 'RPGMZ.exe')) || fsMod.existsSync(pathMod.join(parent, 'NewData', 'game.rmmzproject'))) {
                return 'MZ';
            }
            if (fsMod.existsSync(pathMod.join(parent, 'RPGMV.exe')) || fsMod.existsSync(pathMod.join(parent, 'NewData', 'Game.rpgproject'))) {
                return 'MV';
            }
        }
        return 'Custom';
    }

    function loadLinkedDirs(storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
        if (!storage) return [];
        try {
            const raw = JSON.parse(storage.getItem(STORAGE_KEY) || '[]');
            if (!Array.isArray(raw)) return [];
            return [...new Set(raw.filter(s => typeof s === 'string' && s.trim()).map(s => s.trim()))];
        } catch (_) {
            return [];
        }
    }

    function saveLinkedDirs(dirs, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
        const clean = [...new Set((dirs || []).filter(s => typeof s === 'string' && s.trim()).map(s => s.trim()))];
        if (storage) {
            try { storage.setItem(STORAGE_KEY, JSON.stringify(clean)); } catch (_) { /* ignore quota */ }
        }
        return clean;
    }

    /**
     * Scan all linked directories and build a merged catalog of parts per bodyType & category.
     */
    function scanDirectories(dirs, fsMod, pathMod) {
        const sources = [];
        const bodies = {};
        for (const body of BODY_TYPES) {
            bodies[body] = {};
            for (const cat of CATEGORIES) bodies[body][cat] = [];
        }
        if (!fsMod || !pathMod) return { sources, bodies };

        const partMap = new Map(); // `${body}|${cat}|${sourceIdx}:${partNumber}` -> part record

        const ensurePart = (body, cat, sourceIdx, sourceLabel, partNumber) => {
            const key = `${body}|${cat}|${sourceIdx}:${partNumber}`;
            let rec = partMap.get(key);
            if (!rec) {
                rec = {
                    id: `${sourceIdx}:${partNumber}`,
                    partNumber,
                    category: cat,
                    sourceIdx,
                    sourceLabel,
                    iconPath: null,
                    sheets: { Face: [], TV: [], TVD: [], SV: [] }
                };
                partMap.set(key, rec);
                if (!bodies[body][cat]) bodies[body][cat] = [];
                bodies[body][cat].push(rec);
            }
            return rec;
        };

        (dirs || []).forEach((dirPath, sourceIdx) => {
            const rootPath = resolveGeneratorRoot(dirPath, fsMod, pathMod);
            const label = pathMod.basename(rootPath || dirPath) || `Source ${sourceIdx + 1}`;
            const kind = rootPath ? detectSourceKind(rootPath, dirPath, fsMod, pathMod) : 'Missing';
            let partCount = 0;

            if (rootPath) {
                for (const body of BODY_TYPES) {
                    // Variation icons
                    const varDir = childFolder(childFolder(rootPath, 'Variation', fsMod, pathMod), body, fsMod, pathMod);
                    for (const file of filesIn(varDir, fsMod)) {
                        const parsed = parsePartFilename(file);
                        if (!parsed || parsed.prefix !== 'icon') continue;
                        const rec = ensurePart(body, parsed.category, sourceIdx, label, parsed.partNumber);
                        rec.iconPath = pathMod.join(varDir, file);
                    }
                    // Output sheets (Face, TV, TVD, SV)
                    for (const [sheetKey, info] of Object.entries(SHEET_KINDS)) {
                        const sheetDir = childFolder(childFolder(rootPath, info.folder, fsMod, pathMod), body, fsMod, pathMod);
                        const layers = [];
                        const masks = new Map();
                        for (const file of filesIn(sheetDir, fsMod)) {
                            const parsed = parsePartFilename(file);
                            if (!parsed || parsed.prefix !== info.prefix) continue;
                            const key = `${parsed.layerName.toLowerCase()}|${parsed.partNumber}`;
                            const filePath = pathMod.join(sheetDir, file);
                            if (parsed.isMask) masks.set(key, filePath);
                            else layers.push({ parsed, key, filePath });
                        }
                        for (const { parsed, key, filePath } of layers) {
                            const rec = ensurePart(body, parsed.category, sourceIdx, label, parsed.partNumber);
                            rec.sheets[sheetKey].push({
                                layerName: parsed.layerName,
                                cell: parsed.cell,
                                slot: parsed.slot,
                                filePath,
                                maskPath: masks.get(key) || null
                            });
                            partCount++;
                        }
                    }
                }
            }
            sources.push({
                path: dirPath,
                rootPath,
                kind,
                label: kind === 'MV' || kind === 'MZ' ? `${kind} (${label})` : label,
                valid: !!rootPath,
                partCount
            });
        });

        // Sort parts cleanly by source then partNumber
        for (const body of BODY_TYPES) {
            for (const cat of Object.keys(bodies[body])) {
                bodies[body][cat].sort((a, b) =>
                    (a.sourceIdx - b.sourceIdx) || a.partNumber.localeCompare(b.partNumber, undefined, { numeric: true })
                );
            }
        }
        return { sources, bodies };
    }

    /**
     * Build an ordered back-to-front draw plan for a character selection and sheet kind.
     * `selection`: { [category]: partId | '' }
     */
    function buildCompositePlan(catalog, bodyType, selection = {}, sheetKind = 'Face') {
        const body = catalog?.bodies?.[bodyType];
        if (!body || !SHEET_KINDS[sheetKind]) return [];
        const layers = [];
        for (const [cat, partId] of Object.entries(selection)) {
            if (!partId || !Array.isArray(body[cat])) continue;
            const part = body[cat].find(p => p.id === partId);
            for (const entry of part?.sheets[sheetKind] || []) {
                layers.push({ ...entry, category: cat, z: layerDepth(sheetKind, entry.layerName, cat) });
            }
        }
        // Of one layer's cells the first is the front one (a bow over its shirt). Where a cell comes both
        // as drawn and recolourable, the recolourable one covers the other.
        layers.sort((a, b) => (a.z - b.z) || (b.cell - a.cell) || (!!a.slot - !!b.slot));
        return layers;
    }

    const maskColorCache = new WeakMap();
    const maskGap = (a, b) => Math.max(
        Math.abs((a >> 16) - (b >> 16)), Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)), Math.abs((a & 255) - (b & 255)));

    /**
     * What each colour in a mask stands for: Map(rgb -> slot id, or '' for "as drawn"). RPG Maker's own masks hold
     * near misses (MZ's bodies mark part of each eye #1380f8, not #2c80cb): those join the nearest slot the same
     * mask uses, or white when that is nearer.
     */
    function maskColors(mask) {
        if (maskColorCache.has(mask)) return maskColorCache.get(mask);
        const colors = new Map();
        for (let i = 0, last = -1; i < mask.length; i += 4) {
            const rgb = (mask[i] << 16) | (mask[i + 1] << 8) | mask[i + 2];
            if (!mask[i + 3] || rgb === last) continue;
            last = rgb;
            colors.set(rgb, '');
        }
        const used = [{ id: '', rgb: 0xffffff }];
        const strays = [];
        for (const rgb of colors.keys()) {
            const slot = COLOR_SLOTS.find(s => maskGap(s.rgb, rgb) <= 2);
            if (slot) { colors.set(rgb, slot.id); used.push(slot); } else strays.push(rgb);
        }
        for (const rgb of strays) {
            let gap = 65;
            for (const slot of used) {
                if (maskGap(slot.rgb, rgb) < gap) { gap = maskGap(slot.rgb, rgb); colors.set(rgb, slot.id); }
            }
        }
        maskColorCache.set(mask, colors);
        return colors;
    }

    /**
     * The colour a slot turns each brightness into: black, through the chosen colour, to white, so a part keeps
     * its shading. Skin is drawn lighter than the rest, so its chosen colour sits higher.
     */
    function colorRamp(hex, slot) {
        const rgb = parseInt(hex.slice(1), 16);
        const middle = slot === 'skin' ? 205 : 150;
        const ramp = new Uint8ClampedArray(256 * 3);
        for (let level = 0; level < 256; level++) {
            const light = level > middle ? (level - middle) / (255 - middle) : 0;
            const dark = level < middle ? level / middle : 1;
            for (let c = 0; c < 3; c++) {
                const value = (rgb >> (16 - c * 8)) & 255;
                ramp[level * 3 + c] = value * dark + (255 - value) * light;
            }
        }
        return ramp;
    }

    /**
     * Recolour one layer's RGBA pixels in place: the whole of a face layer that follows a slot, or what `mask`
     * marks on the other sheets. Outlines, eye whites and slots with no colour chosen stay as drawn.
     * `colors`: { [slot]: '#rrggbb' }. Returns the slots the layer has.
     */
    function recolorPixels(pixels, { slot = '', mask = null } = {}, colors = {}) {
        const marks = mask && mask.length === pixels.length ? maskColors(mask) : null;
        const slots = new Set(marks ? marks.values() : [slot]);
        slots.delete('');
        const ramps = new Map();
        for (const id of slots) {
            if (/^#[0-9a-f]{6}$/i.test(colors[id] || '')) ramps.set(id, colorRamp(colors[id], id));
        }
        if (ramps.size) {
            for (let i = 0; i < pixels.length; i += 4) {
                if (!pixels[i + 3] || (marks && !mask[i + 3])) continue;
                const ramp = ramps.get(marks ? marks.get((mask[i] << 16) | (mask[i + 1] << 8) | mask[i + 2]) : slot);
                if (!ramp) continue;
                const level = Math.round(0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2]) * 3;
                pixels[i] = ramp[level];
                pixels[i + 1] = ramp[level + 1];
                pixels[i + 2] = ramp[level + 2];
            }
        }
        return slots;
    }

    /**
     * The file a sheet is saved as, or '' for a name that can't be a file's. Walk and downed sheets hold one
     * character, which RPG Maker marks with a leading `$` (one typed by hand isn't doubled).
     */
    function sheetFilename(name, sheetKind) {
        const clean = String(name || '').trim().replace(/\.png$/i, '').replace(/^[$!]+/, '')
            .replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 48);
        if (!/[\p{L}\p{N}]/u.test(clean) || RESERVED_NAME_RE.test(clean)) return '';
        const single = sheetKind === 'TV' || sheetKind === 'TVD';
        return `${single ? '$' : ''}${clean}${sheetKind === 'TVD' ? '_Damage' : ''}.png`;
    }

    const api = {
        STORAGE_KEY,
        BODY_TYPES,
        SHEET_KINDS,
        CATEGORIES,
        BASIC_CATEGORIES,
        LAYER_ORDER,
        COLOR_SLOTS,
        baseCategory,
        parsePartFilename,
        resolveGeneratorRoot,
        detectSourceKind,
        loadLinkedDirs,
        saveLinkedDirs,
        scanDirectories,
        buildCompositePlan,
        recolorPixels,
        sheetFilename
    };
    root.RRMvMzGeneratorCatalog = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
