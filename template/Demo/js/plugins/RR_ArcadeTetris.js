/*:
 * @target Reactor
 * @plugindesc Classic Tetris for the RPG Reactor arcade. Stack falling blocks to clear lines.
 * @author Psychronic
 * @url https://psychronic.itch.io/rpg-reactor
 *
 * @param dropRate
 * @text Drop Rate (frames)
 * @desc How many frames between each automatic drop. Lower is faster.
 * @type number
 * @min 10
 * @max 120
 * @default 60
 *
 * @param cellSize
 * @text Cell Size (pixels)
 * @desc The size of each grid cell in pixels.
 * @type number
 * @min 10
 * @max 40
 * @default 24
 *
 * @param bgm
 * @text Background Music
 * @desc The music that plays during the game. Leave empty for no music.
 * @type file
 * @dir audio/bgm
 *
 * @param seLineClear
 * @text Line Clear Sound
 * @desc The sound effect that plays when a line is cleared. Leave empty for no sound.
 * @type file
 * @dir audio/se
 *
 * @param seGameOver
 * @text Game Over Sound
 * @desc The sound effect that plays when the game is over. Leave empty for no sound.
 * @type file
 * @dir audio/se
 *
 * @param seMove
 * @text Piece Move Sound
 * @desc The sound effect that plays when the piece is moved. Leave empty for no sound.
 * @type file
 * @dir audio/se
 *
 * @help
 * RR_ArcadeTetris.js - classic Tetris for the RPG Reactor arcade.
 *
 * Controls:
 *   - Left/Right arrows: move the piece.
 *   - Down arrow: soft drop (move down faster).
 *   - Up arrow or Space: rotate the piece.
 *   - Escape: quit the game.
 *
 * Requires RR_Arcade.js to be loaded first. Enable it in the Plugin Manager.
 */
