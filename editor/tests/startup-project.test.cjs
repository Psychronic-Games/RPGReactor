const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const Broker = require(path.join(editorRoot, 'src', 'EditorInstanceBroker.js'));
const win = path.win32;

test('a launch names its project with --project or a project.rpgreactor path', () => {
    const named = (args, p = win) => Broker.projectInArgs(args, p);
    assert.equal(named(['--project=D:\\My Games\\One']), 'D:\\My Games\\One');
    assert.equal(named(['--project=D:\\My Games\\One\\project.rpgreactor']), 'D:\\My Games\\One', 'its file stands for its folder');
    assert.equal(named(['D:\\My Games\\One\\Project.RPGReactor']), 'D:\\My Games\\One', 'a file association passes the bare path');
    assert.equal(named(['D:\\A\\project.rpgreactor', '--project=D:\\B']), 'D:\\B', 'the switch wins');
    assert.equal(named(['--project=D:\\My Games\\One"']), 'D:\\My Games\\One', 'the quote a closing backslash escapes is dropped');
    assert.equal(named(['--project=D:\\My Games\\One\\']), 'D:\\My Games\\One');
    assert.equal(named(['--project=/home/me/One/project.rpgreactor'], path.posix), '/home/me/One');
    for (const none of [[], undefined, ['.'], ['--project='], ['--user-data-dir=D:\\x\\project.rpgreactor'], ['D:\\x\\notmyproject.rpgreactor'], ['D:\\x\\game.exe']]) {
        assert.equal(named(none), null, JSON.stringify(none));
    }
});

test('the second launch\'s command line, as NW.js 0.120 gives it, is read', () => {
    const head = '"D:\\RPG Reactor\\nw.exe" --user-data-dir="C:\\Users\\me\\a profile" ', tail = ' --enable-logging --no-sandbox .';
    const read = line => Broker.projectInArgs(Broker.splitCommandLine(line), win);
    assert.equal(read([head + '--project="D:\\My Games\\One"' + tail]), 'D:\\My Games\\One');
    assert.equal(read(head + tail + ' "D:\\My Games\\One\\project.rpgreactor"'), 'D:\\My Games\\One');
    assert.equal(read(head + '--project=D:\\One' + tail), 'D:\\One');
    assert.equal(read(head + tail), null);
});

