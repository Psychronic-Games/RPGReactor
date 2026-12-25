/**
 * JsonEx.makeDeepCopy builds the copy straight from the object instead of
 * writing text and reading it back, and Number.toLocaleString keeps its formats.
 * Both must give exactly what the long way gives. These compare the two.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { runtimeSource, runtimeRoot } = require('./helpers/runtime-source.cjs');
const core = runtimeSource('reactor_core.js');

const between = (from, to) => {
    const start = core.indexOf(from);
    const end = core.indexOf(to, start);
    assert.ok(start >= 0 && end > start, `${from} .. ${to}`);
    return core.slice(start, end);
};

function world() {
    const context = { console };
    vm.createContext(context);
    vm.runInContext('this.window = this;\nfunction Bitmap() {}\nclass Game_A { hello() { return "a"; } }\nclass Sub extends Array {}\n' +
        'this.Game_A = Game_A;\n' + between('function JsonEx() {', '//-----'), context);
    // Every object both ways, each from an object of its own.
    context.both = make => {
        const run = direct => {
            context.JsonEx.DIRECT_COPY = direct;
            const from = vm.runInContext(make, context);
            let copy, error;
            try { copy = context.JsonEx.makeDeepCopy(from); } catch (e) { error = String(e); }
            return { from, copy, error };
        };
        return [run(true), run(false)];
    };
    return context;
}

const shape = value => {
    if (!value || typeof value !== 'object') return Object.is(value, -0) ? '-0' : `${typeof value}:${String(value)}`;
    return [Object.getPrototypeOf(value) && Object.getPrototypeOf(value).constructor.name, Array.isArray(value),
        Object.keys(value).map(key => [key, shape(value[key])])];
};

const CASES = {
    'plain values': '({ a: 1, b: "x", c: true, d: null, e: [1, [2, { f: 3 }]] })',
    'what JSON leaves out': '({ a: undefined, b() {}, c: Symbol("x"), d: [undefined, function() {}, 1], e: NaN, f: Infinity, g: -0 })',
    'holes in a list': '{ const l = []; l[3] = 1; ({ l }) }',
    'game objects inside each other': '{ const a = new Game_A(); a.x = 1; a.child = new Game_A(); a.list = [new Game_A()]; a }',
    'a class that is not global': '{ class Hidden {} const h = new Hidden(); h.x = 1; ({ h }) }',
    'an object with no prototype': '{ const o = Object.create(null); o.x = 1; ({ o }) }',
    'sets and maps': '({ s: new Set([1]), m: new Map([[1, 2]]) })',
    'pictures on a game object': '{ const a = new Game_A(); a.pic = new Bitmap(); a.list = [new Bitmap()]; a }',
    'a date': '({ d: new Date(0), n: 1 })',
    'a typed array': '({ t: new Uint8Array([1, 2]) })',
    'a kind of list': '({ s: Sub.from([1, 2]) })',
    'an object that writes itself': '({ o: { toJSON() { return 5; } } })',
    'keys of RPG Maker MV': '({ "@a": [1], "@c": 2 })',
    'a key called __proto__': 'JSON.parse(\'{"__proto__":{"x":1},"y":2}\')',
    'the mark of an earlier copy': '({ "@": "Game_A", x: 1 })'
};

test('the direct copy is the copy that goes through text', () => {
    const w = world();
    for (const [label, make] of Object.entries(CASES)) {
        const [direct, text] = w.both(make);
        assert.equal(direct.error, text.error, label);
        assert.deepEqual(shape(direct.copy), shape(text.copy), label);
        assert.deepEqual(shape(direct.from), shape(text.from), label + ': the object it was given');
    }
    w.JsonEx.DIRECT_COPY = true;
    const from = new w.Game_A();
    from.list = [{ n: 1 }];
    const copy = w.JsonEx.makeDeepCopy(from);
    assert.equal(copy.hello(), 'a');
    copy.list[0].n = 2;
    assert.equal(from.list[0].n, 1, 'nothing is shared');
});

test('an object holding itself still stops with RPG Maker\'s message', () => {
    const [direct, text] = world().both('{ const o = {}; o.o = o; o }');
    assert.match(text.error, /Object too deep/);
    assert.equal(direct.error, text.error);
});

test('ordinary data never takes the text path, and a plugin\'s own JsonEx always does', () => {
    const w = world();
    w.JsonEx.DIRECT_COPY = true;
    const real = w.JsonEx.parse;
    let read = 0;
    w.JsonEx.parse = Object.assign(function(json) { read++; return real.call(this, json); }, { _rrPlain: true });
    vm.runInContext('JsonEx.makeDeepCopy({ a: [1, { b: 2 }], c: new Game_A(), d: new Set() })', w);
    assert.equal(read, 0);
    w.JsonEx.parse = function(json) { read++; return real.call(this, json); };
    vm.runInContext('JsonEx.makeDeepCopy({ a: 1 })', w);
    assert.equal(read, 1);
});

test('MV\'s format turns the direct copy off', () => {
    const compat = fs.readFileSync(path.join(runtimeRoot, 'reactor_mv_compat.js'), 'utf8');
    assert.match(compat, /JsonEx\.parse\._rrPlain = !mvGameSemantics && !!originalParse\._rrPlain;/);
});

test('numbers are written as the language writes them, with one format for each kind', () => {
    const context = {};
    vm.createContext(context);
    vm.runInContext('this.made = 0; { const Real = Intl.NumberFormat; Intl.NumberFormat = function(...a) { made++; return new Real(...a); }; }\n' +
        'this.plain = Number.prototype.toLocaleString;\n' + between('Number.keepLocaleFormats = function', '//-----'), context);
    const kinds = [[], ['en-US'], ['de-DE'], ['en-US', { minimumFractionDigits: 2 }], ['en-US', { minimumFractionDigits: 0, maximumFractionDigits: 6 }],
        [['fr-FR', 'en-US']], ['en-US', { style: 'percent' }], [undefined, { minimumFractionDigits: 1 }]];
    for (const args of kinds) {
        for (const value of [0, -0, 1234567.891, -5, NaN, Infinity, 1e21]) {
            const wanted = context.plain.apply(value, args);
            context.value = value;
            context.args = vm.runInContext(`([${args.map(a => a === undefined ? 'undefined' : JSON.stringify(a))}])`, context);
            for (let i = 0; i < 3; i++) assert.equal(vm.runInContext('value.toLocaleString(...args)', context), wanted, `${value} ${JSON.stringify(args)}`);
        }
    }
    assert.equal(context.made, 5, 'one for each language and options given as plain values');
    assert.throws(() => vm.runInContext('(1).toLocaleString("en-US", { minimumFractionDigits: 99999 })', context), { name: 'RangeError' });
    assert.throws(() => vm.runInContext('Number.prototype.toLocaleString.call("x", "en-US")', context), { name: 'TypeError' });
    context.made = 0;
    vm.runInContext('Number.KEEP_LOCALE_FORMATS = false; (5).toLocaleString("en-US")', context);
    assert.equal(context.made, 0, 'off: the browser\'s own');
});
