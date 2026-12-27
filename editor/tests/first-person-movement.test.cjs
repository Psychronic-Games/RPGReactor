const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const reactor3dSource = fs.readFileSync(path.join(root, 'runtime/reactor_3d.js'), 'utf8');

function createFirstPersonHarness({ passable = () => true, onMoveStraight = null } = {}) {
    const keyListeners = {};
    const ctx = {
        console,
        Math,
        Number,
        Boolean,
        Array,
        Object,
        Set,
        Map,
        WeakMap,
        RegExp,
        Error,
        TypeError,
        Promise,
        setTimeout,
        clearTimeout,
        requestAnimationFrame: () => 0,
        window: {
            addEventListener(type, fn) { (keyListeners[type] ||= []).push(fn); },
            removeEventListener() {},
            innerWidth: 1280,
            innerHeight: 720
        },
        document: {
            addEventListener(type, fn) { (keyListeners[type] ||= []).push(fn); },
            removeEventListener() {},
            pointerLockElement: null
        },
        Input: { dir4: 0, dir8: 0, isPressed: () => false },
        SceneManager: { _scene: { _spriteset: { _reactor3d: { cameraCurrent: { yaw: 0 } } } } },
        $dataMap: { width: 20, height: 20, note: '<3d>', reactor3d: { mode: '3d', camera: { mode: 'firstPerson', yaw: 0, pitch: 0 } } },
        $gameMap: {
            _reactorCamera3d: { mode: 'firstPerson', yaw: 0, pitch: 0, distance: 0, fov: 70 },
            isLoopHorizontal: () => false,
            isLoopVertical: () => false,
            isAnyEventStarting: () => false,
            setup() {}
        },
        $gameSystem: {},
        $gameParty: { inBattle: () => false },
        $gameTemp: { isDestinationValid: () => false, clearDestination() {} },
        DataManager: { setupNewGame() {}, extractSaveContents() {} },
        Game_Map: function() {},
        Game_Interpreter: function() {},
        Game_Player: function() {}
    };
    ctx.Game_Map.prototype.setup = function() {};
    ctx.Game_Interpreter.prototype.updateWaitMode = function() { return false; };
    ctx.Game_Player.prototype = {
        x: 5,
        y: 5,
        _realX: 5,
        _realY: 5,
        _direction: 8,
        _stopCount: 5,
        _bushRefreshed: 0,
        _stopResets: 0,
        canMove: () => true,
        isMoving() { return this._realX !== this.x || this._realY !== this.y; },
        isInVehicle: () => false,
        isMoveRouteForcing: () => false,
        isTransferring: () => false,
        isJumping: () => false,
        distancePerFrame: () => 0.0625,
        canPass(x, y, d) { return passable(x, y, d); },
        canPassDiagonally(x, y, h, v) { return passable(x, y, h) && passable(x, y, v); },
        moveStraight(d) {
            if (onMoveStraight && onMoveStraight.call(this, d)) return;
            if (!this.canPass(this.x, this.y, d)) return;
            if (d === 6) this.x += 1;
            else if (d === 4) this.x -= 1;
            else if (d === 2) this.y += 1;
            else if (d === 8) this.y -= 1;
        },
        moveDiagonally(h, v) {
            this.moveStraight(h);
            this.moveStraight(v);
        },
        direction() { return this._direction; },
        setDirection(d) { this._direction = d; },
        resetStopCount() { this._stopCount = 0; this._stopResets++; },
        refreshBushDepth() { this._bushRefreshed++; },
        updateAnimation() {},
        updateNonmoving() {},
        moveByInput() {}
    };
    ctx.globalThis = ctx;
    ctx.self = ctx;

    vm.createContext(ctx);
    vm.runInContext(reactor3dSource, ctx, { filename: 'reactor_3d.js' });
    // Hooks install on load; seed first-person look at yaw=0 (facing north)
    const player = Object.create(ctx.Game_Player.prototype);
    ctx.$gamePlayer = player;
    ctx.Reactor3D.Camera.resolve(
        ctx.$gameMap._reactorCamera3d,
        { playerDirection: () => 8, playerPosition: () => ({ x: player.x, y: player.y, elevation: 0, direction: 8 }) }
    );

    const press = (code, down) => {
        const list = keyListeners[down ? 'keydown' : 'keyup'] || [];
        for (const fn of list) fn({ code, target: { tagName: 'CANVAS' }, preventDefault() {} });
    };
    return { ctx, player, press };
}

