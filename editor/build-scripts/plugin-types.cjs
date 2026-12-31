#!/usr/bin/env node
'use strict';
/**
 * Writes types/reactor.d.ts, the TypeScript declarations of the runtime, from the runtime itself: every class with its
 * methods, properties and base class, the static objects (Graphics, DataManager…), the $game globals, RPG Reactor's own
 * Reactor… objects, and the PIXI classes they build on. The records of the data files are written by hand in
 * plugin-types-data.d.ts, and checked against the Demo's data by tests/plugin-types.
 *
 *   node build-scripts/plugin-types.cjs           write it
 *   node build-scripts/plugin-types.cjs --check   exit 1 if the checked-in file differs
 *
 * The runtime is plain JavaScript, so its types are read by TypeScript's checker. Only what is certain is kept: a
 * number, a string, a boolean, one of the runtime's own classes, or a list of those. Everything else is `any`, and every
 * parameter is optional, so a plugin that is right is never called wrong. A leading `_` is kept (plugins alias such
 * methods); names starting with `_rr`, and the `_` members of RPG Reactor's own objects, are free to
 * change and are left out, as is the MV compatibility layer.
 */
const fs = require('fs');
const path = require('path');

const editor = path.resolve(__dirname, '..');
const runtimeDir = path.join(editor, '..', 'runtime');
const target = path.join(editor, 'types', 'reactor.d.ts');
const dataFile = path.join(__dirname, 'plugin-types-data.d.ts');

/** Files in the order the engine loads its classes: the first definition of a method is the one described. */
const FIRST = ['core', 'core_display', 'core_io', 'managers', 'objects', 'objects_actions', 'objects_battlers', 'objects_map', 'objects_followers', 'objects_interpreter', 'scenes', 'sprites', 'windows'];
const SKIPPED = new Set(['reactor_plugins.js', 'reactor_mv_compat.js', 'reactor_objects_legacy.js', 'reactor_main.js']);

/** Signatures the code cannot say: a callback's `this`, a parameter list from the Plugin Manager, a database record. */
const SIGNATURES = {
    'PluginManager.parameters': '(name: string): { [parameter: string]: string }',
    'PluginManager.registerCommand': '(pluginName: string, commandName: string, func: (this: Game_Interpreter, args: { [argument: string]: string }) => void): void',
    'Game_Actor.prototype.actor': '(): RPG.Actor',
    'Game_Actor.prototype.currentClass': '(): RPG.Class',
    'Game_Actor.prototype.skills': '(): RPG.Skill[]',
    'Game_Actor.prototype.weapons': '(): RPG.Weapon[]',
    'Game_Actor.prototype.armors': '(): RPG.Armor[]',
    'Game_Actor.prototype.equips': '(): (RPG.Weapon | RPG.Armor | null)[]',
    'Game_BattlerBase.prototype.states': '(): RPG.State[]',
    'Game_Enemy.prototype.enemy': '(): RPG.Enemy',
    'Game_Troop.prototype.troop': '(): RPG.Troop',
    'Game_Party.prototype.members': '(): Game_Actor[]',
    'Game_Party.prototype.allMembers': '(): Game_Actor[]',
    'Game_Party.prototype.battleMembers': '(): Game_Actor[]',
    'Game_Party.prototype.leader': '(): Game_Actor',
    'Game_Party.prototype.menuActor': '(): Game_Actor',
    'Game_Party.prototype.targetActor': '(): Game_Actor',
    'Game_Troop.prototype.members': '(): Game_Enemy[]',
    'Game_Actors.prototype.actor': '(actorId: number): Game_Actor',
    'Game_Map.prototype.displayName': '(): string',
    'Game_Map.prototype.event': '(eventId: number): Game_Event',
    'Game_Map.prototype.events': '(): Game_Event[]',
    'Game_Party.prototype.items': '(): RPG.Item[]',
    'Game_Party.prototype.weapons': '(): RPG.Weapon[]',
    'Game_Party.prototype.armors': '(): RPG.Armor[]',
    'Game_Event.prototype.event': '(): RPG.Event',
    'Game_Map.prototype.tileset': '(): RPG.Tileset',
    'Game_Variables.prototype.value': '(variableId: number): any'
};

