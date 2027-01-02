'use strict';
// A test runs the code and checks what comes out. It does not look for a line of our own source: of the 26 failures on
// 2027-01-02, one was a bug and eight were tests of wording. The files written before this rule are listed with how many
// such checks they hold (source-match-allowed.json). A count may only go down, and no new file may have any.
// After taking some out: node tests/tests-check-behaviour.test.cjs --lower
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { sourceMatches } = require('./helpers/source-match-audit.cjs');

const list = path.join(__dirname, 'source-match-allowed.json');
const counts = () => Object.fromEntries(fs.readdirSync(__dirname).filter(name => name.endsWith('.test.cjs') && name !== path.basename(__filename)).sort()
    .map(name => [name, sourceMatches(fs.readFileSync(path.join(__dirname, name), 'utf8'))]).filter(([, count]) => count > 0));

if (process.argv.includes('--lower')) {
    const held = JSON.parse(fs.readFileSync(list, 'utf8')), now = counts();
    const lowered = Object.fromEntries(Object.entries(held).filter(([name]) => now[name]).map(([name, count]) => [name, Math.min(count, now[name])]));
    fs.writeFileSync(list, JSON.stringify(lowered, null, 1) + '\n');
} else {
    test('no test gains a check of how our code is worded', () => {
        const allowed = JSON.parse(fs.readFileSync(list, 'utf8'));
        const over = Object.entries(counts()).filter(([name, count]) => count > (allowed[name] || 0)).map(([name, count]) => `${name}: ${count}, ${allowed[name] || 0} allowed`);
        assert.deepEqual(over, [], 'run the code and check its result instead of looking for a line of it:\n' + over.join('\n'));
    });

    test('the count tells a check of wording from a check of a result', () => {
        const head = "const src = fs.readFileSync(path.join(root, 'runtime', 'reactor_3d.js'), 'utf8');\nconst part = src.slice(1);\n";
        for (const line of ['assert.match(src, /a = b/);', 'assert.doesNotMatch(part, /a/);', "assert.ok(src.includes('a = b'));", 'assert.ok(/a = b/.test(part));',
            "assert.match(fs.readFileSync('x/styles.css', 'utf8'), /a/);"]) assert.equal(sourceMatches(head + line), 1, line);
        for (const line of ['assert.match(run(src).message, /a/);', 'assert.match(error.message, /a/);', 'assert.ok(made.includes(4));', 'assert.equal(run(part), 3);']) assert.equal(sourceMatches(head + line), 0, line);
    });
}
