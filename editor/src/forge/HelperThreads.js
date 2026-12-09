/**
 * HelperThreads: a few worker threads that paint one picture together, each its share, into memory they all see.
 *
 * Only where a thread may wait for them (a worker such as the Character Builder's live build, or Node's own thread):
 * a page's thread may not, and builds there paint alone, as they always did. A task is a function in a module's
 * `threadTasks`, called on a helper with its job and the shared buffers; the caller gets back true when every helper
 * finished, or false (and paints alone).
 *
 * Not under `node --test` (each test file a process, many at once: helpers in each would crowd the machine) unless a
 * test turns them on with `force`.
 */
(function(root) {
    'use strict';
    const T = { MOST: 6, IDLE_MS: 60000, TIMEOUT_MS: 60000, force: false, _pool: undefined, _idle: null, _activeDone: null, why: '', runs: 0 };
    const node = typeof process !== 'undefined' && !!(process.versions && process.versions.node) && typeof require === 'function';

    /**
     * Memory the helpers share, `bytes` long or more. In NW.js a worker thread has no SharedArrayBuffer constructor
     * (Chromium keeps it from a context that is not cross-origin isolated) while a WebAssembly memory made shared still
     * is one: its buffer, in 64 KiB pages. Read with views of the length wanted.
     */
    T.shared = bytes => (typeof SharedArrayBuffer !== 'undefined' ? new SharedArrayBuffer(Math.max(8, bytes))
        : new WebAssembly.Memory({ initial: Math.max(1, Math.ceil(bytes / 65536)), maximum: Math.max(1, Math.ceil(bytes / 65536)), shared: true }).buffer);

    /** The helpers, made the first time they are wanted; null where there can be none (`why` says why). */
    T.pool = function() {
        if (T._pool !== undefined) return T._pool;
        T._pool = null;
        try {
            if (!node || typeof Atomics === 'undefined') { T.why = 'no Node or Atomics'; return null; }
            if (process.env.NODE_TEST_CONTEXT && !T.force) { T.why = 'under node --test'; return null; }
            try { Atomics.wait(new Int32Array(T.shared(8), 0, 2), 0, 1, 0); } catch (e) { T.why = 'may not wait: ' + (e && e.message); return null; }
            const { Worker } = require('worker_threads'), os = require('os');
            // A core each, the page's left free; and a helper per 4 GB of memory (one holds some 50 to 80 MB while it
            // works: an 8 GB laptop has two, a 32 GB desktop six).
            const n = Math.min(T.MOST, (os.availableParallelism ? os.availableParallelism() : os.cpus().length) - 1, Math.floor(os.totalmem() / 4e9));
            if (n < 2) { T.why = 'too few cores or too little memory'; return null; }
            const code = "const { parentPort } = require('worker_threads'); const mods = new Map();"
                + "parentPort.on('message', m => { try { let mod = mods.get(m.file); if (!mod) mods.set(m.file, mod = require(m.file)); mod.threadTasks[m.task](m.job, m.shared); }"
                + " catch (e) { Atomics.store(m.done, 1, 1); try { console.error('[HelperThreads]', m.task, e); } catch (_) {} } Atomics.add(m.done, 0, 1); Atomics.notify(m.done, 0); });";
            const created = [];
            const onDead = () => {
                if (T._pool !== created) return;
                if (T._activeDone) {
                    Atomics.store(T._activeDone, 1, 1);
                    Atomics.add(T._activeDone, 0, 1);
                    Atomics.notify(T._activeDone, 0);
                }
                T.close();
            };
            try {
                for (let i = 0; i < n; i++) {
                    // (A smaller young generation: some 100 MB less held by six helpers, at 5% of their speed.)
                    const w = new Worker(code, { eval: true, resourceLimits: { maxYoungGenerationSizeMb: 8 } });
                    created.push({ worker: w, memo: {} });
                    w.unref();
                    w.on('error', onDead);
                    w.on('exit', onDead);
                }
                T._pool = created;
            } catch (spawnErr) {
                for (const h of created) h.worker.terminate().catch(() => {});
                throw spawnErr;
            }
        } catch (e) { T._pool = null; T.why = 'pool: ' + (e && e.message); }
        return T._pool;
    };

    function armIdle() {
        clearTimeout(T._idle);
        T._idle = setTimeout(T.close, T.IDLE_MS);
        if (T._idle && T._idle.unref) T._idle.unref();
    }

    T.close = function() {
        clearTimeout(T._idle);
        T._idle = null;
        T._activeDone = null;
        const pool = T._pool;
        T._pool = undefined;
        if (pool) for (const h of pool) h.worker.terminate().catch(() => {});
    };

    /** How many helpers there are (0: none), making them if they are not made yet. */
    T.count = () => { const pool = T.pool(); return pool ? pool.length : 0; };

    /**
     * Starts `task` of the module at `file` on each helper, the k-th with `jobOf(k, memo)` (memo: an object kept with
     * that helper, for what it has been sent already; null: no share for it), the `shared` buffers passed to each.
     * { wait() }: true when every helper finished. null where there are no helpers.
     */
    T.start = function(file, task, jobOf, shared) {
        const pool = T.pool();
        if (!pool) return null;
        clearTimeout(T._idle);
        const done = new Int32Array(T.shared(8), 0, 2);
        let parts = 0;
        try {
            for (let k = 0; k < pool.length; k++) {
                const job = jobOf(k, pool[k].memo);
                if (job == null) continue;
                pool[k].worker.postMessage({ file, task, job, shared, done });
                parts++;
            }
        } catch (e) {
            if (parts > 0) T.close();
            else armIdle();
            throw e;
        }
        T._activeDone = done;
        return { wait: () => finish(done, parts) };
    };
    /** Runs it and waits: true when every helper finished, false where there are none or one failed. */
    T.run = (file, task, jobOf, shared) => { const run = T.start(file, task, jobOf, shared); return !!run && run.wait(); };
    function finish(done, parts) {
        const until = Date.now() + T.TIMEOUT_MS;
        let ok = true;
        for (let now = Atomics.load(done, 0); now < parts && !Atomics.load(done, 1); now = Atomics.load(done, 0)) {
            if (Date.now() >= until) { ok = false; break; }
            Atomics.wait(done, 0, now, Math.max(1, until - Date.now()));
        }
        if (T._activeDone === done) T._activeDone = null;
        if (!ok || Atomics.load(done, 1)) { T.why = ok ? 'a helper failed' : 'timed out'; T.close(); return false; }
        T.runs++;
        armIdle();
        return true;
    }

    root.RRHelperThreads = T;
    if (typeof module !== 'undefined' && module.exports) module.exports = T;
})(typeof globalThis !== 'undefined' ? globalThis : this);