(() => {
    'use strict';
    const NAME = 'RR_ArcadeTetris';
    const params = PluginManager.parameters(NAME);
    const dropRate = Math.max(10, Number(params.dropRate) || 60);
    const cellSize = Math.max(10, Number(params.cellSize) || 24);
    const bgmFile = String(params.bgm || '').trim();
    const seLineClear = String(params.seLineClear || '').trim();
    const seGameOver = String(params.seGameOver || '').trim();
    const seMove = String(params.seMove || '').trim();

    // Check that the framework exists.
    if (!window.RR_Arcade) {
        console.warn('RR_ArcadeTetris: RR_Arcade framework not loaded. Enable RR_Arcade.js first.');
        return;
    }

    // The tetromino definitions: each is an array of [x, y] coordinates.
    const TETROMINOES = {
        I: [[0, 0], [1, 0], [2, 0], [3, 0]],
        O: [[0, 0], [1, 0], [0, 1], [1, 1]],
        T: [[0, 0], [1, 0], [2, 0], [1, 1]],
        L: [[0, 0], [0, 1], [0, 2], [1, 2]],
        J: [[1, 0], [1, 1], [1, 2], [0, 2]],
        S: [[1, 0], [2, 0], [0, 1], [1, 1]],
        Z: [[0, 0], [1, 0], [1, 1], [2, 1]]
    };

    // The colors for each tetromino.
    const COLORS = {
        I: 0x00E5FF, // cyan
        O: 0xFFD500, // yellow
        T: 0xB388FF, // purple
        L: 0xFF9100, // orange
        J: 0x2979FF, // blue
        S: 0x00E676, // green
        Z: 0xFF1744  // red
    };

    // The grid dimensions.
    const GRID_WIDTH = 10;
    const GRID_HEIGHT = 20;

    // Visual constants.
    const BG_COLOR = 0x0a0a12;          // deep space blue-black
    const FIELD_BG = 0x141428;           // slightly lighter play field
    const BORDER_COLOR = 0x4a4a8a;       // muted purple-blue border
    const GRID_LINE_COLOR = 0x2a2a4a;    // subtle grid lines
    const BORDER_THICKNESS = 4;

    // The Tetris scene class.
    function TetrisScene() {
        this.initialize(...arguments);
    }
    TetrisScene.prototype = Object.create(RR_Arcade.Scene.prototype);
    TetrisScene.prototype.constructor = TetrisScene;

    TetrisScene.prototype.initialize = function () {
        RR_Arcade.Scene.prototype.initialize.call(this);
        this._gameName = 'tetris';
        this._grid = [];
        this._piece = null;
        this._pieceType = null;
        this._pieceX = 0;
        this._pieceY = 0;
        this._pieceColor = 0;
        this._dropCounter = 0;
        this._softDrop = false;
    };

    TetrisScene.prototype.create = function () {
        RR_Arcade.Scene.prototype.create.call(this);

        // Play the background music if specified.
        if (bgmFile) {
            AudioManager.playBgm({ name: bgmFile });
        }

        // Initialize the grid.
        this._grid = [];
        for (let y = 0; y < GRID_HEIGHT; y++) {
            this._grid[y] = [];
            for (let x = 0; x < GRID_WIDTH; x++) {
                this._grid[y][x] = 0;
            }
        }

        // Dimensions of the play field.
        const fieldWidth = GRID_WIDTH * cellSize;
        const fieldHeight = GRID_HEIGHT * cellSize;

        // Set up the game area container.
        this._gameArea = new PIXI.Container();
        this._gameContainer.addChild(this._gameArea);

        // --- Background (fills the whole screen) ---
        const bg = new PIXI.Graphics();
        bg.rect(0, 0, Graphics.width, Graphics.height).fill(BG_COLOR);
        this._gameContainer.addChildAt(bg, 0);

        // --- Play field background ---
        const fieldBg = new PIXI.Graphics();
        fieldBg.rect(0, 0, fieldWidth, fieldHeight).fill(FIELD_BG);
        this._gameArea.addChild(fieldBg);

        // --- Subtle grid lines ---
        const gridLines = new PIXI.Graphics();
        gridLines.beginPath();
        for (let x = 0; x <= GRID_WIDTH; x++) {
            gridLines.moveTo(x * cellSize, 0).lineTo(x * cellSize, fieldHeight);
        }
        for (let y = 0; y <= GRID_HEIGHT; y++) {
            gridLines.moveTo(0, y * cellSize).lineTo(fieldWidth, y * cellSize);
        }
        gridLines.stroke({ width: 1, color: GRID_LINE_COLOR, alpha: 0.5 });
        this._gameArea.addChild(gridLines);

        // --- Border around the play field ---
        const border = new PIXI.Graphics();
        border.rect(-BORDER_THICKNESS, -BORDER_THICKNESS,
            fieldWidth + BORDER_THICKNESS * 2, fieldHeight + BORDER_THICKNESS * 2
        ).stroke({ width: BORDER_THICKNESS, color: BORDER_COLOR });
        this._gameArea.addChild(border);

        // --- Cell containers (above the background, below nothing) ---
        this._cells = [];
        for (let y = 0; y < GRID_HEIGHT; y++) {
            this._cells[y] = [];
            for (let x = 0; x < GRID_WIDTH; x++) {
                const cell = new PIXI.Container();
                cell.x = x * cellSize;
                cell.y = y * cellSize;
                this._gameArea.addChild(cell);
                this._cells[y][x] = cell;
            }
        }

        // Position the play field: centered horizontally, below the score window.
        this._gameArea.x = Math.floor((Graphics.width - fieldWidth) / 2);
        this._gameArea.y = 70;

        // Spawn the first piece.
        this.spawnPiece();
    };

    TetrisScene.prototype.spawnPiece = function () {
        // Randomly choose a tetromino.
        const types = Object.keys(TETROMINOES);
        this._pieceType = types[Math.floor(Math.random() * types.length)];
        this._piece = TETROMINOES[this._pieceType].map(coord => coord.slice());
        this._pieceColor = COLORS[this._pieceType];

        // Position the piece at the top.
        this._pieceX = Math.floor((GRID_WIDTH - 4) / 2);
        this._pieceY = 0;

        // Check if the piece can be placed.
        if (!this.canPlacePiece(this._piece, this._pieceX, this._pieceY)) {
            this.gameOver();
            return;
        }

        this.render();
    };

    TetrisScene.prototype.canPlacePiece = function (piece, offsetX, offsetY) {
        for (const [x, y] of piece) {
            const gridX = offsetX + x;
            const gridY = offsetY + y;
            // Check bounds.
            if (gridX < 0 || gridX >= GRID_WIDTH || gridY >= GRID_HEIGHT) {
                return false;
            }
            // Check if the cell is already filled (only check if y >= 0).
            if (gridY >= 0 && this._grid[gridY][gridX] !== 0) {
                return false;
            }
        }
        return true;
    };

    TetrisScene.prototype.rotatePiece = function () {
        // Rotate 90 degrees clockwise: (x, y) -> (-y, x).
        const rotated = this._piece.map(([x, y]) => [-y, x]);

        // Try to place the rotated piece.
        if (this.canPlacePiece(rotated, this._pieceX, this._pieceY)) {
            this._piece = rotated;
            this.render();
            if (seMove) {
                AudioManager.playSe({ name: seMove, volume: 80, pitch: 120 });
            }
        }
    };

    TetrisScene.prototype.movePiece = function (direction) {
        const offsetX = direction === 'left' ? -1 : 1;
        if (this.canPlacePiece(this._piece, this._pieceX + offsetX, this._pieceY)) {
            this._pieceX += offsetX;
            this.render();
            if (seMove) {
                AudioManager.playSe({ name: seMove, volume: 80, pitch: 100 });
            }
        }
    };

    TetrisScene.prototype.dropPiece = function () {
        if (this.canPlacePiece(this._piece, this._pieceX, this._pieceY + 1)) {
            this._pieceY += 1;
            this.render();
        } else {
            this.lockPiece();
        }
    };

    TetrisScene.prototype.lockPiece = function () {
        // Add the piece to the grid.
        for (const [x, y] of this._piece) {
            const gridX = this._pieceX + x;
            const gridY = this._pieceY + y;
            if (gridY >= 0 && gridY < GRID_HEIGHT && gridX >= 0 && gridX < GRID_WIDTH) {
                this._grid[gridY][gridX] = this._pieceColor;
            }
        }

        // Clear full lines.
        this.clearLines();

        // Spawn a new piece.
        this.spawnPiece();
    };

    TetrisScene.prototype.clearLines = function () {
        let linesCleared = 0;
        for (let y = GRID_HEIGHT - 1; y >= 0; y--) {
            // Check if the row is full.
            let full = true;
            for (let x = 0; x < GRID_WIDTH; x++) {
                if (this._grid[y][x] === 0) {
                    full = false;
                    break;
                }
            }
            if (full) {
                // Remove the row.
                this._grid.splice(y, 1);
                // Add an empty row at the top.
                this._grid.unshift([]);
                for (let x = 0; x < GRID_WIDTH; x++) {
                    this._grid[0][x] = 0;
                }
                linesCleared++;
                y++; // Recheck the same row (since we removed one).
            }
        }

        if (linesCleared > 0) {
            // Add score: 100 points per line, multiplied by the number of lines.
            this.addScore(linesCleared * 100 * linesCleared);
            // Play the line clear sound effect.
            if (seLineClear) {
                AudioManager.playSe({ name: seLineClear, volume: 90, pitch: 100 });
            }
        }
    };

    TetrisScene.prototype.render = function () {
        // Render the grid.
        for (let y = 0; y < GRID_HEIGHT; y++) {
            for (let x = 0; x < GRID_WIDTH; x++) {
                const cell = this._cells[y][x];
                cell.removeChildren();
                const color = this._grid[y][x];
                if (color !== 0) {
                    const rect = new PIXI.Graphics();
                    rect.rect(1, 1, cellSize - 2, cellSize - 2).fill(color);
                    cell.addChild(rect);
                }
            }
        }

        // Render the piece.
        if (this._piece) {
            for (const [x, y] of this._piece) {
                const gridX = this._pieceX + x;
                const gridY = this._pieceY + y;
                if (gridY >= 0 && gridY < GRID_HEIGHT && gridX >= 0 && gridX < GRID_WIDTH) {
                    const cell = this._cells[gridY][gridX];
                    cell.removeChildren();
                    const rect = new PIXI.Graphics();
                    rect.rect(1, 1, cellSize - 2, cellSize - 2).fill(this._pieceColor);
                    cell.addChild(rect);
                }
            }
        }
    };

    TetrisScene.prototype.update = function () {
        RR_Arcade.Scene.prototype.update.call(this);

        if (this._gameOver) return;

        // Handle input.
        if (Input.isTriggered('left')) {
            this.movePiece('left');
        }
        if (Input.isTriggered('right')) {
            this.movePiece('right');
        }
        if (Input.isTriggered('up') || Input.isTriggered('ok')) {
            this.rotatePiece();
        }
        if (Input.isTriggered('cancel')) {
            this.gameOver();
        }

        // Handle soft drop.
        this._softDrop = Input.isPressed('down');

        // Handle gravity.
        this._dropCounter++;
        const effectiveDropRate = this._softDrop ? Math.floor(dropRate / 5) : dropRate;
        if (this._dropCounter >= effectiveDropRate) {
            this._dropCounter = 0;
            this.dropPiece();
        }
    };

    TetrisScene.prototype.gameOver = function () {
        if (this._gameOver) return;
        // Play the game over sound before the framework's game over flow.
        if (seGameOver) {
            AudioManager.playSe({ name: seGameOver, volume: 90, pitch: 100 });
        }
        RR_Arcade.Scene.prototype.gameOver.call(this);
    };

    TetrisScene.prototype.terminate = function () {
        // Stop the background music when the scene ends.
        if (bgmFile) {
            AudioManager.stopBgm();
        }
        RR_Arcade.Scene.prototype.terminate.call(this);
    };

    // Register the game.
    RR_Arcade.register('tetris', TetrisScene);
})();