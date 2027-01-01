#!/usr/bin/env node
'use strict';

/**
 * build-character.cjs — Headless AI- & human-friendly Forge 3D Character Recipe CLI.
 *
 * Inspects Forge Character3D catalogs, edits existing `character.json` recipes
 * surgically (`--from ... --set outfit.0.color=#224488 --shading toon`), and
 * exports a full skinned `.glb` + `character.json` + `model.json` in pure Node.js
 * with zero browser or GPU required.
 *
 * Examples:
 *   node editor/build-scripts/build-character.cjs --list shading
 *   node editor/build-scripts/build-character.cjs --list presets --json
 *   node editor/build-scripts/build-character.cjs --species elf --preset ranger --shading toon --set hair.color=#2a1a10 --out /tmp/Aria
 *   node editor/build-scripts/build-character.cjs --from template/Demo/3d/Characters/Hero --set shading=ps2 --out /tmp/HeroPS2
 */

const fs = require('node:fs');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..', '..');
const c3dDir = path.join(repoRoot, 'editor', 'src', 'forge', 'Character3D');

function loadCharacterModules() {
    if (globalThis.__rrCliCharacterLoaded) return globalThis.__rrCliCharacterLoaded;
    const req = file => require(path.join(c3dDir, file));
    const Body = req('HumanBody.js');
    const Species = req('CharacterSpecies.js');
    const Skin = req('CharacterSkin.js');
    const Hair = req('CharacterHair.js');
    const Wardrobe = req('CharacterWardrobe.js');
    const Props = req('CharacterProps.js');
    const Glb = req('CharacterGlb.js');
    const Model = req('CharacterModel.js');
    const loaded = { Body, Species, Skin, Hair, Wardrobe, Props, Glb, Model };
    globalThis.__rrCliCharacterLoaded = loaded;
    return loaded;
}

function parseValue(raw) {
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    if (raw === 'null') return null;
    if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(raw)) return Number(raw);
    if ((raw.startsWith('{') && raw.endsWith('}')) || (raw.startsWith('[') && raw.endsWith(']'))) {
        try { return JSON.parse(raw); } catch (_) { /* fall through */ }
    }
    return raw;
}

function setByPath(target, dotPath, value) {
    const parts = String(dotPath).split('.').filter(Boolean);
    if (!parts.length) throw new Error('Empty --set key');
    let cur = target;
    for (let i = 0; i < parts.length - 1; i++) {
        const seg = /^\d+$/.test(parts[i]) ? Number(parts[i]) : parts[i];
        const nextIsIdx = /^\d+$/.test(parts[i + 1]);
        if (cur[seg] == null || typeof cur[seg] !== 'object') {
            cur[seg] = nextIsIdx ? [] : {};
        }
        cur = cur[seg];
    }
    const last = /^\d+$/.test(parts[parts.length - 1]) ? Number(parts[parts.length - 1]) : parts[parts.length - 1];
    cur[last] = value;
}

function parseArgs(argv) {
    const opts = { set: [], list: null, json: false, dryRun: false, from: null, species: null, preset: null, shading: null, seed: null, out: null, project: null, name: null, atlasSize: 1024 };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        const next = () => {
            if (i + 1 >= argv.length) throw new Error(`Missing value after ${a}`);
            return argv[++i];
        };
        if (a === '--help' || a === '-h') opts.help = true;
        else if (a === '--json') opts.json = true;
        else if (a === '--dry-run') opts.dryRun = true;
        else if (a === '--list') opts.list = next();
        else if (a === '--from') opts.from = next();
        else if (a === '--species') opts.species = next();
        else if (a === '--preset') opts.preset = next();
        else if (a === '--shading') opts.shading = next();
        else if (a === '--seed') opts.seed = Number(next());
        else if (a === '--out') opts.out = next();
        else if (a === '--project') opts.project = next();
        else if (a === '--name') opts.name = next();
        else if (a === '--atlas') opts.atlasSize = Math.max(256, Number(next()) || 1024);
        else if (a === '--set') {
            const pair = next();
            const eq = pair.indexOf('=');
            if (eq <= 0) throw new Error(`--set expects key=value, got: ${pair}`);
            opts.set.push([pair.slice(0, eq), parseValue(pair.slice(eq + 1))]);
        } else {
            throw new Error(`Unknown argument: ${a}`);
        }
    }
    return opts;
}

