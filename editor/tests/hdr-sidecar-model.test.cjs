/**
 * Database › Animations' HDR settings (HdrSidecarModel.js, HdrSidecarPanel.js):
 * the panel's field-by-field check must refuse exactly what the game
 * refuses, the file it writes must read back as written, and unsaved
 * settings must preview through the same rules as a file.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const src = path.resolve(__dirname, '..', 'src');
const model = require(path.join(src, 'database', 'HdrSidecarModel.js'));
const panel = require(path.join(src, 'database', 'HdrSidecarPanel.js'));
const editorSource = fs.readFileSync(path.join(src, 'database', 'DatabaseAnimationEditor.js'), 'utf8');
const runtimeSource = fs.readFileSync(path.resolve(__dirname, '..', '..', 'runtime', 'reactor_hdr_overlay.js'), 'utf8');

const sidecar = {
    version: 1, gradeInput: 'hdr', grade: 'vec3 tmOut = hdr / (hdr + vec3(1.0));', fallback: 'Fire-ldr',
    bloom: { intensity: 0.675, radiusScale: 2.4, sizes: [0.3, 1, 2, 10, 30, 64], tints: [0.3465, 0.138, 0.1176, 0.066, 0.066, 0.061] }
};
const bloom = extra => ({ ...sidecar, bloom: { ...sidecar.bloom, ...extra } });

function extract(name) {
    const start = editorSource.indexOf(`function ${name}(`);
    const end = editorSource.indexOf('\n}\n', start) + 3;
    assert.ok(start >= 0 && end > start, `${name} can be extracted`);
    return editorSource.slice(start, end);
}

function editorFunctions() {
    const context = { require: name => ({ fs, path })[name] };
    vm.runInNewContext(['RR_isValidHdrSidecar', 'RR_resolveHdrPreviewTwin', 'RR_hdrSidecarPath'].map(extract).join('\n')
        + ';globalThis.api = { valid: RR_isValidHdrSidecar, resolve: RR_resolveHdrPreviewTwin, sidecarPath: RR_hdrSidecarPath };', context);
    return context.api;
}

function runtimeValid() {
    const c = { console: { warn() {}, info() {} }, setTimeout, clearTimeout };
    c.window = c;
    vm.runInNewContext(runtimeSource, c);
    return s => { try { c.ReactorHdrRenderer.valid(s); return true; } catch (e) { return false; } };
}

const cases = [
    sidecar,
    { ...sidecar, version: 2 },
    { ...sidecar, gradeInput: 'ldr' },
    { ...sidecar, grade: 'vec3 x = hdr;' },
    { ...sidecar, grade: 'vec3 tmOut = vec3(1.0);' },
    { ...sidecar, grade: 5 },
    { ...sidecar, fallback: '' },
    { ...sidecar, fallback: 7 },
    { ...sidecar, companion: 'Fire-body' },
    { ...sidecar, companion: '' },
    { ...sidecar, companion: '  ' },
    { ...sidecar, companion: 'Fire-body.efkefc' },
    { ...sidecar, companion: 'Fire-ldr' },
    { ...sidecar, companion: 3 },
    { ...sidecar, companion: 'Fire-body', companionOccludes: false },
    { ...sidecar, companion: 'Fire-body', companionOccludes: 'no' },
    { ...sidecar, gradeB: 'vec3 tmOut = hdr;', gradeKeys: [[0, 0], [30, 1]] },
    { ...sidecar, gradeB: 'vec3 tmOut = hdr;', gradeKeys: [[0, 2]] },
    { ...sidecar, gradeB: 'vec3 tmOut = hdr;' },
    { ...sidecar, gradeB: 'vec3 x = hdr;', gradeKeys: [[0, 0]] },
    { ...sidecar, gradeKeys: [[0, 0]] },
    bloom({ sizes: [0.3, 1, 2, 10, 30, 0] }),
    bloom({ sizes: [0.3, 1, 2, 10, 30] }),
    bloom({ sizes: [0.3, 1, 2, 10, 30, NaN] }),
    bloom({ tints: [0, 0, 0, 0, 0, -1] }),
    bloom({ tints: [0, 0, 0, 0, 0, 0] }),
    bloom({ intensity: -1 }),
    bloom({ intensity: 0 }),
    bloom({ intensity: NaN }),
    bloom({ radiusScale: 0 }),
    bloom({ threshold: 0.15 }),
    bloom({ threshold: -0.8 }),
    bloom({ threshold: '0.15' }),
    bloom({ threshold: NaN }),
    bloom({ intensityKeys: [[0, 1.374], [66.4, 2], [147.3, 0.122]] }),
    bloom({ intensityKeys: [] }),
    bloom({ intensityKeys: [[0, 1], [0, 2]] }),
    bloom({ intensityKeys: [[0, -1]] }),
    bloom({ intensityKeys: [[0, 1, 2]] }),
    bloom({ prefilter: { threshold: 1.1, knee: 0.5 } }),
    bloom({ prefilter: { threshold: 1.1, knee: 0.5, clamp: 65472 } }),
    bloom({ prefilter: { threshold: 1.1, knee: -0.5 } }),
    bloom({ prefilter: { threshold: 1.1, knee: 0.5, clamp: 0 } }),
    bloom({ prefilter: { knee: 0.5 } }),
    bloom({ prefilter: null }),
    bloom({ downsample: 'high' }),
    bloom({ downsample: 'low' }),
    bloom({ downsample: 'HIGH' }),
    bloom({ downsample: 2 }),
    { ...sidecar, bloom: undefined },
    { ...sidecar, bloom: 4 },
    {},
    null,
    []
];

test('the panel refuses exactly what the editor and the game refuse', () => {
    const { valid } = editorFunctions();
    const game = runtimeValid();
    cases.forEach((s, i) => {
        const problems = model.check(s);
        assert.equal(problems.length === 0, valid(s), `case ${i}: panel and editor agree (${JSON.stringify(problems)})`);
        assert.equal(problems.length === 0, game(s), `case ${i}: panel and game agree`);
        for (const problem of problems) assert.equal(typeof problem.message, 'string');
    });
});

test('a problem names its field, so the panel marks the right box', () => {
    const fields = s => model.check(s).map(p => p.field);
    assert.deepEqual(fields(bloom({ sizes: [0.3, 1, 0, 10, 30, 64] })), ['bloom.sizes.2']);
    assert.deepEqual(fields(bloom({ intensity: NaN })), ['bloom.intensity']);
    assert.deepEqual(fields(bloom({ prefilter: { threshold: 1, knee: 0.5, clamp: -1 } })), ['bloom.prefilter.clamp']);
    assert.deepEqual(fields({ ...sidecar, fallback: '' }), ['fallback']);
    assert.deepEqual(fields({ ...sidecar, companion: 'Fire-ldr' }), ['companion']);
});

test('a companion that names the effect itself or its twin another way is refused, as the game does', () => {
    const self = 'Fire/Fire-hdr';
    const s = { ...sidecar, fallback: 'Fire-ldr' };
    assert.deepEqual(model.check({ ...s, companion: 'Fire-body' }, self), []);
    assert.equal(model.check({ ...s, companion: 'Fire-hdr' }, self)[0].field, 'companion');
    assert.equal(model.check({ ...s, companion: 'Fire/Fire-ldr' }, self)[0].field, 'companion');
});

test('the file is written in a fixed order, number lists on one line, and reads back as written', () => {
    const s = { fallback: 'Fire-ldr', extra: { keep: true }, bloom: { radiusScale: 2.4, sizes: sidecar.bloom.sizes, intensity: 1, tints: sidecar.bloom.tints,
        downsample: 'high', intensityKeys: [[0, 1], [60, 2]], prefilter: { knee: 0.5, threshold: 1.1 } }, grade: sidecar.grade, gradeInput: 'hdr', version: 1 };
    const text = model.format(s);
    assert.deepEqual(JSON.parse(text), s);
    assert.deepEqual(Object.keys(JSON.parse(text)), ['version', 'gradeInput', 'grade', 'bloom', 'fallback', 'extra']);
    assert.deepEqual(Object.keys(JSON.parse(text).bloom), ['intensity', 'intensityKeys', 'sizes', 'tints', 'radiusScale', 'prefilter', 'downsample']);
    assert.match(text, /"sizes": \[0\.3, 1, 2, 10, 30, 64\]/);
    assert.match(text, /"intensityKeys": \[\[0, 1\], \[60, 2\]\]/);
    assert.ok(text.endsWith('}\n'));
    assert.equal(model.format(JSON.parse(text)), text, 'writing again changes nothing');
    assert.deepEqual(model.check(model.create('Fire-ldr')), [], 'a new sidecar has the defaults and plays');
});

function project(files) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-hdr-panel-'));
    for (const [rel, contents] of Object.entries(files)) {
        const file = path.join(root, 'effects', ...rel.split('/'));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents));
    }
    return { effects: path.join(root, 'effects'), done: () => fs.rmSync(root, { recursive: true, force: true }) };
}

test('edits are held per file until saved, and an invalid edit is never written', () => {
    const p = project({ 'Fire/Fire-hdr.efkefc': 'hdr', 'Fire/Fire-hdr.hdr.json': sidecar });
    const file = path.join(p.effects, 'Fire', 'Fire-hdr.hdr.json');
    try {
        const drafts = new Map();
        const draft = panel.draftFor(drafts, file, 'Fire/Fire-hdr');
        assert.equal(panel.draftFor(drafts, file, 'Fire/Fire-hdr'), draft, 'one draft per file, shared by its animations');
        assert.deepEqual(panel.pending(drafts), []);

        draft.working.bloom.intensity = -1;
        assert.equal(panel.pending(drafts).length, 1);
        assert.equal(panel.saveAll(drafts).ok, false);
        assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), sidecar, 'the file is untouched');

        draft.working.bloom.intensity = 1.5;
        assert.equal(panel.saveAll(drafts).ok, true);
        assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).bloom.intensity, 1.5);
        assert.deepEqual(panel.pending(drafts), []);

        draft.working.bloom.radiusScale = 3;
        panel.discardAll(drafts);
        assert.equal(draft.working.bloom.radiusScale, sidecar.bloom.radiusScale);
        assert.deepEqual(panel.pending(drafts), []);
    } finally { p.done(); }
});

test('a missing or unreadable file is reported, not edited', () => {
    const p = project({ 'Fire/Fire-hdr.efkefc': 'hdr', 'Ice/Ice-hdr.efkefc': 'hdr', 'Ice/Ice-hdr.hdr.json': '{ not json' });
    try {
        const drafts = new Map();
        const missing = panel.draftFor(drafts, path.join(p.effects, 'Fire', 'Fire-hdr.hdr.json'), 'Fire/Fire-hdr');
        assert.equal(missing.missing, true);
        assert.equal(missing.working, null);
        const broken = panel.draftFor(drafts, path.join(p.effects, 'Ice', 'Ice-hdr.hdr.json'), 'Ice/Ice-hdr');
        assert.ok(broken.error);
        assert.equal(broken.working, null);
        assert.deepEqual(panel.pending(drafts), []);
    } finally { p.done(); }
});

test('unsaved settings preview by the same rules as the file', () => {
    const { resolve, sidecarPath } = editorFunctions();
    const p = project({ 'Fire/Fire-hdr.efkefc': 'hdr', 'Fire/Fire-hdr.hdr.json': { ...sidecar, version: 9 } });
    const effect = path.join(p.effects, 'Fire', 'Fire-hdr.efkefc');
    try {
        assert.equal(sidecarPath(effect), path.join(p.effects, 'Fire', 'Fire-hdr.hdr.json'));
        assert.throws(() => resolve(effect), e => e.rrHdrRefused, 'the file on disk is refused');
        const fixed = resolve(effect, { ...sidecar, fallback: 'Other-ldr' });
        assert.equal(fixed.twinName, 'Other-ldr');
        assert.equal(fixed.twinPath, path.join(p.effects, 'Fire', 'Other-ldr.efkefc'));
        assert.throws(() => resolve(effect, { ...sidecar, bloom: undefined }), e => e.rrHdrRefused, 'an invalid draft is refused too');
    } finally { p.done(); }
});
