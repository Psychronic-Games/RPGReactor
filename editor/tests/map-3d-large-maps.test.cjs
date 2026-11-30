'use strict';
// The 3D map view opens a map of any size the Map Properties allow, however many tiles it has (MapEditor3D
// `previewBudgetError`). Its 40,000-cell and 400,000-quad caps refused maps far lighter than ones they let in:
// measured in the editor (2026-11-28), a 512 x 512 map of terrain opened in 2.7 s with 151,000 triangles and a
// 500 x 500 map of the first Reactor room's tiles in 4.2 s with 939,000, while North Haven (200 x 200) took 13.6 s
// with 6 million.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'MapEditor3D.js'), 'utf8');
const body = source.slice(source.indexOf('    previewBudgetError(mapData) {'), source.indexOf('\n    }\n', source.indexOf('    previewBudgetError(mapData) {')));

test('the 3D map view refuses only a map with no size, never one for its size or its tiles', () => {
    assert.ok(body.length > 0, 'the check is there');
    const check = new Function('mapData', body.slice(body.indexOf('{') + 1));
    assert.equal(check({ width: 512, height: 512, data: new Array(512 * 512 * 6).fill(2816) }), '', 'the largest map, tiled all over');
    assert.equal(check({ width: 240, height: 240, data: [] }), '');
    assert.notEqual(check({ width: 0, height: 10 }), '', 'no size');
    assert.doesNotMatch(body, /too large|too much/i);
});
