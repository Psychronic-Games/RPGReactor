'use strict';
// types/reactor.d.ts, the runtime's TypeScript declarations, is written from the runtime (build-scripts/plugin-types.cjs)
// and must match it. A right plugin checks against it without an error, a wrong one does not, and the Plugin Manager's
// TypeScript button leaves a project that builds.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');
const Types = require('../build-scripts/plugin-types.cjs');
const Setup = require('../src/PluginTypes.js');

const page = fs.readFileSync(Types.target, 'utf8').replace(/\r\n/g, '\n');
const errors = code => Types.check(ts, page, code).map(e => e.text);

test('the declarations match the runtime: run build-scripts/plugin-types.cjs after changing it', () => {
    // Not assert.equal: a difference in 12,000 lines takes minutes to print.
    const now = Types.render().split('\n'), then = page.split('\n');
    const at = now.findIndex((line, i) => line !== then[i]);
    assert.ok(at < 0 && now.length === then.length, `types/reactor.d.ts is out of date at line ${at + 1}: run node build-scripts/plugin-types.cjs\n  has:  ${then[at]}\n  code: ${now[at]}`);
});

const PLUGIN = `/*:
 * @target Reactor
 * @plugindesc Dash.
 */

interface Game_Actor { _dash?: number; dash(): number }
(() => {
    const speed = Number(PluginManager.parameters("Dash").speed || 2);
    PluginManager.registerCommand("Dash", "Refill", function(args) {
        $gameParty.leader().gainHp(Number(args.amount));
        this.wait(10);
    });
    Game_Actor.prototype.dash = function() { return this._dash ?? speed; };
    const _gainExp = Game_Actor.prototype.gainExp;
    Game_Actor.prototype.gainExp = function(exp) { _gainExp.call(this, Math.round(exp * 1.5)); };
    class Window_Dash extends Window_Base {
        text = "";
        refresh(): void { this.contents.clear(); this.drawText(this.text + TextManager.hp, 0, 0, this.innerWidth, "center"); }
    }
    class Scene_Dash extends Scene_MenuBase {
        create(): void { super.create(); this.addWindow(new Window_Dash(new Rectangle(0, 0, 300, 100))); }
    }
    const picture = new Sprite(ImageManager.loadPicture("Portrait"));
    picture.anchor.set(0.5);
    picture.scale.x = 2;
    const cost: number = $dataItems[3].price;
    const names: string[] = $gameParty.members().map(member => member.name());
    ReactorEvents.on("battleEnd", () => SceneManager.push(Scene_Dash));
    if (ReactorSteam.available() && names.length > cost) Reactor3D.switchLight("#torch", "on");
})();
`;

test('a plugin that is right has no errors, and mistakes are found', () => {
    assert.deepEqual(errors(PLUGIN), []);
    const wrong = {
        '$gameParty.gainGoldd(1);': /'gainGoldd' does not exist on type 'Game_Party'/,
        'const n: number = $gameMap.displayName();': /'string' is not assignable to type 'number'/,
        '$dataItems[1].price = "x";': /not assignable to type 'number'/,
        'new Window_Bace();': /Cannot find name 'Window_Bace'/,
        '$gameVariables.setValue(1, 2, 3);': /Expected 0-2 arguments/,
        'ReactorSteam.unlok("A");': /'unlok' does not exist/
    };
    for (const [code, message] of Object.entries(wrong)) assert.match(errors(code).join('\n'), message, code);
});

test('the records written by hand are the ones the data files hold', () => {
    const source = ts.createSourceFile('data.d.ts', fs.readFileSync(Types.dataFile, 'utf8'), ts.ScriptTarget.ES2022, true);
    const shapes = new Map();
    const visit = node => {
        if (ts.isInterfaceDeclaration(node)) shapes.set(node.name.text, { base: node.heritageClauses?.[0].types[0].expression.getText(), names: node.members.filter(m => m.name && !m.questionToken).map(m => m.name.getText()) });
        ts.forEachChild(node, visit);
    };
    visit(source);
    const fields = name => { const s = shapes.get(name); return s ? [...(s.base ? fields(s.base) : []), ...s.names] : []; };
    const data = file => JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'template', 'Demo', 'data', file + '.json'), 'utf8'));
    const files = { Actor: 'Actors', Class: 'Classes', Skill: 'Skills', Item: 'Items', Weapon: 'Weapons', Armor: 'Armors', Enemy: 'Enemies', Troop: 'Troops', State: 'States', Tileset: 'Tilesets', CommonEvent: 'CommonEvents', MapInfo: 'MapInfos' };
    const has = (record, name, where) => { for (const key of fields(name)) if (key !== 'meta') assert.ok(key in record, `${where}: ${name}.${key}`); };
    for (const [name, file] of Object.entries(files)) has(data(file).find(Boolean), name, file);
    has(data('System'), 'System', 'System');
    const map = data(fs.readdirSync(path.join(__dirname, '..', '..', 'template', 'Demo', 'data')).find(f => /^Map\d+\.json$/.test(f)).slice(0, -5));
    has(map, 'Map', 'a map');
});

test('what the runtime adds to JavaScript\'s own objects is declared', () => {
    const core = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime', 'reactor_core.js'), 'utf8');
    for (const [, object, name] of core.matchAll(/^(Array|String|Number|Math)(?:\.prototype)?\.(\w+) = function/gm)) {
        if (name === 'keepLocaleFormats') continue;   // the engine's own
        assert.match(page, new RegExp(`interface ${object}(<T>)? \\{[^\\n]*\\b${name}\\(`), `${object}.${name}`);
    }
});

test('the TypeScript button leaves a project that builds, and keeps a tsconfig.json that is there', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-ts-'));
    try {
        assert.equal(Setup.refresh(fs, path, dir, Types.target), false, 'a project that was not set up is left alone');
        assert.deepEqual(Setup.setUp(fs, path, dir, Types.target), { kept: false });
        fs.writeFileSync(path.join(dir, 'ts', 'Dash.ts'), PLUGIN);
        const read = ts.readConfigFile(path.join(dir, 'tsconfig.json'), ts.sys.readFile);
        const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, dir);
        assert.deepEqual(parsed.errors, []);
        const program = ts.createProgram(parsed.fileNames, parsed.options);
        const result = program.emit();
        assert.deepEqual([...ts.getPreEmitDiagnostics(program), ...result.diagnostics].map(d => ts.flattenDiagnosticMessageText(d.messageText, ' ')), []);
        const built = fs.readFileSync(path.join(dir, 'js', 'plugins', 'Dash.js'), 'utf8');
        assert.match(built, /^(?:"use strict";\s*)?\/\*:\s*\n \* @target Reactor/, 'the header the Plugin Manager reads is kept');
        assert.doesNotMatch(built, /^(import|export)\b/m, 'a plugin is a plain script');
        new Function(built);

        fs.writeFileSync(path.join(dir, 'tsconfig.json'), '{ "mine": true }');
        fs.writeFileSync(path.join(dir, ...Setup.TYPES), 'old');
        assert.deepEqual(Setup.setUp(fs, path, dir, Types.target), { kept: true });
        assert.equal(fs.readFileSync(path.join(dir, 'tsconfig.json'), 'utf8'), '{ "mine": true }');
        fs.writeFileSync(path.join(dir, ...Setup.TYPES), 'old');
        assert.equal(Setup.refresh(fs, path, dir, Types.target), true);
        assert.equal(fs.readFileSync(path.join(dir, ...Setup.TYPES), 'utf8').length > 100000, true);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
