// A battler state's animation (a Show Animation step in the state's Battler Motion sequence, an aura) lasts while the
// state does: an action or a reaction that cuts the sequence short holds it, the sequence's next play takes it back
// instead of starting it again, and it plays out (Sprite_Animation.release) when the state goes or the battler falls.
// The battle's end still cuts it.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const runtime = process.env.RR_FLOW_RUNTIME || path.join(__dirname, '../../runtime');
const B = require(path.join(runtime, 'reactor_battle_data.js'));

function harness() {
    const queue = [], requests = [];
    const $gameTemp = { _animationQueue: queue, requestAnimation(targets, animationId) { const request = { targets, animationId }; queue.push(request); requests.push(request); } };
    const states = new Set();
    const enemy = { get _states() { return [...states]; }, enemyId: () => 1, isActor: () => false, isEnemy: () => true, states: () => [...states].map(id => ({ id })), isStateAffected: id => states.has(id),
        isDead: () => false, isHidden: () => false };
    const sprite = { _enemy: enemy, x: 0, y: 0, _homeX: 0, _homeY: 0, _offsetX: 0, _offsetY: 0, rotation: 0, opacity: 255, scale: { x: 1, y: 1, set() {} } };
    const ss = { _animationSprites: [], battlerSprites: () => [sprite], findTargetSprite: b => (b === enemy ? sprite : null), removeAnimation(s) { this._animationSprites.splice(this._animationSprites.indexOf(s), 1); s.removed = true; } };
    const context = { ReactorBattleData: B, console, DataManager: { isDatabaseLoaded: () => true }, $gameTemp, $dataAnimations: [null, { id: 1, effectName: 'aura' }],
        SceneManager: { _scene: { _spriteset: ss } }, BattleManager: {}, PluginManager: { _scripts: [] } };
    vm.runInNewContext(fs.readFileSync(path.join(runtime, 'reactor_battle_presentation.js'), 'utf8'), context);
    const P = context.ReactorBattlePresentation;
    P.settings = B.empty(); P.settings.states = { 11: { reaction: { mode: 'sequence', sequenceId: 1 } } };
    P.sequences = [null, { id: 1, version: 1, purpose: 'motion', steps: [B.step('animation', { role: 'user', animationId: 1, waitForCompletion: true, duration: 1 })] }];
    // The spriteset takes a queued request and makes its effect sprite (Spriteset_Base.createAnimation, as installSequenceAnimations wraps it).
    const create = () => { while (queue.length) { const request = queue.shift(), ticket = request._reactorSequenceMedia;
        const effect = { playing: true, released: 0, isPlaying() { return this.playing; }, release() { this.released++; } };
        ss._animationSprites.push(effect); ticket.pending = false; ticket.sprites = [effect]; } };
    const update = () => { P.updateStates(ss); create(); };
    return { P, ss, sprite, enemy, states, requests, update };
}

test('resolveStateBinding names the state whose record gave the sequence; resolveState is unchanged', () => {
    const settings = B.empty(), seq = { id: 3, version: 1, purpose: 'motion', steps: [B.step('wait', { duration: 2 })] };
    settings.states = { 7: { reaction: { mode: 'sequence', sequenceId: 3 } } };
    settings.enemies = { 2: { states: { idle: { mode: 'sequence', sequenceId: 3 } } } };
    const sequences = [null, null, null, seq];
    assert.deepEqual({ ...B.resolveStateBinding(settings, sequences, 'enemies', 2, 'idle', 0, null, [7]), sequence: null }, { sequence: null, stateId: 7, sequenceId: 3 });
    assert.equal(B.resolveStateBinding(settings, sequences, 'enemies', 2, 'idle', 0, null, []).stateId, 0);
    assert.equal(B.resolveState(settings, sequences, 'enemies', 2, 'idle', 0, null, [7]), seq);
    assert.equal(B.resolveState(settings, sequences, 'enemies', 2, 'guard', 0, null, [7]), null);
});

test("an action cutting the state's sequence short holds its animation, and the next play takes it back", () => {
    const h = harness();
    h.states.add(11); h.update(); h.update();
    assert.equal(h.requests.length, 1);
    const effect = h.ss._animationSprites[0];
    h.P.cancelStates(h.ss);                          // BattleManager.startAction
    assert.equal(effect.released, 0, 'not played out'); assert.ok(!effect.removed, 'not cut');
    assert.equal(h.sprite._rrHeldAnimations.size, 1);
    h.update(); h.update();
    assert.equal(h.requests.length, 1, 'no second animation');
    assert.equal(h.sprite._rrHeldAnimations.size, 0, 'taken back by the new play');
    h.enemy._rrReaction = 'damage'; h.update(); h.update(); h.update();
    assert.equal(h.requests.length, 1, 'a reaction does not restart it either');
    assert.equal(effect.released, 0);
});

test('the state going, or the battler falling, plays the animation out instead of cutting it', () => {
    const h = harness();
    h.states.add(11); h.update(); h.update();
    const first = h.ss._animationSprites[0];
    h.states.delete(11); h.update();
    assert.equal(first.released, 1); assert.ok(!first.removed);
    // Added again while the first still plays out: a new one starts; the first is left to end.
    h.states.add(11); h.update(); h.update();
    assert.equal(h.requests.length, 2);
    const second = h.ss._animationSprites[1];
    h.enemy.isDead = () => true; h.states.clear(); h.update();
    assert.equal(second.released, 1); assert.ok(!second.removed);
    // Held over an action and then the battler falls: still played out.
    const g = harness();
    g.states.add(11); g.update(); g.update();
    g.P.cancelStates(g.ss); g.enemy.isDead = () => true; g.update();
    assert.equal(g.ss._animationSprites[0].released, 1);
});

test("the battle's end cuts a state's animation, held or playing", () => {
    const h = harness();
    h.states.add(11); h.update(); h.update();
    h.P.cancelStates(h.ss, true);                    // BattleManager.endBattle, Scene_Battle.terminate
    assert.ok(h.ss._animationSprites.length === 0, 'removed from the spriteset');
    const g = harness();
    g.states.add(11); g.update(); g.update();
    g.P.cancelStates(g.ss); g.P.cancelStates(g.ss, true);
    assert.equal(g.ss._animationSprites.length, 0);
    assert.equal(g.sprite._rrHeldAnimations.size, 0);
});
