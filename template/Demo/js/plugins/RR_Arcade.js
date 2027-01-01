/*:
 * @target Reactor
 * @plugindesc Arcade framework: game selection menu, scoring, and a base scene for mini-games.
 * @author Psychronic
 * @url https://psychronic.itch.io/rpg-reactor
 *
 * @param highScoreVariable
 * @text High Score Variable
 * @desc The variable that holds the arcade high scores (as JSON). Leave empty to use a default.
 * @type variable
 * @default 0
 *
 * @command PlayGame
 * @text Play Game
 * @desc Launch a game from the arcade.
 * @arg game
 * @type string
 * @desc The name of the game to play (e.g., "tetris", "pong", "snake").
 *
 * @command ShowMenu
 * @text Show Arcade Menu
 * @desc Show the arcade game selection menu.
 *
 * @command GetHighScore
 * @text Get High Score
 * @desc Get the high score for a game.
 * @arg game
 * @type string
 * @desc The name of the game.
 * @arg result
 * @type variable
 * @desc The variable that will receive the high score.
 *
 * @help
 * RR_Arcade.js - the arcade framework for RPG Reactor.
 *
 * This plugin provides the arcade framework: a game selection menu, high score
 * storage, and a base scene class for mini-games. Game plugins register
 * themselves with the framework via RR_Arcade.register(gameName, GameClass).
 *
 * Plugin commands:
 *   - PlayGame: Launch a specific game by name.
 *   - ShowMenu: Show the arcade game selection menu.
 *   - GetHighScore: Read a game's high score into a variable.
 *
 * Game plugins should:
 *   1. Check that RR_Arcade exists (this plugin is loaded first).
 *   2. Define a scene class that extends RR_Arcade.Scene.
 *   3. Call RR_Arcade.register('gameName', SceneClass) at load time.
 *
 * High scores are saved in $gameSystem and persist with the game save.
 */
