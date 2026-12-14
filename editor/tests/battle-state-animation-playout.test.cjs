// A battler state's animation (a Show Animation step in the state's Battler Motion sequence, an aura) lasts while the
// state does: an action or a reaction that cuts the sequence short holds it, the sequence's next play takes it back
// instead of starting it again, and it plays out (Sprite_Animation.release) when the state goes or the battler falls.
// The battle's end still cuts it. A sequence cut short resumes: what it had already played (a start piece before the
// loop, a sound) is not played again until the state is added again.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const runtime = process.env.RR_FLOW_RUNTIME || path.join(__dirname, '../../runtime');
const B = require(path.join(runtime, 'reactor_battle_data.js'));

function harness(steps) {
    const queue = [], requests = [], sounds = [];
    const $gameTemp = { _animationQueue: queue, requestAnimation(targets, animationId) { const request = { targets, animationId }; queue.push(request); requests.push(request); } };
    const states = new Set();
    const enemy = { get _states() { return [...states]; }, enemyId: () => 1, isActor: () => false, isEnemy: () => true, states: () => [...states].map(id => ({ id })), isStateAffected: id => states.has(id),
        isDead: () => false, isHidden: () => false };
    const sprite = { _enemy: enemy, x: 0, y: 0, _homeX: 0, _homeY: 0, _offsetX: 0, _offsetY: 0, rotation: 0, opacity: 255, scale: { x: 1, y: 1, set() {} } };
    const ss = { _animationSprites: [], battlerSprites: () => [sprite], findTargetSprite: b => (b === enemy ? sprite : null), removeAnimation(s) { this._animationSprites.splice(this._animationSprites.indexOf(s), 1); s.removed = true; } };
    const context = { ReactorBattleData: B, console, DataManager: { isDatabaseLoaded: () => true }, $gameTemp, $dataAnimations: [null, { id: 1, effectName: 'aura' }, { id: 2, effectName: 'start' }],
        AudioManager: { _seBuffers: [], playSe(audio) { sounds.push(audio.name); } },
        SceneManager: { _scene: { _spriteset: ss } }, BattleManager: {}, PluginManager: { _scripts: [] } };
    vm.runInNewContext(fs.readFileSync(path.join(runtime, 'reactor_battle_presentation.js'), 'utf8'), context);
    const P = context.ReactorBattlePresentation;
    P.settings = B.empty(); P.settings.states = { 11: { reaction: { mode: 'sequence', sequenceId: 1 } } };
    P.sequences = [null, { id: 1, version: 1, purpose: 'motion', steps: steps || [B.step('animation', { role: 'user', animationId: 1, waitForCompletion: true, duration: 1 })] }];
    // The spriteset takes a queued request and makes its effect sprite (Spriteset_Base.createAnimation, as installSequenceAnimations wraps it).
    const create = () => { while (queue.length) { const request = queue.shift(), ticket = request._reactorSequenceMedia;
        const effect = { playing: true, released: 0, isPlaying() { return this.playing; }, release() { this.released++; } };
        ss._animationSprites.push(effect); ticket.pending = false; ticket.sprites = [effect]; } };
    const update = () => { P.updateStates(ss); create(); };
    return { P, ss, sprite, enemy, states, requests, sounds, update };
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

// A start piece (a one-shot animation and a sound) before the looping aura, both waited on.
const startThenLoop = () => [B.step('sound', { audio: { name: 'chime', volume: 90, pitch: 100, pan: 0 } }),
    B.step('animation', { role: 'user', animationId: 2, waitForCompletion: true, duration: 1 }),
    B.step('animation', { role: 'user', animationId: 1, waitForCompletion: true, duration: 1 })];
const ids = h => h.requests.map(r => r.animationId).join(',');
const run = (h, n) => { for (let i = 0; i < n; i++) h.update(); };

test("a state's sequence cut short resumes: its start piece and sound are not played again while the state lasts", () => {
    const h = harness(startThenLoop());
    h.states.add(11); run(h, 2);
    assert.equal(ids(h), '2'); assert.deepEqual(h.sounds, ['chime']);
    h.ss._animationSprites[0].playing = false; run(h, 2);               // the start piece ends; the loop starts
    assert.equal(ids(h), '2,1');
    const loop = h.ss._animationSprites.at(-1);
    h.P.cancelStates(h.ss); run(h, 3);                                  // an action starts, and the sequence plays again
    assert.equal(ids(h), '2,1', 'neither the start piece nor the loop started again');
    assert.deepEqual(h.sounds, ['chime']);
    assert.equal(h.sprite._rrHeldAnimations.size, 0, 'the loop taken back');
    h.enemy._rrReaction = 'damage'; run(h, 3);                          // a hit, then a second action
    h.P.cancelStates(h.ss); run(h, 3);
    assert.equal(ids(h), '2,1'); assert.deepEqual(h.sounds, ['chime']);
    assert.equal(loop.released, 0, 'the loop runs on'); assert.ok(!loop.removed);
    h.states.delete(11); run(h, 1);                                     // removed: the loop plays out
    assert.equal(loop.released, 1);
    assert.equal(h.sprite._rrStateResume, null);
    h.states.add(11); run(h, 2);                                        // added again: the start piece plays again
    assert.equal(ids(h), '2,1,2'); assert.deepEqual(h.sounds, ['chime', 'chime']);
});

test('a start piece cut short is taken back, and the loop follows it once it ends', () => {
    const h = harness(startThenLoop());
    h.states.add(11); run(h, 2);
    const start = h.ss._animationSprites[0];
    h.P.cancelStates(h.ss); run(h, 3);
    assert.equal(ids(h), '2', 'the start piece goes on, not started again');
    assert.equal(start.released, 0);
    h.P.cancelStates(h.ss); run(h, 3);                                  // cut again before it ends
    assert.equal(ids(h), '2');
    start.playing = false; run(h, 2);
    assert.equal(ids(h), '2,1'); assert.deepEqual(h.sounds, ['chime']);
});

test('a state sequence that ends by itself plays all of it when it repeats; the battle\'s end forgets what was played', () => {
    const h = harness([B.step('animation', { role: 'user', animationId: 2, waitForCompletion: true, duration: 1 })]);
    h.states.add(11); run(h, 2);
    h.ss._animationSprites[0].playing = false; run(h, 3);
    assert.equal(ids(h), '2,2', 'a sequence without a loop repeats as written');
    const g = harness(startThenLoop());
    g.states.add(11); run(g, 2);
    g.P.cancelStates(g.ss);
    assert.ok(g.sprite._rrStateResume);
    g.P.cancelStates(g.ss, true);
    assert.equal(g.sprite._rrStateResume, null);
});
