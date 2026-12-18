'use strict';
// The fast and heavy tiers split the suite without losing a test, and `npm test` stays the whole suite.
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path');
const { allTestFiles, heavyList, tier, reaching, owed } = require('./run-tier.cjs');
const pkg = require(path.join(__dirname, '..', 'package.json'));

test('every test file is in exactly one tier, and the heavy list holds real files once each', () => {
    const files = allTestFiles(), fast = tier('fast'), heavy = tier('heavy');
    assert.equal(fast.length + heavy.length, files.length);
    assert.deepEqual([...fast, ...heavy].sort(), files.map(file => 'tests/' + file).sort());
    assert.equal(new Set(heavyList()).size, heavyList().length, 'listed once');
    assert.deepEqual(tier('all'), files.map(file => 'tests/' + file));
});

test('a listed file that no longer exists stops the run instead of going untested', () => {
    assert.throws(() => tier('fast', ['a.test.cjs'], ['gone.test.cjs']), /missing test: gone\.test\.cjs/);
});

test('this file stays in the fast tier, and npm test stays the whole suite for CI and releases', () => {
    assert.ok(tier('fast').includes('tests/test-tiers.test.cjs'));
    assert.equal(pkg.scripts.test, 'node --require=./tests/helpers/small-pictures.cjs --test --test-concurrency=8');
    assert.match(pkg.scripts['test:fast'], /run-tier\.cjs fast/);
    assert.match(pkg.scripts['test:heavy'], /run-tier\.cjs heavy/);
});

test('a change reaches the tests of what loads it, and a test edited is its own run', () => {
    // FlightCraft.js is named by VehicleProp.js, not by the catalog test: the catalog test still has to run.
    const picked = reaching(['editor/src/forge/Props/FlightCraft.js']);
    assert.ok(picked.includes('prop-catalog.test.cjs'));
    assert.ok(!picked.includes('docs-budget.test.cjs'), 'and an unrelated test stays out');
    assert.ok(reaching(['editor/tests/docs-budget.test.cjs']).includes('docs-budget.test.cjs'));
});

test('a file that passed on this code is owed nothing, a changed one is, and an open input only a whole run reruns', () => {
    const file = 'docs-budget.test.cjs', Graph = require('./helpers/test-graph.cjs'), built = { nodes: Graph.buildGraph(), salt: 's' };
    const fact = Graph.describe(built.nodes, file, 's');
    assert.equal(owed(false, [file], { [file]: fact.fingerprint }, built, {}).run.length, 0);
    assert.equal(owed(false, [file], { [file]: 'older' }, built, {}).run.length, 1);
    assert.equal(owed(false, [file], {}, built, {}).run.length, 1, 'never passed');
    assert.equal(fact.open, true, 'it reads the docs folder');
    assert.equal(owed(true, [file], { [file]: fact.fingerprint }, built, {}).run.length, 1);
});

test('a test with a record of what it read is owed only when one of those has changed, whatever the graph of names says', () => {
    const Inputs = require('./helpers/test-inputs.cjs'), { unchangedSince } = require('./run-tier.cjs');
    const file = 'docs-budget.test.cjs', Graph = require('./helpers/test-graph.cjs'), built = { nodes: Graph.buildGraph(), salt: 's' };
    // What a passing run would have noted: two files read, a folder listed, a path asked after that is not there.
    const record = { reads: ['editor/package.json', 'editor/tests/test-tiers.json', 'editor/tests/helpers'], probes: ['editor/no-such-file.txt'], partial: false };
    record.hash = Inputs.hashOf(record, new Map());
    assert.equal(unchangedSince(record, new Map()), true);
    // The graph's fingerprint is stale and the file reads the docs folder: the record still answers, in both kinds of run.
    assert.equal(owed(false, [file], { [file]: 'older' }, built, { [file]: record }).run.length, 0);
    assert.equal(owed(true, [file], { [file]: 'older' }, built, { [file]: record }).run.length, 0);
    // A file read holds other bytes, a folder other names, a missing path is there now: each owes the test again.
    for (const [key, state] of [['editor/package.json', 'Fchanged'], ['editor/tests/helpers', 'Dchanged'], ['editor/no-such-file.txt', 'Fnew']]) {
        assert.equal(unchangedSince(record, new Map([[key, state]])), false, key);
    }
    // A test that never passed, or whose record cannot be whole (it started another process), is not excused by it.
    assert.equal(owed(false, [file], {}, built, { [file]: record }).run.length, 1);
    assert.equal(owed(false, [file], { [file]: 'older' }, built, { [file]: { ...record, partial: true } }).run.length, 1);
    // Outside the repository, installed packages and git's own files are nobody's input here.
    assert.equal(Inputs.keyOf('/etc/hostname'), null);
    assert.equal(Inputs.keyOf(path.join(Inputs.repo, 'editor', 'node_modules', 'x', 'index.js')), null);
    assert.equal(Inputs.keyOf(path.join(Inputs.repo, 'runtime', 'reactor_main.js')), 'runtime/reactor_main.js');
});