(() => {
    'use strict';
    const NAME = 'RR_Arcade';
    const params = PluginManager.parameters(NAME);
    const highScoreVariable = Number(params.highScoreVariable) || 0;

    // The arcade namespace.
    const RR_Arcade = window.RR_Arcade = window.RR_Arcade || {};

    // The game registry: name -> scene class.
    RR_Arcade.games = RR_Arcade.games || {};

    // Register a game.
    RR_Arcade.register = function (gameName, GameClass) {
        RR_Arcade.games[gameName] = GameClass;
    };

    // Get the list of registered games.
    RR_Arcade.getGames = function () {
        return Object.keys(RR_Arcade.games);
    };

    // Play a game by name.
    RR_Arcade.play = function (gameName) {
        const GameClass = RR_Arcade.games[gameName];
        if (!GameClass) {
            console.warn(`RR_Arcade: game "${gameName}" is not registered.`);
            return;
        }
        SceneManager.push(GameClass);
    };

    // Get the high scores object from $gameSystem.
    RR_Arcade.getHighScores = function () {
        const sys = $gameSystem;
        if (!sys._rrArcadeHighScores) {
            sys._rrArcadeHighScores = {};
        }
        return sys._rrArcadeHighScores;
    };

    // Save a high score for a game.
    RR_Arcade.saveHighScore = function (gameName, score) {
        const scores = RR_Arcade.getHighScores();
        const current = scores[gameName] || 0;
        if (score > current) {
            scores[gameName] = score;
        }
    };

    // Get the high score for a game.
    RR_Arcade.getHighScore = function (gameName) {
        const scores = RR_Arcade.getHighScores();
        return scores[gameName] || 0;
    };

    // -------------------------------------------------------------------------
    // The base scene class for arcade games.
    // -------------------------------------------------------------------------
    function RR_Arcade_Scene() {
        this.initialize(...arguments);
    }
    RR_Arcade_Scene.prototype = Object.create(Scene_Base.prototype);
    RR_Arcade_Scene.prototype.constructor = RR_Arcade_Scene;

    RR_Arcade_Scene.prototype.initialize = function () {
        Scene_Base.prototype.initialize.call(this);
        this._score = 0;
        this._gameName = '';
        this._highScore = 0;
        this._gameOver = false;
    };

    RR_Arcade_Scene.prototype.create = function () {
        Scene_Base.prototype.create.call(this);

        // The game area container — added BEFORE the window layer so windows draw on top.
        this._gameContainer = new PIXI.Container();
        this.addChild(this._gameContainer);

        // The window layer on top of the game graphics.
        this.createWindowLayer();

        // The score display window (top-center).
        const scoreWidth = 320;
        this._scoreWindow = new Window_Base(new Rectangle(
            Math.floor((Graphics.width - scoreWidth) / 2), 8, scoreWidth, 48
        ));
        this.addWindow(this._scoreWindow);
        this._scoreWindow.opacity = 0.85;

        // Update the score display.
        this.updateScore();
    };

    RR_Arcade_Scene.prototype.updateScore = function () {
        if (!this._scoreWindow || !this._scoreWindow.contents) return;
        this._scoreWindow.contents.clear();
        const text = `${this._gameName.toUpperCase()}  ${this._score}`;
        this._scoreWindow.contents.drawText(text, 0, 8, this._scoreWindow.width, 32, 'center');
    };

    RR_Arcade_Scene.prototype.addScore = function (points) {
        this._score += points;
        this.updateScore();
    };

    RR_Arcade_Scene.prototype.gameOver = function () {
        if (this._gameOver) return;
        this._gameOver = true;

        // Save the high score.
        RR_Arcade.saveHighScore(this._gameName, this._score);

        // Show the game over message.
        const msgWindow = new Window_Base(new Rectangle(Graphics.width / 2 - 150, Graphics.height / 2 - 50, 300, 100));
        this.addWindow(msgWindow);
        msgWindow.contents.clear();
        msgWindow.contents.drawText('GAME OVER', 0, 20, 300, 40, 'center');
        msgWindow.contents.drawText(`Score: ${this._score}`, 0, 60, 300, 40, 'center');

        // Return to the map after a delay.
        this._gameOverWait = 120; // 2 seconds at 60 fps
    };

    RR_Arcade_Scene.prototype.update = function () {
        Scene_Base.prototype.update.call(this);
        if (this._gameOver) {
            this._gameOverWait--;
            if (this._gameOverWait <= 0) {
                SceneManager.pop();
            }
        }
    };

    RR_Arcade.Scene = RR_Arcade_Scene;

    // -------------------------------------------------------------------------
    // The arcade menu scene.
    // -------------------------------------------------------------------------
    function RR_Arcade_Menu() {
        this.initialize(...arguments);
    }
    RR_Arcade_Menu.prototype = Object.create(Scene_Base.prototype);
    RR_Arcade_Menu.prototype.constructor = RR_Arcade_Menu;

    RR_Arcade_Menu.prototype.initialize = function () {
        Scene_Base.prototype.initialize.call(this);
        this._index = 0;
        this._games = [];
    };

    RR_Arcade_Menu.prototype.create = function () {
        Scene_Base.prototype.create.call(this);
        // Create the window layer first.
        this.createWindowLayer();
        this._games = RR_Arcade.getGames();

        // The title.
        const titleWindow = new Window_Base(new Rectangle(0, 0, Graphics.width, 80));
        this.addWindow(titleWindow);
        titleWindow.contents.clear();
        titleWindow.contents.drawText('ARCADE', 0, 20, Graphics.width, 60, 'center');
        titleWindow.contents.fontSize = 32;

        // The game list.
        this._listWindow = new Window_Base(new Rectangle(
            Graphics.width / 2 - 200, 100, 400, this._games.length * 60 + 20
        ));
        this.addWindow(this._listWindow);
        this.updateList();
    };

    RR_Arcade_Menu.prototype.updateList = function () {
        if (!this._listWindow || !this._listWindow.contents) return;
        this._listWindow.contents.clear();
        for (let i = 0; i < this._games.length; i++) {
            const gameName = this._games[i];
            const highScore = RR_Arcade.getHighScore(gameName);
            const isSelected = i === this._index;
            const text = isSelected ? `> ${gameName.toUpperCase()}` : `  ${gameName.toUpperCase()}`;
            const scoreText = `  High Score: ${highScore}`;
            this._listWindow.contents.drawText(text, 20, i * 60 + 10, 360, 30, 'left');
            this._listWindow.contents.drawText(scoreText, 20, i * 60 + 40, 360, 30, 'left');
        }
    };

    RR_Arcade_Menu.prototype.update = function () {
        Scene_Base.prototype.update.call(this);

        // Handle input.
        if (Input.isTriggered('up') && this._index > 0) {
            this._index--;
            this.updateList();
        }
        if (Input.isTriggered('down') && this._index < this._games.length - 1) {
            this._index++;
            this.updateList();
        }
        if (Input.isTriggered('ok') && this._games.length > 0) {
            const gameName = this._games[this._index];
            SceneManager.pop(); // Return to the map.
            RR_Arcade.play(gameName);
        }
        if (Input.isTriggered('cancel')) {
            SceneManager.pop(); // Return to the map.
        }
    };

    RR_Arcade.Menu = RR_Arcade_Menu;

    // -------------------------------------------------------------------------
    // Plugin commands.
    // -------------------------------------------------------------------------
    PluginManager.registerCommand(NAME, 'PlayGame', args => {
        RR_Arcade.play(args.game);
    });

    PluginManager.registerCommand(NAME, 'ShowMenu', () => {
        SceneManager.push(RR_Arcade_Menu);
    });

    PluginManager.registerCommand(NAME, 'GetHighScore', args => {
        const gameName = args.game;
        const variableId = Number(args.result) || 0;
        const score = RR_Arcade.getHighScore(gameName);
        if (variableId > 0) {
            $gameVariables.setValue(variableId, score);
        }
    });
})();