test('a second launch raises the window that has the project, or opens another editor on it', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-startup-project-'));
    const mine = path.join(root, 'My Game'), other = path.join(root, 'Other Game');
    try {
        for (const exe of ['nw.exe', 'RPG Reactor.exe']) {
            let open = null;
            const asked = [], spawned = [];
            new Broker({
                app: { startPath: 'D:\\editor', on(name, handler) { if (name === 'open') open = handler; } },
                process: { platform: 'win32', pid: 1, execPath: path.join(root, exe), env: { LOCALAPPDATA: root }, cwd: () => root, kill() {}, once() {} },
                fs, path, os, spawn(file, args) { spawned.push(args); return { pid: process.pid, once() {}, unref() {} }; },
                claimProject(folder) { asked.push(folder); return folder === mine; },
            }).start();
            open(`"nw.exe" --project="${mine}" .`);
            assert.deepEqual([asked, spawned.length], [[mine], 0], 'open here already: no second editor');
            open(`"nw.exe" --project="${other}" .`);
            assert.equal(spawned[0].at(-1), `--project=${other}`);
            assert.equal(spawned[0].includes('D:\\editor'), exe === 'nw.exe', 'the app folder still goes before it where NW.js needs one');
            open('"nw.exe" .');
            assert.equal(asked.length, 2, 'a plain launch asks for nothing');
            assert.ok(!spawned[1].some(arg => /^--project=/.test(arg)));
        }
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

function controller({ args = [], last = null } = {}) {
    const session = new Map(), local = new Map(last ? [['lastProjectPath', last]] : []);
    const store = map => ({ getItem: key => map.has(key) ? map.get(key) : null, setItem: (key, value) => map.set(key, String(value)), removeItem: key => map.delete(key) });
    const calls = [];
    const editorWindow = { on() {}, restore: () => calls.push('restore'), maximize: () => calls.push('maximize'), show: () => calls.push('show'), focus: () => calls.push('focus') };
    const context = vm.createContext({
        require, process, console, URLSearchParams, EditorInstanceBroker: Broker,
        nw: { App: { fullArgv: args }, Window: { get: () => editorWindow } },
        localStorage: store(local), sessionStorage: store(session),
    });
    vm.runInContext(fs.readFileSync(path.join(editorRoot, 'src', 'ProjectController.js'), 'utf8') + '\nthis.ProjectController = ProjectController;', context);
    const c = Object.create(context.ProjectController.prototype);
    c.logProjectOpen = () => {};
    c.uiManager = { updateStatus() {} };
    const opened = [];
    c.openProjectAtPath = async folder => { opened.push(['asked', folder]); };
    c.projectManager = { loadProject: async folder => { opened.push(['last', folder]); return null; } };
    return { c, opened, calls };
}

test('the editor opens the project it was launched with, once, instead of the last one', async () => {
    const last = os.tmpdir(), asked = path.join(os.tmpdir(), 'Asked For');
    const named = controller({ args: [`--project=${asked}`], last });
    await named.c.checkAutoLoadProject();
    assert.deepEqual(named.opened, [['asked', asked]]);
    await named.c.checkAutoLoadProject();
    assert.deepEqual(named.opened[1], ['last', last], 'after a reload the last project is the one that comes back');

    const plain = controller({ args: ['--user-data-dir=x'], last });
    await plain.c.checkAutoLoadProject();
    assert.deepEqual(plain.opened, [['last', last]]);
});

test('only the window holding the project comes forward, and a maximized one stays maximized', () => {
    const { c, calls } = controller();
    assert.equal(c.raiseIfOpen(os.tmpdir()), false, 'nothing open');
    c.currentProject = { path: os.tmpdir() };
    assert.equal(c.raiseIfOpen(path.join(os.tmpdir(), 'elsewhere')), false);
    assert.deepEqual(calls, []);
    assert.equal(c.raiseIfOpen(os.tmpdir() + path.sep), true);
    assert.deepEqual(calls.splice(0), ['show', 'focus']);
    c._windowMinimized = true;
    c.raiseIfOpen(os.tmpdir());
    assert.deepEqual(calls.splice(0), ['restore', 'show', 'focus']);
    c._windowMaximized = true;
    c.raiseIfOpen(os.tmpdir());
    assert.deepEqual(calls, ['maximize', 'show', 'focus'], 'minimized from full size: back to full size');
});

test('every launcher hands its arguments on, and a restart keeps the app folder', () => {
    const read = (...file) => fs.readFileSync(path.join(editorRoot, ...file), 'utf8');
    assert.match(read('RPGReactor.bat'), /^start "" "%NW_BINARY%" \. %RR_ANGLE_ARGS% %\*$/m);
    assert.match(read('RPGReactor.sh'), /^"\$NW_BINARY" .* \. .*"\$@"$/m);
    assert.match(read('RPGReactor.command'), /^"\$NW_BINARY" \. "\$@"$/m);
    assert.match(read('..', 'RPGReactor.bat'), /RPGReactor\.bat %\*/);
    assert.match(read('..', 'RPGReactor.sh'), /"\$@"/);
    assert.match(read('..', 'RPGReactor.command'), /"\$@"/);
    assert.ok(read('build-scripts', 'dist-editor-worker.js').includes('. %RR_ANGLE_ARGS% %*\\r\\n'));
    assert.match(read('src', 'main.js'), /!a\.startsWith\('--'\) && !EditorInstanceBroker\.isProjectFile\(a\)/, 'a project file on the command line is not the app to start');
});