function catalogFor(kind, mods) {
    switch (String(kind || '').toLowerCase()) {
        case 'shading':
            return (mods.Model.SHADING_STYLES || ['standard', 'toon', 'ps2']).map(id => ({
                id,
                label: id === 'toon' ? 'Anime Toon' : id === 'ps2' ? 'PS2 Retro' : 'Standard PBR'
            }));
        case 'species':
            return (mods.Species.SPECIES || Array.from(mods.Species.BY_ID.values())).map(s => ({
                id: s.id, label: s.label || s.name || s.id, plan: s.plan || 'human'
            }));
        case 'presets':
            return (mods.Wardrobe.PRESETS || []).map(p => ({
                id: p.id, label: p.label || p.id, group: p.group || '', items: (p.items || []).map(it => it.id)
            }));
        case 'garments':
            return Array.from((mods.Wardrobe.BY_ID || new Map()).values()).map(g => ({
                id: g.id, label: g.label || g.id, slot: g.slot || ''
            }));
        case 'hair':
            return (mods.Hair.STYLES || []).map(h => ({ id: h.id, label: h.label || h.id }));
        case 'props':
            return Array.from((mods.Props.BY_ID || new Map()).values()).map(p => ({
                id: p.id, label: p.label || p.id, slot: p.slot || ''
            }));
        default:
            throw new Error(`Unknown --list catalog "${kind}". Expected: shading | species | presets | garments | hair | props`);
    }
}

function loadRecipeFrom(sourcePath) {
    const abs = path.resolve(sourcePath);
    const jsonPath = fs.existsSync(abs) && fs.statSync(abs).isDirectory()
        ? path.join(abs, 'character.json')
        : abs;
    if (!fs.existsSync(jsonPath)) throw new Error(`Recipe file not found: ${jsonPath}`);
    const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    return parsed && typeof parsed.recipe === 'object' ? parsed.recipe : parsed;
}

