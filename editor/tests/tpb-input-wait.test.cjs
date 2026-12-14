'use strict';
// Time Progress (Wait): the next actor's commands open once the action under way has played out (owner, 2026-12-13:
// the next battler's command window popped up mid-attack when two turns came close). Active keeps the engine's way.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime/reactor_managers.js'), 'utf8');
const method = name => { const start = source.indexOf(`BattleManager.${name} = function`); return source.slice(start, source.indexOf('\n};', start) + 3); };

function manager({ active = false, phase = 'turn', subject = null, busy = false } = {}) {
    const BattleManager = { _phase: phase, _subject: subject, opened: 0, isActiveTpb: () => active, isBusy: () => busy,
        isPartyTpbInputtable: () => true, selectNextCommand() { this.opened++; } };
    new Function('BattleManager', method('checkTpbInputOpen') + method('isTpbActionPlaying'))(BattleManager);
    return BattleManager;
}

test('in Wait mode the next commands wait for the action under way', () => {
    for (const playing of [{ phase: 'action' }, { subject: {} }, { busy: true }]) {
        const m = manager(playing); m.checkTpbInputOpen();
        assert.equal(m.opened, 0, JSON.stringify(playing));
    }
    const idle = manager(); idle.checkTpbInputOpen();
    assert.equal(idle.opened, 1, 'nothing playing: they open');
});

test('Active opens them as the engine does, an action playing or not', () => {
    const m = manager({ active: true, phase: 'action', subject: {} }); m.checkTpbInputOpen();
    assert.equal(m.opened, 1);
});
