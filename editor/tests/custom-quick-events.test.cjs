'use strict';
// User-made Custom Quick Events: save from event, {{Placeholder|Default}} prompts,
// localStorage persistence, portable JSON export/import, and EventManager placement.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const CustomQuickEvents = require('../src/event/CustomQuickEvents.js');

function memoryStorage() {
    const map = new Map();
    return {
        getItem: k => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => map.set(k, String(v)),
        removeItem: k => map.delete(k)
    };
}

function sampleEvent() {
    return {
        id: 12,
        x: 7,
        y: 9,
        name: '{{Speaker|Healer}}',
        note: '<tag:{{Tag|clinic}}>',
        pages: [{
            conditions: {},
            list: [
                { code: 101, indent: 0, parameters: ['', 0, 0, 2, '{{Speaker|Healer}}'] },
                { code: 401, indent: 0, parameters: ['Welcome to {{Town}}!'] },
                { code: 102, indent: 0, parameters: [['Heal at {{Town}}', 'Leave'], 1, 0, 2, 0] },
                { code: 314, indent: 0, parameters: [0, 0] },
                { code: 0, indent: 0, parameters: [] }
            ]
        }]
    };
}

test('fromEvent strips map coordinates and id, and deep-clones pages', () => {
    const original = sampleEvent();
    const tpl = CustomQuickEvents.fromEvent(original, {
        name: 'Healer NPC',
        category: 'NPCs',
        description: 'Restores party HP/MP'
    });
    assert.equal(tpl.name, 'Healer NPC');
    assert.equal(tpl.category, 'NPCs');
    assert.equal(tpl.description, 'Restores party HP/MP');
    assert.equal(tpl.event.id, undefined);
    assert.equal(tpl.event.x, undefined);
    assert.equal(tpl.event.y, undefined);
    assert.equal(tpl.event.pages.length, 1);

    // Mutating original event does not mutate template.
    original.pages[0].list[1].parameters[0] = 'Changed';
    assert.equal(tpl.event.pages[0].list[1].parameters[0], 'Welcome to {{Town}}!');
});

test('extractPlaceholders and instantiate substitute values cleanly without mutating template', () => {
    const tpl = CustomQuickEvents.fromEvent(sampleEvent(), { name: 'Healer' });
    const placeholders = CustomQuickEvents.extractPlaceholders(tpl);
    assert.deepEqual(placeholders, [
        { key: 'Speaker', defaultValue: 'Healer' },
        { key: 'Tag', defaultValue: 'clinic' },
        { key: 'Town', defaultValue: '' }
    ]);

    const placed = CustomQuickEvents.instantiate(tpl, 42, 3, 8, {
        Speaker: 'Aria',
        Tag: 'temple',
        Town: 'North Haven'
    });
    assert.equal(placed.id, 42);
    assert.equal(placed.x, 3);
    assert.equal(placed.y, 8);
    assert.equal(placed.name, 'Aria');
    assert.equal(placed.note, '<tag:temple>');
    assert.equal(placed.pages[0].list[0].parameters[4], 'Aria');
    assert.equal(placed.pages[0].list[1].parameters[0], 'Welcome to North Haven!');
    assert.deepEqual(placed.pages[0].list[2].parameters[0], ['Heal at North Haven', 'Leave']);

    // Stored template remains untouched with placeholders intact.
    assert.equal(tpl.event.pages[0].list[1].parameters[0], 'Welcome to {{Town}}!');
});

test('storage CRUD persists templates and recovers gracefully from corrupted data', () => {
    const storage = memoryStorage();
    assert.deepEqual(CustomQuickEvents.load(storage), []);

    const added = CustomQuickEvents.add(CustomQuickEvents.fromEvent(sampleEvent(), { name: 'Healer' }), storage);
    assert.equal(CustomQuickEvents.load(storage).length, 1);

    const updated = CustomQuickEvents.update(added.id, { name: 'Town Healer', category: 'Town' }, storage);
    assert.equal(updated.name, 'Town Healer');
    assert.equal(updated.category, 'Town');
    assert.equal(CustomQuickEvents.load(storage)[0].name, 'Town Healer');

    assert.equal(CustomQuickEvents.remove(added.id, storage), true);
    assert.equal(CustomQuickEvents.remove(added.id, storage), false);
    assert.deepEqual(CustomQuickEvents.load(storage), []);

    storage.setItem(CustomQuickEvents.STORAGE_KEY, '{not-json');
    assert.deepEqual(CustomQuickEvents.load(storage), []);
});

test('categories lists each one in use once, whatever its capitals, in order', () => {
    const storage = memoryStorage();
    for (const [name, category] of [['A', 'Shops'], ['B', 'npcs'], ['C', 'NPCs'], ['D', '']]) {
        CustomQuickEvents.add(CustomQuickEvents.fromEvent(sampleEvent(), { name, category }), storage);
    }
    assert.deepEqual(CustomQuickEvents.categories(storage).map(c => c.toLowerCase()), ['npcs', 'shops']);
});

