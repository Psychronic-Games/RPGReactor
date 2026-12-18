/**
 * Database-Code Reference Sync:
 * - findMapReferences across live open map + Map###.json files on disk
 * - remapCommandParameters (one-way redirect + collision-free swap + dryRun)
 * - remapReferences across Database + Maps (with dry-run preview and disk persistence)
 * - DatabaseEditorUI modal + promptReplaceReferences wiring
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const editorRoot = path.resolve(__dirname, '..');
require(path.join(editorRoot, 'src', 'utils', 'EquipSlots.js'));
const DatabaseReferenceFinder = require(path.join(editorRoot, 'src', 'database', 'DatabaseReferenceFinder.js'));

function createFixture() {
    const data = {
        actors: [null, {
            id: 1, name: 'Harold', classId: 2,
            equips: [3, 0, 0, 7, 0],
            traits: [{ code: 43, dataId: 5, value: 0 }]
        }],
        classes: [null, null, {
            id: 2, name: 'Hero',
            learnings: [{ level: 1, skillId: 5 }],
            traits: [{ code: 13, dataId: 4, value: 1 }]
        }],
        skills: [null, null, null, null, null, {
            id: 5, name: 'Fire', animationId: 12,
            effects: [{ code: 21, dataId: 4, value1: 1 }, { code: 44, dataId: 3 }]
        }],
        items: [null, { id: 1, name: 'Potion', animationId: 12, effects: [{ code: 43, dataId: 5 }] }],
        weapons: [null, null, null, { id: 3, name: 'Sword', animationId: 1, traits: [] }],
        armors: [null, null, null, null, null, null, null, { id: 7, name: 'Hat', traits: [] }],
        enemies: [null, null, {
            id: 2, name: 'Bat',
            actions: [{ skillId: 5, rating: 5 }],
            dropItems: [{ kind: 1, dataId: 1, denominator: 2 }],
            traits: []
        }],
        troops: [null, {
            id: 1, name: 'Bats',
            members: [{ enemyId: 2 }],
            pages: [{
                conditions: { actorValid: true, actorId: 1 },
                list: [
                    { code: 117, indent: 0, parameters: [3] },
                    { code: 302, indent: 0, parameters: [0, 1, 0, 0, false] }
                ]
            }]
        }],
        states: [null, null, null, null, { id: 4, name: 'Poison', traits: [] }],
        animations: [null, { id: 1, name: 'Slash' }, null, null, null, null, null, null, null, null, null, null, { id: 12, name: 'Fire' }],
        tilesets: [null, { id: 1, name: 'Outside' }, { id: 2, name: 'Dungeon' }],
        commonEvents: [null, null, null, {
            id: 3, name: 'Heal',
            list: [
                { code: 126, indent: 0, parameters: [1, 0, 0, 1] },
                { code: 111, indent: 0, parameters: [8, 1] }
            ]
        }],
        mapInfos: [null, { id: 1, name: 'Town' }, { id: 2, name: 'Cave' }]
    };
    const system = {
        equipTypes: ['', 'Weapon', 'Shield', 'Head', 'Body', 'Accessory'],
        partyMembers: [1],
        rrCommonEventHooks: { preBattle: 3 }
    };
    const db = {
        data,
        mutationGeneration: 0,
        getSystem: () => system,
        getClass: id => data.classes[id] || null
    };
    return { db, data, system };
}

test('findMapReferences tracks map tilesets, encounters, page conditions, and event commands across open map and disk', () => {
    const { db } = createFixture();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-refsync-'));
    try {
        const dataDir = path.join(tmpDir, 'data');
        fs.mkdirSync(dataDir);
        const map2Disk = {
            tilesetId: 2,
            encounterList: [{ troopId: 1, weight: 5, regionSet: [] }],
            events: [null, {
                id: 1, name: 'Merchant',
                pages: [{
                    conditions: { itemValid: true, itemId: 1, actorValid: false },
                    list: [
                        { code: 117, indent: 0, parameters: [3] },
                        { code: 126, indent: 0, parameters: [1, 0, 0, 2] },
                        { code: 302, indent: 0, parameters: [0, 1, 0, 0, false] }
                    ]
                }]
            }]
        };
        fs.writeFileSync(path.join(dataDir, 'Map002.json'), JSON.stringify(map2Disk));

        const currentMap = {
            id: 1,
            tilesetId: 1,
            encounterList: [],
            events: [null, {
                id: 2, name: 'Guard',
                pages: [{
                    conditions: { itemValid: false, actorValid: true, actorId: 1 },
                    list: [{ code: 117, indent: 0, parameters: [3] }]
                }]
            }]
        };

        const finder = new DatabaseReferenceFinder(db);
        const ceRefs = finder.findMapReferences('commonEvents', 3, { projectPath: tmpDir, currentMap, fs, path });
        assert.equal(ceRefs.length, 2);
        assert.deepEqual(ceRefs.map(r => `${r.mapName}:${r.eventName}:${r.where}`).sort(), [
            'Cave:Merchant:Common Event',
            'Town:Guard:Common Event'
        ]);

        const itemRefs = finder.findMapReferences('items', 1, { projectPath: tmpDir, currentMap, fs, path });
        assert.equal(itemRefs.length, 3);
        assert.deepEqual(itemRefs.map(r => r.where).sort(), ['Change Items', 'Page condition', 'Shop Processing']);

        const tilesetRefs = finder.findMapReferences('tilesets', 2, { projectPath: tmpDir, currentMap, fs, path });
        assert.equal(tilesetRefs.length, 1);
        assert.equal(tilesetRefs[0].mapId, 2);
        assert.equal(tilesetRefs[0].where, 'Tileset');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('remapReferences updates database records, Common Event Hooks, open map, and disk maps cleanly with dryRun support', () => {
    const { db, data, system } = createFixture();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-refremap-'));
    try {
        const dataDir = path.join(tmpDir, 'data');
        fs.mkdirSync(dataDir);
        const map2Path = path.join(dataDir, 'Map002.json');
        fs.writeFileSync(map2Path, JSON.stringify({
            tilesetId: 2,
            encounterList: [],
            events: [null, {
                id: 1, name: 'Sign',
                pages: [{
                    conditions: { itemValid: true, itemId: 1 },
                    list: [
                        { code: 117, indent: 0, parameters: [3] },
                        { code: 126, indent: 0, parameters: [1, 0, 0, 1] }
                    ]
                }]
            }]
        }));
        const currentMap = {
            id: 1,
            tilesetId: 1,
            encounterList: [],
            events: [null, {
                id: 1, name: 'NPC',
                pages: [{ conditions: {}, list: [{ code: 117, indent: 0, parameters: [3] }] }]
            }]
        };

        const finder = new DatabaseReferenceFinder(db);
        const mapOpts = { projectPath: tmpDir, currentMap, fs, path, includeMaps: true };

        // Dry run counts accurately without modifying anything.
        const preview = finder.remapReferences('commonEvents', 3, 9, { ...mapOpts, dryRun: true });
        assert.equal(preview.databaseChanges, 3, 'skill effect + troop command + system hook');
        assert.equal(preview.mapChanges, 2, 'Map001 event + Map002 event');
        assert.deepEqual(preview.mapsTouched.sort((a, b) => a - b), [1, 2]);
        assert.equal(system.rrCommonEventHooks.preBattle, 3, 'dryRun must not mutate');
        assert.equal(currentMap.events[1].pages[0].list[0].parameters[0], 3, 'dryRun must not mutate open map');

        // Apply remap.
        const applied = finder.remapReferences('commonEvents', 3, 9, mapOpts);
        assert.deepEqual(applied, preview);
        assert.equal(data.skills[5].effects[1].dataId, 9);
        assert.equal(data.troops[1].pages[0].list[0].parameters[0], 9);
        assert.equal(system.rrCommonEventHooks.preBattle, 9);
        assert.equal(currentMap.events[1].pages[0].list[0].parameters[0], 9);
        const savedMap2 = JSON.parse(fs.readFileSync(map2Path, 'utf8'));
        assert.equal(savedMap2.events[1].pages[0].list[0].parameters[0], 9);
        assert.equal(db.mutationGeneration, 1);

        // Now remap Item #1 -> #15 across database + map conditions + commands.
        const itemResult = finder.remapReferences('items', 1, 15, mapOpts);
        assert.equal(itemResult.databaseChanges, 4, 'enemy drop + troop shop + CE change item + CE branch');
        assert.equal(itemResult.mapChanges, 2, 'Map002 page condition + change item');
        assert.equal(data.enemies[2].dropItems[0].dataId, 15);
        assert.equal(data.commonEvents[3].list[0].parameters[0], 15);
        assert.equal(data.commonEvents[3].list[1].parameters[1], 15);
        const savedMap2After = JSON.parse(fs.readFileSync(map2Path, 'utf8'));
        assert.equal(savedMap2After.events[1].pages[0].conditions.itemId, 15);
        assert.equal(savedMap2After.events[1].pages[0].list[1].parameters[0], 15);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('remapCommandParameters supports collision-free swap mode', () => {
    const cmds = [
        { code: 117, parameters: [3] },
        { code: 117, parameters: [7] },
        { code: 117, parameters: [5] }
    ];
    let total = 0;
    for (const cmd of cmds) {
        total += DatabaseReferenceFinder.remapCommandParameters(cmd.code, cmd.parameters, 'commonEvents', 3, 7, { swap: true });
    }
    assert.equal(total, 2);
    assert.equal(cmds[0].parameters[0], 7);
    assert.equal(cmds[1].parameters[0], 3);
    assert.equal(cmds[2].parameters[0], 5);
});
