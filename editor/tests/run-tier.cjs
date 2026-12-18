#!/usr/bin/env node
/**
 * Runs one tier of the Node suite: `npm run test:fast` while working, `npm run test:heavy` for the exhaustive
 * sweeps. `npm test` stays the whole suite and is what CI and cut-release.cjs run, so nothing here drops coverage.
 *
 * The heavy tier is the list in test-tiers.json: files whose tests build every preset, sweep every body or
 * simulate cloth through every clip. A new test file is fast until it is listed. Refresh the list with
 * `node tests/run-tier.cjs all --measure=<file.json> --heavy-seconds=20`, which writes each file's seconds to
 * <file.json>, and copy the files at or over the line into test-tiers.json.
 *
 * `npm run test:changed` runs what you changed reaches: a test file is skipped when it passed before on exactly this code,
 * fingerprinted through everything it loads (helpers/test-graph.cjs). `npm run test:whole` also runs the tests whose
 * inputs a fingerprint can't see. `npm run test:diff` runs every test reachable from files changed against git base
 * (no prior local pass cache needed). Every pass is kept as it happens, so an interrupted run picks up where it stopped.
 *
 * Usage: node tests/run-tier.cjs fast|heavy|all|changed|whole|diff [--base=<ref>] [--skip-heavy] [--list] [--concurrency=2] [--measure=<file.json>] [--peaks=<file.jsonl>] [-- node test flags]
 */
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto'), { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const Graph = require('./helpers/test-graph.cjs'), Inputs = require('./helpers/test-inputs.cjs');

const here = __dirname, editor = path.dirname(here), repo = path.dirname(editor);

function allTestFiles() {
    return fs.readdirSync(here).filter(name => name.endsWith('.test.cjs')).sort();
}

function heavyList() {
    return JSON.parse(fs.readFileSync(path.join(here, 'test-tiers.json'), 'utf8')).heavy;
}

/** The files of a tier, as paths from editor/. Listing a file that is gone is an error, not a quiet skip. */
function tier(name, files = allTestFiles(), heavy = heavyList()) {
    const known = new Set(files), listed = new Set(heavy);
    for (const file of heavy) if (!known.has(file)) throw new Error('test-tiers.json lists a missing test: ' + file);
    const chosen = name === 'all' ? files : files.filter(file => listed.has(file) === (name === 'heavy'));
    return chosen.map(file => 'tests/' + file);
}

const graphOf = () => { const nodes = Graph.buildGraph(); return { nodes, salt: process.version + fs.readFileSync(path.join(here, 'helpers', 'small-pictures.cjs'), 'utf8') }; };

