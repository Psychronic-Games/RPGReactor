#!/usr/bin/env node
/**
 * Moves a project's 3D models to the layout of 2026-12-05: a model is its folder (3d/Map-Objects/Reactor/), its model
 * file, pictures, model.json and thumbnail side by side. The files of each model's old source/ and textures/ folders
 * move into the model's folder; a file whose name is already taken there stays where it was and is reported.
 * Placements, actors and events name a model by its folder and file name, so none of them changes.
 *
 *   node editor/build-scripts/flatten-model-folders.cjs <project> [--dry-run]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ModelFolders = require('../src/utils/ModelFolders.js');

function plan(projectRoot) {
    return ModelFolders.modelFolders(projectRoot)
        .filter(dir => ['source', 'textures'].some(sub => fs.existsSync(path.join(dir, sub))))
        .map(dir => ({ dir, name: path.relative(path.join(projectRoot, '3d'), dir).split(path.sep).join('/') }));
}

function main() {
    const args = process.argv.slice(2);
    const dry = args.includes('--dry-run');
    const project = args.find(arg => !arg.startsWith('--'));
    if (!project || !fs.existsSync(path.join(project, '3d'))) {
        console.error('Usage: flatten-model-folders.cjs <project> [--dry-run]  (the project holds a 3d folder)');
        process.exit(2);
    }
    const root = path.resolve(project);
    const folders = plan(root);
    let moved = 0;
    const kept = [];
    for (const { dir, name } of folders) {
        if (dry) {
            const files = ['source', 'textures'].flatMap(sub => {
                try { return fs.readdirSync(path.join(dir, sub)).map(file => sub + '/' + file); } catch (error) { return []; }
            });
            console.log(`${name}: ${files.join(', ')}`);
            continue;
        }
        const result = ModelFolders.flatten(dir);
        moved += result.moved.length;
        for (const file of result.kept) kept.push(name + '/' + file);
        console.log(`${name}: ${result.moved.length} moved${result.kept.length ? ', ' + result.kept.length + ' kept (name taken)' : ''}`);
    }
    console.log(dry ? `${folders.length} model folders to move.` : `${folders.length} model folders, ${moved} files moved.`);
    if (kept.length) console.log('Kept where they were (a file of that name is already in the model folder):\n  ' + kept.join('\n  '));
}

if (require.main === module) main();
module.exports = { plan };