async function runCli(argv) {
    const opts = parseArgs(argv);
    if (opts.help) {
        return {
            help: true,
            text: [
                'Usage: node editor/build-scripts/build-character.cjs [options]',
                '  --list <shading|species|presets|garments|hair|props> [--json]',
                '  --from <character.json|folder>     Load an existing Forge recipe',
                '  --seed <number>                    Start from a deterministic random character',
                '  --species <id>                     Set species (e.g. human, elf, orc, slime, merfolk)',
                '  --preset <id>                      Apply a Forge wardrobe preset (e.g. ranger, knight)',
                '  --shading <standard|toon|ps2>      Set per-model shading style',
                '  --set <dot.path=value>             Override any recipe field (repeatable)',
                '  --out <folder>                     Output folder (writes <Name>.glb, character.json, model.json)',
                '  --project <dir> --name <Name>      Write directly to <dir>/3d/Characters/<Name>/',
                '  --atlas <size>                     Texture atlas size (default 1024)',
                '  --dry-run                          Build & report stats without writing files'
            ].join('\n')
        };
    }

    const mods = loadCharacterModules();
    if (opts.list) {
        return { list: opts.list, items: catalogFor(opts.list, mods), json: opts.json };
    }

    let recipe = opts.from ? loadRecipeFrom(opts.from) : {};
    if (Number.isFinite(opts.seed)) {
        recipe = mods.Model.random(opts.seed, opts.species ? { species: opts.species } : {});
    }
    if (opts.species) {
        recipe = mods.Model.withSpecies(recipe, opts.species);
    }
    if (opts.preset) {
        const preset = (mods.Wardrobe.PRESETS || []).find(p => p.id === opts.preset);
        if (!preset) throw new Error(`Unknown wardrobe preset: "${opts.preset}". Run --list presets to inspect available IDs.`);
        const normTmp = mods.Model.normalize(recipe);
        const female = mods.Body.sexOf(normTmp) === 'female';
        recipe = Object.assign({}, normTmp, { outfit: JSON.parse(JSON.stringify(mods.Wardrobe.dressFor(preset.items, female))) });
    }
    if (opts.shading) {
        if (!mods.Model.SHADING_STYLES.includes(opts.shading)) {
            throw new Error(`Invalid shading "${opts.shading}". Expected: ${mods.Model.SHADING_STYLES.join(', ')}`);
        }
        recipe = Object.assign({}, recipe, { shading: opts.shading });
    }
    for (const [dotPath, value] of opts.set) {
        setByPath(recipe, dotPath, value);
    }

    const normalized = mods.Model.normalize(recipe);
    const pack = normalized.plan === 'human' ? await mods.Body.loadPack() : null;
    const result = mods.Model.build(pack, normalized, {}, { quality: 'save', atlasSize: opts.atlasSize });
    const glb = Buffer.from(mods.Glb.toGlb(result));
    const triInfo = mods.Glb.triangles ? mods.Glb.triangles(result.parts) : { total: result.parts.reduce((s, p) => s + (p.index ? p.index.length / 3 : 0), 0) };

    const outDir = opts.out
        ? path.resolve(opts.out)
        : (opts.project && opts.name ? path.resolve(opts.project, '3d', 'Characters', opts.name) : null);
    const charName = opts.name || (outDir ? path.basename(outDir) : 'Character');

    const summary = {
        name: charName,
        plan: result.plan || normalized.plan,
        species: normalized.species || normalized.kind || normalized.plan,
        shading: normalized.shading || 'standard',
        parts: result.parts.length,
        bones: (result.bones || []).length,
        triangles: triInfo.total,
        glbBytes: glb.length,
        written: false,
        outDir: outDir || null
    };

    if (!opts.dryRun && outDir) {
        fs.mkdirSync(outDir, { recursive: true });
        fs.writeFileSync(path.join(outDir, `${charName}.glb`), glb);
        fs.writeFileSync(path.join(outDir, 'character.json'), JSON.stringify({ builder: 'character3d', version: 2, recipe: normalized }, null, 2) + '\n');

        const sidecarPath = path.join(outDir, 'model.json');
        let kept = {};
        try { kept = JSON.parse(fs.readFileSync(sidecarPath, 'utf8')); } catch (_) { kept = {}; }
        const next = Object.assign({}, kept);
        delete next.shading;
        if (result.sidecar) Object.assign(next, result.sidecar);
        if (normalized.shading && normalized.shading !== 'standard') next.shading = normalized.shading;
        if (Object.keys(next).length) {
            fs.writeFileSync(sidecarPath, JSON.stringify(next, null, 2) + '\n');
        }
        summary.written = true;
    }

    return { summary, recipe: normalized, json: opts.json };
}

if (require.main === module) {
    runCli(process.argv.slice(2)).then(res => {
        if (res.help) { console.log(res.text); return; }
        if (res.list) {
            if (res.json) console.log(JSON.stringify(res.items, null, 2));
            else for (const item of res.items) console.log(`${item.id.padEnd(24)} ${item.label || ''}${item.group ? ' [' + item.group + ']' : ''}${item.slot ? ' (' + item.slot + ')' : ''}`);
            return;
        }
        if (res.json) console.log(JSON.stringify(res.summary, null, 2));
        else console.log(`Built ${res.summary.name} (${res.summary.species}, shading=${res.summary.shading}): ${res.summary.parts} parts, ${res.summary.bones} bones, ${res.summary.triangles} tris, ${(res.summary.glbBytes / 1024).toFixed(1)} KB${res.summary.written ? ' -> ' + res.summary.outDir : ' (dry-run)'}`);
    }).catch(err => {
        console.error('build-character error:', err.message);
        process.exitCode = 1;
    });
}

module.exports = { runCli, parseArgs, parseValue, setByPath, catalogFor };