test('editing a source file changes the fingerprint of the tests that load it, and only those', () => {
    const Graph = require('./helpers/test-graph.cjs'), nodes = Graph.buildGraph();
    const reached = Graph.describe(nodes, 'prop-catalog.test.cjs', 's'), apart = Graph.describe(nodes, 'docs-budget.test.cjs', 's');
    assert.ok(reached.reached.includes('FlightCraft'), 'through VehicleProp, which the test never names');
    nodes.get('FlightCraft').hash = 'edited';
    assert.notEqual(Graph.describe(nodes, 'prop-catalog.test.cjs', 's').fingerprint, reached.fingerprint);
    assert.equal(Graph.describe(nodes, 'docs-budget.test.cjs', 's').fingerprint, apart.fingerprint);
});

test('a working run still shows every value of every list; a full run walks the whole product', () => {
    const script = "const {cover,sample}=require('./tests/helpers/coverage.cjs');console.log(JSON.stringify([cover([1,2,3,4],['a','b'],[true,false]).length,cover([1,2,3,4],['a','b']).map(r=>r.join('')),sample([1,2,3,4,5,6],3,1)]))";
    const run = env => JSON.parse(require('node:child_process').execFileSync(process.execPath, ['-e', script], { cwd: path.join(__dirname, '..'), env: { ...process.env, RR_TEST_EXHAUSTIVE: '', ...env }, encoding: 'utf8' }));
    assert.deepEqual(run({}), [4, ['1a', '2b', '3a', '4b'], [2, 5]]);
    assert.deepEqual(run({ CI: 'true' }), run({}), 'CI runs what a working machine runs');
    const full = run({ RR_TEST_EXHAUSTIVE: '1' });
    assert.equal(full[0], 16, 'every combination on request');
    assert.equal(full[1].length, 8);
    assert.deepEqual(full[2], [1, 2, 3, 4, 5, 6]);
});

test('a test that started a worker is judged by its own reads and by what the worker\'s script reaches, not by every name it holds', () => {
    const Inputs = require('./helpers/test-inputs.cjs'), Graph = require('./helpers/test-graph.cjs');
    const file = 'docs-budget.test.cjs', nodes = Graph.buildGraph(), built = { nodes, salt: 's' };
    const worker = 'editor/src/forge/Character3D/CharacterPreviewWorker.cjs';
    const record = { reads: ['editor/package.json'], probes: [], partial: false, workers: [worker] };
    record.hash = Inputs.hashOf(record, new Map());
    record.workerPrint = Graph.workerPrint(nodes, record.workers);
    assert.equal(typeof record.workerPrint, 'string');
    assert.equal(Graph.workerPrint(nodes, record.workers), record.workerPrint, 'the same code: the same print');
    assert.equal(owed(false, [file], { [file]: 'older' }, built, { [file]: record }).run.length, 0, 'its reads and its worker unchanged: nothing owed');
    // The worker's code changes (a node it reaches holds other bytes): owed, whatever the test itself read.
    const reached = Graph.reach(nodes, ['CharacterPreviewWorker']), some = [...reached].find(name => name !== 'CharacterPreviewWorker');
    const changed = new Map(nodes); changed.set(some, Object.assign({}, nodes.get(some), { hash: 'other' }));
    assert.notEqual(Graph.workerPrint(changed, record.workers), record.workerPrint);
    assert.equal(owed(false, [file], { [file]: 'older' }, { nodes: changed, salt: 's' }, { [file]: record }).run.length, 1);
    // A script that reads what names can't reach (a folder listed) has no print: such a test always runs.
    assert.equal(Graph.workerPrint(nodes, ['editor/tests/test-tiers.test.cjs']), null);
});

test('a file list too long for one command line is cut into runs that each fit, in order and losing none', () => {
    const { commandBatches } = require('./run-tier.cjs');
    const files = Array.from({ length: 1046 }, (_, i) => `tests/some-fairly-long-test-name-${i}.test.cjs`);
    const fixed = ['C:\Program Files\nodejs\node.exe', '--test', '--test-concurrency=16'];
    const batches = commandBatches(fixed, files, 30000);
    assert.ok(batches.length > 1, 'more than one run');
    assert.deepEqual(batches.flat(), files, 'every file once, in the order given');
    for (const batch of batches) assert.ok([...fixed, ...batch].reduce((sum, arg) => sum + arg.length + 3, 0) <= 30000);
    assert.deepEqual(commandBatches(fixed, files, Infinity), [files], 'one run where there is no limit');
    assert.deepEqual(commandBatches(fixed, []), [], 'nothing to run, no run');
});

test('the time reporter is named by a file URL, which Node loads on Windows too', () => {
    const source = require('node:fs').readFileSync(path.join(__dirname, 'run-tier.cjs'), 'utf8');
    assert.match(source, /'--test-reporter=' \+ pathToFileURL\(path\.join\(here, 'helpers', 'file-times-reporter\.mjs'\)\)\.href/);
});

