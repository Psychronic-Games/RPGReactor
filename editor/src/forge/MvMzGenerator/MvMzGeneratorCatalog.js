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

    /** Standard RPG Maker MV/MZ back-to-front draw order across split layers. */
    const LAYER_ORDER = Object.freeze([
        'Wing2', 'Cloak2', 'Tail2', 'RearHair2',
        'Body', 'Face', 'FacialMark', 'Ears', 'Nose', 'Mouth', 'Eyes', 'Eyebrows', 'Beard',
        'Clothing2', 'Clothing', 'Clothing1',
        'Cloak', 'Cloak1',
        'AccA', 'FrontHair', 'RearHair', 'RearHair1',
        'BeastEars', 'Glasses', 'AccB', 'Wing', 'Wing1', 'Tail', 'Tail1'
    ]);

    const FILE_RE = /^(FG|TV|TVD|SV|icon)_([A-Za-z0-9]+)_p(\d+)(?:_c(\d+))?(?:_m(\d+))?\.png$/i;

    /** Map a split layer name (e.g. RearHair2, Wing1, Clothing2) to its picker category. */
    function baseCategory(rawName) {
        const clean = String(rawName || '').trim();
        const stripped = clean.replace(/[12]$/, '');
        const match = CATEGORIES.find(c => c.toLowerCase() === stripped.toLowerCase());
        return match || clean;
    }

    /** Parse one official MV/MZ generator part filename. */
    function parsePartFilename(filename) {
        const m = FILE_RE.exec(String(filename || ''));
        if (!m) return null;
        const prefix = m[1].toUpperCase();
        const layerName = m[2];
        const partNumber = String(parseInt(m[3], 10)).padStart(2, '0');
        const colorSlot = m[4] ? parseInt(m[4], 10) : 0;
        const maskSlot = m[5] ? parseInt(m[5], 10) : 0;
        return {
            prefix: prefix === 'ICON' ? 'icon' : prefix,
            layerName,
            category: baseCategory(layerName),
            partNumber,
            colorSlot,
            maskSlot
        };
    }

    /**
     * Resolve a user-selected directory to the actual Generator root folder.
     * Accepts either `<dir>` containing Face/TV/SV/Variation, or `<dir>/Generator`.
     */
    function resolveGeneratorRoot(dirPath, fsMod, pathMod) {
        if (!dirPath || typeof dirPath !== 'string' || !fsMod || !pathMod) return null;
        const trimmed = dirPath.trim();
        if (!trimmed || !fsMod.existsSync(trimmed)) return null;
        const hasSheetFolder = base =>
            ['Face', 'TV', 'TVD', 'SV', 'Variation'].some(sub => fsMod.existsSync(pathMod.join(base, sub)));
        if (hasSheetFolder(trimmed)) return trimmed;
        const nested = pathMod.join(trimmed, 'Generator');
        if (fsMod.existsSync(nested) && hasSheetFolder(nested)) return nested;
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
                    const varDir = pathMod.join(rootPath, 'Variation', body);
                    if (fsMod.existsSync(varDir)) {
                        for (const file of fsMod.readdirSync(varDir)) {
                            const parsed = parsePartFilename(file);
                            if (!parsed || parsed.prefix !== 'icon') continue;
                            const rec = ensurePart(body, parsed.category, sourceIdx, label, parsed.partNumber);
                            rec.iconPath = pathMod.join(varDir, file);
                        }
                    }
                    // Output sheets (Face, TV, TVD, SV)
                    for (const [sheetKey, info] of Object.entries(SHEET_KINDS)) {
                        const sheetDir = pathMod.join(rootPath, info.folder, body);
                        if (!fsMod.existsSync(sheetDir)) continue;
                        for (const file of fsMod.readdirSync(sheetDir)) {
                            const parsed = parsePartFilename(file);
                            if (!parsed || parsed.prefix !== info.prefix || parsed.maskSlot > 0) continue;
                            const rec = ensurePart(body, parsed.category, sourceIdx, label, parsed.partNumber);
                            rec.sheets[sheetKey].push({
                                layerName: parsed.layerName,
                                colorSlot: parsed.colorSlot,
                                filePath: pathMod.join(sheetDir, file)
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
     * `tints`: { [category]: '#rrggbb' | '' }
     */
    function buildCompositePlan(catalog, bodyType, selection = {}, sheetKind = 'Face', tints = {}) {
        const body = catalog?.bodies?.[bodyType];
        if (!body || !SHEET_KINDS[sheetKind]) return [];
        const layers = [];
        for (const [cat, partId] of Object.entries(selection)) {
            if (!partId || !Array.isArray(body[cat])) continue;
            const part = body[cat].find(p => p.id === partId);
            if (!part) continue;
            const tint = typeof tints[cat] === 'string' && /^#[0-9a-fA-F]{6}$/.test(tints[cat]) ? tints[cat] : '';
            for (const entry of part.sheets[sheetKind] || []) {
                const orderIdx = LAYER_ORDER.findIndex(name => name.toLowerCase() === entry.layerName.toLowerCase());
                const fallbackIdx = LAYER_ORDER.findIndex(name => name.toLowerCase() === cat.toLowerCase());
                layers.push({
                    filePath: entry.filePath,
                    category: cat,
                    layerName: entry.layerName,
                    colorSlot: entry.colorSlot,
                    tint,
                    z: orderIdx >= 0 ? orderIdx : (fallbackIdx >= 0 ? fallbackIdx : LAYER_ORDER.length)
                });
            }
        }
        layers.sort((a, b) => (a.z - b.z) || (a.colorSlot - b.colorSlot));
        return layers;
    }

    const api = {
        STORAGE_KEY,
        BODY_TYPES,
        SHEET_KINDS,
        CATEGORIES,
        LAYER_ORDER,
        baseCategory,
        parsePartFilename,
        resolveGeneratorRoot,
        detectSourceKind,
        loadLinkedDirs,
        saveLinkedDirs,
        scanDirectories,
        buildCompositePlan
    };
    root.RRMvMzGeneratorCatalog = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