/** Every test reaching `changed` (paths from the repository root), read from what the files name. */
function reaching(changed, built = graphOf()) {
    const normalized = changed.map(file => String(file).replace(/\\/g, '/'));
    const { nodes, salt } = built;
    const names = new Set(normalized.filter(file => /\.(c|m)?js$/.test(file) && !file.endsWith('.test.cjs')).map(Graph.baseOf));
    const direct = new Set(normalized.filter(file => file.endsWith('.test.cjs')).map(file => path.basename(file)));
    const touchesDocs = normalized.some(file => /^(docs|changelog)\//.test(file) || file === 'CHANGELOG.md');
    if (touchesDocs) {
        direct.add('docs.test.cjs');
        direct.add('docs-budget.test.cjs');
    }
    return allTestFiles().filter(file => {
        if (direct.has(file)) return true;
        if (!names.size) return false;
        const fact = Graph.describe(nodes, file, salt);
        if (fact.reached.some(name => names.has(name))) return true;
        if (fact.words) {
            for (const used of fact.words) if (names.has(used)) return true;
        }
        return false;
    });
}

/** Pick the first git ref that resolves in `cwd`, or null if none does. */
function resolveBaseRef(explicitRef = null, cwd = repo) {
    const candidates = explicitRef ? [explicitRef] : ['upstream/main', 'origin/main', 'main', 'HEAD'];
    for (const ref of candidates) {
        const res = spawnSync('git', ['rev-parse', '--verify', '--quiet', ref], { cwd, encoding: 'utf8' });
        if (res.status === 0) return ref;
    }
    return null;
}

/** Repository-relative paths changed since `baseRef` (committed, staged, unstaged, and untracked). */
function gitChangedFiles(baseRef = null, cwd = repo) {
    const ref = resolveBaseRef(baseRef, cwd);
    if (!ref) {
        throw new Error(baseRef ? `Unknown git base ref: ${baseRef}` : 'Could not resolve a git base ref (tried upstream/main, origin/main, main, HEAD).');
    }
    const readPaths = args => {
        const res = spawnSync('git', args, { cwd, encoding: 'buffer' });
        if (res.status !== 0 || !res.stdout) return [];
        return res.stdout.toString('utf8').split('\0').filter(Boolean);
    };
    const found = new Set([
        ...readPaths(['diff', '-z', '--name-only', `${ref}...HEAD`]),
        ...readPaths(['diff', '-z', '--name-only']),
        ...readPaths(['diff', '-z', '--cached', '--name-only']),
        ...readPaths(['ls-files', '-z', '--others', '--exclude-standard'])
    ]);
    return { ref, files: [...found].sort() };
}

/** Where passes are kept: outside the repository and /tmp, per checkout. */
function storeDir() {
    const dir = path.join(os.homedir(), '.cache', 'rpg-reactor-tests', crypto.createHash('sha1').update(editor).digest('hex').slice(0, 12));
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}

/** Merges the last run's seconds into times.json; files not in that run keep their earlier record. */
function keepTimes(dir, lastFile) {
    let last = null, times = {};
    try { last = JSON.parse(fs.readFileSync(lastFile, 'utf8')); } catch (error) { return; }
    try { times = JSON.parse(fs.readFileSync(path.join(dir, 'times.json'), 'utf8')); } catch (error) { /* first run */ }
    fs.writeFileSync(path.join(dir, 'times.json'), JSON.stringify(Object.assign(times, last), null, 1));
}

/** The most one test may take, in milliseconds, before it fails as hung. */
const TEST_TIMEOUT = 240000;

/** What each test file read at its last pass, as { file: { reads, probes, partial, hash } }. */
function loadInputs(dir = storeDir()) {
    try { return JSON.parse(fs.readFileSync(path.join(dir, 'inputs.json'), 'utf8')); } catch (error) { return {}; }
}

/**
 * Whether a test that passed is proven unchanged by what it read then: every file it read or loaded holds the same
 * bytes, every folder it listed the same names, and every path it asked after is there or not as before. A record
 * marked `partial` (the test started another process or thread, which reads unseen) proves nothing by itself.
 */
function unchangedSince(record, cache) {
    return !!record && !record.partial && Array.isArray(record.reads) && Inputs.hashOf(record, cache) === record.hash;
}

/** Passes as { file: fingerprint }, taking in whatever the last run recorded before it ended, however it ended. */
function loadPasses(dir = storeDir()) {
    const store = path.join(dir, 'passed.json'), journal = path.join(dir, 'run.jsonl'), plan = path.join(dir, 'run.json');
    const passes = fs.existsSync(store) ? JSON.parse(fs.readFileSync(store, 'utf8')) : {};
    const inputsStore = path.join(dir, 'inputs.json'), recorded = loadInputs(dir);
    if (fs.existsSync(journal) && fs.existsSync(plan)) {
        const fingerprints = JSON.parse(fs.readFileSync(plan, 'utf8'));
        for (const line of fs.readFileSync(journal, 'utf8').split('\n').filter(Boolean)) {
            let row; try { row = JSON.parse(line); } catch (_) { continue; }
            if (row.code === 0 && fingerprints[row.file]) passes[row.file] = fingerprints[row.file]; else delete passes[row.file];
            // What the file read while it passed (helpers/test-inputs.cjs), or nothing for a failure.
            if (row.code === 0 && row.inputs) recorded[row.file] = row.inputs; else delete recorded[row.file];
            // A test that started worker threads: what their scripts reach now, as they passed (test-graph.cjs, workerPrint).
            if (row.code === 0 && row.inputs && row.inputs.workers && row.inputs.workers.length) {
                const print = Graph.workerPrint((loadPasses.nodes = loadPasses.nodes || Graph.buildGraph()), row.inputs.workers);
                if (print) row.inputs.workerPrint = print; else row.inputs.partial = true;
            }
        }
        fs.writeFileSync(store, JSON.stringify(passes));
        fs.writeFileSync(inputsStore, JSON.stringify(recorded));
        fs.renameSync(journal, path.join(dir, 'last-run.jsonl')); fs.rmSync(plan);
    }
    return passes;
}

/**
 * The tests a run still owes: everything whose code changed since it last passed. `whole` adds the tests with inputs
 * the fingerprint can't see (they read folders or project data), which `changed` leaves to a whole run.
 */
function owed(whole, files = allTestFiles(), passes = loadPasses(), { nodes, salt } = graphOf(), recorded = loadInputs()) {
    const facts = files.map(file => Graph.describe(nodes, file, salt)), cache = new Map();
    // A test with a record of what it read is judged by that record alone: exact where the graph of names is a guess
    // (it tied nearly every test to nearly every file), and it sees folders and project data, which the graph cannot.
    // One without a whole record (never run under the probe, or it started another process) is judged by the graph.
    const run = facts.filter(fact => {
        const record = passes[fact.file] ? recorded[fact.file] : null;
        // (Its worker threads, by what their scripts reach: changed there, it is owed whatever it read itself.)
        if (record && !record.partial && record.workers && record.workers.length && Graph.workerPrint(nodes, record.workers) !== record.workerPrint) return true;
        if (record && !record.partial) return !unchangedSince(record, cache);
        return passes[fact.file] !== fact.fingerprint || (whole && fact.open);
    });
    return { facts, run };
}

/**
 * The most files `changed` runs. More owed than this is earlier work's debt, not the change in hand (owner, again
 * 2026-12-16: "they fail at 99% and then you do it all over again ... we're just testing and testing"): that day
 * the pass record was empty and `changed` ran all 1,138 files for a three-pull-request merge.
 */
const CHANGED_CAP = 80;

/** Paths from the repository root changed since the last commit: staged, unstaged and new files; null without git. */
function uncommitted() {
    const git = args => spawnSync('git', args, { cwd: path.dirname(editor), encoding: 'utf8' });
    const runs = [git(['diff', 'HEAD', '--name-only']), git(['ls-files', '--others', '--exclude-standard'])];
    if (runs.some(run => run.status !== 0)) return null;
    return runs.flatMap(run => run.stdout.split('\n')).filter(Boolean);
}

/**
 * Of the owed tests, the ones the uncommitted change reaches: a changed test file itself, or one whose record of
 * what it read at its last pass names a changed file. A test with no such record (it never passed under the probe,
 * or failed last time) is earlier work's, unless the test file itself changed.
 */
function forChange(run, changed, recorded = loadInputs()) {
    const set = new Set(changed);
    return run.filter(fact => {
        if (set.has('editor/tests/' + fact.file)) return true;
        const record = recorded[fact.file];
        return !!(record && Array.isArray(record.reads) && record.reads.some(read => set.has(read)));
    });
}

/**
 * Whether a `changed` run is too broad to start: more than CHANGED_CAP files even after narrowing to the change. A
 * change to a file nearly every test reads (the translations, the stylesheet, the runtime) reaches hundreds of them:
 * on 2026-12-16 the day's commit chose most of 1,145 files (owner: "it's really annoying to have to wait 30 minutes
 * between each and every task ... we've been through this like 100 times"). Notes never held, so the runner refuses:
 * the change's own tests, run by name during the work, are what a commit needs. A release (RR_RELEASE=1) or
 * --all-owed still runs everything.
 */
function tooBroad(name, count, own = [], env = process.env) {
    return name === 'changed' && count > CHANGED_CAP && env.RR_RELEASE !== '1' && !own.includes('--all-owed');
}

function main(argv) {
    const split = argv.indexOf('--'), own = split < 0 ? argv : argv.slice(0, split), passed = split < 0 ? [] : argv.slice(split + 1);
    const name = own.find(arg => !arg.startsWith('--'));
    if (!['fast', 'heavy', 'all', 'changed', 'whole', 'diff'].includes(name)) {
        console.error('Usage: node tests/run-tier.cjs fast|heavy|all|changed|whole|diff [--base=<ref>] [--skip-heavy] [--list] [--only=<pattern>] [--limit=<n>] [--concurrency=2] [--measure=<file.json>] [-- node test flags]');
        return 2;
    }
    const option = key => own.find(arg => arg.startsWith('--' + key + '='))?.slice(key.length + 3);
    const dir = storeDir(), plan = name === 'changed' || name === 'whole' ? owed(name === 'whole') : null;
    // Over the cap, `changed` runs only what the uncommitted change reaches and lists the rest; a release
    // (RR_RELEASE=1) or --all-owed runs everything owed.
    if (name === 'changed' && plan && plan.run.length > CHANGED_CAP && process.env.RR_RELEASE !== '1' && !own.includes('--all-owed')) {
        const changed = uncommitted();
        if (changed) {
            const mine = forChange(plan.run, changed), kept = new Set(mine.map(fact => fact.file));
            const earlier = plan.run.filter(fact => !kept.has(fact.file)).map(fact => 'tests/' + fact.file);
            const listed = path.join(dir, 'owed-earlier.txt');
            fs.writeFileSync(listed, earlier.join('\n') + '\n');
            console.log(`${plan.run.length} test files owed, over ${CHANGED_CAP}: most are earlier work's, not this change's. ` +
                `Running the ${mine.length} that read a file changed since the last commit. The other ${earlier.length} are listed in ${listed} ` +
                '(run a few by name, or all at a release with RR_RELEASE=1).');
            plan.run = mine;
        }
    }
    // --only=<pattern> narrows a run; --limit=<n> takes a slice, so a long list can be worked off in small bites.
    const only = option('only') && new RegExp(option('only')), limit = +option('limit') || Infinity;
    let rawFiles;
    if (name === 'diff') {
        let diffInfo;
        try {
            diffInfo = gitChangedFiles(option('base') || null);
        } catch (error) {
            console.error(error.message);
            return 2;
        }
        let picked = reaching(diffInfo.files);
        let skippedHeavy = 0;
        if (own.includes('--skip-heavy')) {
            const heavy = new Set(heavyList());
            const before = picked.length;
            picked = picked.filter(file => !heavy.has(file));
            skippedHeavy = before - picked.length;
        }
        console.log(`${diffInfo.files.length} changed file(s) against ${diffInfo.ref} -> ${picked.length} reachable test file(s)${skippedHeavy ? ` (${skippedHeavy} heavy skipped)` : ''}.`);
        rawFiles = picked.map(file => 'tests/' + file);
    } else {
        rawFiles = plan ? plan.run.map(fact => 'tests/' + fact.file) : tier(name);
    }
    let files = rawFiles.filter(file => !only || only.test(file)).slice(0, limit);
    // The longest first, by what each took last time: a three-minute file started last is three minutes on the end
    // of the run with every other worker idle. A file never timed counts as long.
    let took = {};
    try { took = JSON.parse(fs.readFileSync(path.join(dir, 'times.json'), 'utf8')); } catch (error) { /* a first run */ }
    const cost = file => { const v = took[path.basename(file)]; return typeof v === 'number' ? v : 1e6; };
    files = files.map((file, index) => [file, index]).sort((a, b) => cost(b[0]) - cost(a[0]) || a[1] - b[1]).map(([file]) => file);
    if (tooBroad(name, files.length, own)) {
        const tests = (uncommitted() || []).filter(file => /^editor\/tests\/.+\.test\.cjs$/.test(file)).map(file => file.slice('editor/'.length));
        console.log(`Not running: ${files.length} test files read something changed since the last commit, more than ${CHANGED_CAP}. ` +
            'A file most tests read (translations, styles, runtime) changed, so this would test far more than the change. ' +
            `Commit on the change's own test files, run by name during the work${tests.length ? ` (changed here: ${tests.join(' ')})` : ''}. A release runs everything with RR_RELEASE=1.`);
        return 0;
    }
    if (plan) console.log(`${files.length} of ${plan.facts.length} test files owed; the rest already passed on exactly this code.`);
    if (!files.length) return 0;
    if (own.includes('--list')) { console.log(files.join('\n')); return 0; }
    // Half the machine's threads, sixteen at most, and no more than the free memory holds at a gigabyte and a half
    // each (a test process peaks under one): the other half stays the owner's, and the run is at the lowest priority.
    // A run inside a memory limit (a systemd scope, as the desktop's check wrapper makes) is sized to that limit, not
    // to the machine: fourteen workers under a 6 GB limit spent a run stalled on memory (2026-11-10, 10 minutes and
    // not done, every process waiting), where the same run fits when the limit or the worker count is right.
    let room = os.freemem();
    try {
        const group = fs.readFileSync('/proc/self/cgroup', 'utf8').trim().split('\n').pop().split(':').pop();
        for (const name of ['memory.high', 'memory.max']) { const v = +fs.readFileSync('/sys/fs/cgroup' + group + '/' + name, 'utf8'); if (v > 0) room = Math.min(room, v); }
    } catch (error) { /* no limit to read */ }
    const workers = Math.max(2, Math.min(16, os.availableParallelism() >> 1, Math.floor(room / 1e9)));
    // A test that hangs fails on its own after TEST_TIMEOUT instead of holding the whole run: on 2026-11-28 every owed
    // file had finished in three minutes and the run still waited 47 more on one test whose save promise never settled.
    // (The slowest single test is about 76 s.)
    const flags = ['--require=' + path.join(here, 'helpers', 'small-pictures.cjs'), '--test', '--test-concurrency=' + (option('concurrency') || workers), '--test-timeout=' + TEST_TIMEOUT];
    // Every run records each file's seconds (times-last.json, merged into times.json after): what each file costs on
    // this machine, kept current without a separate measuring run; --measure also writes them where asked.
    const measure = option('measure'), lastTimes = path.join(dir, 'times-last.json');
    // The reporter is loaded as an ES module, so it is named by a file URL: a bare Windows path (`D:\…`) reads as a URL
    // whose scheme is the drive letter, and Node refuses it (ERR_UNSUPPORTED_ESM_URL_SCHEME).
    const timesTo = measure ? path.resolve(measure) : lastTimes;
    flags.push('--test-reporter=' + pathToFileURL(path.join(here, 'helpers', 'file-times-reporter.mjs')).href, '--test-reporter-destination=' + timesTo, '--test-reporter=spec', '--test-reporter-destination=stdout');
    // Each test process reports as it ends, so what passed is kept even if this run never finishes.
    const facts = plan ? plan.facts : (({ nodes, salt }) => allTestFiles().map(file => Graph.describe(nodes, file, salt)))(graphOf());
    fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify(Object.fromEntries(facts.map(fact => [fact.file, fact.fingerprint]))));
    // How many files run at once, for the tests that hold code to a time budget (`helpers/timing.cjs`).
    const env = { ...process.env, RR_TEST_PEAKS: path.join(dir, 'run.jsonl'), RR_TEST_WORKERS: String(option('concurrency') || workers) };
    flags.unshift('--require=' + path.join(here, 'helpers', 'peak-probe.cjs'));
    // One process for the whole list where its command line fits; batches run one after another where it does not
    // (Windows allows 32,767 characters, which about 700 test files fill). Each batch's passes go to the same journal,
    // read once at the end; its times are merged as it ends, since the next batch writes over the file.
    let status = 0;
    const times = {};
    for (const batch of commandBatches([process.execPath, ...flags, ...passed], files)) {
        const run = spawnSync(process.execPath, [...flags, ...passed, ...batch], { cwd: editor, stdio: 'inherit', env });
        if (run.error) throw run.error;
        try { Object.assign(times, JSON.parse(fs.readFileSync(timesTo, 'utf8'))); } catch (error) { /* the batch wrote none */ }
        keepTimes(dir, timesTo);
        if (!status) status = run.status === null ? 1 : run.status;
    }
    if (measure) fs.writeFileSync(timesTo, JSON.stringify(times, null, 1));
    loadPasses(dir);
    return status;
}

/** The longest command line a process may be started with: Windows' CreateProcess limit, with room for quoting. */
const COMMAND_LINE_LIMIT = process.platform === 'win32' ? 30000 : Infinity;

/** `files` cut into runs of one command each, in order, every one fitting COMMAND_LINE_LIMIT with `fixed` before it. */
function commandBatches(fixed, files, limit = COMMAND_LINE_LIMIT) {
    const length = args => args.reduce((sum, arg) => sum + arg.length + 3, 0);
    const room = limit - length(fixed), batches = [];
    let batch = [], used = 0;
    for (const file of files) {
        const cost = file.length + 3;
        if (batch.length && used + cost > room) { batches.push(batch); batch = []; used = 0; }
        batch.push(file);
        used += cost;
    }
    if (batch.length) batches.push(batch);
    return batches;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { allTestFiles, heavyList, tier, reaching, owed, unchangedSince, loadInputs, commandBatches, forChange, uncommitted, tooBroad, CHANGED_CAP, resolveBaseRef, gitChangedFiles };