/**
 * Runtime classes the browser has its own of. TypeScript's DOM types keep the name, so these are declared under
 * another, for their members only.
 */
const RENAMED = { Window: 'RuntimeWindow', StorageManager: 'RuntimeStorageManager' };
const declared = name => RENAMED[name] || name;

/** PIXI classes described member by member; the rest of PIXI is there without its members. */
const PIXI_FULL = ['Container', 'Sprite', 'TilingSprite', 'Point', 'ObservablePoint', 'Rectangle', 'Matrix', 'Texture'];

const isName = name => /^[A-Za-z_$][\w$]*$/.test(name);
const internal = name => /^_rr|^__|^RR/.test(name) || !isName(name);
const RESERVED = new Set(['constructor', 'prototype', 'length', 'name', 'caller', 'arguments', 'apply', 'call', 'bind']);

function render() {
    const ts = require('typescript');
    const files = fs.readdirSync(runtimeDir).filter(f => /^reactor_\w+\.js$/.test(f) && !SKIPPED.has(f));
    const rank = f => { const at = FIRST.indexOf(f.slice(8, -3)); return at < 0 ? FIRST.length : at; };
    files.sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));
    const pixiEntry = path.join(editor, 'node_modules', 'pixi.js', 'lib', 'index.d.ts');
    const program = ts.createProgram([...files.map(f => path.join(runtimeDir, f)), pixiEntry], {
        allowJs: true, checkJs: false, noEmit: true, skipLibCheck: true, types: [], target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts']
    });
    const checker = program.getTypeChecker();
    const F = ts.TypeFlags;

    // ---- the classes -----------------------------------------------------------
    const classes = new Map();   // name → { base, methods, statics, props, staticProps, text }
    const sources = files.map(f => program.getSourceFile(path.join(runtimeDir, f)));
    const make = (name, node) => classes.set(name, { name, base: null, node, methods: new Map(), statics: new Map(), props: new Map(), staticProps: new Map() });
    for (const source of sources) for (const node of source.statements) {
        if (ts.isFunctionDeclaration(node) && node.name && /^[A-Z][A-Za-z]*(_|$|[A-Za-z])/.test(node.name.text) && !internal(node.name.text) && !classes.has(node.name.text)) make(node.name.text, node);
        if (ts.isClassDeclaration(node) && node.name && !internal(node.name.text) && !classes.has(node.name.text)) make(node.name.text, node);
    }

    // ---- types, kept only when certain -------------------------------------------
    const pixiNames = new Set(PIXI_FULL);
    const atoms = (type, inPixi, depth = 0) => {
        if (!type || depth > 4) return null;
        if (type.flags & (F.Any | F.Unknown | F.Never)) return null;
        if (type.flags & (F.Undefined | F.Null | F.Void)) return new Set();
        if (type.flags & F.BooleanLike) return new Set(['boolean']);
        if (type.flags & F.NumberLike) return new Set(['number']);
        if (type.flags & F.StringLike) return new Set(['string']);
        if (type.isUnion()) {
            const all = new Set();
            for (const part of type.types) { const one = atoms(part, inPixi, depth + 1); if (!one) return null; one.forEach(a => all.add(a)); }
            return all;
        }
        if (checker.isArrayType(type)) {
            const item = atoms(checker.getTypeArguments(type)[0], inPixi, depth + 1);
            return new Set([item && item.size ? (item.size > 1 ? `(${[...item].sort().join(' | ')})[]` : `${[...item][0]}[]`) : 'any[]']);
        }
        const symbol = type.getSymbol();
        if (!symbol) return null;
        if (symbol.name === 'Promise') {
            const inner = atoms(checker.getTypeArguments(type)[0], inPixi, depth + 1);
            return new Set([`Promise<${inner && inner.size ? [...inner].sort().join(' | ') : 'any'}>`]);
        }
        const from = symbol.declarations && symbol.declarations[0] && symbol.declarations[0].getSourceFile().fileName;
        if (from && from.includes('pixi.js')) return pixiNames.has(symbol.name) ? new Set([inPixi ? symbol.name : 'PIXI.' + symbol.name]) : null;
        // The constructor itself also has the class's name; only an instance is one.
        if (!inPixi && classes.has(symbol.name) && !type.getConstructSignatures().length && !type.getCallSignatures().length) return new Set([declared(symbol.name)]);
        return null;
    };
    const print = (type, empty, inPixi) => {
        if (type && type.flags & F.Void) return 'void';
        const all = atoms(type, inPixi);
        return !all ? 'any' : all.size ? [...all].sort().join(' | ') : empty;
    };
    const parameters = (fn) => {
        const seen = new Set();
        const listed = fn.parameters.map((p, i) => {
            let name = ts.isIdentifier(p.name) ? p.name.text : `options${i || ''}`;
            while (seen.has(name)) name += '_';
            seen.add(name);
            if (p.dotDotDotToken) return `...${name}: any[]`;
            // A JSDoc type or a default says what it is; a `null` or `{}` default does not.
            const known = ts.getJSDocType(p) || (p.initializer && !/^(null|undefined|\{|\[)/.test(p.initializer.getText()));
            return `${name}?: ${known ? print(checker.getTypeAtLocation(p), 'any') : 'any'}`;
        });
        // One that reads `arguments` takes more than it names.
        const rest = fn.parameters.some(p => p.dotDotDotToken);
        const more = node => (ts.isIdentifier(node) && node.text === 'arguments') || (!(ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) && !!ts.forEachChild(node, more));
        if (!rest && fn.body && ts.forEachChild(fn.body, more)) listed.push('...args: any[]');
        return listed.join(', ');
    };
    const isFunction = node => node && (ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node));
    const signature = (fn) => {
        const sig = checker.getSignatureFromDeclaration(fn);
        const type = sig ? checker.getReturnTypeOfSignature(sig) : null;
        return `(${parameters(fn)}): ${print(type, 'any')}`;
    };

    // ---- what the code gives each class -------------------------------------------
    const addProp = (map, name, type) => {
        if (internal(name) || RESERVED.has(name)) return;
        if (!map.has(name)) map.set(name, { types: new Set(), any: false });
        const entry = map.get(name), all = atoms(type);
        if (!all) entry.any = true; else all.forEach(a => entry.types.add(a));
    };
    const accessor = (map, name, body) => {
        if (internal(name) || map.has(name)) return;
        const part = key => body.properties.find(p => p.name && p.name.getText() === key);
        const get = part('get'), value = part('value');
        if (!get) { if (value && value.initializer) addProp(map, name, checker.getTypeAtLocation(value.initializer)); return; }
        const fn = ts.isMethodDeclaration(get) ? get : get.initializer;
        const sig = isFunction(fn) && checker.getSignatureFromDeclaration(fn);
        const all = sig && atoms(checker.getReturnTypeOfSignature(sig));
        map.set(name, { types: all && all.size ? all : new Set(), any: !all || !all.size, readonly: !part('set'), accessor: true });
    };
    const owner = (node) => {   // X or X.prototype, when X is a class
        if (ts.isIdentifier(node) && classes.has(node.text)) return { of: classes.get(node.text), instance: false };
        if (ts.isPropertyAccessExpression(node) && node.name.text === 'prototype' && ts.isIdentifier(node.expression) && classes.has(node.expression.text)) return { of: classes.get(node.expression.text), instance: true };
        return null;
    };
    const ownProps = (fn, map) => {   // this.x = … in a method, not in a function inside it that has its own `this`
        const walk = node => {
            if (node !== fn && (ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node) || ts.isClassLike(node))) return;
            if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(node.left) && node.left.expression.kind === ts.SyntaxKind.ThisKeyword) {
                const value = node.right;
                addProp(map, node.left.name.text, value.kind === ts.SyntaxKind.NullKeyword ? null : checker.getTypeAtLocation(value));
            }
            ts.forEachChild(node, walk);
        };
        walk(fn);
    };
    const member = (at, name, fn) => {
        const map = at.instance ? at.of.methods : at.of.statics;
        ownProps(fn, at.instance ? at.of.props : at.of.staticProps);
        if (!internal(name) && !map.has(name) && !(RESERVED.has(name) && !at.instance)) map.set(name, fn);
    };
    const visit = (node) => {
        if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(node.left)) {
            const { left, right } = node, self = owner(left);
            if (self && self.instance && ts.isCallExpression(right) && right.expression.getText() === 'Object.create') {
                const base = right.arguments[0].getText().replace(/\.prototype$/, '');
                if (!self.of.base) self.of.base = base;
            }
            const at = owner(left.expression);
            if (at && left.name.text !== 'constructor' && left.name.text !== 'prototype') {
                if (isFunction(right)) member(at, left.name.text, right);
                // A method given another's: Game_X.prototype.a = Game_X.prototype.b, or one built by a call.
                else if (!(at.instance ? at.of.methods : at.of.statics).has(left.name.text)) addProp(at.instance ? at.of.props : at.of.staticProps, left.name.text, right.kind === ts.SyntaxKind.NullKeyword ? null : checker.getTypeAtLocation(right));
            }
        }
        if (ts.isCallExpression(node) && /^Object\.definePropert(y|ies)$/.test(node.expression.getText())) {
            const at = owner(node.arguments[0]);
            if (at) {
                const map = at.instance ? at.of.props : at.of.staticProps;
                if (node.arguments.length === 2 && ts.isObjectLiteralExpression(node.arguments[1])) {
                    for (const p of node.arguments[1].properties) if (p.name && p.initializer) {
                        const name = p.name.getText().replace(/^["']|["']$/g, '');
                        // A getter another function makes (TextManager's words) is there, of any type.
                        if (ts.isObjectLiteralExpression(p.initializer)) accessor(map, name, p.initializer);
                        else if (!internal(name) && !map.has(name)) map.set(name, { types: new Set(), any: true, readonly: true, accessor: true });
                    }
                } else if (node.arguments.length === 3 && ts.isStringLiteral(node.arguments[1]) && ts.isObjectLiteralExpression(node.arguments[2])) accessor(map, node.arguments[1].text, node.arguments[2]);
            }
        }
        ts.forEachChild(node, visit);
    };
    for (const source of sources) visit(source);
    for (const c of classes.values()) if (ts.isClassDeclaration(c.node)) {
        const heritage = (c.node.heritageClauses || []).find(h => h.token === ts.SyntaxKind.ExtendsKeyword);
        if (heritage) c.base = heritage.types[0].expression.getText();
        for (const m of c.node.members) {
            if (!m.name || !ts.isIdentifier(m.name) || !isFunction(m)) continue;
            member({ of: c, instance: !(ts.getCombinedModifierFlags(m) & ts.ModifierFlags.Static) }, m.name.text, m);
        }
    }
    for (const c of classes.values()) if (c.base && !classes.has(c.base) && !(c.base.startsWith('PIXI.') && pixiNames.has(c.base.slice(5)))) c.base = null;

    // ---- the Reactor… objects -------------------------------------------------------
    const objects = new Map();
    for (const source of sources) {
        const find = node => {
            if (ts.isVariableStatement(node) && node.parent === source) for (const d of node.declarationList.declarations) if (ts.isIdentifier(d.name) && /^Reactor/.test(d.name.text)) objects.set(d.name.text, d.name);
            if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(node.left) && /^(window|root|globalThis)$/.test(node.left.expression.getText()) && /^Reactor/.test(node.left.name.text) && !objects.has(node.left.name.text)) objects.set(node.left.name.text, node.right);
            ts.forEachChild(node, find);
        };
        find(source);
    }
    for (const name of classes.keys()) objects.delete(name);
    const describe = (type, indent, depth) => {
        const lines = [];
        for (const symbol of checker.getPropertiesOfType(type).slice().sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
            if (symbol.name.startsWith('_') || internal(symbol.name) || RESERVED.has(symbol.name)) continue;
            const own = checker.getTypeOfSymbol(symbol), sigs = own.getCallSignatures();
            const fn = sigs.length && sigs[0].declaration;
            if (fn && isFunction(fn)) lines.push(`${indent}${symbol.name}${signature(fn)};`);
            else if (depth < 2 && own.flags & F.Object && !checker.isArrayType(own) && !sigs.length && own.getSymbol() && /^(__object|__type)$/.test(own.getSymbol().name) && checker.getPropertiesOfType(own).some(p => checker.getTypeOfSymbol(p).getCallSignatures().length)) lines.push(`${indent}${symbol.name}: {`, ...describe(own, indent + '    ', depth + 1), `${indent}};`);
            else lines.push(`${indent}${symbol.name}: ${sigs.length ? 'any' : print(own, 'any')};`);
        }
        return lines;
    };

    // ---- PIXI ------------------------------------------------------------------------
    const pixiMembers = new Map();   // class → its members, its bases' included: name → whether it is a method
    const pixiBase = (type, name) => {   // the nearest described class above it (its own mixins have its name)
        const own = type.target || type;
        for (const base of own.isIntersection() ? own.types : own.isClassOrInterface() ? checker.getBaseTypes(own) : []) {
            const at = base.getSymbol() && base.getSymbol().name;
            const found = at && at !== name && pixiNames.has(at) ? base : pixiBase(base, name);
            if (found) return found;
        }
        return null;
    };
    const pixiModule = checker.getSymbolAtLocation(program.getSourceFile(pixiEntry));
    // What the runtime adds to PIXI for plugins written for older versions.
    const added = new Set(['BaseTexture', 'BLEND_MODES']);
    for (const file of fs.readdirSync(runtimeDir).filter(f => /^reactor_\w+\.js$/.test(f))) for (const m of fs.readFileSync(path.join(runtimeDir, file), 'utf8').matchAll(/\bPIXI\.([A-Za-z]\w*)\s*=(?!=)/g)) added.add(m[1]);
    for (const symbol of checker.getExportsOfModule(pixiModule)) added.delete(symbol.name);
    const pixi = ['/** The part of PIXI.js the engine\'s classes build on. For the rest, install pixi.js and import its types. */', 'declare namespace PIXI {',
        ...[...added].sort().map(name => (/^[A-Z][a-z]/.test(name) ? `    class ${name} { constructor(...args: any[]); static [key: string]: any; [key: string]: any }` : `    const ${name}: any;`))];
    for (let symbol of checker.getExportsOfModule(pixiModule).slice().sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const name = symbol.name;
        if (!isName(name) || name === 'default') continue;
        if (symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
        if (!(symbol.flags & ts.SymbolFlags.Value)) continue;
        if (!(symbol.flags & ts.SymbolFlags.Class)) { pixi.push(`    const ${name}: any;`); continue; }
        if (!pixiNames.has(name)) { pixi.push(`    class ${name} { constructor(...args: any[]); static [key: string]: any; [key: string]: any }`); continue; }
        const type = checker.getDeclaredTypeOfSymbol(symbol), above = pixiBase(type, name), base = above && above.getSymbol().name;
        const inherited = new Set(above ? checker.getPropertiesOfType(above).map(p => p.name) : []);
        pixiMembers.set(name, new Map(checker.getPropertiesOfType(type).map(p => [p.name, checker.getTypeOfSymbol(p).getCallSignatures().length > 0])));
        pixi.push(`    class ${name}${base ? ` extends ${base}` : ''} {`, '        constructor(...args: any[]);');
        for (const p of checker.getPropertiesOfType(type).slice().sort((a, b) => (a.name < b.name ? -1 : 1))) {
            if (p.name.startsWith('_') || !isName(p.name) || inherited.has(p.name) || p.name === 'constructor') continue;
            const own = checker.getTypeOfSymbol(p), sigs = own.getCallSignatures();
            pixi.push(sigs.length ? `        ${p.name}(...args: any[]): ${print(checker.getReturnTypeOfSignature(sigs[0]), 'any', true)};` : `        ${p.name}: ${print(own, 'any', true)};`);
        }
        pixi.push('        static [key: string]: any;', '    }');
    }
    pixi.push('}', '');

    // A property above that a class makes a method, or the reverse: TypeScript allows neither, so it is a property of any type.
    const ancestors = c => { const out = []; for (let at = c.base; at; at = classes.get(at) && classes.get(at).base) out.push(at); return out; };
    for (const c of classes.values()) for (const [own, theirs, props] of [['methods', 'props', false], ['props', 'methods', true]]) for (const name of [...c[own].keys()]) {
        for (const above of ancestors(c)) {
            const base = classes.get(above);
            if (base ? !base[theirs].has(name) || base[own].has(name) : props !== !!pixiMembers.get(above.slice(5)).get(name) || !pixiMembers.get(above.slice(5)).has(name)) continue;
            c[own].delete(name);
            if (!props) c.props.set(name, { types: new Set(), any: true });
            break;
        }
    }

    // ---- the page ---------------------------------------------------------------------
    const used = new Set();
    const hidden = (c, name) => /^Reactor/.test(c.name) && name.startsWith('_');   // RPG Reactor's own internals, free to change
    const loose = new Set();   // members that disagree with their base class: given as any
    const write = () => {
        const out = [
            '// RPG Reactor\'s runtime, for TypeScript and for completion in plain JavaScript plugins.',
            '// Generated by editor/build-scripts/plugin-types.cjs from runtime/. Do not edit: change the runtime and run it again.', ''
        ];
        out.push(fs.readFileSync(dataFile, 'utf8').replace(/\r\n/g, '\n').trimEnd(), '');
        out.push('/** The game in play. */');
        const managers = fs.readFileSync(path.join(runtimeDir, 'reactor_managers.js'), 'utf8');
        for (const m of managers.matchAll(/^\s+(\$game\w+) = new (Game_\w+)\(\);/gm)) if (!used.has(m[1])) { used.add(m[1]); globals.push(`declare var ${m[1]}: ${m[2]};`); }
        out.push(...globals, '', ...pixi);
        for (const c of classes.values()) {
            if (RENAMED[c.name]) out.push(`/** The runtime's ${c.name}. The browser has a ${c.name} of its own, whose name TypeScript keeps. */`);
            out.push(`declare class ${declared(c.name)}${c.base ? ` extends ${declared(c.base)}` : ''} {`);
            const init = c.methods.get('initialize');
            if (init) out.push(`    constructor(${parameters(init)});`);
            const lines = (methods, props, prefix) => {
                for (const [name, p] of props) {
                    if (methods.has(name) || hidden(c, name)) continue;
                    const key = `${declared(c.name)}.${prefix}${name}`;
                    out.push(`    ${prefix}${p.readonly ? 'readonly ' : ''}${name}: ${loose.has(key) || p.any || !p.types.size ? 'any' : [...p.types].sort().join(' | ')};`);
                }
                for (const [name, fn] of methods) {
                    if (hidden(c, name)) continue;
                    const key = `${declared(c.name)}.${prefix}${name}`, set = SIGNATURES[prefix ? `${c.name}.${name}` : `${c.name}.prototype.${name}`];
                    if (set) used.add(prefix ? `${c.name}.${name}` : `${c.name}.prototype.${name}`);
                    out.push(`    ${prefix}${name}${loose.has(key) ? '(...args: any[]): any' : set || signature(fn)};`);
                }
            };
            lines(c.statics, c.staticProps, 'static ');
            lines(c.methods, c.props, '');
            out.push('}', '');
        }
        for (const [name, node] of [...objects].sort((a, b) => (a[0] < b[0] ? -1 : 1))) out.push(`declare const ${name}: {`, ...describe(checker.getTypeAtLocation(node), '    ', 0), '};', '');
        return out.join('\n').trimEnd() + '\n';
    };
    const globals = [];

    // A method that does not fit the one it replaces (a scene's or window's own arguments or result) is given as any.
    let page = write();
    for (let round = 0; round < 8; round++) {
        const problems = check(ts, page);
        const before = loose.size;
        const lines = page.split('\n');
        for (const p of problems) {
            const line = lines[p.line].trim(), at = line.match(/^(static )?(?:readonly )?([\w$]+)[(:?]/);
            const cls = lines.slice(0, p.line).reverse().find(l => /^declare class /.test(l));
            if (at && cls) loose.add(`${cls.match(/^declare class ([\w$]+)/)[1]}.${at[1] || ''}${at[2]}`);
        }
        if (!problems.length) break;
        if (loose.size === before) throw new Error('reactor.d.ts does not check:\n' + problems.slice(0, 20).map(p => `${p.line + 1}: ${p.text}\n    ${lines[p.line].trim().slice(0, 160)}`).join('\n'));
        page = write();
    }
    for (const key of Object.keys(SIGNATURES)) if (!used.has(key)) throw new Error(`${key}: given a signature in plugin-types.cjs, not in the runtime`);
    return page;
}

/** The declarations' own errors, as { line, text }; and those of `code`, a plugin written against them. */
function check(ts, page, code = null, options = {}) {
    const name = 'reactor.d.ts', plugin = 'plugin.ts';
    const texts = { [name]: page, ...(code === null ? {} : { [plugin]: code }) };
    const settings = { noEmit: true, strict: true, types: [], target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], skipDefaultLibCheck: true, ...options };
    const host = ts.createCompilerHost(settings), getSourceFile = host.getSourceFile, exists = host.fileExists, readFile = host.readFile;
    const own = file => texts[path.basename(file)] !== undefined && !file.includes('node_modules') ? path.basename(file) : null;
    host.getSourceFile = (file, ...rest) => (own(file) ? ts.createSourceFile(file, texts[own(file)], ts.ScriptTarget.ES2022, true) : getSourceFile.call(host, file, ...rest));
    host.fileExists = file => !!own(file) || exists.call(host, file);
    host.readFile = file => (own(file) ? texts[own(file)] : readFile.call(host, file));
    const program = ts.createProgram(Object.keys(texts), settings, host);
    const wanted = program.getSourceFile(code === null ? name : plugin);
    return [...program.getSyntacticDiagnostics(wanted), ...program.getSemanticDiagnostics(wanted)]
        .map(d => ({ line: d.file.getLineAndCharacterOfPosition(d.start).line, text: ts.flattenDiagnosticMessageText(d.messageText, ' ') }));
}

if (require.main === module) {
    try {
        const page = render();
        if (process.argv.includes('--check')) {
            const now = fs.existsSync(target) ? fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n') : '';
            if (now !== page) { console.error('editor/types/reactor.d.ts is out of date: run node editor/build-scripts/plugin-types.cjs'); process.exit(1); }
            console.log('editor/types/reactor.d.ts matches the runtime.');
        } else {
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, page);
            console.log('Wrote editor/types/reactor.d.ts');
        }
    } catch (error) { console.error(error.message); process.exit(1); }
}

module.exports = { render, check, target, dataFile, SIGNATURES };