test('test:changed over its cap runs only what the uncommitted change reaches', () => {
    // Owner, 2026-12-16: an empty pass record made `changed` run all 1,138 files for a small merge.
    const Tier = require('./run-tier.cjs');
    assert.ok(Tier.CHANGED_CAP > 0 && Tier.CHANGED_CAP <= 100);
    const run = ['a.test.cjs', 'b.test.cjs', 'c.test.cjs', 'd.test.cjs'].map(file => ({ file }));
    const recorded = {
        'a.test.cjs': { reads: ['editor/src/MapEditor3D.js'] },
        'b.test.cjs': { reads: ['runtime/reactor_3d.js'] },
        // c failed last time: no record, so it is earlier work's
    };
    const changed = ['editor/src/MapEditor3D.js', 'editor/tests/d.test.cjs'];
    assert.deepEqual(Tier.forChange(run, changed, recorded).map(fact => fact.file), ['a.test.cjs', 'd.test.cjs']);
});

// Owner, 2026-12-16: "it's really annoying to have to wait 30 minutes between each and every task". A change to a file
// most tests read narrowed to hundreds of files; past the cap, `changed` now refuses instead of running them.
test('changed refuses a run of more than the cap, unless a release asks for everything', () => {
    const Tier = require('./run-tier.cjs');
    assert.equal(Tier.tooBroad('changed', Tier.CHANGED_CAP + 1, [], {}), true, 'hundreds of files: not started');
    assert.equal(Tier.tooBroad('changed', Tier.CHANGED_CAP, [], {}), false, 'up to the cap: runs');
    assert.equal(Tier.tooBroad('changed', 900, [], { RR_RELEASE: '1' }), false, 'a release runs everything');
    assert.equal(Tier.tooBroad('changed', 900, ['--all-owed'], {}), false);
    assert.equal(Tier.tooBroad('all', 900, [], {}), false, 'only the changed tier is capped');
});

test('diff mode reaches doc tests, runner helpers, and resolves git refs cleanly', () => {
    const { spawnSync } = require('node:child_process');
    const Graph = require('./helpers/test-graph.cjs');
    const { resolveBaseRef, gitChangedFiles } = require('./run-tier.cjs');
    const built = { nodes: Graph.buildGraph(), salt: 's' };

    assert.ok(pkg.scripts['test:diff'].includes('run-tier.cjs diff'));
    assert.ok(reaching(['docs/REACTOR-FEATURES.md'], built).includes('docs.test.cjs'));
    assert.ok(reaching(['docs/HANDOFF.md'], built).includes('docs-budget.test.cjs'));
    assert.ok(reaching(['editor\\tests\\run-tier.cjs'], built).includes('test-tiers.test.cjs'), 'Windows backslashes and non-graph scripts resolve');
    assert.equal(resolveBaseRef('no-such-branch-xyz-99999'), null);
    assert.ok(resolveBaseRef('HEAD'));
    assert.throws(() => gitChangedFiles('no-such-branch-xyz-99999'), /Unknown git base ref/);

    // End-to-end CLI smoke of `diff --list` on current checkout.
    const res = spawnSync(process.execPath, [path.join(__dirname, 'run-tier.cjs'), 'diff', '--base=HEAD', '--list'], {
        cwd: path.join(__dirname, '..'), encoding: 'utf8'
    });
    assert.equal(res.status, 0, res.stderr);
});

test('check-syntax fast path validates CJS, shebangs, BOM, top-level return, ESM, and catches real syntax errors', () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const { checkFiles, stripBomAndShebang } = require('../../.github/scripts/check-syntax.cjs');

    assert.equal(stripBomAndShebang('\uFEFF#!/usr/bin/env node\nconst x = 1;'), '\nconst x = 1;');

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-syntax-'));
    try {
        const cjs = path.join(tmp, 'ok.cjs');
        const ret = path.join(tmp, 'top-return.cjs');
        const esm = path.join(tmp, 'mod.mjs');
        const bad = path.join(tmp, 'broken.js');
        const wrapEscape = path.join(tmp, 'wrap-escape.js');

        fs.writeFileSync(cjs, '\uFEFF#!/usr/bin/env node\nconst a = 1 + 2;\nmodule.exports = a;\n');
        fs.writeFileSync(ret, 'if (false) return;\nmodule.exports = 42;\n');
        fs.writeFileSync(esm, 'export const answer = 42;\n');
        fs.writeFileSync(bad, 'function broken( {\n');
        fs.writeFileSync(wrapEscape, '});(function(){\n');

        const ok = checkFiles([cjs, ret, esm], tmp);
        assert.equal(ok.checked, 3);
        assert.equal(ok.fallbacks, 1, 'CJS + top-level return stay in-process; only ESM falls back to node --check');
        assert.throws(() => checkFiles([bad], tmp, { stdio: 'pipe' }), 'real syntax errors still fail');
        assert.throws(() => checkFiles([wrapEscape], tmp, { stdio: 'pipe' }), 'wrapper-escape syntax errors are rejected');
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