test('PR #129 fix: first-person walking stops with wall clearance inset (no wall clipping)', () => {
    const { player, press } = createFirstPersonHarness({
        passable: (x, y, d) => !(x === 5 && d === 6) // wall directly east of x=5
    });
    press('KeyD', true); // strafe east into wall
    for (let i = 0; i < 20; i++) player.moveByInput();
    assert.equal(player.x, 5);
    assert.ok(player._realX <= 5.25 + 1e-6, `Expected _realX <= 5.25 (wall clearance), got ${player._realX}`);
    assert.ok(player._realX >= 5.24, `Expected player to reach wall inset 5.25, got ${player._realX}`);
});

test('PR #129 fix: walking west across exact -0.5 seam keeps Math.floor(_realX + 0.5) === x', () => {
    const { player, press } = createFirstPersonHarness();
    press('KeyA', true); // strafe west: 8 * 0.0625 = 0.5000 exact!
    for (let i = 0; i < 12; i++) {
        player.moveByInput();
        assert.equal(
            Math.floor(player._realX + 0.5),
            player.x,
            `Frame ${i}: _realX=${player._realX} must sample logical tile x=${player.x}`
        );
    }
    assert.equal(player.x, 4);
    assert.ok(player._stopResets > 0, 'walking must reset _stopCount so walk pattern animates');
    assert.ok(player._bushRefreshed > 0, 'crossing a tile must refresh bush depth');
    assert.equal(player._rrFirstPersonWalking, true);
});

test('PR #129 fix: same-map wall opening synchronous relocation is preserved and not overwritten', () => {
    const { player, press } = createFirstPersonHarness({
        passable: (x, y, d) => !(x === 5 && d === 6),
        onMoveStraight(d) {
            if (d === 6 && this.x === 5) {
                // Simulate arriveByOpening synchronous locate(14, 9)
                this.x = 14; this.y = 9;
                this._realX = 14; this._realY = 9;
                return true;
            }
            return false;
        }
    });
    press('KeyD', true);
    for (let i = 0; i < 10; i++) player.moveByInput();
    assert.equal(player.x, 14);
    assert.equal(player.y, 9);
    assert.ok(Math.abs(player._realX - 14) < 0.6, `Expected _realX near destination 14, got ${player._realX}`);
    assert.ok(Math.abs(player._realY - 9) < 0.6, `Expected _realY near destination 9, got ${player._realY}`);
});

test('PR #129 fix: extractSaveContents re-centers off-center first-person saves to avoid reload slide', () => {
    const { ctx, player } = createFirstPersonHarness();
    player.x = 5; player.y = 5;
    player._realX = 5.2; player._realY = 4.8;
    ctx.DataManager.extractSaveContents({});
    assert.equal(player._realX, 5);
    assert.equal(player._realY, 5);
});

test('crossing a tile parallel to a wall preserves clearance on the side of the new tile', () => {
    const { player, press } = createFirstPersonHarness({ passable: (x, y, d) => !(x === 5 && y === 4 && d === 6) });
    press('KeyD', true);
    for (let i = 0; i < 7; i++) player.moveByInput();
    press('KeyD', false);
    assert.equal(player._realX, 5.4375);
    press('KeyW', true);
    for (let i = 0; i < 9; i++) player.moveByInput();
    assert.equal(player.y, 4);
    assert.equal(player._realX, 5.25);
});