test('exportBundle and parseImportJson round-trip and reject malformed or foreign files', () => {
    const storage = memoryStorage();
    const tplA = CustomQuickEvents.fromEvent(sampleEvent(), { name: 'Healer', category: 'NPC' });
    const tplB = CustomQuickEvents.fromEvent(sampleEvent(), { name: 'Signpost', category: 'Props' });
    const json = CustomQuickEvents.exportBundle([tplA, tplB]);

    const parsed = CustomQuickEvents.parseImportJson(json);
    assert.equal(parsed.length, 2);
    assert.deepEqual(parsed.map(t => t.name), ['Healer', 'Signpost']);

    const first = CustomQuickEvents.importTemplates(parsed, { mode: 'keep', storage });
    assert.deepEqual(first, { added: 2, replaced: 0, total: 2 });

    // Re-importing with mode:'keep' suffixes colliding names cleanly.
    const dup = CustomQuickEvents.importTemplates([tplA], { mode: 'keep', storage });
    assert.deepEqual(dup, { added: 1, replaced: 0, total: 3 });
    assert.ok(CustomQuickEvents.load(storage).some(t => t.name === 'Healer (2)'));

    // Re-importing with mode:'replace' overwrites matching template in place.
    const rep = CustomQuickEvents.importTemplates([{ ...tplB, description: 'Updated' }], { mode: 'replace', storage });
    assert.deepEqual(rep, { added: 0, replaced: 1, total: 3 });
    assert.equal(CustomQuickEvents.load(storage).find(t => t.name === 'Signpost').description, 'Updated');

    // Invalid payloads are rejected clearly.
    assert.throws(() => CustomQuickEvents.parseImportJson(''), /empty/i);
    assert.throws(() => CustomQuickEvents.parseImportJson('{bad'), /Invalid JSON/i);
    assert.throws(() => CustomQuickEvents.parseImportJson(JSON.stringify({ format: 'other', version: 1, templates: [] })), /not an RPG Reactor/i);
    assert.throws(() => CustomQuickEvents.parseImportJson(JSON.stringify({ format: CustomQuickEvents.EXPORT_FORMAT, version: 99, templates: [] })), /version/i);
    assert.throws(() => CustomQuickEvents.parseImportJson(JSON.stringify({ format: CustomQuickEvents.EXPORT_FORMAT, version: 1, templates: [{ name: 'Broken', event: { pages: [] } }] })), /No valid/i);
});

test('EventManager.placeCustomQuickEvent instantiates and commits a custom template onto the map', () => {
    const managerSource = fs.readFileSync(path.join(editorRoot, 'src', 'EventManager.js'), 'utf8');
    const EventManager = vm.runInNewContext(`${managerSource}\nEventManager;`, {
        console: { log() {}, warn() {}, error() {} },
        window: { RRCustomQuickEvents: CustomQuickEvents },
        ConditionalBranchEditor: require('../src/event/commands/ConditionalBranchEditor.js')
    });

    const committed = [];
    const manager = Object.create(EventManager.prototype);
    manager.currentMap = { width: 20, height: 15, events: [null] };
    manager.getNextEventId = EventManager.prototype.getNextEventId;
    manager.getEventAt = () => null;
    manager.commitQuickEvent = ev => { committed.push(ev); return true; };

    const tpl = CustomQuickEvents.fromEvent(sampleEvent(), { name: 'Healer' });
    assert.equal(manager.placeCustomQuickEvent(tpl, 4, 6, { Speaker: 'Luna', Tag: 'inn', Town: 'Oakhaven' }), true);
    assert.equal(committed.length, 1);
    assert.equal(committed[0].id, 1);
    assert.equal(committed[0].x, 4);
    assert.equal(committed[0].y, 6);
    assert.equal(committed[0].name, 'Luna');
    assert.equal(committed[0].pages[0].list[1].parameters[0], 'Welcome to Oakhaven!');
});

test('normalizeTemplate fills full MZ page defaults, handles 405, resolves defaults when values omitted, caps 80-char dedup, and handles storage quota errors', () => {
    const minimal = {
        name: 'A'.repeat(80),
        event: {
            name: '{{Title|Scroll}}',
            pages: [{ list: [{ code: 405, indent: 0, parameters: ['Hello {{Hero|Traveler}}'] }] }]
        }
    };
    const norm = CustomQuickEvents.normalizeTemplate(minimal);
    assert.ok(norm);
    const page = norm.event.pages[0];
    assert.equal(page.conditions.switch1Id, 1);
    assert.equal(page.image.direction, 2);
    assert.equal(page.moveRoute.repeat, true);
    assert.equal(page.list[page.list.length - 1].code, 0, 'terminator code 0 appended');

    // Instantiate without values still resolves {{Key|Default}} placeholders (including code 405).
    const placed = CustomQuickEvents.instantiate(norm, 7, 1, 2);
    assert.equal(placed.name, 'Scroll');
    assert.equal(placed.pages[0].list[0].parameters[0], 'Hello Traveler');

    // Deduplicating an 80-char template keeps the " (2)" suffix within 80 chars.
    const store = memoryStorage();
    CustomQuickEvents.add(norm, store);
    CustomQuickEvents.importTemplates([norm], { mode: 'keep', storage: store });
    const saved = CustomQuickEvents.load(store);
    assert.equal(saved.length, 2);
    assert.ok(saved[1].name.length <= 80 && saved[1].name.endsWith(' (2)'), `got "${saved[1].name}"`);

    // QuotaExceededError in save() returns false instead of throwing uncaught.
    const fullStorage = {
        getItem() { return null; },
        setItem() { throw new Error('QuotaExceededError'); }
    };
    assert.equal(CustomQuickEvents.save([norm], fullStorage), false);
});
