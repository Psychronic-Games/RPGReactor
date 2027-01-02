//=============================================================================
// reactor_sprites.js v1.7.0
//=============================================================================

//-----------------------------------------------------------------------------
// Sprite_Clickable
//
// The sprite class with click handling functions.

/** RPG Reactor's own words in the game's language (reactor_text.js), %1 … filled from the rest; English where that file is not loaded. */
function rrText(english, ...args) {
    if (typeof ReactorText !== "undefined" && ReactorText && typeof ReactorText.t === "function") return ReactorText.t(english, ...args);
    const text = english === undefined || english === null ? "" : String(english);
    return text.replace(/%(\d+)/g, (token, n) => (args[Number(n) - 1] === undefined ? token : String(args[Number(n) - 1])));
}

function Sprite_Clickable() {
    this.initialize(...arguments);
}

Sprite_Clickable.prototype = Object.create(Sprite.prototype);
Sprite_Clickable.prototype.constructor = Sprite_Clickable;

Sprite_Clickable.prototype.initialize = function() {
    Sprite.prototype.initialize.call(this);
    this._pressed = false;
    this._hovered = false;
};

Sprite_Clickable.prototype.update = function() {
    Sprite.prototype.update.call(this);
    this.processTouch();
};

Sprite_Clickable.prototype.processTouch = function() {
    if (this.isClickEnabled()) {
        if (this.isBeingTouched()) {
            if (!this._hovered && TouchInput.isHovered()) {
                this._hovered = true;
                this.onMouseEnter();
            }
            if (TouchInput.isTriggered()) {
                this._pressed = true;
                this.onPress();
            }
        } else {
            if (this._hovered) {
                this.onMouseExit();
            }
            this._pressed = false;
            this._hovered = false;
        }
        if (this._pressed && TouchInput.isReleased()) {
            this._pressed = false;
            this.onClick();
        }
    } else {
        this._pressed = false;
        this._hovered = false;
    }
};

Sprite_Clickable.prototype.isPressed = function() {
    return this._pressed;
};

Sprite_Clickable.prototype.isClickEnabled = function() {
    return this.worldVisible;
};

Sprite_Clickable.prototype.isBeingTouched = function() {
    const touchPos = new Point(TouchInput.x, TouchInput.y);
    const localPos = this.worldTransform.applyInverse(touchPos);
    return this.hitTest(localPos.x, localPos.y);
};

Sprite_Clickable.prototype.hitTest = function(x, y) {
    const rect = new Rectangle(
        -this.anchor.x * this.width,
        -this.anchor.y * this.height,
        this.width,
        this.height
    );
    return rect.contains(x, y);
};

Sprite_Clickable.prototype.onMouseEnter = function() {
    //
};

Sprite_Clickable.prototype.onMouseExit = function() {
    //
};

Sprite_Clickable.prototype.onPress = function() {
    //
};

Sprite_Clickable.prototype.onClick = function() {
    //
};

//-----------------------------------------------------------------------------
// Sprite_Button
//
// The sprite for displaying a button.

function Sprite_Button() {
    this.initialize(...arguments);
}

Sprite_Button.prototype = Object.create(Sprite_Clickable.prototype);
Sprite_Button.prototype.constructor = Sprite_Button;

Sprite_Button.prototype.initialize = function(buttonType) {
    Sprite_Clickable.prototype.initialize.call(this);
    this._buttonType = buttonType;
    this._clickHandler = null;
    this._coldFrame = null;
    this._hotFrame = null;
    this.setupFrames();
};

Sprite_Button.prototype.setupFrames = function() {
    const data = this.buttonData();
    const x = data.x * this.blockWidth();
    const width = data.w * this.blockWidth();
    const height = this.blockHeight();
    this.loadButtonImage();
    this.setColdFrame(x, 0, width, height);
    this.setHotFrame(x, height, width, height);
    this.updateFrame();
    this.updateOpacity();
};

Sprite_Button.prototype.blockWidth = function() {
    return 48;
};

Sprite_Button.prototype.blockHeight = function() {
    return 48;
};

Sprite_Button.prototype.loadButtonImage = function() {
    this.bitmap = ImageManager.loadSystem("ButtonSet");
};

Sprite_Button.prototype.buttonData = function() {
    const buttonTable = {
        cancel: { x: 0, w: 2 },
        pageup: { x: 2, w: 1 },
        pagedown: { x: 3, w: 1 },
        down: { x: 4, w: 1 },
        up: { x: 5, w: 1 },
        down2: { x: 6, w: 1 },
        up2: { x: 7, w: 1 },
        ok: { x: 8, w: 2 },
        menu: { x: 10, w: 1 }
    };
    return buttonTable[this._buttonType];
};

Sprite_Button.prototype.update = function() {
    // The superclass processes touch once, before we draw the pressed frame.
    Sprite_Clickable.prototype.update.call(this);
    this.checkBitmap();
    this.updateFrame();
    this.updateOpacity();
};

Sprite_Button.prototype.checkBitmap = function() {
    if (this.bitmap.isReady() && this.bitmap.width < this.blockWidth() * 11) {
        // Probably MV image is used
        throw new Error("ButtonSet image is too small");
    }
};

Sprite_Button.prototype.updateFrame = function() {
    const frame = this.isPressed() ? this._hotFrame : this._coldFrame;
    if (frame) {
        this.setFrame(frame.x, frame.y, frame.width, frame.height);
    }
};

Sprite_Button.prototype.updateOpacity = function() {
    this.opacity = this._pressed ? 255 : 192;
};

Sprite_Button.prototype.setColdFrame = function(x, y, width, height) {
    this._coldFrame = new Rectangle(x, y, width, height);
};

Sprite_Button.prototype.setHotFrame = function(x, y, width, height) {
    this._hotFrame = new Rectangle(x, y, width, height);
};

Sprite_Button.prototype.setClickHandler = function(method) {
    this._clickHandler = method;
};

Sprite_Button.prototype.onClick = function() {
    if (this._clickHandler) {
        this._clickHandler();
    } else {
        Input.virtualClick(this._buttonType);
    }
};

//-----------------------------------------------------------------------------
// Sprite_Character
//
// The sprite for displaying a character.

function Sprite_Character() {
    this.initialize(...arguments);
}

Sprite_Character.prototype = Object.create(Sprite.prototype);
Sprite_Character.prototype.constructor = Sprite_Character;

Sprite_Character.prototype.initialize = function(character) {
    Sprite.prototype.initialize.call(this);
    this.initMembers();
    this.setCharacter(character);
};

Sprite_Character.prototype.initMembers = function() {
    this.anchor.x = 0.5;
    this.anchor.y = 1;
    this._character = null;
    this._balloonDuration = 0;
    this._tilesetId = 0;
    this._upperBody = null;
    this._lowerBody = null;
};

Sprite_Character.prototype.setCharacter = function(character) {
    this._character = character;
};

Sprite_Character.prototype.checkCharacter = function(character) {
    return this._character === character;
};

Sprite_Character.prototype.update = function() {
    // Set per-frame by Spriteset_Map.updateOffscreenCulling: sprites far
    // outside the viewport skip their entire update and don't render.
    // updateVisibility recomputes `visible` on the first un-culled frame,
    // so hiding here never sticks.
    if (this._rrCulled) {
        this.visible = false;
        // Position still tracks the character: plugins that wrap update()
        // and steer their own sprites (lights, labels) read this.x/y after
        // the early return, and a stale position pins those to the screen.
        this.updatePosition();
        return;
    }
    // A character a 3D map draws as its own model (or a prop) never shows this sprite, and nothing reads its
    // frame (a billboard, which does, is a character with no model): as when culled, only the position is kept,
    // for plugins that read it. On the laptop (i5-1145G7) the Reactor Room's 30 sprites cost 3.4 ms a frame
    // doing a picture's work for nobody (2026-11-08). Its bitmap is still kept: plugins measure a character's
    // sprite by it (GALV_CharacterFramesMZ's patternWidth reads bitmap.width), and a sprite culled later asks.
    if ((this._rrDrawnByModel = this._reactor3dDrawnByModel())) {
        if (this.visible) this.visible = false;
        this.updateBitmap();
        this.updatePosition();
        return;
    }
    // On a 3D map, an event with no character graphic and no children/animations has nothing to draw in 2D:
    // skip PIXI Sprite.update / bitmap / frame work while its graphic stays empty.
    if (Sprite_Character.FAST_3D_SKIP && this._character && !this.visible
        && !(this.children && this.children.length) && !(this._animationSprites && this._animationSprites.length)
        && !this._character.characterName() && !this._character.tileId()
        && !this._characterName && !this._tileId && this.catchUpSkips()) {
        this.updatePosition();
        return;
    }
    Sprite.prototype.update.call(this);
    this.updateBitmap();
    this.updateFrame();
    this.updatePosition();
    this.updateOther();
    this.updateVisibility();
};

/**
 * At a Quality level that asks it (Reactor3D.Quality.spriteEvery), a sprite its model draws is updated every few
 * updates instead of every one, through every plugin's wrapper: it is never shown, and what plugins read off it (its
 * place, its picture) is that much older. Installed outermost once the plugins have wrapped the method (the map's
 * first 3D update), and again if one wraps it later. The Reactor Room's 30 such sprites were 2.5 ms of the laptop's
 * frame while walking (i5-1145G7, 2026-11-08).
 */
Sprite_Character.throttleModelSprites = function() {
    const inner = Sprite_Character.prototype.update;
    if (inner.__rrThrottle) return;
    const wrapped = function() {
        const Q = typeof Reactor3D !== "undefined" ? Reactor3D.Quality : null;
        let every = Q && Q.spriteEvery ? Q.spriteEvery() : 1;
        // A vehicle parked on another map is never shown here at any level: its sprite is looked at twice a second.
        const elsewhere = typeof Game_Vehicle !== "undefined" && this._character instanceof Game_Vehicle && typeof $gameMap !== "undefined" && $gameMap
            && this._character._mapId !== $gameMap.mapId() && !this.visible;
        if (elsewhere) every = Math.max(every, 30);
        // A body out of view, drawn by its model (Reactor3D.CrowdTiers): every few updates whatever the level, culled or not.
        const crowd = this._rrDrawnByModel && Q && Reactor3D.CrowdTiers ? Reactor3D.CrowdTiers.spriteEvery(this._character) : 1;
        const offView = crowd > 1;
        if (crowd > every) every = crowd;
        // A map's prop, drawn by its model: its sprite is never shown and the prop does not move.
        if (every < 12 && this._rrDrawnByModel && this._character && this._character._eventId >= (Reactor3D.PROP_EVENT_BASE || 10000)) every = 12;
        // A frame that carries several updates (a machine catching up) shows only the last: a sprite its model draws
        // mirrors a place nobody reads before then. A crowd of 120 at 17 frames a second ran 3.5 updates a frame and
        // every sprite's plugins in each (2026-11-10: 4.5 ms a frame).
        if (this._rrDrawnByModel && typeof SceneManager !== "undefined" && SceneManager._finalUpdateOfFrame === false) return;
        // On a 3D map, any character's sprite in an update that is not its frame's last (`catchUpSkips`).
        if (Sprite_Character.ONCE_A_FRAME && typeof SceneManager !== "undefined" && SceneManager._finalUpdateOfFrame === false && this.catchUpSkips()) return;
        // Installed twice (a plugin wrapped the method after the first): the outer one has already decided this update
        // is due and stamped it, so the inner one must not find it "updated this very update" and stop it for good.
        // Fast outermost exit on 3D maps for invisible sprites with no character graphic/tile or children:
        // skips all plugin/core wrappers and PIXI Sprite.update work.
        if (Sprite_Character.FAST_3D_SKIP && !this.visible && this._character
            && !(this.children && this.children.length) && !(this._animationSprites && this._animationSprites.length)
            && this.catchUpSkips()) {
            const isEmpty = !this._character.characterName() && !this._character.tileId() && !this._characterName && !this._tileId;
            if (isEmpty) {
                const now = typeof Graphics !== "undefined" ? Graphics.frameCount : 0;
                const last = this._rrEmptyAt;
                if (last !== undefined && now >= last && now - last < Math.max(every, 4)) return;
                this._rrEmptyAt = now;
                this.updatePosition();
                return;
            }
            if (this._rrDrawnByModel && every >= 4) {
                const now = typeof Graphics !== "undefined" ? Graphics.frameCount : 0;
                const last = this._rrThrottledAt;
                if (last !== undefined && now >= last && now - last < Math.max(every, 8)) return;
            }
        }
        if (every > 1 && !this._rrThrottlePassed && (this._rrDrawnByModel || elsewhere || (Sprite_Character.FAST_3D_SKIP && this._rrCulled && this.catchUpSkips())) && (!this._rrCulled || offView || Sprite_Character.FAST_3D_SKIP) && typeof Graphics !== "undefined") {
            // Due `every` updates after its last (not on a beat of the update count, which the skipped updates above
            // would miss); each sprite's first is put back by its own share so a crowd's are spread.
            const now = Graphics.frameCount, last = this._rrThrottledAt;
            if (last !== undefined && now >= last && now - last < every) return;
            const seed = this._rrThrottleSeed || (this._rrThrottleSeed = (Sprite_Character._throttleSeed = (Sprite_Character._throttleSeed || 0) + 1));
            this._rrThrottledAt = last === undefined ? now - (seed % every) : now;
        }
        this._rrUpdatedAt = typeof Graphics !== "undefined" ? Graphics.frameCount : 0;
        const passed = this._rrThrottlePassed;
        this._rrThrottlePassed = true;
        const result = inner.apply(this, arguments);
        this._rrThrottlePassed = passed;
        return result;
    };
    wrapped.__rrThrottle = true;
    Sprite_Character.prototype.update = wrapped;
};

/**
 * A frame that carries several updates (a machine below the game's 60 a second) draws once, after the last of
 * them. A character sprite's update is a picture's work, done from what its character says at that moment: its
 * sheet, its frame, its place, its tint. In the updates before the last that work is thrown away. With the
 * processor slowed three times (a weak CPU stood in for), walking North Haven ran 3.7 updates a frame and the
 * sprites' and the culling's work in each was a fifth of the main thread (2026-11-10). Only on a 3D map, and never
 * a sprite that has something hanging on it (a plugin's label, an MV animation: those count updates), nor one not
 * yet updated once. `ONCE_A_FRAME = false` updates every sprite in every update, as before.
 */
Sprite_Character.ONCE_A_FRAME = true;
Sprite_Character.FAST_3D_SKIP = true;
Sprite_Character.prototype.catchUpSkips = function() {
    if (this._rrUpdatedAt === undefined || (this.children && this.children.length) || (this._animationSprites && this._animationSprites.length)) return false;
    // Asked once an update for the whole map, not once a sprite.
    const count = typeof Graphics !== "undefined" ? Graphics.frameCount : -1;
    if (Sprite_Character._on3DAt !== count) {
        Sprite_Character._on3DAt = count;
        Sprite_Character._on3D = typeof Reactor3D !== "undefined" && typeof $dataMap !== "undefined" && !!$dataMap && !!Reactor3D.shouldRender3D && !!Reactor3D.shouldRender3D($dataMap);
    }
    return Sprite_Character._on3D;
};

/** Whether a 3D map is drawing this character as its own model (or it is a prop): its sprite is never shown. */
Sprite_Character.prototype._reactor3dDrawnByModel = function() {
    const character = this._character;
    if (!character || typeof Reactor3D === "undefined" || typeof $dataMap === "undefined" || !Reactor3D.shouldRender3D($dataMap)) return false;
    if (typeof character.eventId === "function" && Reactor3D.isEventProp(character.eventId())) return true;
    return !!(Reactor3D.hasCharacterModel && Reactor3D.hasCharacterModel(character));
};

/**
 * `visible` is written once a frame. Set true and then false again in one update, as the base and the 3D layer
 * below used to do for every hidden character, PIXI 8 marks the stage's draw list changed on each write and
 * builds it afresh on the next render: once every update on any map with a hidden character sprite (measured
 * 2026-11-05: every update, on the laptop 0.1-0.2 ms). The 3D layer's own decision (`_reactor3dHides`) is taken
 * here first, so its later writes find the value already in place; every wrapper still runs and sees the same
 * result. A plugin that replaced `Sprite.prototype.updateVisibility` is called as before.
 */
Sprite_Character._spriteUpdateVisibility = Sprite.prototype.updateVisibility;
Sprite_Character.prototype.updateVisibility = function() {
    const hide = this.isEmptyCharacter() || this._character.isTransparent()
        || (typeof this._reactor3dHides === "function" && this._reactor3dHides());
    if (Sprite.prototype.updateVisibility === Sprite_Character._spriteUpdateVisibility) {
        const visible = !this._hidden && !hide;
        if (this.visible !== visible) this.visible = visible;
        return;
    }
    Sprite.prototype.updateVisibility.call(this);
    if (hide) this.visible = false;
};

Sprite_Character.prototype.isTile = function() {
    return this._character.isTile();
};

Sprite_Character.prototype.isObjectCharacter = function() {
    return this._character.isObjectCharacter();
};

Sprite_Character.prototype.isEmptyCharacter = function() {
    return this._tileId === 0 && !this._characterName;
};

Sprite_Character.prototype.tilesetBitmap = function(tileId) {
    const tileset = $gameMap.tileset();
    const setNumber = 5 + Math.floor(tileId / 256);
    return ImageManager.loadTileset(tileset.tilesetNames[setNumber]);
};

Sprite_Character.prototype.updateBitmap = function() {
    if (this.isImageChanged()) {
        this._tilesetId = $gameMap.tilesetId();
        this._tileId = this._character.tileId();
        this._characterName = this._character.characterName();
        this._characterIndex = this._character.characterIndex();
        if (this._tileId > 0) {
            this.setTileBitmap();
        } else {
            this.setCharacterBitmap();
        }
    }
};

Sprite_Character.prototype.isImageChanged = function() {
    return (
        this._tilesetId !== $gameMap.tilesetId() ||
        this._tileId !== this._character.tileId() ||
        this._characterName !== this._character.characterName() ||
        this._characterIndex !== this._character.characterIndex()
    );
};

Sprite_Character.prototype.setTileBitmap = function() {
    this.bitmap = this.tilesetBitmap(this._tileId);
};

Sprite_Character.prototype.setCharacterBitmap = function() {
    this.bitmap = ImageManager.loadCharacter(this._characterName);
    this._isBigCharacter = ImageManager.isBigCharacter(this._characterName);
};

Sprite_Character.prototype.updateFrame = function() {
    if (this._tileId > 0) {
        this.updateTileFrame();
    } else {
        this.updateCharacterFrame();
    }
};

Sprite_Character.prototype.updateTileFrame = function() {
    const tileId = this._tileId;
    const pw = this.patternWidth();
    const ph = this.patternHeight();
    const sx = ((Math.floor(tileId / 128) % 2) * 8 + (tileId % 8)) * pw;
    const sy = (Math.floor((tileId % 256) / 8) % 16) * ph;
    this.setFrame(sx, sy, pw, ph);
};

Sprite_Character.prototype.updateCharacterFrame = function() {
    const pw = this.patternWidth();
    const ph = this.patternHeight();
    const sx = (this.characterBlockX() + this.characterPatternX()) * pw;
    const sy = (this.characterBlockY() + this.characterPatternY()) * ph;
    this.updateHalfBodySprites();
    if (this._bushDepth > 0) {
        const d = this._bushDepth;
        this._upperBody.setFrame(sx, sy, pw, ph - d);
        this._lowerBody.setFrame(sx, sy + ph - d, pw, d);
        this.setFrame(sx, sy, 0, ph);
    } else {
        this.setFrame(sx, sy, pw, ph);
    }
};

Sprite_Character.prototype.characterBlockX = function() {
    if (this._isBigCharacter) {
        return 0;
    } else {
        const index = this._character.characterIndex();
        return (index % 4) * 3;
    }
};

Sprite_Character.prototype.characterBlockY = function() {
    if (this._isBigCharacter) {
        return 0;
    } else {
        const index = this._character.characterIndex();
        return Math.floor(index / 4) * 4;
    }
};

Sprite_Character.prototype.characterPatternX = function() {
    return this._character.pattern();
};

Sprite_Character.prototype.characterPatternY = function() {
    return (this._character.direction() - 2) / 2;
};

Sprite_Character.prototype.patternWidth = function() {
    if (this._tileId > 0) {
        return $gameMap.tileWidth();
    } else if (this._isBigCharacter) {
        return this.bitmap.width / 3;
    } else {
        return this.bitmap.width / 12;
    }
};

Sprite_Character.prototype.patternHeight = function() {
    if (this._tileId > 0) {
        return $gameMap.tileHeight();
    } else if (this._isBigCharacter) {
        return this.bitmap.height / 4;
    } else {
        return this.bitmap.height / 8;
    }
};

Sprite_Character.prototype.updateHalfBodySprites = function() {
    if (this._bushDepth > 0) {
        this.createHalfBodySprites();
        this._upperBody.bitmap = this.bitmap;
        this._upperBody.visible = true;
        this._upperBody.y = -this._bushDepth;
        this._lowerBody.bitmap = this.bitmap;
        this._lowerBody.visible = true;
        this._upperBody.setBlendColor(this.getBlendColor());
        this._lowerBody.setBlendColor(this.getBlendColor());
        this._upperBody.setColorTone(this.getColorTone());
        this._lowerBody.setColorTone(this.getColorTone());
        this._upperBody.blendMode = this.blendMode;
        this._lowerBody.blendMode = this.blendMode;
    } else if (this._upperBody) {
        this._upperBody.visible = false;
        this._lowerBody.visible = false;
    }
};

Sprite_Character.prototype.createHalfBodySprites = function() {
    if (!this._upperBody) {
        this._upperBody = new Sprite();
        this._upperBody.anchor.x = 0.5;
        this._upperBody.anchor.y = 1;
        this.addChild(this._upperBody);
    }
    if (!this._lowerBody) {
        this._lowerBody = new Sprite();
        this._lowerBody.anchor.x = 0.5;
        this._lowerBody.anchor.y = 1;
        this._lowerBody.opacity = 128;
        this.addChild(this._lowerBody);
    }
};

Sprite_Character.prototype.updatePosition = function() {
    this._reactorSortY = undefined;
    if (this.updateReactor3DPosition()) return;
    this.x = this._character.screenX();
    this.y = this._character.screenY();
    this.z = this.reactorSortedZ();
};

/**
 * A character in front of an "Above Characters (Sorted by Y)" event, and
 * overlapping it, draws on that event's layer for the frame; the tilemap
 * then orders the two by their feet. Everything else keeps its own z.
 */
Sprite_Character.prototype.reactorSortedZ = function() {
    const base = this._character.screenZ();
    if (base !== 3) return base;
    const scene = typeof SceneManager !== "undefined" ? SceneManager._scene : null;
    const sorted = scene && scene._spriteset && scene._spriteset._reactorSortedAbove;
    if (!sorted || !sorted.length) return base;
    const cx = this.x, cy = this.y;
    const cw = reactorDrawnWidth(this), ch = reactorDrawnHeight(this);
    const top = cy - ch * reactorAnchorY(this);
    for (let i = 0; i < sorted.length; i++) {
        const other = sorted[i];
        if (other === this || !other._character) continue;
        const oy = other.y;
        if (cy <= oy) continue;                                  // behind it
        const ow = reactorDrawnWidth(other), oh = reactorDrawnHeight(other);
        if (Math.abs(cx - other.x) >= (cw + ow) / 2) continue;   // beside it
        const bottom = oy + oh * (1 - reactorAnchorY(other));
        if (top >= bottom) continue;                             // clear below it
        return 5;
    }
    return base;
};

// Frame sizes, not PIXI's bounds getters: mid-update those read from a
// half-applied transform (and null for a width) and lie about overlap.
// Module functions, as reactorSortedZ runs twice per character a frame.
function reactorDrawnWidth(sprite) {
    return ((sprite._frame && sprite._frame.width) || sprite.width || 48)
        * Math.abs((sprite.scale && sprite.scale.x) || 1);
}

function reactorDrawnHeight(sprite) {
    return ((sprite._frame && sprite._frame.height) || sprite.height || 48)
        * Math.abs((sprite.scale && sprite.scale.y) || 1);
}

function reactorAnchorY(sprite) {
    return sprite.anchor ? sprite.anchor.y : 1;
}

/**
 * Place the sprite by projecting its grid cell through the 3D camera.
 *
 * Characters stay ordinary 2D sprites over the 3D ground — the HD-2D
 * arrangement — so their position cannot come from the 2D scroll, which knows
 * nothing about the camera's pitch. Returns false in 2D, leaving the stock path
 * untouched.
 *
 * The sprite's anchor is its feet, so the projected point is the base of the
 * cell rather than its centre in Y.
 */
/** Where the character's feet are on the screen through `camera`, into `out`; null when nothing can be projected. */
Sprite_Character.prototype.reactor3DScreenPoint = function(camera, out) {
    const character = this._character;
    // Where this character is standing, which is not always its own cell:
    // a cell whose art was stood into a wall has moved onto that wall, and
    // a sign hanging on it has to move with it.
    // Records this sprite keeps and fills each frame (read at once, never held).
    const stand = Reactor3D.standingPlaceFor(character, this._reactor3dStandAt || (this._reactor3dStandAt = {}));
    const at = Reactor3D.pointOf(camera, character._realX + 0.5, stand, this._reactor3dAt || (this._reactor3dAt = {}));
    return Reactor3D.projectToScreen(camera, at.x, at.y, at.z, out);
};

Sprite_Character.prototype.updateReactor3DPosition = function() {
    if (typeof Reactor3D === "undefined") return false;
    const viewport = Reactor3D.viewport();
    const camera = viewport && viewport.camera();
    if (!camera || !Reactor3D.shouldRender3D($dataMap)) return false;

    const character = this._character;
    const point = this.reactor3DScreenPoint(camera, this._reactor3dPoint || (this._reactor3dPoint = {}));
    if (!point) return false;

    this.x = point.x;
    this.y = point.y;
    // Painter's order along the view direction: further cells draw first, so a
    // character behind a taller one is overlapped rather than punched through.
    this.z = character.screenZ();
    this._reactor3dBehindCamera = !point.visible;
    return true;
};

/**
 * How much bigger than its 2D self this sprite has to be drawn.
 *
 * The 3D camera frames about half the map a 2D screen does, so a tile that
 * covers 48 pixels flat covers nearer a hundred here. A character left at its
 * own size is then half the height of the doorway it is standing in, and a
 * sign no longer travels with the pole it is nailed to. Returns null on a flat
 * map, where nothing should be touched at all.
 */
/**
 * An event whose tile now stands in the scene must not be drawn again over it.
 *
 * Hidden here rather than while positioning, because `update` calls
 * `updatePosition` and *then* `updateVisibility`, so a hide applied during
 * positioning was recomputed away a moment later. The door was drawn twice —
 * once as geometry standing in the world, once as a flat sprite over it — and
 * because the flat one returned before it was ever placed, it kept whatever
 * position it last had and slid about the screen as the camera moved. Six of
 * them on Moletown looked exactly like sprites trailing the party.
 */
/** Whether the 3D layer below hides this sprite (its world draws it, or it is a prop): asked by the base first. */
Sprite_Character.prototype._reactor3dHides = function() {
    if (typeof Reactor3D === "undefined" || typeof $dataMap === "undefined") return false;
    const character = this._character;
    if (!character || !Reactor3D.shouldRender3D($dataMap)) return false;
    if (Reactor3D.hasEventModels($dataMap)) return true;
    if (typeof character.eventId === "function" && Reactor3D.isEventProp(character.eventId())) return true;
    return Reactor3D.hasCharacterModel(character);
};
Sprite_Character.prototype._reactor3dBaseVisibility = Sprite_Character.prototype.updateVisibility;
Sprite_Character.prototype.updateVisibility = function() {
    // The base has asked `_reactor3dHides` already: what a 3D scene draws itself
    // (a prop, a character with a model, an event-model map) is hidden there, once.
    this._reactor3dBaseVisibility();
    const character = this._character, model = this._reactorMapModel;
    if (!model || !model.ready || !character || typeof Reactor3D === "undefined") return;
    // On a flat map a model-bound character is a rendered sprite
    // (updateMapModelSprite). It has no sheet name, which the base class reads
    // as an empty character; its rendered model is the picture.
    const inScene = typeof $dataMap !== "undefined" && Reactor3D.shouldRender3D($dataMap);
    if (!inScene) this.visible = !(character.isTransparent && character.isTransparent());
};

Sprite_Character.prototype.reactor3DScale = function() {
    if (typeof Reactor3D === "undefined") return null;
    const viewport = Reactor3D.viewport();
    const camera = viewport && viewport.camera();
    if (!camera || !Reactor3D.shouldRender3D($dataMap)) return null;
    const character = this._character;
    if (!character) return null;
    const gx = character._realX;
    const gy = character._realY;
    const stand = Reactor3D.standingPlaceFor(character, this._reactor3dStandAt || (this._reactor3dStandAt = {}));
    // The whole transform a declared 3D object gets on this cell: width,
    // height and shear. All three come off the same two projected axes, so a
    // sprite anchored at its feet, sheared by the lean and stretched by the
    // two scales, has its corners where the billboard's corners are.
    //
    // The three only work together. Foreshortening without the lean leaves the
    // top of a tall sign sideways of where it belongs; leaning without the
    // foreshortening overshoots it the other way by about as much.
    // Measured across this sprite's own frame rather than across one tile: a
    // three-tile sign sized from a one-tile sample lands its top edge tens of
    // pixels out, and the error moves with the camera.
    const tileWidth = $gameMap.tileWidth();
    const tileHeight = $gameMap.tileHeight();
    const wide = this.patternWidth() / tileWidth;
    const tall = this.patternHeight() / tileHeight;
    const at = Reactor3D.pointOf(camera, gx + 0.5, stand, this._reactor3dAt || (this._reactor3dAt = {}));
    // The record `update` holds until the next frame takes this factor back off.
    return Reactor3D.standScaleAt(camera, at.x, at.y, at.z, wide, tall, this._reactor3dStandScale || (this._reactor3dStandScale = {}));
};

/**
 * Apply it around everything else, rather than inside `updatePosition`.
 *
 * Setting the scale there did nothing visible, because plugins that scale
 * character sprites — EventCustomizer's zoom, among others — assign
 * `sprite.scale` from their own `update`, which runs afterwards and wins. So
 * the sprite kept its flat size over a map drawn at twice that, and the whole
 * change was invisible.
 *
 * Last frame's factor is taken back off first and this one multiplied on
 * afterwards, which is how UltraMode7 does the same job here: a plugin that
 * assigns an absolute scale still gets the scale it asked for, a plugin that
 * multiplies still multiplies, and nothing compounds frame over frame.
 */
// The wrapped method is held in a closure, not looked up on `this`: MV
// plugins subclass these sprites or borrow their methods onto other
// prototypes (LeTBS runs Sprite_AnimationMV.update on a Sprite_Animation),
// and there `this` has no such property.
Sprite_Character.prototype.destroy = function(options) {
    const state = this._reactorMapModel;
    if (state) {
        Reactor3D.pauseModelPlayback(state);
        Reactor3D.releaseMapModelState(state);
        this._reactorMapModel = null;
    }
    Sprite.prototype.destroy.call(this, options);
};

Sprite_Character.prototype._reactor3dBaseUpdate = Sprite_Character.prototype.update;
Sprite_Character.prototype.update = function() {
    // Fast-skip hidden 2D placeholder sprites for 3D-modeled characters between staggered 8-tick checks
    // whenever no balloon, 2D animation, or page change is active (eliminates 18-127 wasted 2D updates/tick!).
    const cFast = this._character;
    if (this._rrDrawnByModel && !this._rrCulled && cFast && !this._reactor3dStand
        && !cFast._balloonId && !cFast._animationId && !(this._animationSprites && this._animationSprites.length)
        && cFast._pageIndex === this._rrFastPage && cFast._characterName === this._rrFastName
        && cFast._characterIndex === this._rrFastIdx) {
        const tf = typeof Graphics !== "undefined" ? (Graphics.frameCount | 0) : 0;
        if (((tf + (cFast._eventId | 0) + (cFast._memberIndex | 0)) & 7) !== 0) return;
    }
    if (cFast) {
        this._rrFastPage = cFast._pageIndex;
        this._rrFastName = cFast._characterName;
        this._rrFastIdx = cFast._characterIndex;
    }
    const was = this._reactor3dStand;
    if (was) {
        this.scale.x /= was.x;
        this.scale.y /= was.y;
        this.skew.x -= was.skew;
        this._reactor3dStand = null;
    }
    Sprite_Character.prototype._reactor3dBaseUpdate.call(this);
    if (Reactor3D.updateMapModelSprite) Reactor3D.updateMapModelSprite(this);
    // A prop lifted off the ground rises by its lift on a flat map too. An
    // event's height is a 3D map's coordinate; on a flat map it does nothing.
    if (!this._rrCulled && this._character && this._character._reactorLift > 0
        && typeof $gameMap !== "undefined" && $gameMap && $gameMap.tileHeight
        && (typeof this._character.eventId !== "function" || typeof Reactor3D === "undefined"
            || this._character.eventId() >= Reactor3D.PROP_EVENT_BASE
            || !Reactor3D.isEventProp || Reactor3D.isEventProp(this._character.eventId()))) {
        this.y -= this._character._reactorLift * $gameMap.tileHeight();
    }
    // Face Ceiling / Face Ground / Rotate route steps: the sprite turns
    // about its feet (its anchor). The 3D stand is scale and skew, so the
    // rotation passes straight through it.
    if (this._character) {
        const posePitch = this._character._reactorPosePitch || 0;
        const poseSpin = this._character._reactorSpin || 0;
        if (posePitch || poseSpin || this._reactorPoseTurned) {
            // (One felled by a blow from its right goes over to the left.)
            const fallYaw = posePitch > 0 ? this._character._reactorFallYaw : null;
            const side = typeof fallYaw === "number" && Math.sin(fallYaw) < -0.01 ? -1 : 1;
            this.rotation = ((posePitch ? side * posePitch * 90 : 0) + poseSpin) * Math.PI / 180;
            this._reactorPoseTurned = !!(posePitch || poseSpin);
        }
    }
    // Applied last: plugins replace updatePosition wholesale, and a model
    // sprite's frame is only right once updateMapModelSprite has set it.
    // (A sprite its model draws instead is never shown: no order or stand to work out. A culled
    // sprite left the base update before the flag was set this time, and goes on as it always did.)
    if (this._rrDrawnByModel && !this._rrCulled) return;
    if (!this._rrCulled && this.reactorSortedZ) this.z = this.reactorSortedZ();
    const stand = this.reactor3DScale();
    if (!stand) return;
    this.scale.x *= stand.x;
    this.scale.y *= stand.y;
    // Sheared about the anchor, which is already the middle of the feet: the
    // ground line stays level and the top leans, which is the parallelogram a
    // standing billboard actually projects to.
    this.skew.x += stand.skew;
    // Held in a record of its own: `reactor3DScale` refills its record whenever an animation on this sprite asks.
    const held = this._reactor3dStandHeld || (this._reactor3dStandHeld = { x: 1, y: 1, skew: 0 });
    held.x = stand.x; held.y = stand.y; held.skew = stand.skew;
    this._reactor3dStand = held;
};

/**
 * The character's image turn (Mirror, Flip, Rotate about its middle; see
 * Game_CharacterBase.reactorMirror): applied last, around everything above,
 * so a 3D map's stand scale and lean are in the numbers. Mirror and flip are
 * the scale's signs, kept whatever a plugin assigned; a sign this set is put
 * back once the turn is gone, and a sprite never turned is left alone (a
 * plugin's own negative zoom stays its own). The sprite stays on its tile:
 * a flip turns over about the frame's middle, not its feet, and the move
 * that takes is added to the position updatePosition gives every frame.
 */
Sprite_Character.prototype.reactorApplyImage = function() {
    const character = this._character;
    if (!character) return;
    const mirror = !!character._rrMirror, flip = !!character._rrFlip;
    const center = character._rrSpinPivot === "center" && !!this.rotation;
    const held = this._rrImageHeld;
    if (!mirror && !flip && !center && !held) return;
    const scale = this.scale;
    if (mirror) scale.x = -Math.abs(scale.x);
    else if (held && held.mirror) scale.x = Math.abs(scale.x);
    if (flip) scale.y = -Math.abs(scale.y);
    else if (held && held.flip) scale.y = Math.abs(scale.y);
    // The frame's middle, from the anchor, and where each transform puts it (PIXI's matrix: scale, skew, rotation).
    const frame = this._frame, anchor = this.anchor;
    const lx = frame ? frame.width * (0.5 - (anchor ? anchor.x : 0.5)) : 0;
    const ly = frame ? frame.height * (0.5 - (anchor ? anchor.y : 1)) : 0;
    const kx = this.skew ? this.skew.x : 0, ky = this.skew ? this.skew.y : 0;
    const at = (r, sx, sy) => [Math.cos(r + ky) * sx * lx - Math.sin(r - kx) * sy * ly,
        Math.sin(r + ky) * sx * lx + Math.cos(r - kx) * sy * ly];
    const rot = this.rotation || 0;
    const upright = at(0, Math.abs(scale.x), Math.abs(scale.y));
    let dx, dy;
    if (center) {
        const turned = at(rot, scale.x, scale.y);
        dx = upright[0] - turned[0]; dy = upright[1] - turned[1];
    } else {
        // Over in place, then turned about the feet with the rest of it.
        const over = at(0, scale.x, scale.y);
        const cx = upright[0] - over[0], cy = upright[1] - over[1];
        dx = cx * Math.cos(rot) - cy * Math.sin(rot);
        dy = cx * Math.sin(rot) + cy * Math.cos(rot);
    }
    this.x += dx;
    this.y += dy;
    if (mirror || flip || center) {
        const record = held || (this._rrImageHeld = { mirror: false, flip: false });
        record.mirror = mirror; record.flip = flip;
    } else {
        this._rrImageHeld = null;
    }
};

const _rrImageUpdate = Sprite_Character.prototype.update;
Sprite_Character.prototype.update = function() {
    _rrImageUpdate.call(this);
    this.reactorApplyImage();
};

Sprite_Character.prototype.updateOther = function() {
    this.opacity = this._character.opacity();
    if (this._reactor3dBehindCamera) this.opacity = 0;
    this.blendMode = this._character.blendMode();
    this._bushDepth = this._character.bushDepth();
};

//-----------------------------------------------------------------------------
// Sprite_Battler
//
// The superclass of Sprite_Actor and Sprite_Enemy.

function Sprite_Battler() {
    this.initialize(...arguments);
}

Sprite_Battler.prototype = Object.create(Sprite_Clickable.prototype);
Sprite_Battler.prototype.constructor = Sprite_Battler;

Sprite_Battler.prototype.initialize = function(battler) {
    Sprite_Clickable.prototype.initialize.call(this);
    this.initMembers();
    this.setBattler(battler);
};

Sprite_Battler.prototype.initMembers = function() {
    this.anchor.x = 0.5;
    this.anchor.y = 1;
    this._battler = null;
    this._damages = [];
    this._homeX = 0;
    this._homeY = 0;
    this._offsetX = 0;
    this._offsetY = 0;
    this._targetOffsetX = NaN;
    this._targetOffsetY = NaN;
    this._movementDuration = 0;
    this._selectionEffectCount = 0;
};

Sprite_Battler.prototype.setBattler = function(battler) {
    this._battler = battler;
};

Sprite_Battler.prototype.checkBattler = function(battler) {
    return this._battler === battler;
};

Sprite_Battler.prototype.mainSprite = function() {
    return this;
};

Sprite_Battler.prototype.setHome = function(x, y) {
    this._homeX = x;
    this._homeY = y;
    this.updatePosition();
};

Sprite_Battler.prototype.update = function() {
    if (!this._rrIdleFiltersKnown) {
        this._rrIdleFiltersKnown = true;
        Spriteset_Base.restIdleFilters(this._distortionSprite);
    }
    Sprite_Clickable.prototype.update.call(this);
    if (this._battler) {
        this.updateMain();
        this.updateDamagePopup();
        this.updateSelectionEffect();
        this.updateVisibility();
    } else {
        this.bitmap = null;
    }
    ReactorTargetFlash.updateState(this);
};

Sprite_Battler.prototype.updateVisibility = function() {
    Sprite_Clickable.prototype.updateVisibility.call(this);
    if (!this._battler || !this._battler.isSpriteVisible()) {
        this.visible = false;
    }
};

Sprite_Battler.prototype.updateMain = function() {
    if (this._battler.isSpriteVisible()) {
        this.updateBitmap();
        this.updateFrame();
    }
    this.updateMove();
    this.updatePosition();
};

Sprite_Battler.prototype.updateBitmap = function() {
    //
};

Sprite_Battler.prototype.updateFrame = function() {
    //
};

Sprite_Battler.prototype.updateMove = function() {
    if (this._movementDuration > 0) {
        const d = this._movementDuration;
        this._offsetX = (this._offsetX * (d - 1) + this._targetOffsetX) / d;
        this._offsetY = (this._offsetY * (d - 1) + this._targetOffsetY) / d;
        this._movementDuration--;
        if (this._movementDuration === 0) {
            this.onMoveEnd();
        }
    }
};

Sprite_Battler.prototype.updatePosition = function() {
    this.x = this._homeX + this._offsetX;
    this.y = this._homeY + this._offsetY;
};

Sprite_Battler.prototype.updateDamagePopup = function() {
    this.setupDamagePopup();
    if (this._damages.length > 0) {
        for (const damage of this._damages) {
            damage.update();
        }
        if (!this._damages[0].isPlaying()) {
            this.destroyDamageSprite(this._damages[0]);
        }
    }
};

Sprite_Battler.prototype.updateSelectionEffect = function() {
    const target = this.mainSprite();
    if (this._battler.isSelected()) {
        this._selectionEffectCount++;
        if (this._selectionEffectCount % 30 < 15) {
            target.setBlendColor([255, 255, 255, 64]);
        } else {
            target.setBlendColor([0, 0, 0, 0]);
        }
    } else if (this._selectionEffectCount > 0) {
        this._selectionEffectCount = 0;
        target.setBlendColor([0, 0, 0, 0]);
    }
};

Sprite_Battler.prototype.setupDamagePopup = function() {
    if (this._battler.isDamagePopupRequested()) {
        if (this._battler.isSpriteVisible()) {
            this.createDamageSprite();
            // Sprite_Damage shows HP when a result carries both, so a hit
            // that also moved MP (a secondary channel) gets a second number.
            const result = this._battler.result();
            if (result.hpAffected && result.mpDamage !== 0 && !result.missed && !result.evaded && this._battler.isAlive()) {
                this.createDamageSprite(Object.assign({}, result, { hpAffected: false }));
            }
        }
        this._battler.clearDamagePopup();
        this._battler.clearResult();
    }
};

Sprite_Battler.prototype.createDamageSprite = function(result) {
    const last = this._damages[this._damages.length - 1];
    const sprite = new Sprite_Damage();
    if (last) {
        sprite.x = last.x + 8;
        sprite.y = last.y - 16;
    } else {
        sprite.x = this.x + this.damageOffsetX();
        sprite.y = this.y + this.damageOffsetY();
    }
    sprite.setup(this._battler, result);
    this._damages.push(sprite);
    this.parent.addChild(sprite);
};

Sprite_Battler.prototype.destroyDamageSprite = function(sprite) {
    this.parent.removeChild(sprite);
    this._damages.remove(sprite);
    sprite.destroy();
};

Sprite_Battler.prototype.damageOffsetX = function() {
    return 0;
};

Sprite_Battler.prototype.damageOffsetY = function() {
    return 0;
};

Sprite_Battler.prototype.startMove = function(x, y, duration) {
    if (this._targetOffsetX !== x || this._targetOffsetY !== y) {
        this._targetOffsetX = x;
        this._targetOffsetY = y;
        this._movementDuration = duration;
        if (duration === 0) {
            this._offsetX = x;
            this._offsetY = y;
        }
    }
};

Sprite_Battler.prototype.onMoveEnd = function() {
    //
};

Sprite_Battler.prototype.isEffecting = function() {
    return false;
};

Sprite_Battler.prototype.isMoving = function() {
    return this._movementDuration > 0;
};

Sprite_Battler.prototype.inHomePosition = function() {
    return this._offsetX === 0 && this._offsetY === 0;
};

Sprite_Battler.prototype.onMouseEnter = function() {
    $gameTemp.setTouchState(this._battler, "select");
};

Sprite_Battler.prototype.onPress = function() {
    $gameTemp.setTouchState(this._battler, "select");
};

Sprite_Battler.prototype.onClick = function() {
    $gameTemp.setTouchState(this._battler, "click");
};

//-----------------------------------------------------------------------------
// Sprite_Actor
//
// The sprite for displaying an actor.

function Sprite_Actor() {
    this.initialize(...arguments);
}

Sprite_Actor.prototype = Object.create(Sprite_Battler.prototype);
Sprite_Actor.prototype.constructor = Sprite_Actor;

Sprite_Actor.MOTIONS = {
    walk: { index: 0, loop: true },
    wait: { index: 1, loop: true },
    chant: { index: 2, loop: true },
    guard: { index: 3, loop: true },
    damage: { index: 4, loop: false },
    evade: { index: 5, loop: false },
    thrust: { index: 6, loop: false },
    swing: { index: 7, loop: false },
    missile: { index: 8, loop: false },
    skill: { index: 9, loop: false },
    spell: { index: 10, loop: false },
    item: { index: 11, loop: false },
    escape: { index: 12, loop: true },
    victory: { index: 13, loop: true },
    dying: { index: 14, loop: true },
    abnormal: { index: 15, loop: true },
    sleep: { index: 16, loop: true },
    dead: { index: 17, loop: true }
};

Sprite_Actor.prototype.initialize = function(battler) {
    Sprite_Battler.prototype.initialize.call(this, battler);
    this.moveToStartPosition();
};

Sprite_Actor.prototype.initMembers = function() {
    Sprite_Battler.prototype.initMembers.call(this);
    this._battlerName = "";
    this._motion = null;
    this._motionCount = 0;
    this._pattern = 0;
    this.createShadowSprite();
    this.createWeaponSprite();
    this.createMainSprite();
    this.createStateSprite();
};

Sprite_Actor.prototype.mainSprite = function() {
    return this._mainSprite;
};

Sprite_Actor.prototype.createMainSprite = function() {
    this._mainSprite = new Sprite();
    this._mainSprite.anchor.x = 0.5;
    this._mainSprite.anchor.y = 1;
    this.addChild(this._mainSprite);
};

Sprite_Actor.prototype.createShadowSprite = function() {
    this._shadowSprite = new Sprite();
    this._shadowSprite.bitmap = ImageManager.loadSystem("Shadow2");
    this._shadowSprite.anchor.x = 0.5;
    this._shadowSprite.anchor.y = 0.5;
    this._shadowSprite.y = -2;
    this.addChild(this._shadowSprite);
};

Sprite_Actor.prototype.createWeaponSprite = function() {
    this._weaponSprite = new Sprite_Weapon();
    this.addChild(this._weaponSprite);
};

Sprite_Actor.prototype.createStateSprite = function() {
    this._stateSprite = new Sprite_StateOverlay();
    this.addChild(this._stateSprite);
};

Sprite_Actor.prototype.setBattler = function(battler) {
    Sprite_Battler.prototype.setBattler.call(this, battler);
    if (battler !== this._actor) {
        this._actor = battler;
        if (battler) {
            this.setActorHome(battler.index());
        } else {
            this._mainSprite.bitmap = null;
            this._battlerName = "";
        }
        this.startEntryMotion();
        this._stateSprite.setup(battler);
    }
};

Sprite_Actor.prototype.moveToStartPosition = function() {
    this.startMove(300, 0, 0);
};

/**
 * The party's line is written for the default battle field (808 x 616). On any other field the same line
 * stands at the same place across the whole field, not in its top-left corner: places move, sprites keep
 * their size. Troop positions are the project's own and are used as written.
 * `Sprite_Battler.FIELD_FIT = false` turns it off.
 */
Sprite_Battler.FIELD_FIT = true;
Sprite_Battler.FIELD_WIDTH = 808;
Sprite_Battler.FIELD_HEIGHT = 616;
Sprite_Battler.fieldPoint = function(x, y) {
    const width = typeof Graphics !== "undefined" ? Number(Graphics.boxWidth) || 0 : 0;
    const height = typeof Graphics !== "undefined" ? Number(Graphics.boxHeight) || 0 : 0;
    if (!this.FIELD_FIT || !(width > 0 && height > 0) || (width === this.FIELD_WIDTH && height === this.FIELD_HEIGHT)) return [x, y];
    return [Math.round(x * width / this.FIELD_WIDTH), Math.round(y * height / this.FIELD_HEIGHT)];
};

Sprite_Actor.prototype.setActorHome = function(index) {
    const [x, y] = Sprite_Battler.fieldPoint(600 + index * 32, 280 + index * 48);
    this.setHome(x, y);
};

Sprite_Actor.prototype.update = function() {
    Sprite_Battler.prototype.update.call(this);
    this.updateShadow();
    if (this._actor) {
        this.updateMotion();
    }
};

Sprite_Actor.prototype.updateShadow = function() {
    this._shadowSprite.visible = !!this._actor;
};

Sprite_Actor.prototype.updateMain = function() {
    Sprite_Battler.prototype.updateMain.call(this);
    if (this._actor.isSpriteVisible() && !this.isMoving()) {
        this.updateTargetPosition();
    }
};

Sprite_Actor.prototype.setupMotion = function() {
    if (this._actor.isMotionRequested()) {
        this.startMotion(this._actor.motionType());
        this._actor.clearMotion();
    }
};

Sprite_Actor.prototype.setupWeaponAnimation = function() {
    if (this._actor.isWeaponAnimationRequested()) {
        this._weaponSprite.setup(this._actor.weaponImageId());
        this._actor.clearWeaponAnimation();
    }
};

Sprite_Actor.prototype.startMotion = function(motionType) {
    const newMotion = Sprite_Actor.MOTIONS[motionType];
    if (this._motion !== newMotion) {
        this._motion = newMotion;
        this._motionCount = 0;
        this._pattern = 0;
    }
};

Sprite_Actor.prototype.updateTargetPosition = function() {
    if (this._actor.canMove() && BattleManager.isEscaped()) {
        this.retreat();
    } else if (this.shouldStepForward()) {
        this.stepForward();
    } else if (!this.inHomePosition()) {
        this.stepBack();
    }
};

Sprite_Actor.prototype.shouldStepForward = function() {
    return this._actor.isInputting() || this._actor.isActing();
};

Sprite_Actor.prototype.updateBitmap = function() {
    Sprite_Battler.prototype.updateBitmap.call(this);
    const name = this._actor.battlerName();
    if (this._battlerName !== name) {
        this._battlerName = name;
        this._mainSprite.bitmap = ImageManager.loadSvActor(name);
    }
};

Sprite_Actor.prototype.updateFrame = function() {
    Sprite_Battler.prototype.updateFrame.call(this);
    const bitmap = this._mainSprite.bitmap;
    if (bitmap) {
        const motionIndex = this._motion ? this._motion.index : 0;
        const pattern = this._pattern < 3 ? this._pattern : 1;
        const cw = bitmap.width / 9;
        const ch = bitmap.height / 6;
        const cx = Math.floor(motionIndex / 6) * 3 + pattern;
        const cy = motionIndex % 6;
        this._mainSprite.setFrame(cx * cw, cy * ch, cw, ch);
        this.setFrame(0, 0, cw, ch);
    }
};

Sprite_Actor.prototype.updateMove = function() {
    const bitmap = this._mainSprite.bitmap;
    if (!bitmap || bitmap.isReady()) {
        Sprite_Battler.prototype.updateMove.call(this);
    }
};

Sprite_Actor.prototype.updateMotion = function() {
    this.setupMotion();
    this.setupWeaponAnimation();
    if (this._actor.isMotionRefreshRequested()) {
        this.refreshMotion();
        this._actor.clearMotion();
    }
    this.updateMotionCount();
};

Sprite_Actor.prototype.updateMotionCount = function() {
    if (this._motion && ++this._motionCount >= this.motionSpeed()) {
        if (this._motion.loop) {
            this._pattern = (this._pattern + 1) % 4;
        } else if (this._pattern < 2) {
            this._pattern++;
        } else {
            this.refreshMotion();
        }
        this._motionCount = 0;
    }
};

Sprite_Actor.prototype.motionSpeed = function() {
    return 12;
};

Sprite_Actor.prototype.refreshMotion = function() {
    const actor = this._actor;
    if (actor) {
        const stateMotion = actor.stateMotionIndex();
        if (actor.isInputting() || actor.isActing()) {
            this.startMotion("walk");
        } else if (stateMotion === 3) {
            this.startMotion("dead");
        } else if (stateMotion === 2) {
            this.startMotion("sleep");
        } else if (actor.isChanting()) {
            this.startMotion("chant");
        } else if (actor.isGuard() || actor.isGuardWaiting()) {
            this.startMotion("guard");
        } else if (stateMotion === 1) {
            this.startMotion("abnormal");
        } else if (actor.isDying()) {
            this.startMotion("dying");
        } else if (actor.isUndecided()) {
            this.startMotion("walk");
        } else {
            this.startMotion("wait");
        }
    }
};

Sprite_Actor.prototype.startEntryMotion = function() {
    if (this._actor && this._actor.canMove()) {
        this.startMotion("walk");
        this.startMove(0, 0, 30);
    } else if (!this.isMoving()) {
        this.refreshMotion();
        this.startMove(0, 0, 0);
    }
};

Sprite_Actor.prototype.stepForward = function() {
    this.startMove(-48, 0, 12);
};

Sprite_Actor.prototype.stepBack = function() {
    this.startMove(0, 0, 12);
};

Sprite_Actor.prototype.retreat = function() {
    this.startMove(300, 0, 30);
};

Sprite_Actor.prototype.onMoveEnd = function() {
    Sprite_Battler.prototype.onMoveEnd.call(this);
    if (!BattleManager.isBattleEnd()) {
        this.refreshMotion();
    }
};

Sprite_Actor.prototype.damageOffsetX = function() {
    return Sprite_Battler.prototype.damageOffsetX.call(this) - 32;
};

Sprite_Actor.prototype.damageOffsetY = function() {
    return Sprite_Battler.prototype.damageOffsetY.call(this);
};

//-----------------------------------------------------------------------------
// Sprite_Enemy
//
// The sprite for displaying an enemy.

function Sprite_Enemy() {
    this.initialize(...arguments);
}

Sprite_Enemy.prototype = Object.create(Sprite_Battler.prototype);
Sprite_Enemy.prototype.constructor = Sprite_Enemy;

Sprite_Enemy.prototype.initialize = function(battler) {
    Sprite_Battler.prototype.initialize.call(this, battler);
};

Sprite_Enemy.prototype.initMembers = function() {
    Sprite_Battler.prototype.initMembers.call(this);
    this._enemy = null;
    this._appeared = false;
    this._battlerName = null;
    this._battlerHue = 0;
    this._effectType = null;
    this._effectDuration = 0;
    this._shake = 0;
    this._corpse = 0;
    this.createStateIconSprite();
};

Sprite_Enemy.prototype.createStateIconSprite = function() {
    this._stateIconSprite = new Sprite_StateIcon();
    this.addChild(this._stateIconSprite);
};

Sprite_Enemy.prototype.setBattler = function(battler) {
    Sprite_Battler.prototype.setBattler.call(this, battler);
    this._enemy = battler;
    this.setHome(battler.screenX(), battler.screenY());
    this._stateIconSprite.setup(battler);
};

Sprite_Enemy.prototype.update = function() {
    Sprite_Battler.prototype.update.call(this);
    if (this._enemy) {
        this.updateEffect();
        this.updateStateSprite();
    }
};

Sprite_Enemy.prototype.updateBitmap = function() {
    Sprite_Battler.prototype.updateBitmap.call(this);
    const name = this._enemy.battlerName();
    const hue = this._enemy.battlerHue();
    if (this._battlerName !== name || this._battlerHue !== hue) {
        this._battlerName = name;
        this._battlerHue = hue;
        this.loadBitmap(name);
        this.setHue(hue);
        this.initVisibility();
    }
};

Sprite_Enemy.prototype.loadBitmap = function(name) {
    if ($gameSystem.isSideView()) {
        this.bitmap = ImageManager.loadSvEnemy(name);
    } else {
        this.bitmap = ImageManager.loadEnemy(name);
    }
};

Sprite_Enemy.prototype.setHue = function(hue) {
    Sprite_Battler.prototype.setHue.call(this, hue);
    for (const child of this.children) {
        if (child.setHue) {
            child.setHue(-hue);
        }
    }
};

Sprite_Enemy.prototype.updateFrame = function() {
    Sprite_Battler.prototype.updateFrame.call(this);
    if (this._effectType === "bossCollapse") {
        this.setFrame(0, 0, this.bitmap.width, this._effectDuration);
    } else {
        this.setFrame(0, 0, this.bitmap.width, this.bitmap.height);
    }
};

Sprite_Enemy.prototype.updatePosition = function() {
    Sprite_Battler.prototype.updatePosition.call(this);
    this.x += this._shake;
    // A body lies along the ground line it stood on, centered where it stood: the picture turns about its feet,
    // which would carry its middle half its height to one side and leave half its width under the line.
    if (this._corpse > 0) {
        const lie = this._corpse;
        this.x -= Sprite_Enemy.CORPSE_TURN * lie * this.height / 2;
        this.y -= lie * this.width / 2;
    }
};

Sprite_Enemy.prototype.updateStateSprite = function() {
    this._stateIconSprite.y = -Math.round((this.bitmap.height + 40) * 0.9);
    if (this._stateIconSprite.y < 20 - this.y) {
        this._stateIconSprite.y = 20 - this.y;
    }
};

Sprite_Enemy.prototype.initVisibility = function() {
    this._appeared = this._enemy.isAlive();
    this.layCorpse(0);
    // One that is a body already (the battle's sprites were made again) lies as it was left.
    if (!this._appeared && this._enemy.isDead() && this._enemy.collapseType() === Game_BattlerBase.COLLAPSE_CORPSE) {
        this.layCorpse(1);
    } else if (!this._appeared) {
        this.opacity = 0;
    }
};

Sprite_Enemy.prototype.setupEffect = function() {
    if (this._appeared && this._enemy.isEffectRequested()) {
        this.startEffect(this._enemy.effectType());
        this._enemy.clearEffect();
    }
    if (!this._appeared && this._enemy.isAlive()) {
        this.startEffect("appear");
    } else if (this._appeared && this._enemy.isHidden()) {
        this.startEffect("disappear");
    }
};

Sprite_Enemy.prototype.startEffect = function(effectType) {
    this.destroyParticleCollapse();
    if (this._actFlash) {
        this._actFlash = false;
        this.clearHitFlash("act");
    }
    // A body that is alive again gets up rather than fading in.
    if (effectType === "appear" && this._corpse > 0) {
        effectType = "corpseRise";
    }
    this._effectType = effectType;
    switch (this._effectType) {
        case "appear":
            this.startAppear();
            break;
        case "disappear":
            this.startDisappear();
            break;
        case "whiten":
            this.startWhiten();
            break;
        case "blink":
            this.startBlink();
            break;
        case "collapse":
            this.startCollapse();
            break;
        case "bossCollapse":
            this.startBossCollapse();
            break;
        case "instantCollapse":
            this.startInstantCollapse();
            break;
        case "ashCollapse":
            this.startParticleCollapse("ash");
            break;
        case "emberCollapse":
            this.startParticleCollapse("ember");
            break;
        case "wispCollapse":
            this.startParticleCollapse("wisp");
            break;
        case "shatterCollapse":
            this.startParticleCollapse("shatter");
            break;
        case "corpseCollapse":
            this.startCorpseCollapse();
            break;
        case "corpseRise":
            this.startCorpseRise();
            break;
    }
    this.revertToNormal();
};

Sprite_Enemy.prototype.startAppear = function() {
    this._effectDuration = 16;
    this._appeared = true;
};

Sprite_Enemy.prototype.startDisappear = function() {
    this._effectDuration = 32;
    this._appeared = false;
};

Sprite_Enemy.prototype.startWhiten = function() {
    // The project's own flash for an enemy about to act (Database > System 1 > Battles), else the stock white.
    const flash = ReactorTargetFlash.enemyActFlash();
    this._effectDuration = flash ? Math.ceil(flash.duration) : 16;
    this._actFlash = !!flash;
    if (flash) {
        this.setHitFlash(flash, "act");
    }
};

Sprite_Enemy.prototype.startBlink = function() {
    this._effectDuration = 20;
};

Sprite_Enemy.prototype.startCollapse = function() {
    this._effectDuration = 32;
    this._appeared = false;
};

Sprite_Enemy.prototype.startBossCollapse = function() {
    this._effectDuration = this.bitmap.height;
    this._appeared = false;
};

Sprite_Enemy.prototype.startInstantCollapse = function() {
    this._effectDuration = 16;
    this._appeared = false;
};

Sprite_Enemy.prototype.startCorpseCollapse = function() {
    this._effectDuration = Sprite_Enemy.CORPSE_FRAMES;
    this._appeared = false;
};

Sprite_Enemy.prototype.startCorpseRise = function() {
    this._effectDuration = Sprite_Enemy.CORPSE_RISE;
    this._appeared = true;
};

Sprite_Enemy.prototype.updateEffect = function() {
    this.setupEffect();
    if (this._effectDuration > 0) {
        this._effectDuration--;
        switch (this._effectType) {
            case "whiten":
                this.updateWhiten();
                break;
            case "blink":
                this.updateBlink();
                break;
            case "appear":
                this.updateAppear();
                break;
            case "disappear":
                this.updateDisappear();
                break;
            case "collapse":
                this.updateCollapse();
                break;
            case "bossCollapse":
                this.updateBossCollapse();
                break;
            case "instantCollapse":
                this.updateInstantCollapse();
                break;
            case "ashCollapse":
            case "emberCollapse":
            case "shatterCollapse":
            case "wispCollapse":
                this.updateParticleCollapse();
                break;
            case "corpseCollapse":
                this.updateCorpseCollapse();
                break;
            case "corpseRise":
                this.updateCorpseRise();
                break;
        }
        if (this._effectDuration === 0) {
            this._effectType = null;
        }
    }
    // A body is dimmed while nothing else is playing on it (every effect starts from a clean sprite).
    if (this._corpse > 0 && !this._effectType) {
        this.setBlendColor(Sprite_Enemy.CORPSE_SHADE);
    }
};

Sprite_Enemy.prototype.isEffecting = function() {
    return this._effectType !== null;
};

Sprite_Enemy.prototype.revertToNormal = function() {
    this._shake = 0;
    this.blendMode = 0;
    this.opacity = 255;
    this.setBlendColor([0, 0, 0, 0]);
};

Sprite_Enemy.prototype.updateWhiten = function() {
    if (this._actFlash) {
        return;
    }
    const alpha = 128 - (16 - this._effectDuration) * 8;
    this.setBlendColor([255, 255, 255, alpha]);
};

Sprite_Enemy.prototype.updateBlink = function() {
    this.opacity = this._effectDuration % 10 < 5 ? 255 : 0;
};

Sprite_Enemy.prototype.updateAppear = function() {
    this.opacity = (16 - this._effectDuration) * 16;
};

Sprite_Enemy.prototype.updateDisappear = function() {
    this.opacity = 256 - (32 - this._effectDuration) * 10;
};

Sprite_Enemy.prototype.updateCollapse = function() {
    this.blendMode = 1;
    this.setBlendColor([255, 128, 128, 128]);
    this.opacity *= this._effectDuration / (this._effectDuration + 1);
};

Sprite_Enemy.prototype.updateBossCollapse = function() {
    this._shake = (this._effectDuration % 2) * 4 - 2;
    this.blendMode = 1;
    this.opacity *= this._effectDuration / (this._effectDuration + 1);
    this.setBlendColor([255, 255, 255, 255 - this.opacity]);
    if (this._effectDuration % 20 === 19) {
        SoundManager.playBossCollapse2();
    }
};

Sprite_Enemy.prototype.updateInstantCollapse = function() {
    this.opacity = 0;
};

//-----------------------------------------------------------------------------
// Corpse -- Collapse Effect trait value 8.
//
// The battler goes over and stays: the picture turns onto its side about the
// ground it stood on and is dimmed. It is still there to be revived, and one
// that is gets up again.

Sprite_Enemy.CORPSE_FRAMES = 24;
Sprite_Enemy.CORPSE_RISE = 16;
// Which way the picture turns: -1 puts its head to the left, away from the party.
Sprite_Enemy.CORPSE_TURN = -1;
Sprite_Enemy.CORPSE_SHADE = [0, 0, 0, 96];

/** Lays the sprite `amount` of the way down: 0 standing, 1 flat. */
Sprite_Enemy.prototype.layCorpse = function(amount) {
    this._corpse = Math.max(0, Math.min(1, amount));
    this.rotation = Sprite_Enemy.CORPSE_TURN * this._corpse * Math.PI / 2;
    if (this._stateIconSprite) {
        this._stateIconSprite.visible = this._corpse === 0;
    }
};

Sprite_Enemy.prototype.updateCorpseCollapse = function() {
    // It tips slowly and lands fast, as a thing falling does.
    const t = 1 - this._effectDuration / Sprite_Enemy.CORPSE_FRAMES;
    this.layCorpse(t * t);
    const shade = Sprite_Enemy.CORPSE_SHADE;
    this.setBlendColor([shade[0], shade[1], shade[2], shade[3] * t]);
};

Sprite_Enemy.prototype.updateCorpseRise = function() {
    const t = this._effectDuration / Sprite_Enemy.CORPSE_RISE;
    this.layCorpse(t * t * (3 - 2 * t));
};

//-----------------------------------------------------------------------------
// Particle collapse -- Collapse Effect trait values 4 (Ash) and 5 (Ember).
//
// The battler's own bitmap is cut into a grid of cells, each becoming one
// particle that is released on a bottom-up wave, then drifts upward, spins,
// shrinks and fades. Ember additionally tints the shards towards fire and
// spawns an additive spark layer.
//
// Three PIXI 8 facts shape the implementation:
//
//   * A ParticleContainer draws `particleChildren` -- Particle objects handed
//     to addParticle() -- and binds ONE texture source for the whole
//     container. Per-particle UVs come from each Particle's own frame, so the
//     cells can be sub-frames of the battler texture, but the shards and the
//     sparks (a different source) need containers of their own.
//   * Of the per-particle attributes only `position` is dynamic by default.
//     Scale, rotation and colour must be opted into or they bake at frame one.
//   * js/libs/pixi_compat.js replaces PIXI.ParticleContainer with a plain
//     Container so MZ-era plugins that addChild() sprites to it still draw,
//     and parks the real class on PIXI.__v8ParticleContainer.
//
// The layers are siblings of the battler sprite rather than children: the art
// is hidden by taking the sprite's opacity to 0, and in a stock project
// mainSprite() *is* the sprite, so a child layer would be hidden along with it.
//-----------------------------------------------------------------------------

Sprite_Enemy.PARTICLE_COLLAPSE = {
    ash: {
        cellSize: 4,
        waveSpread: 45,
        shardLife: 70,
        buoyancy: 0.012,
        curlAmplitude: 1.8,
        curlFrequency: 0.11,
        fadePower: 2,
        tint: 0,
        sparks: 0
    },
    // `tintRamp` is how many frames a shard takes to reach the preset tint.
    // It defaults to 22, which outlasts a short preset's whole shard life --
    // a fast preset has to shorten it or its shards die before they colour.
    //
    // Spark fields below are read only when `sparks` is above zero. They
    // describe a soft blob on a ballistic path: how it is coloured, how many
    // are struck, how long each lives and how quickly it fades. One emitter
    // serves every look -- the difference between a spark and a wisp is
    // entirely in these numbers.
    //
    //   sparkHot/sparkCool  the tint ramp a spark walks from birth to death
    //   sparkStops          the blob's own gradient, as [offset, css] pairs
    //   sparkLife           [min, max] frames
    //   sparkDrift          lateral spread at birth
    //   sparkRise           [min, max] vertical speed at birth, negative is up
    //   sparkGravity        downward acceleration per frame
    //   sparkSize           [min, max] scale
    //   sparkFade           fade exponent; 2 is fire's hard fade
    //   sparkPeak           highest alpha a spark reaches
    //   emitOnRelease       chance a releasing cell strikes a spark
    //   emitWhileAging      per-frame chance a young shard strikes another
    ember: {
        cellSize: 4,
        waveSpread: 45,
        shardLife: 70,
        buoyancy: 0.03,
        curlAmplitude: 4,
        curlFrequency: 0.16,
        fadePower: 1.6,
        tint: 0xff5a1e,
        tintRamp: 22,
        sparks: 600,
        sparkHot: 0xff5a10,
        sparkCool: 0xfff0c0,
        sparkStops: [
            [0, "rgba(255, 255, 255, 1)"],
            [0.28, "rgba(255, 205, 120, 0.9)"],
            [0.62, "rgba(255, 110, 30, 0.38)"],
            [1, "rgba(255, 70, 10, 0)"]
        ],
        sparkLife: [22, 42],
        sparkDrift: 1.5,
        sparkRise: [-0.7, -2.1],
        sparkGravity: 0.045,
        sparkSize: [0.1, 0.26],
        sparkFade: 2,
        sparkPeak: 1,
        emitOnRelease: 0.3,
        emitWhileAging: 0.012
    },
    // The same emitter as ember, slowed down and softened: longer-lived,
    // larger, gentler-fading blobs with no opaque core, so overlapping sparks
    // accumulate into a glow rather than reading as hot grit. Nothing here is
    // a new mechanism, only different numbers.
    // Glass. The three above are dissolves: a wave climbs the battler and
    // what it passes drifts off. Shatter is a break -- every cell leaves at
    // once, thrown outward from the middle and falling, keeping its size and
    // its colour, so the battler reads as coming apart rather than fading.
    //
    //   burst      outward speed from the middle; 0 is the drifting kind
    //   spin       tumble per frame; the dissolves use a gentle 0.14
    //   shrink     how much of its size a shard loses; 0 keeps all of it
    //
    // `buoyancy` is negative here, which is simply gravity: the update
    // subtracts it from the fall each frame, so a negative one accelerates
    // downward instead of lifting.
    shatter: {
        fragments: true,
        hold: 1.5,
        cellSize: 11,
        waveSpread: 3,
        shardLife: 130,
        lift: 0.22,
        buoyancy: -0.055,
        curlAmplitude: 0,
        curlFrequency: 0,
        fadePower: 0.45,
        tint: 0,
        burst: 0.17,
        settle: 26,
        spin: 0.05,
        shrink: 0,
        sparks: 260,
        sparkHot: 0xdff2ff,
        sparkCool: 0xffffff,
        sparkStops: [
            [0, "rgba(255, 255, 255, 1)"],
            [0.35, "rgba(214, 240, 255, 0.75)"],
            [1, "rgba(160, 210, 255, 0)"]
        ],
        sparkLife: [10, 20],
        sparkDrift: 2.2,
        sparkRise: [-0.4, -1.4],
        sparkGravity: 0.07,
        sparkSize: [0.07, 0.17],
        sparkFade: 2.4,
        sparkPeak: 1,
        emitOnRelease: 0.16,
        emitWhileAging: 0
    },
    wisp: {
        cellSize: 4,
        waveSpread: 45,
        shardLife: 70,
        buoyancy: 0.014,
        curlAmplitude: 2.6,
        curlFrequency: 0.09,
        fadePower: 1.7,
        tint: 0x5fe8a8,
        tintRamp: 22,
        sparks: 700,
        sparkHot: 0x3fe0a0,
        sparkCool: 0xe8fff4,
        sparkStops: [
            [0, "rgba(240, 255, 248, 0.92)"],
            [0.2, "rgba(160, 255, 212, 0.6)"],
            [0.5, "rgba(62, 226, 152, 0.24)"],
            [1, "rgba(18, 140, 92, 0)"]
        ],
        sparkLife: [55, 100],
        sparkDrift: 0.5,
        sparkRise: [-0.22, -0.6],
        sparkGravity: 0.01,
        sparkSize: [0.18, 0.4],
        sparkFade: 1.3,
        sparkPeak: 0.96,
        emitOnRelease: 0.2,
        emitWhileAging: 0.01
    }
};

Sprite_Enemy.prototype.startParticleCollapse = function(presetName) {
    this._appeared = false;
    const preset = Sprite_Enemy.PARTICLE_COLLAPSE[presetName];
    const state = preset
        ? (preset.fragments ? this.createFragmentCollapse(preset) : this.createParticleCollapse(preset))
        : null;
    if (!state) {
        // No bitmap yet, no PIXI 8 particles, or nothing opaque to cut up:
        // fall back to the standard collapse rather than skipping the death.
        this._effectType = "collapse";
        this._effectDuration = 32;
        return;
    }
    this._particleCollapse = state;
    this._effectDuration = state.duration;
};

/**
 * The descendant that actually carries the battler art.
 *
 * mainSprite() is not it, whatever its name suggests: VisuStella's Battle Core
 * parents the art under a distortion sprite and returns THAT, so mainSprite()
 * itself holds no bitmap and a collapse reading it would fall back for every
 * enemy in any project running Battle Core. In a stock project mainSprite()
 * *is* this sprite, and does hold one.
 *
 * @returns {Sprite|null} The sprite holding a ready bitmap, or null.
 */
Sprite_Enemy.prototype.particleCollapseArtSprite = function() {
    const holdsArt = function(sprite) {
        const bitmap = sprite ? sprite.bitmap : null;
        return !!(bitmap && bitmap.isReady() && bitmap.width > 0 && bitmap.height > 0);
    };
    // Where Battle Core has built _mainSprite, that is the only candidate: it
    // owns the art, and the distortion sprite mainSprite() hands back is a
    // container whose bitmap -- if some plugin has given it one -- belongs to
    // that plugin, not to this battler. Falling through to it while the art is
    // still loading dissolves the wrong image rather than nothing, which is
    // worse than waiting: measured here as a 370x435 generated surface cut into
    // 6305 shards in place of a 131x135 battler.
    if (this._mainSprite) {
        return holdsArt(this._mainSprite) ? this._mainSprite : null;
    }
    const main = this.mainSprite();
    if (holdsArt(main)) {
        return main;
    }
    return holdsArt(this) ? this : null;
};

/**
 * Where the art sprite sits in this sprite's own coordinates, so the particles
 * can stand in for it exactly however deeply Battle Core has nested it.
 *
 * @param {Sprite} art - The sprite returned by particleCollapseArtSprite.
 * @returns {object} An {x, y} offset.
 */
Sprite_Enemy.prototype.particleCollapseArtOffset = function(art) {
    let x = 0;
    let y = 0;
    for (let node = art; node && node !== this; node = node.parent) {
        x += node.x;
        y += node.y;
    }
    return { x: x, y: y };
};

/**
 * The battler cut into triangles that fly apart: glass, not grit.
 *
 * A particle is a quad however small it is cut, so a break made of them reads
 * as chunks. Real shards need real polygons, so this path builds one PIXI.Mesh
 * whose triangles are cut from the battler's own frame -- a jittered grid, each
 * cell split on a random diagonal, so no two pieces are the same shape -- and
 * moves their corners itself each frame. One mesh is one draw call, and a few
 * hundred triangles cost less arithmetic per frame than the particle path.
 *
 * @param {object} preset - A PARTICLE_COLLAPSE entry carrying `fragments`.
 * @returns {?object} The collapse state, or null if it cannot be built.
 */
Sprite_Enemy.prototype.createFragmentCollapse = function(preset) {
    if (typeof PIXI.Mesh !== "function" || typeof PIXI.MeshGeometry !== "function") {
        return null;
    }
    const parent = this.parent;
    const art = this.particleCollapseArtSprite();
    if (!parent || !art) {
        return null;
    }
    const bitmap = art.bitmap;
    const frame = art._frame;
    const useFrame = frame && frame.width > 0 && frame.height > 0;
    const frameX = useFrame ? Math.floor(frame.x) : 0;
    const frameY = useFrame ? Math.floor(frame.y) : 0;
    const width = useFrame ? Math.floor(frame.width) : bitmap.width;
    const height = useFrame ? Math.floor(frame.height) : bitmap.height;
    const base = bitmap.baseTexture;
    const source = base ? base.source || base : null;
    if (width < 1 || height < 1 || !source) {
        return null;
    }
    const anchorX = art.anchor ? art.anchor.x : 0.5;
    const anchorY = art.anchor ? art.anchor.y : 1;
    const offset = this.particleCollapseArtOffset(art);
    const cell = preset.cellSize;
    const columns = Math.ceil(width / cell);
    const rows = Math.ceil(height / cell);
    const alphaMap = this.particleCollapseAlphaMap(source, bitmap.width, bitmap.height);
    const imageWidth = bitmap.width || 1;
    const imageHeight = bitmap.height || 1;
    // The art's own middle, in the coordinates the corners use, so the break
    // can be aimed and timed outward from it.
    const centreX = offset.x + width / 2 - width * anchorX;
    const centreY = offset.y + height / 2 - height * anchorY;
    const burstSpeed = preset.burst || 0;
    const burstRadius = Math.max(1, Math.hypot(width, height) / 2);
    const spinRange = preset.spin ?? 0.14;
    const jitter = cell * 0.3;

    const triangles = [];
    const positions = [];
    const uvs = [];
    // A grid point, nudged off the lattice so the cut lines are irregular. The
    // rim keeps its true edge, or the silhouette would fray.
    const nudge = (value, limit) => (value <= 0 || value >= limit)
        ? value
        : Math.max(0, Math.min(limit, value + (Math.random() - 0.5) * jitter));
    const grid = [];
    for (let row = 0; row <= rows; row++) {
        const line = [];
        for (let column = 0; column <= columns; column++) {
            line.push({
                x: nudge(Math.min(width, column * cell), width),
                y: nudge(Math.min(height, row * cell), height)
            });
        }
        grid.push(line);
    }
    const push = (corners) => {
        let cx = 0, cy = 0;
        for (const corner of corners) { cx += corner.x / 3; cy += corner.y / 3; }
        const originX = offset.x + cx - width * anchorX;
        const originY = offset.y + cy - height * anchorY;
        const awayX = originX - centreX, awayY = originY - centreY;
        const reach = Math.hypot(awayX, awayY) || 0.0001;
        const speed = burstSpeed * (0.45 + Math.random() * 0.8);
        const local = [];
        for (const corner of corners) {
            local.push(corner.x - cx, corner.y - cy);
            positions.push(0, 0);
            uvs.push((frameX + corner.x) / imageWidth, (frameY + corner.y) / imageHeight);
        }
        triangles.push({
            originX: originX,
            originY: originY,
            local: local,
            driftX: (awayX / reach) * speed + (Math.random() - 0.5) * 0.4,
            driftY: (awayY / reach) * speed * 0.7,
            lift: 0.35 + Math.random() * 0.75,
            spin: (Math.random() - 0.5) * spinRange,
            delay: Math.round(
                (reach / burstRadius) * preset.waveSpread * 0.55 + Math.random() * preset.waveSpread * 0.45
            )
        });
    };
    for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
            const x = column * cell, y = row * cell;
            const w = Math.min(cell, width - x), h = Math.min(cell, height - y);
            if (alphaMap && !this.isParticleCollapseCellVisible(
                    alphaMap, bitmap.width, frameX + x, frameY + y, w, h)) {
                continue;
            }
            const a = grid[row][column], b = grid[row][column + 1];
            const c = grid[row + 1][column + 1], d = grid[row + 1][column];
            // A random diagonal, so the cut lines do not all run one way.
            if (Math.random() < 0.5) { push([a, b, c]); push([a, c, d]); }
            else { push([a, b, d]); push([b, c, d]); }
        }
    }
    if (!triangles.length) {
        return null;
    }
    const indices = new Uint32Array(triangles.length * 3);
    for (let i = 0; i < indices.length; i++) indices[i] = i;
    const geometry = new PIXI.MeshGeometry({
        positions: new Float32Array(positions),
        uvs: new Float32Array(uvs),
        indices: indices,
        shrinkBuffersToFit: false
    });
    const mesh = new PIXI.Mesh({
        geometry: geometry,
        texture: new PIXI.Texture({ source: source })
    });
    mesh.eventMode = "none";
    parent.addChild(mesh);
    let longestDelay = 0;
    for (const triangle of triangles) longestDelay = Math.max(longestDelay, triangle.delay);
    const state = {
        fragments: true,
        mesh: mesh,
        geometry: geometry,
        triangles: triangles,
        layers: [mesh],
        shards: [],
        sparks: null,
        // Feet level in the art's own coordinates: where a shard comes to rest.
        floor: offset.y + height - height * anchorY,
        duration: Math.round(longestDelay + preset.shardLife + 8),
        preset: preset
    };
    this.updateFragmentCollapse(state, 0);
    return state;
};

/**
 * Move every triangle: thrown out from the middle, turning about its own,
 * falling, and stopped by the floor the battler stood on.
 *
 * @param {object} state - The collapse state from createFragmentCollapse.
 * @param {number} elapsed - Frames since the collapse began.
 */
Sprite_Enemy.prototype.updateFragmentCollapse = function(state, elapsed) {
    const preset = state.preset;
    const positions = state.geometry.positions;
    const hold = preset.hold ?? 1;
    let at = 0;
    let oldest = 0;
    for (let i = 0; i < state.triangles.length; i++) {
        const triangle = state.triangles[i];
        const age = Math.max(0, elapsed - triangle.delay);
        oldest = Math.max(oldest, age);
        // Not linear: a break holds, then opens. The throw settles after a
        // beat, so a shard that lands stays where it fell instead of sliding
        // outward for the rest of its life and smearing the pile flat.
        const thrown = Math.pow(Math.min(age, preset.settle ?? age), hold);
        const lift = (preset.lift ?? 0) * triangle.lift;
        let x = triangle.originX + triangle.driftX * thrown;
        // Out on the burst curve, up on a brief kick, then down under gravity.
        let y = triangle.originY + triangle.driftY * thrown - lift * age - preset.buoyancy * age * age;
        if (y > state.floor) y = state.floor;
        const turn = triangle.spin * age;
        const cos = Math.cos(turn), sin = Math.sin(turn);
        for (let corner = 0; corner < 3; corner++) {
            const lx = triangle.local[corner * 2], ly = triangle.local[corner * 2 + 1];
            positions[at++] = x + lx * cos - ly * sin;
            positions[at++] = y + lx * sin + ly * cos;
        }
    }
    state.geometry.getBuffer("aPosition").update();
    const remaining = Math.max(0, 1 - oldest / preset.shardLife);
    state.mesh.alpha = Math.pow(remaining, preset.fadePower);
};

/**
 * True cuts a battler into light cells: PIXI textures that never join the list the battler's source keeps of the
 * textures cut from it. The whole collapse is built in the frame the battler dies, and joining that list, a WeakRef
 * and a FinalizationRegistry entry for each of 6,305 cells, was most of it. A cell lives as long as its collapse, and
 * the art under it does not change size meanwhile. False builds every cell as an ordinary PIXI.Texture.
 */
Sprite_Enemy.LIGHT_COLLAPSE_CELLS = true;

/**
 * One cell of a battler's art.
 *
 * @param {object} source - The PIXI texture source behind the battler bitmap.
 * @param {number} x - The left edge in the bitmap.
 * @param {number} y - The top edge in the bitmap.
 * @param {number} w - The width in pixels.
 * @param {number} h - The height in pixels.
 * @returns {PIXI.Texture} The cell's texture.
 */
Sprite_Enemy.particleCollapseCell = function(source, x, y, w, h) {
    const frame = new Rectangle(x, y, w, h);
    if (!this.LIGHT_COLLAPSE_CELLS || typeof PIXI.uid !== "function") {
        return new PIXI.Texture({ source: source, frame: frame });
    }
    if (!this._collapseCell) {
        // The fields PIXI.Texture's constructor sets, without its subscription to the source.
        const Cell = function(source, frame) {
            this._events = Object.create(null);
            this._eventsCount = 0;
            this.uid = PIXI.uid("texture");
            this.uvs = { x0: 0, y0: 0, x1: 0, y1: 0, x2: 0, y2: 0, x3: 0, y3: 0 };
            this.frame = frame;
            this.noFrame = false;
            this.dynamic = false;
            this.isTexture = true;
            this.label = undefined;
            this._source = source;
            this.orig = frame;
            this.trim = undefined;
            this.rotate = 0;
            this.defaultAnchor = undefined;
            this.defaultBorders = undefined;
            this.destroyed = false;
            this.updateUvs();
        };
        Cell.prototype = Object.create(PIXI.Texture.prototype);
        Cell.prototype.constructor = PIXI.Texture;
        // PIXI's own first looks for the subscription this one never made.
        Cell.prototype.destroy = function(destroySource) {
            if (destroySource || this._eventsCount > 0) {
                PIXI.Texture.prototype.destroy.call(this, destroySource);
                return;
            }
            this._textureMatrix = null;
            this.destroyed = true;
        };
        this._collapseCell = Cell;
    }
    return new this._collapseCell(source, frame);
};

/** A particle turning about its middle. Handed the texture alone, PIXI skips merging an options object for each. */
Sprite_Enemy.particleCollapseParticle = function(texture) {
    const particle = new PIXI.Particle(texture);
    particle.anchorX = 0.5;
    particle.anchorY = 0.5;
    return particle;
};

/** What of a particle changes from frame to frame in each layer; PIXI bakes the rest once. */
Sprite_Enemy.PARTICLE_COLLAPSE_MOVES = {
    shards: { position: true, vertex: true, rotation: true, color: true },
    sparks: { position: true, vertex: true, color: true }
};

/**
 * True draws two particles off the screen as a battle starts, still dark, if one of its enemies goes in particles:
 * the graphics card builds its program for particles there, once a session, and not on the frame of the first death.
 * An enemy that only comes by such a death later (a state, a transformation) has it built as it dies, as before.
 */
Sprite_Enemy.WARM_PARTICLE_COLLAPSE = true;

/** @param {Spriteset_Battle} spriteset - The battle's sprites. */
Sprite_Enemy.warmParticleCollapse = function(spriteset) {
    if (!this.WARM_PARTICLE_COLLAPSE || this._particleCollapseWarm || !PIXI.Particle) {
        return;
    }
    // 4 Ash, 5 Ember, 6 Wisp; 7, Shatter, is a mesh. A 3D room dissolves the model, not the sprite.
    const due = ((spriteset && spriteset._enemySprites) || []).some(sprite => {
        const type = sprite._enemy && !sprite._reactorRoomKey ? sprite._enemy.collapseType() : 0;
        return type >= 4 && type <= 6;
    });
    if (!due) {
        return;
    }
    this._particleCollapseWarm = true;
    try {
        this.drawWarmParticles();
    } catch (e) {
        console.warn("Particle collapse: could not be made ready; the first death does it instead.", e);
    }
};

/** One particle of each layer, drawn into a small texture that is thrown away. */
Sprite_Enemy.drawWarmParticles = function() {
    const renderer = Graphics.app ? Graphics.app.renderer : null;
    if (!renderer || !PIXI.RenderTexture) {
        return;
    }
    const ParticleLayer = PIXI.__v8ParticleContainer || PIXI.ParticleContainer;
    const target = PIXI.RenderTexture.create({ width: 8, height: 8 });
    const stage = new PIXI.Container();
    stage.__rrUpdatesChildren = true;
    for (const moves of Object.values(this.PARTICLE_COLLAPSE_MOVES)) {
        const layer = new ParticleLayer({ dynamicProperties: moves });
        layer.addParticle(this.particleCollapseParticle(PIXI.Texture.WHITE));
        stage.addChild(layer);
    }
    renderer.render({ container: stage, target: target });
    stage.destroy({ children: true });
    target.destroy(true);
};

Sprite_Enemy.prototype.createParticleCollapse = function(preset) {
    if (!PIXI.Particle) {
        return null;
    }
    const parent = this.parent;
    const art = this.particleCollapseArtSprite();
    if (!parent || !art) {
        return null;
    }
    const bitmap = art.bitmap;
    // An SV battler draws one pose out of a sheet, so cut the frame on show
    // rather than the bitmap, which would hand back every pose at once.
    const frame = art._frame;
    const useFrame = frame && frame.width > 0 && frame.height > 0;
    const frameX = useFrame ? Math.floor(frame.x) : 0;
    const frameY = useFrame ? Math.floor(frame.y) : 0;
    const width = useFrame ? Math.floor(frame.width) : bitmap.width;
    const height = useFrame ? Math.floor(frame.height) : bitmap.height;
    const base = bitmap.baseTexture;
    const source = base ? base.source || base : null;
    if (width < 1 || height < 1 || !source) {
        return null;
    }
    const anchorX = art.anchor ? art.anchor.x : 0.5;
    const anchorY = art.anchor ? art.anchor.y : 1;
    const offset = this.particleCollapseArtOffset(art);

    const ParticleLayer = PIXI.__v8ParticleContainer || PIXI.ParticleContainer;
    const cell = preset.cellSize;
    // Where the middle of the art sits in the same coordinates the cells use,
    // and how far its corner is, so a burst can be aimed and timed from it.
    const centreX = offset.x + width / 2 - width * anchorX;
    const centreY = offset.y + height / 2 - height * anchorY;
    const burstSpeed = preset.burst || 0;
    const burstRadius = Math.max(1, Math.hypot(width, height) / 2);
    const spinRange = preset.spin ?? 0.14;
    const columns = Math.ceil(width / cell);
    const rows = Math.ceil(height / cell);
    // The alpha map spans the whole bitmap; cells index into it with the
    // frame's offset added, so a sheet and a lone image read the same way.
    const sheetWidth = bitmap.width;
    const alphaMap = this.particleCollapseAlphaMap(source, sheetWidth, bitmap.height);
    const shardLayer = new ParticleLayer({ dynamicProperties: Sprite_Enemy.PARTICLE_COLLAPSE_MOVES.shards });
    const shards = [];
    let longestDelay = 0;

    for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
            const x = column * cell;
            const y = row * cell;
            const w = Math.min(cell, width - x);
            const h = Math.min(cell, height - y);
            // A fully transparent cell is an invisible quad that still costs a
            // vertex write every frame, and battler art is mostly margin.
            if (alphaMap && !this.isParticleCollapseCellVisible(
                    alphaMap, sheetWidth, frameX + x, frameY + y, w, h)) {
                continue;
            }
            const particle = Sprite_Enemy.particleCollapseParticle(
                Sprite_Enemy.particleCollapseCell(source, frameX + x, frameY + y, w, h));
            // Measured off the art sprite's own anchor and its offset within
            // this sprite, so the grid stands exactly where the art stood.
            const originX = offset.x + x + w / 2 - width * anchorX;
            const originY = offset.y + y + h / 2 - height * anchorY;
            particle.x = originX;
            particle.y = originY;
            let delay, driftX, driftY;
            if (burstSpeed > 0) {
                // The break runs outward from the middle rather than up from
                // the feet, and every cell is thrown along its own line out.
                const awayX = originX - centreX, awayY = originY - centreY;
                const reach = Math.hypot(awayX, awayY) || 0.0001;
                const speed = burstSpeed * (0.45 + Math.random() * 0.8);
                delay = Math.round(
                    (reach / burstRadius) * preset.waveSpread * 0.55 + Math.random() * preset.waveSpread * 0.45
                );
                driftX = (awayX / reach) * speed + (Math.random() - 0.5) * 0.4;
                // A shard is thrown out along its own line and kicked a little
                // upward, so the break opens before gravity closes it.
                driftY = (awayY / reach) * speed * 0.7 - 0.25 - Math.random() * 0.5;
            } else {
                delay = Math.round(
                    (1 - row / rows + Math.random() * 0.34) * preset.waveSpread
                );
                driftX = (Math.random() - 0.5) * 0.9;
                driftY = -0.35 - Math.random() * 0.75;
            }
            longestDelay = Math.max(longestDelay, delay);
            shards.push({
                particle: particle,
                originX: originX,
                originY: originY,
                delay: delay,
                driftX: driftX,
                driftY: driftY,
                spin: (Math.random() - 0.5) * spinRange,
                phase: Math.random() * Math.PI * 2,
                released: false
            });
            shardLayer.addParticle(particle);
        }
    }
    if (shards.length === 0) {
        shardLayer.destroy();
        return null;
    }

    const layers = [shardLayer];
    let sparks = null;
    const sparkTexture = preset.sparks > 0
        ? Sprite_Enemy.particleCollapseSparkTexture(preset.sparkStops)
        : null;
    if (sparkTexture) {
        const sparkLayer = new ParticleLayer({ dynamicProperties: Sprite_Enemy.PARTICLE_COLLAPSE_MOVES.sparks });
        sparkLayer.blendMode = "add";
        sparks = { layer: sparkLayer, pool: [], next: 0 };
        for (let i = 0; i < preset.sparks; i++) {
            const particle = Sprite_Enemy.particleCollapseParticle(sparkTexture);
            particle.alpha = 0;
            particle.x = -99999;
            particle.y = -99999;
            sparkLayer.addParticle(particle);
            sparks.pool.push({ particle: particle, age: -1, life: 0, x: 0, y: 0, driftX: 0, driftY: 0, size: 1 });
        }
        layers.push(sparkLayer);
    }

    // BattleCore re-sorts the battler layer every frame by _baseY then
    // spriteId. Without these keys the comparison reads undefined and the
    // shards can land behind the backdrop.
    for (let i = 0; i < layers.length; i++) {
        const layer = layers[i];
        layer.x = this.x;
        layer.y = this.y;
        layer._baseY = this._baseY === undefined ? this.y : this._baseY;
        layer.spriteId = this.spriteId + 0.4 + i * 0.1;
        parent.addChild(layer);
    }

    return {
        preset: preset,
        layers: layers,
        shards: shards,
        sparks: sparks,
        duration: longestDelay + preset.shardLife + 8
    };
};

/**
 * Per-pixel alpha for a texture source, cached on the source itself.
 *
 * Read through the source's own resource rather than Bitmap#context: the
 * context getter calls _ensureCanvas(), which on an image-backed bitmap builds
 * a canvas AND replaces the bitmap's base texture, re-uploading a cached,
 * shared battler image as a side effect of somebody dying.
 *
 * @param {object} source - The PIXI texture source behind the battler bitmap.
 * @param {number} width - The bitmap width in pixels.
 * @param {number} height - The bitmap height in pixels.
 * @returns {Uint8Array|null} One alpha byte per pixel, or null if unreadable.
 */
Sprite_Enemy.prototype.particleCollapseAlphaMap = function(source, width, height) {
    const cached = source.__rrCollapseAlpha;
    if (cached && cached.length === width * height) {
        return cached;
    }
    const resource = source.resource;
    if (!resource) {
        return null;
    }
    try {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(resource, 0, 0, width, height);
        const rgba = context.getImageData(0, 0, width, height).data;
        const map = new Uint8Array(width * height);
        for (let i = 0, j = 3; i < map.length; i++, j += 4) {
            map[i] = rgba[j];
        }
        source.__rrCollapseAlpha = map;
        return map;
    } catch (e) {
        // A tainted or non-drawable resource only costs the cull, not the effect.
        return null;
    }
};

Sprite_Enemy.prototype.isParticleCollapseCellVisible = function(map, width, x, y, w, h) {
    for (let j = y; j < y + h; j++) {
        let offset = j * width + x;
        for (let i = 0; i < w; i++, offset++) {
            if (map[offset] > 8) {
                return true;
            }
        }
    }
    return false;
};

Sprite_Enemy.PARTICLE_COLLAPSE_DEFAULT_STOPS = [
    [0, "rgba(255, 255, 255, 1)"],
    [0.28, "rgba(255, 205, 120, 0.9)"],
    [0.62, "rgba(255, 110, 30, 0.38)"],
    [1, "rgba(255, 70, 10, 0)"]
];

/**
 * The soft blob a spark is drawn with, built once per distinct gradient.
 *
 * Cached by the stops themselves rather than by preset name, so two presets
 * sharing a gradient share one texture and a tuned preset gets its own. The
 * bitmaps are held on the class because each texture only borrows its source.
 *
 * @param {Array} stops - [offset, css colour] pairs, or null for the default.
 * @returns {PIXI.Texture} The blob texture.
 */
Sprite_Enemy.particleCollapseSparkTexture = function(stops) {
    const shape = stops || Sprite_Enemy.PARTICLE_COLLAPSE_DEFAULT_STOPS;
    const key = JSON.stringify(shape);
    this._sparkTextures = this._sparkTextures || {};
    this._sparkBitmaps = this._sparkBitmaps || {};
    if (this._sparkTextures[key]) {
        return this._sparkTextures[key];
    }
    const size = 32;
    const half = size / 2;
    const bitmap = new Bitmap(size, size);
    const context = bitmap.context;
    const gradient = context.createRadialGradient(half, half, 0, half, half, half);
    for (const stop of shape) {
        gradient.addColorStop(stop[0], stop[1]);
    }
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
    const base = bitmap.baseTexture;
    base.update();
    this._sparkBitmaps[key] = bitmap;
    this._sparkTextures[key] = new PIXI.Texture({ source: base.source || base });
    return this._sparkTextures[key];
};

Sprite_Enemy.blendParticleCollapseTint = function(from, to, rate) {
    const r = ((from >> 16) & 255) + ((((to >> 16) & 255) - ((from >> 16) & 255)) * rate);
    const g = ((from >> 8) & 255) + ((((to >> 8) & 255) - ((from >> 8) & 255)) * rate);
    const b = (from & 255) + (((to & 255) - (from & 255)) * rate);
    return ((r | 0) << 16) | ((g | 0) << 8) | (b | 0);
};

Sprite_Enemy.prototype.updateParticleCollapse = function() {
    this.opacity = 0;
    const state = this._particleCollapse;
    if (!state) {
        return;
    }
    const preset = state.preset;
    const elapsed = state.duration - this._effectDuration;
    if (state.fragments) {
        for (let i = 0; i < state.layers.length; i++) {
            state.layers[i].x = this.x;
            state.layers[i].y = this.y;
        }
        this.updateFragmentCollapse(state, elapsed);
        if (this._effectDuration <= 0) {
            this.destroyParticleCollapse();
        }
        return;
    }

    for (let i = 0; i < state.layers.length; i++) {
        state.layers[i].x = this.x;
        state.layers[i].y = this.y;
    }

    for (let i = 0; i < state.shards.length; i++) {
        const shard = state.shards[i];
        const age = elapsed - shard.delay;
        if (age <= 0) {
            continue;
        }
        if (!shard.released) {
            shard.released = true;
            if (state.sparks && Math.random() < (preset.emitOnRelease ?? 0.3)) {
                this.emitParticleCollapseSpark(state, shard.originX, shard.originY);
            }
        }
        const particle = shard.particle;
        shard.driftY -= preset.buoyancy;
        particle.x = shard.originX + shard.driftX * age +
            Math.sin((age + shard.phase * 9) * preset.curlFrequency) * preset.curlAmplitude;
        particle.y = shard.originY + shard.driftY * age;
        particle.rotation += shard.spin;
        const remaining = Math.max(0, 1 - age / preset.shardLife);
        const shrink = preset.shrink ?? 0.65;
        particle.scaleX = (1 - shrink) + remaining * shrink;
        particle.scaleY = particle.scaleX;
        particle.alpha = Math.pow(remaining, preset.fadePower);
        if (preset.tint) {
            particle.tint = Sprite_Enemy.blendParticleCollapseTint(
                0xffffff, preset.tint, Math.min(1, age / (preset.tintRamp ?? 22))
            );
            if (state.sparks && age < 30 && Math.random() < (preset.emitWhileAging ?? 0.012)) {
                this.emitParticleCollapseSpark(state, particle.x, particle.y);
            }
        }
    }

    if (state.sparks) {
        this.updateParticleCollapseSparks(state);
    }
    if (this._effectDuration <= 0) {
        this.destroyParticleCollapse();
    }
};

/**
 * Reads a [min, max] preset range, tolerating a missing or malformed one.
 *
 * @param {Array} range - The [min, max] pair.
 * @param {number} min - Fallback minimum.
 * @param {number} max - Fallback maximum.
 * @returns {number} A value in the range.
 */
Sprite_Enemy.particleCollapseRoll = function(range, min, max) {
    const low = Array.isArray(range) && isFinite(range[0]) ? range[0] : min;
    const high = Array.isArray(range) && isFinite(range[1]) ? range[1] : max;
    return low + Math.random() * (high - low);
};

Sprite_Enemy.prototype.emitParticleCollapseSpark = function(state, x, y) {
    const preset = state.preset;
    const roll = Sprite_Enemy.particleCollapseRoll;
    const sparks = state.sparks;
    const spark = sparks.pool[sparks.next];
    sparks.next = (sparks.next + 1) % sparks.pool.length;
    spark.age = 0;
    spark.life = roll(preset.sparkLife, 22, 42);
    spark.x = x;
    spark.y = y;
    spark.driftX = (Math.random() - 0.5) * (preset.sparkDrift ?? 1.5);
    spark.driftY = roll(preset.sparkRise, -0.7, -2.1);
    spark.size = roll(preset.sparkSize, 0.1, 0.26);
};

Sprite_Enemy.prototype.updateParticleCollapseSparks = function(state) {
    const preset = state.preset;
    const pool = state.sparks.pool;
    for (let i = 0; i < pool.length; i++) {
        const spark = pool[i];
        if (spark.age < 0) {
            continue;
        }
        spark.age++;
        const particle = spark.particle;
        if (spark.age >= spark.life) {
            spark.age = -1;
            particle.alpha = 0;
            particle.x = -99999;
            particle.y = -99999;
            continue;
        }
        spark.driftY -= preset.sparkGravity ?? 0.045;
        spark.x += spark.driftX;
        spark.y += spark.driftY;
        particle.x = spark.x;
        particle.y = spark.y;
        const remaining = 1 - spark.age / spark.life;
        particle.scaleX = spark.size * (0.5 + remaining * 0.5);
        particle.scaleY = particle.scaleX;
        // A gentler exponent and a peak below 1 is what turns grit into glow:
        // the blobs stop saturating individually and accumulate instead.
        particle.alpha = Math.pow(remaining, preset.sparkFade ?? 2) * (preset.sparkPeak ?? 1);
        particle.tint = Sprite_Enemy.blendParticleCollapseTint(
            preset.sparkHot ?? 0xff5a10, preset.sparkCool ?? 0xfff0c0, remaining
        );
    }
};

/**
 * Unhooks a collapse's shard textures from the shared battler source at once.
 *
 * Every v8 Texture listens for its source's "resize", and EventEmitter3 removes
 * a listener by rescanning and rebuilding the whole listener array -- so
 * dropping the shards one at a time is quadratic in shard count, and it all
 * lands on the single frame the collapse ends. Measured on this PIXI build with
 * a 370x435 battler: 6,305 shards cost 51.0 ms that way and 11,049 cost
 * 146.8 ms. Filtering them out in one pass is linear -- 0.5 ms and 0.6 ms for
 * the same two grids -- and leaves the source holding exactly the same
 * listeners afterwards.
 *
 * The listeners that stay -- this battler's own sprite, and any other enemy of
 * the same kind collapsing beside it -- are handed back for the caller to put
 * right rather than written straight back, because Texture.destroy() still
 * calls off("resize") once per shard and EventEmitter3 rebuilds that array on
 * every one of those calls. An empty array left in their place costs one
 * rebuild of nothing, after which the event is gone and each remaining off()
 * returns at its first line. Six 350x299 Dragons at 8,400 shards each cost
 * 3,025 ms between them with the survivors in place, and 17.7 ms with them
 * held aside.
 *
 * This reaches into EventEmitter3's own storage, so each shape it can hold is
 * checked and an unfamiliar one just leaves the per-texture path to do its job.
 *
 * @param {Array} shards - The collapse's shard records.
 * @returns {?function(): void} Puts the held listeners back, or null when there
 *     was nothing to hold aside.
 */
Sprite_Enemy.prototype.unhookParticleCollapseTextures = function(shards) {
    const first = shards.length > 1 ? shards[0].particle.texture : null;
    const source = first ? first.source : null;
    const events = source ? source._events : null;
    if (!events) {
        return null;
    }
    // EventEmitter3 prefixes its keys only where a bare object has a prototype.
    const key = events.resize !== undefined ? 'resize'
        : events['~resize'] !== undefined ? '~resize' : null;
    const listeners = key ? events[key] : null;
    // A lone listener is stored bare rather than in an array: nothing to batch.
    if (!Array.isArray(listeners)) {
        return null;
    }
    const mine = new Set();
    for (let i = 0; i < shards.length; i++) {
        const texture = shards[i].particle.texture;
        if (texture && texture.source === source) {
            mine.add(texture);
        }
    }
    const kept = [];
    for (let i = 0; i < listeners.length; i++) {
        // Only this collapse's own subscriptions go. Anything else on the
        // source -- the battler's own sprite, a second enemy of the same kind
        // collapsing beside it -- comes back untouched in the restore below.
        if (!mine.has(listeners[i].context)) {
            kept.push(listeners[i]);
        }
    }
    // An empty array is a shape EventEmitter3 tolerates, and it clears it away
    // itself on the first off() below -- which every shard is about to call.
    events[key] = [];
    return function() {
        if (kept.length === 0) {
            return;
        }
        // That first off() may have taken the emitter's last event with it, and
        // emptying it swaps _events for a fresh object -- so read the current
        // one rather than closing over the one the key was taken from.
        const current = source._events;
        if (!current[key]) {
            source._eventsCount++;
        }
        // Two or more listeners live in an array; a single one is stored bare.
        current[key] = kept.length === 1 ? kept[0] : kept;
    };
};

Sprite_Enemy.prototype.destroyParticleCollapse = function() {
    const state = this._particleCollapse;
    if (!state) {
        return;
    }
    this._particleCollapse = null;
    if (state.fragments) {
        if (state.mesh.parent) state.mesh.parent.removeChild(state.mesh);
        state.mesh.destroy({ children: false, texture: true, textureSource: false });
        // PIXI's Mesh.destroy only lets go of its geometry: the buffers are this collapse's own.
        state.geometry.destroy(true);
        return;
    }
    // Each shard holds a Texture of its own, and a v8 Texture subscribes to its
    // source's resize event. Left undestroyed, one collapse pins thousands of
    // listeners to a session-lived, ImageManager-cached battler source.
    const restoreListeners = this.unhookParticleCollapseTextures(state.shards);
    try {
        for (let i = 0; i < state.shards.length; i++) {
            const texture = state.shards[i].particle.texture;
            if (texture && !texture.destroyed) {
                texture.destroy();
            }
        }
    } finally {
        // However that loop ends, the source keeps the listeners that were only
        // ever set aside -- the sprites they belong to are still on screen.
        if (restoreListeners) {
            restoreListeners();
        }
    }
    for (let i = 0; i < state.layers.length; i++) {
        const layer = state.layers[i];
        if (layer.parent) {
            layer.parent.removeChild(layer);
        }
        layer.destroy();
    }
};

Sprite_Enemy.prototype.damageOffsetX = function() {
    return Sprite_Battler.prototype.damageOffsetX.call(this);
};

Sprite_Enemy.prototype.damageOffsetY = function() {
    return Sprite_Battler.prototype.damageOffsetY.call(this) - 8;
};

//-----------------------------------------------------------------------------
// Sprite_Animation
//
// The sprite for displaying an animation.

function Sprite_Animation() {
    this.initialize(...arguments);
}

Sprite_Animation.prototype = Object.create(Sprite.prototype);
Sprite_Animation.prototype.constructor = Sprite_Animation;

Sprite_Animation.prototype.initialize = function() {
    Sprite.prototype.initialize.call(this);
    this.initMembers();
};

Sprite_Animation.prototype.initMembers = function() {
    this._targets = [];
    this._animation = null;
    this._mirror = false;
    this._delay = 0;
    this._previous = null;
    this._effect = null;
    this._handle = null;
    this._companionHandle = null;
    this._companionEffect = null;
    this._playing = false;
    this._started = false;
    this._frameIndex = 0;
    this._effectFrame = 0;
    this._maxTimingFrames = 0;
    this._flashColor = [0, 0, 0, 0];
    this._flashDuration = 0;
    this._viewportSize = 4096;
    this.z = 8;
};

Sprite_Animation.prototype.destroy = function(options) {
    globalThis.ReactorHdrOverlay?.release(this);
    Sprite_Animation.SceneLayer.release(this);
    if (this._reactorFloor && this._reactorFxPlay) Reactor3D.EffekseerScene.stop(this._reactorFxPlay);
    // Cut short: the targets keep none of its flash (reactor_target_flash.js).
    ReactorTargetFlash.finishTargets(this);
    Sprite.prototype.destroy.call(this, options);
    if (this._handle) {
        this._handle.stop();
    }
    this._effect = null;
    this._handle = null;
    this._companionHandle = null;
    this._companionEffect = null;
    this._playing = false;
    this._started = false;
};

// prettier-ignore
Sprite_Animation.prototype.setup = function(
    targets, animation, mirror, delay, previous
) {
    this._targets = targets;
    this._animation = animation;
    this._mirror = mirror;
    this._delay = delay;
    this._previous = previous;
    this._effectContext = typeof Reactor3D !== "undefined" ? Reactor3D._spawningEffectContext || null : null;
    // A screen animation plays inside PIXI's scene where the renderer allows
    // (Sprite_Animation.SceneLayer); the overlay keeps the rest.
    if (!this._effectContext && animation.effectName && Sprite_Animation.SceneLayer.adopt(this)) {
        this._effect = Sprite_Animation.SceneLayer.load(animation.effectName);
    } else {
        this._effect = this._effectContext ? Reactor3D.GpuEffects.load(this._effectContext, animation.effectName) : EffectManager.load(animation.effectName);
    }
    this._playing = true;
    globalThis.ReactorHdrOverlay?.setup(this, animation);
    const timings = animation.soundTimings.concat(animation.flashTimings);
    for (const timing of timings) {
        if (timing.frame > this._maxTimingFrames) {
            this._maxTimingFrames = timing.frame;
        }
    }
};

Sprite_Animation.prototype.update = function() {
    Sprite.prototype.update.call(this);
    // Released (Sprite_Animation.prototype.release): what is alive plays out; nothing starts again, not even a
    // twin an HDR fallback would start over from its first frame.
    if (this._reactorRelease && !this.updateRelease()) return;
    // The effect's own clock in frames: what this update's Effekseer step moved its handle by (battle slow
    // motion included), at the animation's speed. HDR sidecars key their bloom intensity to it.
    if (this._started) this._effectFrame += (globalThis.SceneManager?._effekseerStep ?? 1) * this._animation.speed / 100;
    if (this._delay > 0) {
        this._delay--;
    } else if (this._playing) {
        if (!this._started && this.canStart()) {
            if (this._effect) {
                if (this._effect.isLoaded && (!this._companionEffect || this._companionEffect.isLoaded)) {
                    const context = this._effectContext?.context || Graphics.effekseer;
                    context._makeContextCurrent?.();
                    this._handle = context.play(this._effect);
                    if (this._hdrActive && this._companionEffect) {
                        this._companionHandle = context.play(this._companionEffect);
                        const seed = Math.floor(Math.random() * 0x7fffffff);
                        // Either is null when Effekseer has no instance left to play it with.
                        this._handle?.setRandomSeed(seed);
                        this._companionHandle?.setRandomSeed(seed);
                    }
                    // Place anchored in-scene effects on their world anchor immediately at spawn so
                    // Effekseer never steps a catch-up tick with particles emitting from (0, 0, 0).
                    const fxPlay = this._reactorFxPlay;
                    if (fxPlay && fxPlay.placed && !fxPlay.floor && this._handle) {
                        this._handle.setLocation(fxPlay.world.x, fxPlay.world.y, fxPlay.world.z);
                        this._handle.setScale(fxPlay.scale[0], fxPlay.scale[1], fxPlay.scale[2]);
                        this._handle.setRotation(fxPlay.rotation[0], fxPlay.rotation[1], fxPlay.rotation[2]);
                        if (this._companionHandle) {
                            this._companionHandle.setLocation(fxPlay.world.x, fxPlay.world.y, fxPlay.world.z);
                            this._companionHandle.setScale(fxPlay.scale[0], fxPlay.scale[1], fxPlay.scale[2]);
                            this._companionHandle.setRotation(fxPlay.rotation[0], fxPlay.rotation[1], fxPlay.rotation[2]);
                        }
                    }
                    Graphics.effekseer._makeContextCurrent?.();
                    this._started = true;
                    this._effectFrame = 0;
                } else {
                    EffectManager.checkErrors();
                }
            } else {
                this._started = true;
            }
        }
        if (this._started) {
            this.updateEffectGeometry();
            this.updateMain();
            this.updateFlash();
        }
    }
};

/**
 * End the animation by letting it play out instead of cutting it: its effect
 * spawns nothing more (Effekseer's stopRoot, on its HDR companion too) and
 * the particles already alive finish their lives; the sprite ends when none
 * is left (checkEnd), so a loop built for it fades out as it would at its own
 * end. A battler state's animation ends this way when the state goes or the
 * battler falls. What is still alive `cap` frames later (an effect whose
 * emitters do not hang off its root) fades its colour out over `fade` frames
 * and stops: nothing drawn is cut. An animation that has not started yet, or
 * a sheet animation, has nothing to play out and ends at once.
 */
Sprite_Animation.prototype.release = function(cap = 300, fade = 30) {
    if (this._reactorRelease) return;
    this._reactorRelease = { left: Math.max(0, cap), fade: Math.max(1, fade), faded: 0 };
    if (!this._started || !this._effect) { this._playing = false; return; }
    this.forEachEffectHandle(handle => { try { handle.stopRoot(); } catch (e) { /* a lost context: checkEnd ends it */ } });
};

Sprite_Animation.prototype.isReleased = function() {
    return !!this._reactorRelease;
};

/** One update of a release; false once the sprite has ended. */
Sprite_Animation.prototype.updateRelease = function() {
    const release = this._reactorRelease;
    if (!this._started || !(this._handle?.exists || this._companionHandle?.exists)) {
        this._playing = false;
        return false;
    }
    if (release.left > 0) {
        release.left -= globalThis.SceneManager?._effekseerStep ?? 1;
        return true;
    }
    release.faded++;
    const alpha = Math.max(0, Math.round(255 * (1 - release.faded / release.fade)));
    this.forEachEffectHandle(handle => handle.setAllColor?.(255, 255, 255, alpha));
    if (release.faded >= release.fade) {
        this._playing = false;
        return false;
    }
    return true;
};

Sprite_Animation.prototype.canStart = function() {
    if (globalThis.ReactorHdrOverlay && !ReactorHdrOverlay.canStart(this)) return false;
    if (this._previous && this.shouldWaitForPrevious()) {
        return !this._previous.isPlaying();
    } else {
        return true;
    }
};

Sprite_Animation.prototype.shouldWaitForPrevious = function() {
    // [Note] Older versions of Effekseer were very heavy on some mobile
    //   devices. We don't need this anymore.
    return false;
};

/**
 * How much bigger an animation has to be drawn than its 2D self.
 *
 * An animation is not a child of the sprite it plays on — it lives in the
 * spriteset's effects container — so it did not inherit the scaling that puts
 * a character in proportion with a 3D map. A looping effect on a shopfront was
 * drawn at flat size over a world drawn larger, and the mismatch grew with
 * distance because the map is in perspective and the effect was not.
 *
 * The average over the targets, so an animation on a group of them sits at one
 * consistent size rather than picking whichever target happens to be first.
 * Returns 1 anywhere the question does not apply, including every battle.
 */
Sprite_Animation.prototype.reactor3DScale = function() {
    let total = 0;
    let count = 0;
    for (const target of this._targets || []) {
        const scale = target && target.reactor3DScale && target.reactor3DScale();
        // An animation is round; it takes one number. The vertical is the one
        // the eye reads against the world.
        if (scale && scale.y > 0) { total += scale.y; count++; }
    }
    return count ? total / count : 1;
};

/**
 * Fit to Target (Database › Reactor Features › Fit Animations to Target, off
 * by default): an animation ticked for it (`rrFitTarget`) is sized to the
 * height of the enemy it plays on, over the project's Reference Height and
 * between its Smallest and Largest (System.json `rrAnimationFit`). On actors
 * only when the project says so, over a reference of their own if it has one
 * (`actorReference`): their side-view pictures are all one size.
 * An animation shown at the center of the screen has nobody to fit.
 */
Sprite_Animation.FIT_DEFAULTS = { reference: 128, min: 50, max: 400, actors: false };

Sprite_Animation.fitSettings = function() {
    const own = (typeof $dataSystem !== "undefined" && $dataSystem && $dataSystem.rrAnimationFit) || {};
    const base = Sprite_Animation.FIT_DEFAULTS;
    const read = key => (Number(own[key]) >= 1 ? Number(own[key]) : base[key]);
    const min = read("min");
    const reference = read("reference");
    return {
        reference, min, max: Math.max(min, read("max")), actors: own.actors === true,
        actorReference: Number(own.actorReference) >= 1 ? Number(own.actorReference) : reference
    };
};

/** Whether this animation is one the engine fits. A plugin that sizes animations itself asks this, to leave it alone. */
Sprite_Animation.prototype.reactorFitsTarget = function() {
    const animation = this._animation;
    if (!animation || !animation.rrFitTarget) return false;
    if (typeof ReactorFeatures === "undefined" || !ReactorFeatures.on("animationFit")) return false;
    return animation.frames ? animation.position !== 3 : animation.displayType !== 2;
};

/** A battler's height as drawn, in game pixels; 0 while its picture is not there yet. */
Sprite_Animation.prototype.reactorFitHeight = function(target) {
    // A plugin that grows a battler inside its sprite answers mainSpriteHeight (VisuStella's Battle Core).
    let height = typeof target.mainSpriteHeight === "function" ? Number(target.mainSpriteHeight()) : 0;
    if (!(height > 1)) height = Number(target.height) || 0;
    // A boss sinking out of sight is cut down row by row: it counts as tall as its whole picture.
    if (target._effectType === "bossCollapse" && target.bitmap) height = Math.max(height, target.bitmap.height || 0);
    height *= Math.abs(target.scale ? target.scale.y : 1);
    return height > 1 ? height : 0;
};

/** The size Fit to Target gives, on top of the animation's own Scale: the targets' average height, 1 when it does not apply. */
Sprite_Animation.prototype.reactorFitScale = function() {
    if (!this.reactorFitsTarget()) return 1;
    const fit = Sprite_Animation.fitSettings();
    let total = 0;
    let count = 0;
    for (const target of this._targets || []) {
        const actor = fit.actors && target instanceof Sprite_Actor;
        if (!actor && !(target instanceof Sprite_Enemy)) continue;
        // Measured on the enemies' reference, so that actors and enemies average together.
        const height = this.reactorFitHeight(target) * (actor ? fit.reference / fit.actorReference : 1);
        if (height > 0) { total += height; count++; }
    }
    if (!count) return 1;
    return Math.max(fit.min, Math.min(fit.max, (100 * total) / count / fit.reference)) / 100;
};

Sprite_Animation.prototype.updateEffectGeometry = function() {
    // An effect drawn inside the 3D scene is placed by its anchor
    // (Reactor3D.EffekseerScene), not by this sprite.
    if (this._reactorInScene && !this._reactorFloor) return;
    const scale = (this._animation.scale / 100) * this.reactor3DScale();
    // Fit to Target enlarges the picture, not the effect: the draws read it (ReactorBattleData.effekseerFit). 0: not fitted.
    this._reactorFit = this.reactorFitsTarget() ? this.reactorFitScale() : 0;
    const r = Math.PI / 180;
    // The projection handles screen-space Y. Rotating 180 degrees around X
    // also reversed Z, breaking model facing, culling, and depth ordering.
    const rx = this._animation.rotation.x * r;
    const ry = this._animation.rotation.y * r;
    const rz = this._animation.rotation.z * r;
    if (!this._handle) return;
    // The effect stays at the world origin; positioning happens by centering
    // a square viewport on the target (setViewport). Moving the effect off
    // the camera axis via setLocation put it far off-axis in one shared
    // wide-FOV frustum (eye ≈ 10.8 world units out), and off-axis perspective
    // stretches shapes radially — a sphere at 300px from screen center
    // rendered 50% wider than tall (measured 471×314). On-axis in its own
    // viewport, it stays round at every screen position — this is MZ's own
    // approach (4096² viewport at the target), adapted to the overlay recipe.
    this.forEachEffectHandle(handle => {
        handle.setLocation(0, 0, 0);
        handle.setRotation(rx, ry, rz);
        handle.setScale(scale, scale, scale);
        handle.setSpeed(this._animation.speed / 100);
    });
};

// Target position in overlay-canvas pixels (shared by setViewport).
Sprite_Animation.prototype.effekseerScreenPosition = function(renderer) {
    const pos = this.targetPosition(renderer);
    return {
        x: pos.x + (this._animation.offsetX || 0),
        y: pos.y + (this._animation.offsetY || 0),
    };
};

Sprite_Animation.prototype.updateMain = function() {
    this.processSoundTimings();
    this.processFlashTimings();
    this._frameIndex++;
    this.checkEnd();
};

Sprite_Animation.prototype.processSoundTimings = function() {
    for (const timing of this._animation.soundTimings) {
        if (timing.frame === this._frameIndex) {
            AudioManager.playSe(timing.se);
        }
    }
};

Sprite_Animation.prototype.processFlashTimings = function() {
    for (const timing of this._animation.flashTimings) {
        if (timing.frame === this._frameIndex) {
            // Stock flash timings tint the target. A timing can also carry a
            // scope: 2 flashes the whole screen, 3 hides the target for the
            // duration — the same three choices the sheet animations have.
            if (timing.scope === 2) {
                if (typeof $gameScreen !== "undefined" && $gameScreen) {
                    $gameScreen.startFlash(timing.color.slice(), timing.duration);
                }
            } else if (timing.scope === 3) {
                this._reactorHideDuration = Math.max(this._reactorHideDuration || 0, timing.duration);
            } else if (timing.advancedFlash && globalThis.ReactorTargetFlash) {
                ReactorTargetFlash.beginAnimation(this, timing.color, timing.duration, timing.advancedFlash);
            } else {
                if (this._targetFlash) ReactorTargetFlash.endAnimation(this);
                this._flashColor = timing.color.clone();
                this._flashDuration = timing.duration;
            }
        }
    }
};

/**
 * The overlay's Effekseer context is being replaced after a loss: the handles
 * of `context` are never stepped again, so they would exist for ever and a
 * battle waiting on one would never go on. What was playing ends; what had not
 * started loads its effect again into the new context. `root` is the scene.
 */
Sprite_Animation.overlayReplaced = function(root, context) {
    const waiting = [];
    const visit = node => {
        if (node instanceof Sprite_Animation && !node._effekseerInScene && !node._effectContext) {
            if (node._handle?.context === context || node._companionHandle?.context === context) {
                node._handle = node._companionHandle = node._companionEffect = null;
                node._hdrActive = node._playing = node._started = false;
            } else if (node._playing && !node._started && node._effect?.context === context) waiting.push(node);
        }
        for (const child of node.children || []) visit(child);
    };
    if (root) visit(root);
    Sprite_Animation._pendingRenders = [];
    return () => {
        for (const sprite of waiting) {
            sprite._companionEffect = null;
            sprite._hdrActive = false;
            sprite._effect = EffectManager.load(sprite._animation.effectName);
        }
    };
};

Sprite_Animation.prototype.checkEnd = function() {
    if (
        this._frameIndex > this._maxTimingFrames &&
        this._flashDuration === 0 &&
        !(this._reactorHideDuration > 0) &&
        !(this._handle && this._handle.exists) &&
        !(this._companionHandle && this._companionHandle.exists)
    ) {
        this._playing = false;
    }
};

Sprite_Animation.prototype.updateFlash = function() {
    if (this._targetFlash) {
        ReactorTargetFlash.updateAnimation(this);
    } else if (this._flashDuration > 0) {
        const d = this._flashDuration--;
        this._flashColor[3] *= (d - 1) / d;
        ReactorTargetFlash.stockFrame(this);
    }
    if (this._reactorHideDuration > 0) {
        this._reactorHideDuration--;
        ReactorTargetFlash.hideTargets(this);
        if (this._reactorHideDuration === 0) ReactorTargetFlash.restoreTargets(this);
    }
};

Sprite_Animation.prototype.isPlaying = function() {
    return this._playing;
};

Sprite_Animation.prototype.setRotation = function(x, y, z) {
    this.forEachEffectHandle(handle => handle.setRotation(x, y, z));
};

Sprite_Animation.prototype.forEachEffectHandle = function(fn) {
    for (const handle of [this._handle, this._companionHandle]) if (handle) fn(handle);
};

// v8: queue of Sprite_Animation instances that need an Effekseer draw on the
// current frame. Populated by _render (via the onRender bridge), drained by
// Graphics._onTick after _app.render() so Effekseer draws on TOP of the v8
// scene instead of being overwritten by v8's later batch draws.
Sprite_Animation._pendingRenders = [];
Sprite_Animation._effekseerDrawWarned = false;

Sprite_Animation.renderActive = function(renderer) {
    Graphics.effekseer?._makeContextCurrent?.();
    // Clear the Effekseer overlay canvas EVERY frame, regardless of whether
    // animations are queued. If we only clear when there's an animation, the
    // last-frame pixels of a finished animation stay on the overlay and block
    // view of the game canvas underneath -- hiding MOG_BattleCursor and
    // anything else PIXI draws into the game canvas in those areas.
    //
    // ...but only when something drew there since the last clear. Clearing a
    // WebGL canvas is a new picture of it: the compositor then blends a
    // full-screen transparent layer over the game every frame, for nothing,
    // which on an integrated GPU is a frame's worth of bandwidth. While the
    // overlay holds nothing it is also hidden, so the compositor skips it.
    const efxGL = Graphics._effekseerGL;
    const overlay = Graphics._effekseerCanvas;
    const list = Sprite_Animation._pendingRenders;
    // Ownership can change after a v8 onRender callback queued this sprite.
    // Drop scene-owned effects before deciding whether to copy the full scene.
    let kept = 0;
    for (const inst of list) if (!inst._reactorInScene) list[kept++] = inst;
    list.length = kept;
    if (efxGL && overlay && (Graphics._effekseerOverlayDirty !== false || list.length)) {
        efxGL.viewport(0, 0, overlay.width, overlay.height);
        efxGL.clearColor(0, 0, 0, 0);
        efxGL.clear(efxGL.COLOR_BUFFER_BIT | efxGL.DEPTH_BUFFER_BIT);
        Graphics._effekseerOverlayDirty = list.length > 0;
    }
    if (Graphics.showEffekseerOverlay) Graphics.showEffekseerOverlay(list.length > 0);
    if (list.length === 0) return;
    // While effects play, the overlay carries a copy of the whole rendered
    // scene and the effects draw ON that copy — the same shared-framebuffer
    // semantics the stock runtime has. On a transparent overlay every blend
    // mode broke a different way: additive layers wrote alpha into empty
    // pixels so black-backed textures composited as opaque black squares,
    // and multiply layers darkened nothing into solid black. The copy is
    // pixel-identical to what it covers, so it is invisible in itself.
    const composited = !!(Graphics.blitSceneBehindEffects && Graphics.blitSceneBehindEffects());
    const hdr = [];
    for (const inst of list) {
        if (inst._hdrActive) hdr.push(inst);
        try {
            inst._doEffekseerDraw(renderer, composited, inst._hdrActive ? inst._companionHandle : inst._handle);
        } catch (e) {
            // The draw runs every frame, so a throw here is reported once.
            // Swallowing it outright hid every effect in a game while the
            // animation's sounds and flashes kept playing.
            if (!Sprite_Animation._effekseerDrawWarned) {
                Sprite_Animation._effekseerDrawWarned = true;
                console.warn("[Sprite_Animation] Effekseer draw threw; effects " +
                    "will not render until this is fixed:", e);
            }
        }
    }
    globalThis.ReactorHdrOverlay?.render(renderer, hdr);
    list.length = 0;
};

//-----------------------------------------------------------------------------
// Sprite_Animation.SceneLayer
//
// Screen animations drawn inside PIXI's scene. On PIXI 8's WebGL2 renderer an
// animation plays in an Effekseer context of its own on PIXI's context (as
// Reactor3D.GpuEffects already runs one) and is drawn by a PIXI.RenderContainer
// child of the animation, which PIXI executes in scene order during its own
// render. So an effect sits where its animation sits: under the windows,
// inside the spriteset's colour filters, and over exactly what PIXI has drawn
// beneath it, which is also what a distortion layer captures. HDR animations
// of one grade in one container share a light pass (ReactorHdrOverlay.scene).
//
// The overlay canvas keeps everything else: Graphics.effekseerInScene = false,
// a WebGL1 or WebGPU renderer, a lost context, and the effects a 3D map
// anchors in its world. Effekseer drew nothing on PIXI's context only when it
// drew from onRender, which v8 runs before its own draws.
//
// Every call that touches GL from here leaves PIXI's state as it found it:
// the framebuffer, viewport and scissor are put back and PIXI's caches reset,
// as Reactor3D's shared viewport does.
Graphics.effekseerInScene = true;

Sprite_Animation.SceneLayer = {
    context: null,
    entry: null,
    cache: new Map(),
    deadlines: new Map(),
    loadErrors: new Map(),
    live: new Set(),
    frame: [],
    drawn: new Set(),
    cleared: new Set(),
    depth: null,
    dirty: false,
    warned: false,
    installed: false,
    stats: { draws: 0, hdrPasses: 0, ms: 0 },
    camera: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -10, 1],

    renderer() {
        return typeof Graphics !== "undefined" && Graphics._app ? Graphics._app.renderer : null;
    },
    /** Whether screen animations play in the scene now. */
    active() {
        if (Graphics.effekseerInScene === false || typeof effekseer === "undefined" || !PIXI.RenderContainer) return false;
        const r = this.renderer();
        return !!(r && r.gl && r.context && r.context.webGLVersion === 2 && typeof r.resetState === "function" && !r.gl.isContextLost());
    },
    /** PIXI's caches after another engine has driven its context. */
    resetPixi(renderer) {
        renderer.resetState();
        // resetState believes the empty texture is bound everywhere; nulls force a real bind.
        if (renderer.texture && Array.isArray(renderer.texture._boundTextures)) renderer.texture._boundTextures.fill(null);
    },
    /** GL work on PIXI's context outside a draw (allocation, compiles): PIXI is reset after. */
    guard(fn) {
        const r = this.renderer();
        try {
            r.gl.bindVertexArray(null);
            return fn(r.gl, r);
        } finally {
            Graphics.effekseer?._makeContextCurrent?.();
            this.resetPixi(r);
        }
    },
    ensureContext() {
        if (this.context) return this.context;
        this.install();
        this.guard(gl => {
            const context = effekseer.createContext();
            context.init(gl, Graphics.effekseerContextSettings);
            // Each draw sets what it needs; PIXI's caches are reset after it.
            context.setRestorationOfStatesFlag(false);
            this.context = context;
            this.entry = { context, disposed: false, inScene: true };
        });
        return this.context;
    },
    /** Take a screen animation into the scene; false leaves it to the overlay. */
    adopt(sprite) {
        if (!this.active()) return false;
        // A 3D map's anchored effect draws in its world, from the overlay's context.
        if (typeof Reactor3D !== "undefined" && Reactor3D._spawningAnchored) return false;
        try {
            this.ensureContext();
        } catch (e) {
            if (!this.warned) { this.warned = true; console.warn("[Sprite_Animation] in-scene Effekseer unavailable; using the overlay:", e); }
            Graphics.effekseerInScene = false;
            return false;
        }
        sprite._effectContext = this.entry;
        sprite._effekseerInScene = true;
        if (!sprite._effekseerDraw) {
            const drawer = new PIXI.RenderContainer({
                render: renderer => this.draw(renderer, sprite),
                // The whole screen: an effect's reach is not known ahead, and a
                // filtered parent sizes its pass from its children's bounds.
                addBounds: bounds => {
                    const a = drawer.toLocal(new PIXI.Point(0, 0)), b = drawer.toLocal(new PIXI.Point(Graphics.width, Graphics.height));
                    bounds.addFrame(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y));
                }
            });
            drawer.label = "effekseer";
            sprite._effekseerDraw = drawer;
            sprite.addChild(drawer);
        }
        this.live.add(sprite);
        return true;
    },
    release(sprite) {
        this.live.delete(sprite);
        this.drawn.delete(sprite);
    },
    /** An effect in the scene's context, loaded once. */
    load(name, onError, optional = false) {
        // An empty handler set marks a speculative load. A real request joining
        // it must get the normal error path, even after the wait has expired.
        if (!optional && this.loadErrors.get(name)?.size === 0) this.loadErrors.delete(name);
        if (typeof onError === "function" && !this.cache.get(name)?.isLoaded) {
            if (!this.loadErrors.has(name)) this.loadErrors.set(name, new Set());
            this.loadErrors.get(name).add(onError);
        }
        if (this.cache.has(name)) return this.cache.get(name);
        const context = this.ensureContext();
        const url = EffectManager.makeUrl(name);
        if (optional) this.loadErrors.set(name, new Set());
        context._makeContextCurrent?.();
        try {
            // Its textures upload when their images arrive, outside any draw: PIXI is reset before the next render.
            let failed = false, effect;
            const stale = () => failed || (effect && this.cache.get(name) !== effect);
            effect = context.loadEffect(url, 1, () => {
                if (stale()) return;
                this.loadErrors.delete(name);
                this.dirty = true;
                Graphics.effekseer?._makeContextCurrent?.();
            }, () => {
                if (stale()) return;
                failed = true;
                this.deadlines.delete(name);
                this.cache.delete(name);
                this.dirty = true;
                const handlers = this.loadErrors.get(name);
                this.loadErrors.delete(name);
                if (handlers) { for (const notify of handlers) notify("effect load failed", url); }
                else EffectManager.onError(url);
            });
            if (failed || !effect) { this.loadErrors.delete(name); return null; }
            if (effect && typeof effect._update === "function") {
                const update = effect._update, layer = this;
                effect._update = function(...args) {
                    try { return update.apply(this, args); } finally { layer.dirty = true; }
                };
            }
            this.cache.set(name, effect);
            return effect;
        } catch (error) {
            this.loadErrors.delete(name);
            if (!optional) throw error;
            return null;
        } finally {
            Graphics.effekseer?._makeContextCurrent?.();
        }
    },
    /** EffectManager.preload's in-scene counterpart: the scene waits for it, up to PRELOAD_WAIT_MS. */
    preload(name) {
        if (!name || this.cache.has(name)) return false;
        const effect = this.load(name, undefined, true);
        if (!effect) return false;
        this.deadlines.set(name, performance.now() + EffectManager.PRELOAD_WAIT_MS);
        return true;
    },
    /**
     * EffectManager.clear's in-scene counterpart, after a transfer: the loaded
     * effects go, but for the ones the new map names (`keep`) and any an
     * animation still holds. One still loading stays too: Effekseer cannot
     * release it yet, and it would finish loading into nothing.
     */
    clear(keep) {
        if (!this.context || !this.cache.size) return;
        const held = new Set();
        for (const sprite of this.live) if (sprite._effect) held.add(sprite._effect);
        try {
            for (const [name, effect] of this.cache) {
                if (!effect || !effect.isLoaded || held.has(effect) || (keep && keep.has(name))) continue;
                this.context.releaseEffect(effect);
                this.cache.delete(name);
                this.deadlines.delete(name);
            }
        } finally {
            // Its textures were deleted on PIXI's context: PIXI is reset before the next render.
            this.dirty = true;
            Graphics.effekseer?._makeContextCurrent?.();
        }
    },
    isReady() {
        const now = performance.now();
        for (const [name, effect] of this.cache) {
            if (effect.isLoaded) continue;
            const deadline = this.deadlines.get(name);
            if (deadline === undefined || now < deadline) return false;
        }
        return true;
    },
    /** Steps the scene's effects with `step`: the overlay context's update, battle slow motion included. */
    update(step) {
        if (!this.context || typeof step !== "function") return;
        try { this.context._makeContextCurrent?.(); step.call(this.context); } finally { Graphics.effekseer?._makeContextCurrent?.(); }
    },
    stopAll() {
        if (this.context) this.context.stopAll();
    },
    install() {
        if (this.installed) return;
        this.installed = true;
        if (Graphics._reactorBeforeRender) {
            Graphics._reactorBeforeRender.add(() => {
                this.frame.length = 0;
                this.drawn.clear();
                this.cleared.clear();
                if (this.dirty) {
                    this.dirty = false;
                    const r = this.renderer();
                    if (r && r.gl && !r.gl.isContextLost()) this.resetPixi(r);
                }
            });
        }
        const canvas = Graphics._canvas;
        if (canvas && canvas.addEventListener) {
            canvas.addEventListener("webglcontextlost", () => this.lost());
            canvas.addEventListener("webglcontextrestored", () => this.restored());
        }
    },
    /**
     * PIXI's context is gone, and the scene's Effekseer context with it. Its
     * animations end (a battle must not wait on a stranded handle); the next
     * ones play on the overlay until the context is back, then here again.
     */
    lost() {
        for (const sprite of this.live) {
            try { sprite._companionHandle?.stop(); } catch (e) { /* lost context */ }
            sprite._companionHandle = null; sprite._companionEffect = null;
            try { sprite._handle?.stop(); } catch (e) { /* nothing left to stop */ }
            sprite._handle = null;
            sprite._playing = false;
            sprite._started = false;
            sprite._hdrActive = false;
        }
        this.live.clear();
        if (this.entry) this.entry.disposed = true;
        if (this.context) {
            try { effekseer.releaseContext(this.context); } catch (e) { /* its GL objects went with the context */ }
        }
        this.context = null;
        this.entry = null;
        this.cache.clear();
        this.deadlines.clear();
        this.loadErrors.clear();
        this.depth = null;
        this.backdropCopy = null;
        globalThis.ReactorHdrOverlay?.scene?.lost();
    },
    restored() {
        globalThis.ReactorHdrOverlay?.scene?.restored();
    },

    /**
     * Where PIXI is drawing now: `project` maps a global point to the
     * target's GL pixels. Inside a filter the target is the filter's texture,
     * offset to the filter's bounds and stored upside down (`flipped`).
     */
    view(renderer) {
        const data = renderer.globalUniforms.globalUniformData;
        const vp = renderer.renderTarget.viewport;
        return Sprite_Animation.SceneLayer.mapping(data.projectionMatrix, data.offset, vp);
    },
    mapping(projection, offset, viewport) {
        const P = projection, ox = offset ? offset.x : 0, oy = offset ? offset.y : 0;
        const vp = { x: viewport.x, y: viewport.y, w: viewport.width, h: viewport.height };
        return {
            vp,
            // Target pixels per global unit.
            ppu: Math.abs(P.a) * vp.w / 2,
            flipped: P.d > 0,
            project(gx, gy) {
                const x = gx - ox, y = gy - oy;
                const cx = P.a * x + P.c * y + P.tx, cy = P.b * x + P.d * y + P.ty;
                return { x: vp.x + (cx + 1) / 2 * vp.w, y: vp.y + (cy + 1) / 2 * vp.h };
            }
        };
    },
    /**
     * What PIXI has bound, from PIXI's own records: reading it back from GL
     * waits for the GPU to catch up (1.4 ms a draw measured on a busy map).
     * The canvas's framebuffer is null; a texture's is its GlRenderTarget's.
     */
    save(gl, renderer) {
        const system = renderer.renderTarget, target = system.renderTarget;
        const gpu = target && typeof system.getGpuRenderTarget === "function" ? system.getGpuRenderTarget(target) : null;
        const vp = system.viewport;
        // PIXI's textures off every unit before Effekseer draws: a sampler it leaves unset would read whatever is
        // there, the texture being drawn into among them.
        this.clearUnits(gl);
        return { framebuffer: gpu && gpu.framebuffer || null, viewport: [vp.x, vp.y, vp.width, vp.height], lent: false };
    },
    // The texture units emptied around a draw: PIXI binds at most 16 (its batcher's limit), Effekseer fewer.
    UNITS: 16,
    /** Every texture unit emptied, the first left active. */
    clearUnits(gl) {
        for (let unit = 0; unit < this.UNITS; unit++) {
            gl.activeTexture(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, null);
        }
        gl.activeTexture(gl.TEXTURE0);
    },
    restore(gl, saved, renderer) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, saved.framebuffer);
        if (saved.lent) gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, null);
        gl.frontFace(gl.CCW);
        gl.viewport(saved.viewport[0], saved.viewport[1], saved.viewport[2], saved.viewport[3]);
        // PIXI 8 never scissors; its stencil masks say whether the test is on.
        gl.disable(gl.SCISSOR_TEST);
        const stencil = renderer.stencil && renderer.stencil._stencilCache;
        if (stencil && stencil.enabled) gl.enable(gl.STENCIL_TEST); else gl.disable(gl.STENCIL_TEST);
        Graphics.effekseer?._makeContextCurrent?.();
        this.resetDrawState(renderer);
    },
    /**
     * PIXI's caches of what a draw changes, in the middle of PIXI's render:
     * blend and depth state, textures, the program, the vertex array and
     * buffers, and the colour mask. resetState() would also forget the render
     * target PIXI is drawing to, which the framebuffer and viewport put back
     * above still match.
     */
    resetDrawState(renderer) {
        for (const name of ["state", "texture", "shader", "geometry", "buffer"]) {
            if (renderer[name] && typeof renderer[name].resetState === "function") renderer[name].resetState();
        }
        if (renderer.texture && Array.isArray(renderer.texture._boundTextures)) renderer.texture._boundTextures.fill(null);
        // PIXI now takes every unit for empty, so the units are emptied too: a texture left bound that PIXI next
        // draws into (a filter's) would otherwise stay bound under its draws, a feedback loop it cannot see to undo.
        this.clearUnits(renderer.gl);
        const mask = renderer.colorMask ? renderer.colorMask._colorMaskCache : 15;
        renderer.gl.colorMask(!!(mask & 8), !!(mask & 4), !!(mask & 2), !!(mask & 1));
    },
    /**
     * A depth buffer for Effekseer's depth-tested layers, cleared once per
     * target per frame as the overlay's was. The canvas has one; a filter's
     * texture does not, so one is lent for the draw.
     */
    withDepth(gl, renderer, saved) {
        const target = renderer.renderTarget.renderTarget;
        const key = target ? target.uid : 0;
        if (saved.framebuffer) {
            const type = name => gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, name, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE);
            if (type(gl.DEPTH_ATTACHMENT) === gl.NONE && type(gl.DEPTH_STENCIL_ATTACHMENT) === gl.NONE) {
                const w = target.pixelWidth, h = target.pixelHeight;
                if (!this.depth) this.depth = { rb: gl.createRenderbuffer(), w: 0, h: 0 };
                if (this.depth.w !== w || this.depth.h !== h) {
                    gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth.rb);
                    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
                    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
                    this.depth.w = w; this.depth.h = h;
                    this.cleared.clear();
                }
                gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depth.rb);
                saved.lent = true;
            }
        }
        if (!this.cleared.has(key)) {
            this.cleared.add(key);
            gl.depthMask(true);
            gl.clear(gl.DEPTH_BUFFER_BIT);
        }
    },
    /**
     * Effekseer copies the bound framebuffer into its RGBA backdrop texture (copyTexSubImage2D). From the canvas WebGL
     * refuses that copy (INVALID_OPERATION) when the context has no alpha channel, as PIXI creates it (alpha: false),
     * so the backdrop stayed black and every distortion layer drew black at its opacity instead of bending the scene
     * (BD2 Meltdown's sphere in battle, 2026-11-04: the right scene point, darkened by the layer's alpha). The canvas
     * is blitted into an RGBA scratch target the size of the effect's square viewport (WebGL2's blit converts the
     * format) and copied from there. The square reaches past the screen (it is twice the screen's height), so the
     * scratch's off-screen margins repeat the screen's edge rows and columns, as UE clamps its distortion to the screen;
     * read as zeros they showed as black bands where the layer pushed samples outwards. A canvas with an
     * alpha channel (WebGPU 3D asks for one) and a filter's texture could be copied as they are, but not their margins,
     * so they go the same way. `vp`: the part of the target the screen is drawn in.
     */
    captureBackground(gl, context, rect, framebuffer, vp) {
        if (!context.captureBackground) return;
        const attrs = gl.getContextAttributes && gl.getContextAttributes();
        if (typeof gl.blitFramebuffer !== "function" || !attrs || !vp) {
            context.captureBackground(rect.x, rect.y, rect.side, rect.side);
            return;
        }
        const S = rect.side, vx0 = Math.round(vp.x), vy0 = Math.round(vp.y), vx1 = Math.round(vp.x + vp.w), vy1 = Math.round(vp.y + vp.h);
        const x0 = Math.max(rect.x, vx0), y0 = Math.max(rect.y, vy0), x1 = Math.min(rect.x + S, vx1), y1 = Math.min(rect.y + S, vy1);
        if (x1 <= x0 || y1 <= y0) {
            context.captureBackground(rect.x, rect.y, S, S);
            return;
        }
        let copy = this.backdropCopy;
        if (!copy || copy.side !== S) {
            if (copy) { gl.deleteFramebuffer(copy.fb); gl.deleteRenderbuffer(copy.rb); }
            copy = this.backdropCopy = { fb: gl.createFramebuffer(), rb: gl.createRenderbuffer(), side: S };
            gl.bindRenderbuffer(gl.RENDERBUFFER, copy.rb);
            gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, S, S);
            gl.bindRenderbuffer(gl.RENDERBUFFER, null);
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, copy.fb);
            gl.framebufferRenderbuffer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, copy.rb);
        }
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer || null);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, copy.fb);
        const ox = rect.x, oy = rect.y;
        // [source x0, y0, x1, y1] on the screen -> [destination] in the square, stretched with NEAREST
        const blit = (sx0, sy0, sx1, sy1, dx0, dy0, dx1, dy1) => {
            if (dx1 > dx0 && dy1 > dy0) gl.blitFramebuffer(sx0, sy0, sx1, sy1, dx0, dy0, dx1, dy1, gl.COLOR_BUFFER_BIT, gl.NEAREST);
        };
        const ix0 = x0 - ox, iy0 = y0 - oy, ix1 = x1 - ox, iy1 = y1 - oy;
        blit(x0, y0, x1, y1, ix0, iy0, ix1, iy1);                                  // the screen itself
        blit(x0, y0, x0 + 1, y1, 0, iy0, ix0, iy1);                                // left margin: the left column
        blit(x1 - 1, y0, x1, y1, ix1, iy0, S, iy1);                                // right margin
        blit(x0, y0, x1, y0 + 1, ix0, 0, ix1, iy0);                                // bottom margin: the bottom row
        blit(x0, y1 - 1, x1, y1, ix0, iy1, ix1, S);                                // top margin
        blit(x0, y0, x0 + 1, y0 + 1, 0, 0, ix0, iy0);                              // corners
        blit(x1 - 1, y0, x1, y0 + 1, ix1, 0, S, iy0);
        blit(x0, y1 - 1, x0 + 1, y1, 0, iy1, ix0, S);
        blit(x1 - 1, y1 - 1, x1, y1, ix1, iy1, S, S);
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer || null);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, copy.fb);
        context.captureBackground(0, 0, S, S);
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer || null);
    },
    /**
     * Draw `sprites`' handles through `view`, into a buffer `scale` times
     * the target's pixels whose origin is the target viewport's (the HDR
     * light), or into the target itself (scale 1, `inTarget`).
     */
    drawHandles(gl, renderer, view, sprites, scale, inTarget, handleOf = sprite => sprite._handle) {
        const context = this.context;
        const height = Graphics.height * view.ppu * scale;
        const side = Sprite_Animation.effekseerViewportSide(Graphics.height) * view.ppu * scale;
        gl.frontFace(view.flipped ? gl.CW : gl.CCW);
        for (const sprite of sprites) {
            const handle = handleOf(sprite);
            if (!handle?.exists) continue;
            const pos = sprite.effekseerScreenPosition(renderer);
            const at = view.project(pos.x, pos.y);
            const cx = inTarget ? at.x : (at.x - view.vp.x) * scale, cy = inTarget ? at.y : (at.y - view.vp.y) * scale;
            const rect = { x: Math.round(cx - side / 2), y: Math.round(cy - side / 2), side: Math.round(side) };
            const projection = Sprite_Animation.effekseerProjection(height, rect.side, sprite._mirror).slice();
            // A target stored upside down: the effect is drawn upside down into it (its winding with it).
            if (view.flipped) for (const i of [1, 5, 9, 13]) projection[i] = -projection[i];
            // Also unfitted (0), at its own size: the square slides over the screen, so an effect on a target at the side is not cut.
            if (sprite._reactorFit >= 0) {
                ReactorBattleData.effekseerFit(projection, rect, sprite._reactorFit || 1, inTarget ? view.vp : { x: 0, y: 0, w: view.vp.w * scale, h: view.vp.h * scale });
            }
            // The scene beneath the effect, for its distortion layers: what this target holds now.
            if (inTarget) this.captureBackground(gl, context, rect, this.targetFramebuffer, view.vp);
            context.setProjectionMatrix(projection);
            context.setCameraMatrix(this.camera);
            gl.viewport(rect.x, rect.y, rect.side, rect.side);
            context.beginDraw();
            context.drawHandle(handle);
            context.endDraw();
            this.stats.draws++;
        }
    },
    /** One animation's draw, from its RenderContainer during PIXI's render. */
    draw(renderer, sprite) {
        if (!this.context || sprite._reactorInScene || !(sprite._handle?.exists || sprite._companionHandle?.exists) || !sprite._targets.length) return;
        if (sprite._hdrActive) return this.drawHdr(renderer, sprite);
        const gl = renderer.gl, saved = this.save(gl, renderer), start = performance.now();
        try {
            const view = this.view(renderer);
            this.targetFramebuffer = saved.framebuffer;
            gl.bindVertexArray(null);
            this.withDepth(gl, renderer, saved);
            this.context._makeContextCurrent?.();
            this.drawHandles(gl, renderer, view, [sprite], 1, true);
        } catch (e) {
            this.warnOnce(e);
        } finally {
            this.restore(gl, saved, renderer);
            this.stats.ms += performance.now() - start;
        }
    },
    /**
     * The HDR animations of one grade in this animation's container, drawn
     * once into the light buffer at the game's own size (as the overlay draws
     * it), bloomed, graded and screened into the target where they sit.
     */
    drawHdr(renderer, sprite) {
        if (this.drawn.has(sprite)) return;
        const hdr = globalThis.ReactorHdrOverlay.scene;
        const sc = hdr.sidecar(sprite);
        const group = this.frame.filter(other => other !== sprite && other._hdrActive && other.parent === sprite.parent
            && other._handle && other._handle.exists && hdr.sidecar(other) && hdr.sidecar(other).grade === sc.grade
            && hdr.sidecar(other).gradeB === sc.gradeB && hdr.intensity(other) === hdr.intensity(sprite)
            && hdr.gradeMix?.(other) === hdr.gradeMix?.(sprite));
        group.unshift(sprite);
        for (const member of group) this.drawn.add(member);
        const gl = renderer.gl, saved = this.save(gl, renderer), start = performance.now();
        try {
            const view = this.view(renderer);
            const scale = 1 / Math.max(1, renderer.resolution || 1);
            const R = hdr.renderer(gl);
            gl.bindVertexArray(null);
            if (!R.ensure(Math.max(1, Math.round(view.vp.w * scale)), Math.max(1, Math.round(view.vp.h * scale)))) throw Error("no HDR targets on PIXI's context");
            gl.bindFramebuffer(gl.FRAMEBUFFER, saved.framebuffer);
            this.targetFramebuffer = saved.framebuffer;
            this.withDepth(gl, renderer, saved);
            this.context._makeContextCurrent?.();
            this.drawHandles(gl, renderer, view, group, 1, true, member => member._companionHandle);
            R.begin();
            try {
                gl.colorMask(false, false, false, false);
                gl.depthMask(true);
                this.drawHandles(gl, renderer, view, group, scale, false,
                    member => hdr.sidecar(member).companionOccludes !== false ? member._companionHandle : null);
            } finally { gl.colorMask(true, true, true, true); }
            this.context._makeContextCurrent?.();
            this.drawHandles(gl, renderer, view, group, scale, false);
            R.post(Object.assign(hdr.settings(sc, sprite._effectFrame), {
                framebuffer: saved.framebuffer,
                // The bloom's radii are fractions of the game screen's width, in the light's pixels.
                bloomWidth: Graphics.width * view.ppu * scale,
                pixelScale: view.ppu * scale
            }), sc, { x: view.vp.x, y: view.vp.y, w: view.vp.w, h: view.vp.h });
            this.stats.hdrPasses++;
        } catch (e) {
            console.warn("[Sprite_Animation] in-scene HDR pass failed; playing the twin:", e);
            for (const member of group) hdr.fallBack(member);
        } finally {
            this.restore(gl, saved, renderer);
            this.stats.ms += performance.now() - start;
        }
    },
    warnOnce(e) {
        if (Sprite_Animation._effekseerDrawWarned) return;
        Sprite_Animation._effekseerDrawWarned = true;
        console.warn("[Sprite_Animation] in-scene Effekseer draw threw; effects will not render until this is fixed:", e);
    }
};

Sprite_Animation.prototype._render = function(renderer) {
    // v8 onRender callbacks can run for hidden sprites. This handle already
    // renders at its world anchor; the screen overlay would draw it twice.
    if (this._reactorInScene) return;
    // Drawn by its own RenderContainer during PIXI's render; noted for this
    // frame so HDR animations of one grade can share a light pass.
    if (this._effekseerInScene) {
        if (this._targets.length > 0 && (this._handle?.exists || this._companionHandle?.exists)) Sprite_Animation.SceneLayer.frame.push(this);
        return;
    }
    if (this._targets.length > 0 && (this._handle?.exists || this._companionHandle?.exists)) {
        if (PIXI.TextureSource) {
            // v8: defer to post-render flush; just queue self. Actual Effekseer
            // draw runs in Graphics._onTick after _app.render() returns so it
            // doesn't compete with v8's internal render passes. See
            // _doEffekseerDraw for the per-frame draw logic and the FBO-rebind
            // that makes Effekseer's pixels actually land on the canvas.
            if (Sprite_Animation._pendingRenders.indexOf(this) === -1) {
                Sprite_Animation._pendingRenders.push(this);
            }
            return;
        }
        // v5/6/7: original inline draw.
        this.onBeforeRender(renderer);
        this.setProjectionMatrix(renderer);
        this.setCameraMatrix(renderer);
        this.setViewport(renderer);
        Graphics.effekseer.beginDraw();
        Graphics.effekseer.drawHandle(this._handle);
        Graphics.effekseer.endDraw();
        Graphics.settleEffekseerState();
        this.resetViewport(renderer);
        this.onAfterRender(renderer);
    }
};

// One-shot overlay diagnostic. Fires the first time _doEffekseerDraw runs after
// page-load. Confirms the overlay canvas exists in the DOM, that we have its
// WebGL1 context, and that Effekseer actually writes pixels to it. Reset via

Sprite_Animation.prototype._doEffekseerDraw = function(renderer, composited, handle = this._handle) {
    if (this._reactorInScene) return;
    // Draws to the Effekseer overlay canvas's WebGL1 context (Graphics._effekseerGL).
    // The overlay canvas sits absolutely positioned over the game canvas with
    // pointer-events:none, so the browser compositor layers our effects on top
    // of the v8-rendered scene. This bypasses v8/WebGL2 entirely for Effekseer.
    // Called from Sprite_Animation.renderActive after the overlay has been
    // cleared once for this frame.
    if (!(this._targets.length > 0 && handle && handle.exists)) {
        return;
    }
    const efxGL = Graphics._effekseerGL;
    const overlay = Graphics._effekseerCanvas;
    // Distortion layers additionally sample a captured backdrop; with the
    // scene composited into the framebuffer the capture takes it from
    // there, covering this effect's own square viewport — Effekseer maps
    // background UVs across the viewport, so a canvas-sized capture would
    // read back misaligned, smeared scenery.
    const efxContext = Graphics.effekseer;
    if (composited && efxGL && overlay && efxContext && efxContext.captureBackground) {
        const rect = this.effekseerViewportRect(renderer);
        efxContext.captureBackground(rect.x, rect.y, rect.side, rect.side);
    }
    this.setProjectionMatrix(renderer);
    this.setCameraMatrix(renderer);
    this.setViewport(renderer);
    Graphics.effekseer.beginDraw();
    Graphics.effekseer.drawHandle(handle);
    Graphics.effekseer.endDraw();
    Graphics.settleEffekseerState();
    this.resetViewport(renderer);
};

// Square per-effect viewport side. Distortion is zero at the viewport
// center regardless of size; the side only bounds how far an effect can
// extend from its target before clipping at the viewport edge (±ch here).
Sprite_Animation.effekseerViewportSide = function(height) {
    if (height > 0) return height * 2;
    const canvas = Graphics._effekseerCanvas;
    // Twice the screen's height: an effect reaches a screen's height from its
    // target before the viewport's edge cuts it (a bigger one costs a bigger
    // backdrop copy for every distorting effect).
    return canvas ? canvas.height * 2 : 1440;
};

/**
 * The projection an effect is drawn through, for a viewport `side` pixels
 * square centered on the target and a screen `height` pixels tall: RPG
 * Maker's size and perspective (ReactorBattleData.effekseerProjection, which
 * the editor's previews draw through too). `mirror` flips it across the
 * target.
 */
Sprite_Animation.effekseerProjection = function(height, side, mirror) {
    return ReactorBattleData.effekseerProjection(side, side, height, 1, mirror);
};

Sprite_Animation.prototype.setProjectionMatrix = function(renderer) {
    // The viewport is a SQUARE of side S centered on the target
    // (setViewport), so the projection is aspect-neutral and the effect sits
    // on the camera axis: shapes stay undistorted at every screen position.
    // Its scale and depth are RPG Maker's (effekseerProjection), so an effect
    // is the size it is in RPG Maker on every screen.
    const canvas = Graphics._effekseerCanvas || renderer.view;
    const projection = Sprite_Animation.effekseerProjection(canvas.height, Sprite_Animation.effekseerViewportSide(), this._mirror);
    this.effekseerViewportRect(renderer, projection);
    Graphics.effekseer.setProjectionMatrix(projection);
};

Sprite_Animation.prototype.setCameraMatrix = function(/*renderer*/) {
    // prettier-ignore
    Graphics.effekseer.setCameraMatrix([
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 0, -10, 1
    ]);
};

// An effect fitted to its target takes its size, and the square's place on the screen, in `projection` too.
Sprite_Animation.prototype.effekseerViewportRect = function(renderer, projection = null) {
    const canvas = Graphics._effekseerCanvas || renderer.view;
    const side = Sprite_Animation.effekseerViewportSide();
    const pos = this.effekseerScreenPosition(renderer);
    const rect = {
        x: Math.round(pos.x - side / 2),
        y: Math.round((canvas.height - pos.y) - side / 2),
        side
    };
    // Also unfitted (0), at its own size: the square slides over the screen, so an effect on a target at the side is not cut.
    if (this._reactorFit >= 0) {
        const matrix = projection || Sprite_Animation.effekseerProjection(canvas.height, side, this._mirror);
        ReactorBattleData.effekseerFit(matrix, rect, this._reactorFit || 1, { x: 0, y: 0, w: canvas.width, h: canvas.height });
    }
    return rect;
};

Sprite_Animation.prototype.setViewport = function(renderer) {
    // Square viewport centered on the target: the effect renders on the
    // camera axis wherever the target is on screen (see updateEffectGeometry
    // for why). GL viewport origin is bottom-left, canvas pixels are
    // top-down, hence the ch - py flip. Rects extending past the canvas are
    // legal; fragments outside the framebuffer are simply clipped.
    const efxGL = Graphics._effekseerGL || renderer.gl;
    const rect = this.effekseerViewportRect(renderer);
    efxGL.viewport(rect.x, rect.y, rect.side, rect.side);
};

Sprite_Animation.prototype.targetPosition = function(renderer) {
    const pos = new Point();
    if (this._animation.displayType === 2) {
        // Graphics dimensions, not renderer.view: on v8, renderer.view is a
        // ViewSystem (no width/height) — screen-center animations computed
        // NaN and the GL viewport call silently kept its previous rect.
        pos.x = Graphics.width / 2;
        pos.y = Graphics.height / 2;
    } else {
        for (const target of this._targets) {
            const tpos = this.targetSpritePosition(target);
            pos.x += tpos.x;
            pos.y += tpos.y;
        }
        pos.x /= this._targets.length;
        pos.y /= this._targets.length;
    }
    return pos;
};

Sprite_Animation.prototype.targetSpritePosition = function(sprite) {
    // On the middle of the target, or on its feet when the animation says
    // Align Bottom (battle sprites stand on their origin, anchor.y = 1).
    const bottom = !!this._animation.alignBottom;
    // A target drawn by something else (a model on a 3D map, whose sprite
    // stands in unseen) says where its middle is drawn.
    if (!bottom && typeof sprite.reactorAnimationMiddle === "function") {
        const middle = sprite.reactorAnimationMiddle();
        if (middle) return middle;
    }
    const point = new Point(0, bottom ? 0 : -sprite.height / 2);
    // v5/6/7: sprite.updateTransform() forced an immediate worldTransform
    // recompute. v8 repurposed updateTransform as an opts-setter (no-args
    // throws). Skip the call on v8 -- v8's transform system has already
    // computed worldTransform by the time onRender fires.
    if (!PIXI.TextureSource) {
        sprite.updateTransform();
    }
    const out = sprite.worldTransform.apply(point);
    // A hidden sprite never reaches v8's render pass, so its
    // worldTransform is stale — a 3D model event's stand-in sprite is
    // exactly that, and an animation anchored through it landed wherever
    // the transform last froze. Compose its local position through the
    // parent, whose transform stays live.
    if ((!sprite.visible || !Number.isFinite(out.x) || !Number.isFinite(out.y))
        && sprite.parent && sprite.parent.worldTransform) {
        return sprite.parent.worldTransform.apply(new Point(sprite.x + point.x * sprite.scale.x, sprite.y + point.y * sprite.scale.y));
    }
    return out;
};

/**
 * Where an animation on this character is centered, when its picture is a
 * model on a 3D map (the sprite stands in unseen): the middle of the model's
 * height, on the screen. Null where the sprite itself is the picture.
 */
Sprite_Character.prototype.reactorAnimationMiddle = function() {
    const character = this._character;
    if (this.visible || !character || typeof Reactor3D === "undefined" || typeof $dataMap === "undefined" || !$dataMap) return null;
    if (!Reactor3D.shouldRender3D || !Reactor3D.shouldRender3D($dataMap) || !Reactor3D.projectToScreen) return null;
    const viewport = Reactor3D.viewport && Reactor3D.viewport(), camera = viewport && viewport.camera && viewport.camera();
    if (!camera) return null;
    const ground = (Reactor3D.characterGround ? Reactor3D.characterGround($dataMap, character) : 0) + (character._reactorLift || 0);
    const tall = Reactor3D.characterHeightTiles ? Reactor3D.characterHeightTiles(character) : 1.5;
    const at = Reactor3D.projectToScreen(camera, character._realX + 0.5, ground + tall / 2, character._realY + 0.5, {});
    return at && Number.isFinite(at.x) && Number.isFinite(at.y) ? new Point(at.x, at.y) : null;
};

Sprite_Animation.prototype.resetViewport = function(renderer) {
    // Reset Effekseer overlay's viewport (NOT v8's). v8 manages its own
    // viewport every frame via beginRenderPass, so we don't need to touch it.
    const efxGL = Graphics._effekseerGL || renderer.gl;
    const w = Graphics._effekseerCanvas
        ? Graphics._effekseerCanvas.width
        : renderer.view.width;
    const h = Graphics._effekseerCanvas
        ? Graphics._effekseerCanvas.height
        : renderer.view.height;
    efxGL.viewport(0, 0, w, h);
};

Sprite_Animation.prototype.onBeforeRender = function(renderer) {
    // v8 dropped renderer.batch / renderer.geometry as legacy subsystems.
    // Effekseer is configured with setRestorationOfStatesFlag(true) on v8 so
    // it handles GL state save/restore itself -- no manual flush needed here.
    if (PIXI.TextureSource) {
        // Still finish any pending v8 render pass so Effekseer draws on top
        // of (not interleaved with) v8's batched draws.
        if (renderer.renderTarget &&
            typeof renderer.renderTarget.finishRenderPass === "function") {
            try { renderer.renderTarget.finishRenderPass(); } catch (e) {}
        }
        return;
    }
    renderer.batch.flush();
    renderer.geometry.reset();
};

Sprite_Animation.prototype.onAfterRender = function(renderer) {
    // v8: Effekseer's setRestorationOfStatesFlag(true) handles GL state
    // restoration. Resetting v8's removed legacy subsystems would do nothing.
    if (PIXI.TextureSource) {
        return;
    }
    renderer.texture.reset();
    renderer.geometry.reset();
    renderer.state.reset();
    renderer.shader.reset();
    renderer.framebuffer.reset();
};

//-----------------------------------------------------------------------------
// Sprite_AnimationMV
//
// The sprite for displaying an old format animation.

function Sprite_AnimationMV() {
    this.initialize(...arguments);
}

Sprite_AnimationMV.prototype = Object.create(Sprite.prototype);
Sprite_AnimationMV.prototype.constructor = Sprite_AnimationMV;

Sprite_AnimationMV.prototype.initialize = function() {
    Sprite.prototype.initialize.call(this);
    this.initMembers();
};

Sprite_AnimationMV.prototype.initMembers = function() {
    this._targets = [];
    this._animation = null;
    this._mirror = false;
    this._delay = 0;
    this._rate = 4;
    this._duration = 0;
    this._flashColor = [0, 0, 0, 0];
    this._flashDuration = 0;
    this._screenFlashDuration = 0;
    this._hidingDuration = 0;
    this._hue1 = 0;
    this._hue2 = 0;
    this._bitmap1 = null;
    this._bitmap2 = null;
    this._cellSprites = [];
    this._screenFlashSprite = null;
    this.z = 8;
};

// prettier-ignore
Sprite_AnimationMV.prototype.setup = function(
    targets, animation, mirror, delay
) {
    this._targets = targets;
    this._animation = animation;
    this._mirror = mirror;
    this._delay = delay;
    if (this._animation) {
        this.setupRate();
        this.setupDuration();
        this.loadBitmaps();
        this.createCellSprites();
        this.createScreenFlashSprite();
    }
};

// The project's Animation Frame Rate (Database › System 2 › Advanced Settings, System.json `advanced.animationFps`):
// 15, 20, 30 or 60 pictures a second. With none set it is RPG Maker's 15 (a picture every 4 of the game's 60
// frames), so an imported game's events, timed to its animations, keep their timing; new projects start at 30
// (owner, 2026-12-16: 15 "looks really laggy"). A plugin that sets its own rate (YEP_CoreEngine's) still wins.
Sprite_AnimationMV.FRAME_RATES = [15, 20, 30, 60];
Sprite_AnimationMV.frameRate = function() {
    const fps = Number(window.$dataSystem && $dataSystem.advanced && $dataSystem.advanced.animationFps);
    return Sprite_AnimationMV.FRAME_RATES.includes(fps) ? fps : 15;
};

Sprite_AnimationMV.prototype.setupRate = function() {
    this._rate = 60 / Sprite_AnimationMV.frameRate();
};

// Draw the first frame the moment the sprite enters the tree (sheets are
// already cached for anything that has played before), instead of leaving
// it invisible until its first update one tick later. Looping animations
// retriggered right at the end of the previous pass ("show, wait
// duration-1, repeat" flags) hand off without a blank tick. Visuals only:
// frame timings (SEs, flashes) still fire on the first real update.
Sprite_AnimationMV.prototype._rrPrimeFirstFrame = function() {
    if (this._delay > 0 || !this._animation) return;
    const frames = this._animation.frames;
    if (!frames || frames.length === 0) return;
    if (!this.isReady()) return;
    try {
        this.updatePosition();
        if (typeof this.reactor3DScale === "function" && typeof this.reactorFitScale === "function") {
            const scale = this.reactor3DScale() * this.reactorFitScale();
            this.scale.x = scale;
            this.scale.y = scale;
        }
        this.updateAllCellSprites(frames[0]);
    } catch (e) { /* first update draws it instead */ }
};

Sprite_AnimationMV.prototype.setupDuration = function() {
    this._duration = this._animation.frames.length * this._rate + 1;
};

Sprite_AnimationMV.prototype.update = function() {
    Sprite.prototype.update.call(this);
    this.updateMain();
    this.updateFlash();
    this.updateScreenFlash();
    this.updateHiding();
};

Sprite_AnimationMV.prototype.updateFlash = function() {
    if (this._targetFlash) {
        ReactorTargetFlash.updateAnimation(this);
    } else if (this._flashDuration > 0) {
        const d = this._flashDuration--;
        this._flashColor[3] *= (d - 1) / d;
        ReactorTargetFlash.stockFrame(this);
    }
};

Sprite_AnimationMV.prototype.updateScreenFlash = function() {
    if (this._screenFlashDuration > 0) {
        const d = this._screenFlashDuration--;
        if (this._screenFlashSprite) {
            this._screenFlashSprite.x = -this.absoluteX();
            this._screenFlashSprite.y = -this.absoluteY();
            this._screenFlashSprite.opacity *= (d - 1) / d;
            this._screenFlashSprite.visible = this._screenFlashDuration > 0;
        }
    }
};

Sprite_AnimationMV.prototype.absoluteX = function() {
    let x = 0;
    let object = this;
    while (object) {
        x += object.x;
        object = object.parent;
    }
    return x;
};

Sprite_AnimationMV.prototype.absoluteY = function() {
    let y = 0;
    let object = this;
    while (object) {
        y += object.y;
        object = object.parent;
    }
    return y;
};

Sprite_AnimationMV.prototype.updateHiding = function() {
    if (this._hidingDuration > 0) {
        this._hidingDuration--;
        if (this._hidingDuration === 0) ReactorTargetFlash.restoreTargets(this);
    }
};

Sprite_AnimationMV.prototype.isPlaying = function() {
    return this._duration > 0;
};

Sprite_AnimationMV.prototype.loadBitmaps = function() {
    const name1 = this._animation.animation1Name;
    const name2 = this._animation.animation2Name;
    this._hue1 = this._animation.animation1Hue;
    this._hue2 = this._animation.animation2Hue;
    this._bitmap1 = ImageManager.loadAnimation(name1);
    this._bitmap2 = ImageManager.loadAnimation(name2);
};

Sprite_AnimationMV.prototype.isReady = function() {
    return (
        this._bitmap1 &&
        this._bitmap1.isReady() &&
        this._bitmap2 &&
        this._bitmap2.isReady()
    );
};

Sprite_AnimationMV.prototype.createCellSprites = function() {
    this._cellSprites = [];
    for (let i = 0; i < 16; i++) {
        const sprite = new Sprite();
        sprite.anchor.x = 0.5;
        sprite.anchor.y = 0.5;
        this._cellSprites.push(sprite);
        this.addChild(sprite);
    }
};

Sprite_AnimationMV.prototype.createScreenFlashSprite = function() {
    this._screenFlashSprite = new ScreenSprite();
    this.addChild(this._screenFlashSprite);
};

Sprite_AnimationMV.prototype.updateMain = function() {
    if (this.isPlaying() && this.isReady()) {
        if (this._delay > 0) {
            this._delay--;
        } else {
            this._duration--;
            this.updatePosition();
            if (this._duration % this._rate === 0) {
                this.updateFrame();
            }
            if (this._duration <= 0) {
                this.onEnd();
            }
        }
    }
};

Sprite_AnimationMV.prototype.updatePosition = function() {
    if (this._animation.position === 3) {
        this.x = this.parent.width / 2;
        this.y = this.parent.height / 2;
    } else if (this._targets.length > 0) {
        const target = this._targets[0];
        const parent = target.parent;
        const grandparent = parent ? parent.parent : null;
        this.x = target.x;
        this.y = target.y;
        if (this.parent === grandparent) {
            this.x += parent.x;
            this.y += parent.y;
        }
        if (this._animation.position === 0) {
            this.y -= target.height;
        } else if (this._animation.position === 1) {
            this.y -= target.height / 2;
        }
    }
};

Sprite_AnimationMV.prototype.updateFrame = function() {
    if (this._duration > 0) {
        const frameIndex = this.currentFrameIndex();
        this.updateAllCellSprites(this._animation.frames[frameIndex]);
        for (const timing of this._animation.timings) {
            if (timing.frame === frameIndex) {
                this.processTimingData(timing);
            }
        }
    }
};

Sprite_AnimationMV.prototype.currentFrameIndex = function() {
    return (
        this._animation.frames.length -
        Math.floor((this._duration + this._rate - 1) / this._rate)
    );
};

Sprite_AnimationMV.prototype.updateAllCellSprites = function(frame) {
    if (this._targets.length > 0) {
        for (let i = 0; i < this._cellSprites.length; i++) {
            const sprite = this._cellSprites[i];
            if (i < frame.length) {
                this.updateCellSprite(sprite, frame[i]);
            } else {
                sprite.visible = false;
            }
        }
    }
};

// 5-column MV/MZ animation sheets derive cell size from width / 5 so sheets
// larger than 192×192 (e.g. 256×256 or 512×512 per frame) slice cleanly while
// standard 960 px sheets stay 192×192.
Sprite_AnimationMV.sheetCellSize = function(bitmap) {
    const w = bitmap && bitmap.width > 0 ? bitmap.width : 0;
    return w > 0 && w % 5 === 0 ? w / 5 : 192;
};

Sprite_AnimationMV.prototype.updateCellSprite = function(sprite, cell) {
    const pattern = cell[0];
    if (pattern >= 0) {
        const bitmap = pattern < 100 ? this._bitmap1 : this._bitmap2;
        const cellSize = Sprite_AnimationMV.sheetCellSize(bitmap);
        const sx = (pattern % 5) * cellSize;
        const sy = Math.floor((pattern % 100) / 5) * cellSize;
        const mirror = this._mirror;
        sprite.bitmap = bitmap;
        sprite.setHue(pattern < 100 ? this._hue1 : this._hue2);
        sprite.setFrame(sx, sy, cellSize, cellSize);
        sprite.x = cell[1];
        sprite.y = cell[2];
        sprite.rotation = (cell[4] * Math.PI) / 180;
        sprite.scale.x = cell[3] / 100;

        if (cell[5]) {
            sprite.scale.x *= -1;
        }
        if (mirror) {
            sprite.x *= -1;
            sprite.rotation *= -1;
            sprite.scale.x *= -1;
        }

        sprite.scale.y = cell[3] / 100;
        sprite.opacity = cell[6];
        sprite.blendMode = cell[7];
        sprite.visible = true;
    } else {
        sprite.visible = false;
    }
};

/**
 * The same for an MV animation, applied to the whole sprite rather than to its
 * cells: a cell carries a pixel offset as well as a size, and scaling only the
 * art would leave the parts of an explosion spread at flat distances.
 */
Sprite_AnimationMV.prototype.reactor3DScale = Sprite_Animation.prototype.reactor3DScale;
Sprite_AnimationMV.prototype.reactorFitsTarget = Sprite_Animation.prototype.reactorFitsTarget;
Sprite_AnimationMV.prototype.reactorFitHeight = Sprite_Animation.prototype.reactorFitHeight;
Sprite_AnimationMV.prototype.reactorFitScale = Sprite_Animation.prototype.reactorFitScale;

Sprite_AnimationMV.prototype._reactor3dBaseUpdate = Sprite_AnimationMV.prototype.update;
Sprite_AnimationMV.prototype.update = function() {
    Sprite_AnimationMV.prototype._reactor3dBaseUpdate.call(this);
    const scale = this.reactor3DScale() * this.reactorFitScale();
    this.scale.x = scale;
    this.scale.y = scale;
};

Sprite_AnimationMV.prototype.processTimingData = function(timing) {
    const duration = timing.flashDuration * this._rate;
    switch (timing.flashScope) {
        case 1:
            if (timing.advancedFlash && globalThis.ReactorTargetFlash) {
                ReactorTargetFlash.beginAnimation(this, timing.flashColor, timing.flashDuration, timing.advancedFlash, this._rate);
            } else {
                if (this._targetFlash) ReactorTargetFlash.endAnimation(this);
                this.startFlash(timing.flashColor, duration);
            }
            break;
        case 2:
            this.startScreenFlash(timing.flashColor, duration);
            break;
        case 3:
            this.startHiding(duration);
            break;
    }
    if (timing.se) {
        AudioManager.playSe(timing.se);
    }
};

Sprite_AnimationMV.prototype.startFlash = function(color, duration) {
    this._flashColor = color.clone();
    this._flashDuration = duration;
};

Sprite_AnimationMV.prototype.startScreenFlash = function(color, duration) {
    this._screenFlashDuration = duration;
    if (this._screenFlashSprite) {
        this._screenFlashSprite.setColor(color[0], color[1], color[2]);
        this._screenFlashSprite.opacity = color[3];
    }
};

Sprite_AnimationMV.prototype.startHiding = function(duration) {
    this._hidingDuration = duration;
    if (duration > 0) ReactorTargetFlash.hideTargets(this);
    else ReactorTargetFlash.restoreTargets(this);
};

Sprite_AnimationMV.prototype.destroy = function(options) {
    ReactorTargetFlash.finishTargets(this);
    Sprite.prototype.destroy.call(this, options);
};

Sprite_AnimationMV.prototype.onEnd = function() {
    ReactorTargetFlash.finishTargets(this);
    this._flashDuration = 0;
    this._screenFlashDuration = 0;
    this._hidingDuration = 0;
};

//-----------------------------------------------------------------------------
// Sprite_Battleback
//
// The sprite for displaying a background image in battle.

function Sprite_Battleback() {
    this.initialize(...arguments);
}

Sprite_Battleback.prototype = Object.create(TilingSprite.prototype);
Sprite_Battleback.prototype.constructor = Sprite_Battleback;

Sprite_Battleback.prototype.initialize = function(type) {
    TilingSprite.prototype.initialize.call(this);
    if (type === 0) {
        this.bitmap = this.battleback1Bitmap();
    } else {
        this.bitmap = this.battleback2Bitmap();
    }
};

Sprite_Battleback.prototype.adjustPosition = function() {
    this.width = Math.floor((1000 * Graphics.width) / 816);
    this.height = Math.floor((740 * Graphics.height) / 624);
    this.x = (Graphics.width - this.width) / 2;
    if ($gameSystem.isSideView()) {
        this.y = Graphics.height - this.height;
    } else {
        this.y = 0;
    }
    const ratioX = this.width / this.bitmap.width;
    const ratioY = this.height / this.bitmap.height;
    const scale = Math.max(ratioX, ratioY, 1.0);
    this.scale.x = scale;
    this.scale.y = scale;
};

Sprite_Battleback.prototype.battleback1Bitmap = function() {
    return ImageManager.loadBattleback1(this.battleback1Name());
};

Sprite_Battleback.prototype.battleback2Bitmap = function() {
    return ImageManager.loadBattleback2(this.battleback2Name());
};

Sprite_Battleback.prototype.isBattleRoom = function() {
    if (typeof ReactorBattlePresentation === "undefined" || !ReactorBattlePresentation) return false;
    if (ReactorBattlePresentation._creatingBattleRoom) return true;
    if (typeof SceneManager !== "undefined" && SceneManager._scene && SceneManager._scene._reactorUsesBattleRoom) return true;
    const troops = ReactorBattlePresentation.settings && ReactorBattlePresentation.settings.troops;
    const troopId = typeof $gameTroop !== "undefined" && $gameTroop
        ? (typeof $gameTroop.troopId === "function" ? $gameTroop.troopId() : ($gameTroop._troopId || 0))
        : 0;
    const cfg = troops && troopId > 0 ? troops[troopId] : null;
    if (!cfg || cfg.type !== "room") return false;
    const mapId = Number(cfg.mapId);
    if (mapId > 0) return true;
    return mapId === -1 && typeof $gameMap !== "undefined" && !!$gameMap && $gameMap.mapId() > 0;
};

Sprite_Battleback.prototype.battleback1Name = function() {
    if (this.isBattleRoom && this.isBattleRoom()) {
        return "";
    } else if (BattleManager.isBattleTest()) {
        return $dataSystem.battleback1Name;
    } else if ($gameMap.battleback1Name() !== null) {
        return $gameMap.battleback1Name();
    } else if ($gameMap.isOverworld()) {
        return this.overworldBattleback1Name();
    } else {
        return "";
    }
};

Sprite_Battleback.prototype.battleback2Name = function() {
    if (this.isBattleRoom && this.isBattleRoom()) {
        return "";
    } else if (BattleManager.isBattleTest()) {
        return $dataSystem.battleback2Name;
    } else if ($gameMap.battleback2Name() !== null) {
        return $gameMap.battleback2Name();
    } else if ($gameMap.isOverworld()) {
        return this.overworldBattleback2Name();
    } else {
        return "";
    }
};

Sprite_Battleback.prototype.overworldBattleback1Name = function() {
    if ($gamePlayer.isInVehicle()) {
        return this.shipBattleback1Name();
    } else {
        return this.normalBattleback1Name();
    }
};

Sprite_Battleback.prototype.overworldBattleback2Name = function() {
    if ($gamePlayer.isInVehicle()) {
        return this.shipBattleback2Name();
    } else {
        return this.normalBattleback2Name();
    }
};

Sprite_Battleback.prototype.normalBattleback1Name = function() {
    return (
        this.terrainBattleback1Name(this.autotileType(1)) ||
        this.terrainBattleback1Name(this.autotileType(0)) ||
        this.defaultBattleback1Name()
    );
};

Sprite_Battleback.prototype.normalBattleback2Name = function() {
    return (
        this.terrainBattleback2Name(this.autotileType(1)) ||
        this.terrainBattleback2Name(this.autotileType(0)) ||
        this.defaultBattleback2Name()
    );
};

Sprite_Battleback.prototype.terrainBattleback1Name = function(type) {
    switch (type) {
        case 24:
        case 25:
            return "Wasteland";
        case 26:
        case 27:
            return "DirtField";
        case 32:
        case 33:
            return "Desert";
        case 34:
            return "Lava1";
        case 35:
            return "Lava2";
        case 40:
        case 41:
            return "Snowfield";
        case 42:
            return "Clouds";
        case 4:
        case 5:
            return "PoisonSwamp";
        default:
            return null;
    }
};

Sprite_Battleback.prototype.terrainBattleback2Name = function(type) {
    switch (type) {
        case 20:
        case 21:
            return "Forest";
        case 22:
        case 30:
        case 38:
            return "Cliff";
        case 24:
        case 25:
        case 26:
        case 27:
            return "Wasteland";
        case 32:
        case 33:
            return "Desert";
        case 34:
        case 35:
            return "Lava";
        case 40:
        case 41:
            return "Snowfield";
        case 42:
            return "Clouds";
        case 4:
        case 5:
            return "PoisonSwamp";
    }
};

Sprite_Battleback.prototype.defaultBattleback1Name = function() {
    return "Grassland";
};

Sprite_Battleback.prototype.defaultBattleback2Name = function() {
    return "Grassland";
};

Sprite_Battleback.prototype.shipBattleback1Name = function() {
    return "Ship";
};

Sprite_Battleback.prototype.shipBattleback2Name = function() {
    return "Ship";
};

Sprite_Battleback.prototype.autotileType = function(z) {
    return $gameMap.autotileType($gamePlayer.x, $gamePlayer.y, z);
};

//-----------------------------------------------------------------------------
// Sprite_Damage
//
// The sprite for displaying a popup damage.

function Sprite_Damage() {
    this.initialize(...arguments);
}

Sprite_Damage.prototype = Object.create(Sprite.prototype);
Sprite_Damage.prototype.constructor = Sprite_Damage;

Sprite_Damage.prototype.initialize = function() {
    Sprite.prototype.initialize.call(this);
    this._duration = 90;
    this._flashColor = [0, 0, 0, 0];
    this._flashDuration = 0;
    this._colorType = 0;
};

Sprite_Damage.prototype.destroy = function(options) {
    for (const child of this.children) {
        if (child.bitmap) {
            child.bitmap.destroy();
        }
    }
    Sprite.prototype.destroy.call(this, options);
};

// `result` defaults to the target's own; setupDamagePopup passes an MP-only
// copy when one hit moved both HP and MP.
Sprite_Damage.prototype.setup = function(target, result = target.result()) {
    if (result.missed || result.evaded) {
        this._colorType = 0;
        this.createMiss();
    } else if (result.hpAffected) {
        this._colorType = result.hpDamage >= 0 ? 0 : 1;
        this.createDigits(result.hpDamage);
    } else if (target.isAlive() && result.mpDamage !== 0) {
        this._colorType = result.mpDamage >= 0 ? 2 : 3;
        this.createDigits(result.mpDamage);
    }
    if (result.critical) {
        this.setupCriticalEffect();
    }
};

Sprite_Damage.prototype.setupCriticalEffect = function() {
    this._flashColor = [255, 0, 0, 160];
    this._flashDuration = 60;
};

Sprite_Damage.prototype.fontFace = function() {
    return $gameSystem.numberFontFace();
};

Sprite_Damage.prototype.fontSize = function() {
    return $gameSystem.mainFontSize() + 4;
};

Sprite_Damage.prototype.damageColor = function() {
    return ColorManager.damageColor(this._colorType);
};

Sprite_Damage.prototype.outlineColor = function() {
    return "rgba(0, 0, 0, 0.7)";
};

Sprite_Damage.prototype.outlineWidth = function() {
    return 4;
};

Sprite_Damage.prototype.createMiss = function() {
    const h = this.fontSize();
    const w = Math.floor(h * 3.0);
    const sprite = this.createChildSprite(w, h);
    sprite.bitmap.drawText(rrText("Miss"), 0, 0, w, h, "center");
    sprite.dy = 0;
};

Sprite_Damage.prototype.createDigits = function(value) {
    const string = Math.abs(value).toString();
    const h = this.fontSize();
    const w = Math.floor(h * 0.75);
    for (let i = 0; i < string.length; i++) {
        const sprite = this.createChildSprite(w, h);
        sprite.bitmap.drawText(string[i], 0, 0, w, h, "center");
        sprite.x = (i - (string.length - 1) / 2) * w;
        sprite.dy = -i;
    }
};

Sprite_Damage.prototype.createChildSprite = function(width, height) {
    const sprite = new Sprite();
    sprite.bitmap = this.createBitmap(width, height);
    sprite.anchor.x = 0.5;
    sprite.anchor.y = 1;
    sprite.y = -40;
    sprite.ry = sprite.y;
    this.addChild(sprite);
    return sprite;
};

Sprite_Damage.prototype.createBitmap = function(width, height) {
    const bitmap = new Bitmap(width, height);
    bitmap.fontFace = this.fontFace();
    bitmap.fontSize = this.fontSize();
    bitmap.textColor = this.damageColor();
    bitmap.outlineColor = this.outlineColor();
    bitmap.outlineWidth = this.outlineWidth();
    return bitmap;
};

Sprite_Damage.prototype.update = function() {
    Sprite.prototype.update.call(this);
    if (this._duration > 0) {
        this._duration--;
        for (const child of this.children) {
            this.updateChild(child);
        }
    }
    this.updateFlash();
    this.updateOpacity();
};

Sprite_Damage.prototype.updateChild = function(sprite) {
    sprite.dy += 0.5;
    sprite.ry += sprite.dy;
    if (sprite.ry >= 0) {
        sprite.ry = 0;
        sprite.dy *= -0.6;
    }
    sprite.y = Math.round(sprite.ry);
    sprite.setBlendColor(this._flashColor);
};

Sprite_Damage.prototype.updateFlash = function() {
    if (this._flashDuration > 0) {
        const d = this._flashDuration--;
        this._flashColor[3] *= (d - 1) / d;
    }
};

Sprite_Damage.prototype.updateOpacity = function() {
    if (this._duration < 10) {
        this.opacity = (255 * this._duration) / 10;
    }
};

Sprite_Damage.prototype.isPlaying = function() {
    return this._duration > 0;
};

//-----------------------------------------------------------------------------
// Sprite_Gauge
//
// The sprite for displaying a status gauge.

function Sprite_Gauge() {
    this.initialize(...arguments);
}

Sprite_Gauge.prototype = Object.create(Sprite.prototype);
Sprite_Gauge.prototype.constructor = Sprite_Gauge;

Sprite_Gauge.prototype.initialize = function() {
    Sprite.prototype.initialize.call(this);
    this.initMembers();
    this.createBitmap();
};

Sprite_Gauge.prototype.initMembers = function() {
    this._battler = null;
    this._statusType = "";
    this._value = NaN;
    this._maxValue = NaN;
    this._targetValue = NaN;
    this._targetMaxValue = NaN;
    this._duration = 0;
    this._flashingCount = 0;
};

Sprite_Gauge.prototype.destroy = function(options) {
    this.bitmap.destroy();
    Sprite.prototype.destroy.call(this, options);
};

Sprite_Gauge.prototype.createBitmap = function() {
    const width = this.bitmapWidth();
    const height = this.bitmapHeight();
    this.bitmap = new Bitmap(width, height);
};

Sprite_Gauge.prototype.bitmapWidth = function() {
    return 128;
};

Sprite_Gauge.prototype.bitmapHeight = function() {
    return 32;
};

Sprite_Gauge.prototype.textHeight = function() {
    return 24;
};

Sprite_Gauge.prototype.gaugeHeight = function() {
    return 12;
};

Sprite_Gauge.prototype.gaugeX = function() {
    if (this._statusType === "time") {
        return 0;
    } else {
        return this.measureLabelWidth() + 6;
    }
};

Sprite_Gauge.prototype.labelY = function() {
    return 3;
};

Sprite_Gauge.prototype.labelFontFace = function() {
    return $gameSystem.mainFontFace();
};

Sprite_Gauge.prototype.labelFontSize = function() {
    return $gameSystem.mainFontSize() - 2;
};

Sprite_Gauge.prototype.valueFontFace = function() {
    return $gameSystem.numberFontFace();
};

Sprite_Gauge.prototype.valueFontSize = function() {
    return $gameSystem.mainFontSize() - 6;
};

Sprite_Gauge.prototype.setup = function(battler, statusType) {
    this._battler = battler;
    this._statusType = statusType;
    this._value = this.currentValue();
    this._maxValue = this.currentMaxValue();
    this.updateBitmap();
};

Sprite_Gauge.prototype.update = function() {
    Sprite.prototype.update.call(this);
    this.updateBitmap();
};

Sprite_Gauge.prototype.updateBitmap = function() {
    const value = this.currentValue();
    const maxValue = this.currentMaxValue();
    if (value !== this._targetValue || maxValue !== this._targetMaxValue) {
        this.updateTargetValue(value, maxValue);
    }
    this.updateGaugeAnimation();
    this.updateFlashing();
};

Sprite_Gauge.prototype.updateTargetValue = function(value, maxValue) {
    this._targetValue = value;
    this._targetMaxValue = maxValue;
    if (isNaN(this._value)) {
        this._value = value;
        this._maxValue = maxValue;
        this.redraw();
    } else {
        this._duration = this.smoothness();
    }
};

Sprite_Gauge.prototype.smoothness = function() {
    return this._statusType === "time" ? 5 : 20;
};

Sprite_Gauge.prototype.updateGaugeAnimation = function() {
    if (this._duration > 0) {
        const d = this._duration;
        this._value = (this._value * (d - 1) + this._targetValue) / d;
        this._maxValue = (this._maxValue * (d - 1) + this._targetMaxValue) / d;
        this._duration--;
        this.redraw();
    }
};

Sprite_Gauge.prototype.updateFlashing = function() {
    if (this._statusType === "time") {
        this._flashingCount++;
        if (this._battler.isInputting()) {
            if (this._flashingCount % 30 < 15) {
                this.setBlendColor(this.flashingColor1());
            } else {
                this.setBlendColor(this.flashingColor2());
            }
        } else {
            this.setBlendColor([0, 0, 0, 0]);
        }
    }
};

Sprite_Gauge.prototype.flashingColor1 = function() {
    return [255, 255, 255, 64];
};

Sprite_Gauge.prototype.flashingColor2 = function() {
    return [0, 0, 255, 48];
};

Sprite_Gauge.prototype.customPoolDef = function() {
    if (typeof this._statusType === "string" && this._statusType.startsWith("pool:")) {
        return typeof Game_BattlerBase !== "undefined"
            ? Game_BattlerBase.customPoolDef(this._statusType.slice(5))
            : null;
    }
    return null;
};

Sprite_Gauge.prototype.isValid = function() {
    if (this._battler) {
        const pool = this.customPoolDef();
        if (pool) {
            return this._battler.hasPool(pool.id);
        }
        if (this._statusType === "tp" && !this._battler.isPreserveTp()) {
            return $gameParty.inBattle();
        } else {
            return true;
        }
    }
    return false;
};

Sprite_Gauge.prototype.currentValue = function() {
    if (this._battler) {
        const pool = this.customPoolDef();
        if (pool) {
            return this._battler.pool(pool.id);
        }
        switch (this._statusType) {
            case "hp":
                return this._battler.hp;
            case "mp":
                return this._battler.mp;
            case "tp":
                return this._battler.tp;
            case "time":
                return this._battler.tpbChargeTime();
        }
    }
    return NaN;
};

Sprite_Gauge.prototype.currentMaxValue = function() {
    if (this._battler) {
        const pool = this.customPoolDef();
        if (pool) {
            return this._battler.poolMax(pool.id);
        }
        switch (this._statusType) {
            case "hp":
                return this._battler.mhp;
            case "mp":
                return this._battler.mmp;
            case "tp":
                return this._battler.maxTp();
            case "time":
                return 1;
        }
    }
    return NaN;
};

Sprite_Gauge.prototype.label = function() {
    const pool = this.customPoolDef();
    if (pool) {
        return pool.abbr || pool.name || "";
    }
    switch (this._statusType) {
        case "hp":
            return TextManager.hpA;
        case "mp":
            return TextManager.mpA;
        case "tp":
            return TextManager.tpA;
        default:
            return "";
    }
};

Sprite_Gauge.prototype.gaugeBackColor = function() {
    return ColorManager.gaugeBackColor();
};

Sprite_Gauge.prototype.gaugeColor1 = function() {
    const pool = this.customPoolDef();
    if (pool) {
        return (Array.isArray(pool.color) && pool.color[0]) || ColorManager.normalColor();
    }
    switch (this._statusType) {
        case "hp":
            return ColorManager.hpGaugeColor1();
        case "mp":
            return ColorManager.mpGaugeColor1();
        case "tp":
            return ColorManager.tpGaugeColor1();
        case "time":
            return ColorManager.ctGaugeColor1();
        default:
            return ColorManager.normalColor();
    }
};

Sprite_Gauge.prototype.gaugeColor2 = function() {
    const pool = this.customPoolDef();
    if (pool) {
        return (Array.isArray(pool.color) && pool.color[1]) || ColorManager.normalColor();
    }
    switch (this._statusType) {
        case "hp":
            return ColorManager.hpGaugeColor2();
        case "mp":
            return ColorManager.mpGaugeColor2();
        case "tp":
            return ColorManager.tpGaugeColor2();
        case "time":
            return ColorManager.ctGaugeColor2();
        default:
            return ColorManager.normalColor();
    }
};

Sprite_Gauge.prototype.labelColor = function() {
    return ColorManager.systemColor();
};

Sprite_Gauge.prototype.labelOutlineColor = function() {
    return ColorManager.outlineColor();
};

Sprite_Gauge.prototype.labelOutlineWidth = function() {
    return 3;
};

Sprite_Gauge.prototype.valueColor = function() {
    switch (this._statusType) {
        case "hp":
            return ColorManager.hpColor(this._battler);
        case "mp":
            return ColorManager.mpColor(this._battler);
        case "tp":
            return ColorManager.tpColor(this._battler);
        default:
            return ColorManager.normalColor();
    }
};

Sprite_Gauge.prototype.valueOutlineColor = function() {
    return "rgba(0, 0, 0, 1)";
};

Sprite_Gauge.prototype.valueOutlineWidth = function() {
    return 2;
};

Sprite_Gauge.prototype.redraw = function() {
    this.bitmap.clear();
    const currentValue = this.currentValue();
    if (!isNaN(currentValue)) {
        this.drawGauge();
        if (this._statusType !== "time") {
            this.drawLabel();
            if (this.isValid()) {
                this.drawValue();
            }
        }
    }
};

Sprite_Gauge.prototype.drawGauge = function() {
    const gaugeX = this.gaugeX();
    const gaugeY = this.textHeight() - this.gaugeHeight();
    const gaugewidth = this.bitmapWidth() - gaugeX;
    const gaugeHeight = this.gaugeHeight();
    this.drawGaugeRect(gaugeX, gaugeY, gaugewidth, gaugeHeight);
};

Sprite_Gauge.prototype.drawGaugeRect = function(x, y, width, height) {
    const rate = this.gaugeRate();
    const fillW = Math.floor((width - 2) * rate);
    const fillH = height - 2;
    const color0 = this.gaugeBackColor();
    const color1 = this.gaugeColor1();
    const color2 = this.gaugeColor2();
    this.bitmap.fillRect(x, y, width, height, color0);
    this.bitmap.gradientFillRect(x + 1, y + 1, fillW, fillH, color1, color2);
};

Sprite_Gauge.prototype.gaugeRate = function() {
    if (this.isValid()) {
        const value = this._value;
        const maxValue = this._maxValue;
        return maxValue > 0 ? value / maxValue : 0;
    } else {
        return 0;
    }
};

Sprite_Gauge.prototype.drawLabel = function() {
    const label = this.label();
    const x = this.labelOutlineWidth() / 2;
    const y = this.labelY();
    const width = this.bitmapWidth();
    const height = this.textHeight();
    this.setupLabelFont();
    this.bitmap.paintOpacity = this.labelOpacity();
    this.bitmap.drawText(label, x, y, width, height, "left");
    this.bitmap.paintOpacity = 255;
};

Sprite_Gauge.prototype.setupLabelFont = function() {
    this.bitmap.fontFace = this.labelFontFace();
    this.bitmap.fontSize = this.labelFontSize();
    this.bitmap.textColor = this.labelColor();
    this.bitmap.outlineColor = this.labelOutlineColor();
    this.bitmap.outlineWidth = this.labelOutlineWidth();
};

Sprite_Gauge.prototype.measureLabelWidth = function() {
    this.setupLabelFont();
    const labels = [TextManager.hpA, TextManager.mpA, TextManager.tpA];
    if (typeof Game_BattlerBase !== "undefined" && Game_BattlerBase.customPools) {
        for (const def of Game_BattlerBase.customPools()) {
            if (def && (def.abbr || def.name)) labels.push(def.abbr || def.name);
        }
    }
    const cur = this.label();
    if (cur) labels.push(cur);
    const widths = labels.map(str => this.bitmap.measureTextWidth(str));
    return Math.ceil(Math.max(...widths));
};

Sprite_Gauge.prototype.labelOpacity = function() {
    return this.isValid() ? 255 : 160;
};

Sprite_Gauge.prototype.drawValue = function() {
    const currentValue = this.currentValue();
    const width = this.bitmapWidth();
    const height = this.textHeight();
    this.setupValueFont();
    this.bitmap.drawText(currentValue, 0, 0, width, height, "right");
};

Sprite_Gauge.prototype.setupValueFont = function() {
    this.bitmap.fontFace = this.valueFontFace();
    this.bitmap.fontSize = this.valueFontSize();
    this.bitmap.textColor = this.valueColor();
    this.bitmap.outlineColor = this.valueOutlineColor();
    this.bitmap.outlineWidth = this.valueOutlineWidth();
};

//-----------------------------------------------------------------------------
// Sprite_Name
//
// The sprite for displaying a status gauge.

function Sprite_Name() {
    this.initialize(...arguments);
}

Sprite_Name.prototype = Object.create(Sprite.prototype);
Sprite_Name.prototype.constructor = Sprite_Name;

Sprite_Name.prototype.initialize = function() {
    Sprite.prototype.initialize.call(this);
    this.initMembers();
    this.createBitmap();
};

Sprite_Name.prototype.initMembers = function() {
    this._battler = null;
    this._name = "";
    this._textColor = "";
};

Sprite_Name.prototype.destroy = function(options) {
    this.bitmap.destroy();
    Sprite.prototype.destroy.call(this, options);
};

Sprite_Name.prototype.createBitmap = function() {
    const width = this.bitmapWidth();
    const height = this.bitmapHeight();
    this.bitmap = new Bitmap(width, height);
};

Sprite_Name.prototype.bitmapWidth = function() {
    return 128;
};

Sprite_Name.prototype.bitmapHeight = function() {
    return 24;
};

Sprite_Name.prototype.fontFace = function() {
    return $gameSystem.mainFontFace();
};

Sprite_Name.prototype.fontSize = function() {
    return $gameSystem.mainFontSize();
};

Sprite_Name.prototype.setup = function(battler) {
    this._battler = battler;
    this.updateBitmap();
};

Sprite_Name.prototype.update = function() {
    Sprite.prototype.update.call(this);
    this.updateBitmap();
};

Sprite_Name.prototype.updateBitmap = function() {
    const name = this.name();
    const color = this.textColor();
    if (name !== this._name || color !== this._textColor) {
        this._name = name;
        this._textColor = color;
        this.redraw();
    }
};

Sprite_Name.prototype.name = function() {
    return this._battler ? this._battler.name() : "";
};

Sprite_Name.prototype.textColor = function() {
    return ColorManager.hpColor(this._battler);
};

Sprite_Name.prototype.outlineColor = function() {
    return ColorManager.outlineColor();
};

Sprite_Name.prototype.outlineWidth = function() {
    return 3;
};

Sprite_Name.prototype.redraw = function() {
    const name = this.name();
    const width = this.bitmapWidth();
    const height = this.bitmapHeight();
    this.setupFont();
    this.bitmap.clear();
    this.bitmap.drawText(name, 0, 0, width, height, "left");
};

Sprite_Name.prototype.setupFont = function() {
    this.bitmap.fontFace = this.fontFace();
    this.bitmap.fontSize = this.fontSize();
    this.bitmap.textColor = this.textColor();
    this.bitmap.outlineColor = this.outlineColor();
    this.bitmap.outlineWidth = this.outlineWidth();
};

//-----------------------------------------------------------------------------
// Sprite_StateIcon
//
// The sprite for displaying state icons.

function Sprite_StateIcon() {
    this.initialize(...arguments);
}

Sprite_StateIcon.prototype = Object.create(Sprite.prototype);
Sprite_StateIcon.prototype.constructor = Sprite_StateIcon;

Sprite_StateIcon.prototype.initialize = function() {
    Sprite.prototype.initialize.call(this);
    this.initMembers();
    this.loadBitmap();
};

Sprite_StateIcon.prototype.initMembers = function() {
    this._battler = null;
    this._iconIndex = 0;
    this._animationCount = 0;
    this._animationIndex = 0;
    this.anchor.x = 0.5;
    this.anchor.y = 0.5;
};

Sprite_StateIcon.prototype.loadBitmap = function() {
    this.bitmap = ImageManager.loadSystem("IconSet");
    this.setFrame(0, 0, 0, 0);
};

Sprite_StateIcon.prototype.setup = function(battler) {
    if (this._battler !== battler) {
        this._battler = battler;
        this._animationCount = this.animationWait();
    }
};

Sprite_StateIcon.prototype.update = function() {
    Sprite.prototype.update.call(this);
    this._animationCount++;
    if (this._animationCount >= this.animationWait()) {
        this.updateIcon();
        this.updateFrame();
        this._animationCount = 0;
    }
};

Sprite_StateIcon.prototype.animationWait = function() {
    return 40;
};

Sprite_StateIcon.prototype.updateIcon = function() {
    const icons = [];
    if (this.shouldDisplay()) {
        icons.push(...this._battler.allIcons());
    }
    if (icons.length > 0) {
        this._animationIndex++;
        if (this._animationIndex >= icons.length) {
            this._animationIndex = 0;
        }
        this._iconIndex = icons[this._animationIndex];
    } else {
        this._animationIndex = 0;
        this._iconIndex = 0;
    }
};

Sprite_StateIcon.prototype.shouldDisplay = function() {
    const battler = this._battler;
    return battler && (battler.isActor() || battler.isAlive());
};

Sprite_StateIcon.prototype.updateFrame = function() {
    const pw = ImageManager.iconWidth;
    const ph = ImageManager.iconHeight;
    const sx = (this._iconIndex % 16) * pw;
    const sy = Math.floor(this._iconIndex / 16) * ph;
    this.setFrame(sx, sy, pw, ph);
};

//-----------------------------------------------------------------------------
// Sprite_StateOverlay
//
// The sprite for displaying an overlay image for a state.

function Sprite_StateOverlay() {
    this.initialize(...arguments);
}

Sprite_StateOverlay.prototype = Object.create(Sprite.prototype);
Sprite_StateOverlay.prototype.constructor = Sprite_StateOverlay;

Sprite_StateOverlay.prototype.initialize = function() {
    Sprite.prototype.initialize.call(this);
    this.initMembers();
    this.loadBitmap();
};

Sprite_StateOverlay.prototype.initMembers = function() {
    this._battler = null;
    this._overlayIndex = 0;
    this._animationCount = 0;
    this._pattern = 0;
    this.anchor.x = 0.5;
    this.anchor.y = 1;
};

Sprite_StateOverlay.prototype.loadBitmap = function() {
    this.bitmap = ImageManager.loadSystem("States");
    this.setFrame(0, 0, 0, 0);
};

Sprite_StateOverlay.prototype.setup = function(battler) {
    this._battler = battler;
};

Sprite_StateOverlay.prototype.update = function() {
    Sprite.prototype.update.call(this);
    this._animationCount++;
    if (this._animationCount >= this.animationWait()) {
        this.updatePattern();
        this.updateFrame();
        this._animationCount = 0;
    }
};

Sprite_StateOverlay.prototype.animationWait = function() {
    return 8;
};

Sprite_StateOverlay.prototype.updatePattern = function() {
    this._pattern++;
    this._pattern %= 8;
    if (this._battler) {
        this._overlayIndex = this._battler.stateOverlayIndex();
    } else {
        this._overlayIndex = 0;
    }
};

Sprite_StateOverlay.prototype.updateFrame = function() {
    if (this._overlayIndex > 0) {
        const w = 96;
        const h = 96;
        const sx = this._pattern * w;
        const sy = (this._overlayIndex - 1) * h;
        this.setFrame(sx, sy, w, h);
    } else {
        this.setFrame(0, 0, 0, 0);
    }
};

//-----------------------------------------------------------------------------
// Sprite_Weapon
//
// The sprite for displaying a weapon image for attacking.

function Sprite_Weapon() {
    this.initialize(...arguments);
}

Sprite_Weapon.prototype = Object.create(Sprite.prototype);
Sprite_Weapon.prototype.constructor = Sprite_Weapon;

Sprite_Weapon.prototype.initialize = function() {
    Sprite.prototype.initialize.call(this);
    this.initMembers();
};

Sprite_Weapon.prototype.initMembers = function() {
    this._weaponImageId = 0;
    this._animationCount = 0;
    this._pattern = 0;
    this.anchor.x = 0.5;
    this.anchor.y = 1;
    this.x = -16;
};

Sprite_Weapon.prototype.setup = function(weaponImageId) {
    this._weaponImageId = weaponImageId;
    this._animationCount = 0;
    this._pattern = 0;
    this.loadBitmap();
    this.updateFrame();
};

Sprite_Weapon.prototype.update = function() {
    Sprite.prototype.update.call(this);
    this._animationCount++;
    if (this._animationCount >= this.animationWait()) {
        this.updatePattern();
        this.updateFrame();
        this._animationCount = 0;
    }
};

Sprite_Weapon.prototype.animationWait = function() {
    return 12;
};

Sprite_Weapon.prototype.updatePattern = function() {
    this._pattern++;
    if (this._pattern >= 3) {
        this._weaponImageId = 0;
    }
};

Sprite_Weapon.prototype.loadBitmap = function() {
    const pageId = Math.floor((this._weaponImageId - 1) / 12) + 1;
    if (pageId >= 1) {
        this.bitmap = ImageManager.loadSystem("Weapons" + pageId);
    } else {
        this.bitmap = ImageManager.loadSystem("");
    }
};

Sprite_Weapon.prototype.updateFrame = function() {
    if (this._weaponImageId > 0) {
        const index = (this._weaponImageId - 1) % 12;
        const w = 96;
        const h = 64;
        const sx = (Math.floor(index / 6) * 3 + this._pattern) * w;
        const sy = Math.floor(index % 6) * h;
        this.setFrame(sx, sy, w, h);
    } else {
        this.setFrame(0, 0, 0, 0);
    }
};

Sprite_Weapon.prototype.isPlaying = function() {
    return this._weaponImageId > 0;
};

//-----------------------------------------------------------------------------
// Sprite_Balloon
//
// The sprite for displaying a balloon icon.

function Sprite_Balloon() {
    this.initialize(...arguments);
}

Sprite_Balloon.prototype = Object.create(Sprite.prototype);
Sprite_Balloon.prototype.constructor = Sprite_Balloon;

Sprite_Balloon.prototype.initialize = function() {
    Sprite.prototype.initialize.call(this);
    this.initMembers();
    this.loadBitmap();
};

Sprite_Balloon.prototype.initMembers = function() {
    this._target = null;
    this._balloonId = 0;
    this._duration = 0;
    this.anchor.x = 0.5;
    this.anchor.y = 1;
    this.z = 7;
};

Sprite_Balloon.prototype.loadBitmap = function() {
    this.bitmap = ImageManager.loadSystem("Balloon");
    this.setFrame(0, 0, 0, 0);
};

Sprite_Balloon.prototype.setup = function(targetSprite, balloonId) {
    this._target = targetSprite;
    this._balloonId = balloonId;
    this._duration = 8 * this.speed() + this.waitTime();
};

Sprite_Balloon.prototype.update = function() {
    Sprite.prototype.update.call(this);
    if (this._duration > 0) {
        this._duration--;
        if (this._duration > 0) {
            this.updatePosition();
            this.updateFrame();
        }
    }
};

Sprite_Balloon.prototype.updatePosition = function() {
    this.x = this._target.x;
    this.y = this._target.y - this._target.height;
};

Sprite_Balloon.prototype.updateFrame = function() {
    // 48 px frames, or the size an import names (VX Ace balloons are 32 px).
    const w = ($dataSystem && Number($dataSystem.rrBalloonSize)) || 48;
    const h = w;
    const sx = this.frameIndex() * w;
    const sy = (this._balloonId - 1) * h;
    this.setFrame(sx, sy, w, h);
};

Sprite_Balloon.prototype.speed = function() {
    return 8;
};

Sprite_Balloon.prototype.waitTime = function() {
    return 12;
};

Sprite_Balloon.prototype.frameIndex = function() {
    const index = (this._duration - this.waitTime()) / this.speed();
    return 7 - Math.max(Math.floor(index), 0);
};

Sprite_Balloon.prototype.isPlaying = function() {
    return this._duration > 0;
};

//-----------------------------------------------------------------------------
// Sprite_Picture
//
// The sprite for displaying a picture.

function Sprite_Picture() {
    this.initialize(...arguments);
}

Sprite_Picture.prototype = Object.create(Sprite_Clickable.prototype);
Sprite_Picture.prototype.constructor = Sprite_Picture;

Sprite_Picture.prototype.initialize = function(pictureId) {
    Sprite_Clickable.prototype.initialize.call(this);
    this._pictureId = pictureId;
    this._pictureName = "";
    this.update();
};

Sprite_Picture.prototype.picture = function() {
    return $gameScreen.picture(this._pictureId);
};

Sprite_Picture.FAST_EMPTY_SKIP = true;
Sprite_Picture.prototype.update = function() {
    if (Sprite_Picture.FAST_EMPTY_SKIP && !this.visible && !this._pictureName && !this.picture() && this.children.length === 0) {
        return;
    }
    Sprite_Clickable.prototype.update.call(this);
    this.updateBitmap();
    if (this.visible) {
        this.updateOrigin();
        this.updatePosition();
        this.updateScale();
        this.updateTone();
        this.updateOther();
    }
};

Sprite_Picture.prototype.updateBitmap = function() {
    const picture = this.picture();
    if (picture) {
        const pictureName = picture.name();
        if (this._pictureName !== pictureName) {
            this._pictureName = pictureName;
            this.loadBitmap();
        }
        this.visible = true;
    } else {
        this._pictureName = "";
        this.bitmap = null;
        this.visible = false;
    }
};

Sprite_Picture.prototype.updateOrigin = function() {
    const picture = this.picture();
    if (picture.origin() === 0) {
        this.anchor.x = 0;
        this.anchor.y = 0;
    } else {
        this.anchor.x = 0.5;
        this.anchor.y = 0.5;
    }
};

Sprite_Picture.prototype.updatePosition = function() {
    const picture = this.picture();
    this.x = Math.round(picture.x());
    this.y = Math.round(picture.y());
};

Sprite_Picture.prototype.updateScale = function() {
    const picture = this.picture();
    this.scale.x = picture.scaleX() / 100;
    this.scale.y = picture.scaleY() / 100;
};

Sprite_Picture.prototype.updateTone = function() {
    const picture = this.picture();
    if (picture.tone()) {
        this.setColorTone(picture.tone());
    } else {
        this.setColorTone([0, 0, 0, 0]);
    }
};

Sprite_Picture.prototype.updateOther = function() {
    const picture = this.picture();
    this.opacity = picture.opacity();
    this.blendMode = picture.blendMode();
    this.rotation = (picture.angle() * Math.PI) / 180;
};

Sprite_Picture.prototype.loadBitmap = function() {
    this.bitmap = ImageManager.loadPicture(this._pictureName);
};

//-----------------------------------------------------------------------------
// Sprite_PictureSlot
//
// Stands in for a picture that has not been shown yet. It holds the picture's
// place in the picture container, and becomes a Sprite_Picture the first time
// the picture exists. A scene has a hundred slots or more and most are never
// used; what a plugin builds for every Sprite_Picture (VisuStella's Message
// Core gives each one a text window) is then built only for those that are.

function Sprite_PictureSlot() {
    this.initialize(...arguments);
}

Sprite_PictureSlot.prototype = Object.create(Sprite.prototype);
Sprite_PictureSlot.prototype.constructor = Sprite_PictureSlot;

Sprite_PictureSlot.prototype.initialize = function(pictureId, owner) {
    Sprite.prototype.initialize.call(this);
    this._pictureId = pictureId;
    this._pictureName = "";
    // What holds the container: a spriteset, or a scene that borrowed
    // createPictures. It may keep its own list of the picture sprites.
    this._rrOwner = owner || null;
    this.visible = false;
};

Sprite_PictureSlot.prototype.picture = function() {
    return $gameScreen.picture(this._pictureId);
};

// A plugin may place the sprite of any picture that exists (VisuStella's
// Movement Effects does, for pictures that follow the map).
Sprite_PictureSlot.prototype.updatePosition = function() {
    //
};

Sprite_PictureSlot.prototype.update = function() {
    if (this.picture()) {
        // The container has already passed this place: the new sprite would
        // otherwise wait for the next frame.
        const sprite = this.fill();
        if (sprite) sprite.update();
    } else if (this.children.length > 0) {
        Sprite.prototype.update.call(this);
    }
};

/**
 * Puts the real sprite in this slot's place and returns it. The sprite is
 * made while its picture is still empty, as every picture sprite was when a
 * scene made them all at its start, so a plugin's own set-up of the sprite
 * runs in the state it expects and the picture arrives with the next update.
 */
Sprite_PictureSlot.prototype.fill = function() {
    const container = this.parent;
    if (!container) return null;
    const pictures = $gameScreen._pictures;
    const realId = $gameScreen.realPictureId(this._pictureId);
    const picture = pictures[realId];
    let sprite;
    if (picture) pictures[realId] = null;
    try {
        sprite = new Sprite_Picture(this._pictureId);
    } finally {
        if (picture) pictures[realId] = picture;
    }
    container.addChildAt(sprite, container.children.indexOf(this));
    container.removeChild(this);
    while (this.children.length > 0) sprite.addChild(this.children[0]);
    const list = this._rrOwner && this._rrOwner._rrPictureSprites;
    const index = list ? list.indexOf(this) : -1;
    if (index >= 0) list[index] = sprite;
    this._rrOwner = null;
    this.destroy();
    return sprite;
};

/**
 * Called when a picture is shown, so that whatever looks its sprite up in the
 * same frame (a plugin command right after Show Picture) finds the real one.
 */
Sprite_PictureSlot.fillShown = function(pictureId) {
    const scene = typeof SceneManager !== "undefined" ? SceneManager._scene : null;
    if (!scene) return;
    for (const owner of [scene._spriteset, scene]) {
        const children = owner && owner._pictureContainer && owner._pictureContainer.children;
        if (!children) continue;
        for (let i = 0; i < children.length; i++) {
            const slot = children[i];
            if (slot instanceof Sprite_PictureSlot && slot._pictureId === pictureId) {
                if (slot.picture()) slot.fill();
                return;
            }
        }
    }
};

//-----------------------------------------------------------------------------
// Sprite_Timer
//
// The sprite for displaying the timer.

function Sprite_Timer() {
    this.initialize(...arguments);
}

Sprite_Timer.prototype = Object.create(Sprite.prototype);
Sprite_Timer.prototype.constructor = Sprite_Timer;

Sprite_Timer.prototype.initialize = function(timerId = 0) {
    Sprite.prototype.initialize.call(this);
    this._rrTimerId = timerId;
    this._seconds = 0;
    this.createBitmap();
    this.update();
};

Sprite_Timer.prototype.destroy = function(options) {
    this.bitmap.destroy();
    Sprite.prototype.destroy.call(this, options);
};

Sprite_Timer.prototype.createBitmap = function() {
    this.bitmap = new Bitmap(96, 48);
    this.bitmap.fontFace = this.fontFace();
    this.bitmap.fontSize = this.fontSize();
    this.bitmap.outlineColor = ColorManager.outlineColor();
};

Sprite_Timer.prototype.fontFace = function() {
    return $gameSystem.numberFontFace();
};

Sprite_Timer.prototype.fontSize = function() {
    return $gameSystem.mainFontSize() + 8;
};

Sprite_Timer.prototype.update = function() {
    Sprite.prototype.update.call(this);
    this.updateBitmap();
    this.updatePosition();
    this.updateVisibility();
};

Sprite_Timer.prototype.updateBitmap = function() {
    const timer = this._rrTimerId ? $gameTimer.rrTimer(this._rrTimerId) : $gameTimer;
    if (this._seconds !== timer.seconds()) {
        this._seconds = timer.seconds();
        this.redraw();
    }
};

Sprite_Timer.prototype.redraw = function() {
    const text = this.timerText();
    const width = this.bitmap.width;
    const height = this.bitmap.height;
    this.bitmap.clear();
    this.bitmap.drawText(text, 0, 0, width, height, "center");
};

Sprite_Timer.prototype.timerText = function() {
    const min = Math.floor(this._seconds / 60) % 60;
    const sec = this._seconds % 60;
    return min.padZero(2) + ":" + sec.padZero(2);
};

Sprite_Timer.prototype.updatePosition = function() {
    this.x = (Graphics.width - this.bitmap.width) / 2;
    this.y = this._rrTimerId && $gameTimer.isWorking() && $gameTimer._rrVisible !== false ? this.bitmap.height : 0;
};

Sprite_Timer.prototype.updateVisibility = function() {
    const timer = this._rrTimerId ? $gameTimer.rrTimer(this._rrTimerId) : $gameTimer;
    this.visible = timer.isWorking() && timer._rrVisible !== false;
    if (timer._rrLegacy && !timer._rrBattle && $gameParty.inBattle()) this.visible = false;
};

//-----------------------------------------------------------------------------
// Sprite_Destination
//
// The sprite for displaying the destination place of the touch input.

function Sprite_Destination() {
    this.initialize(...arguments);
}

Sprite_Destination.prototype = Object.create(Sprite.prototype);
Sprite_Destination.prototype.constructor = Sprite_Destination;

Sprite_Destination.prototype.initialize = function() {
    Sprite.prototype.initialize.call(this);
    this.createBitmap();
    this._frameCount = 0;
};

Sprite_Destination.prototype.destroy = function(options) {
    if (this.bitmap) {
        this.bitmap.destroy();
    }
    Sprite.prototype.destroy.call(this, options);
};

Sprite_Destination.prototype.update = function() {
    Sprite.prototype.update.call(this);
    const mapScene = SceneManager._scene;
    if (mapScene && mapScene._spriteset && mapScene._spriteset._reactor3d) {
        this.visible = false;
        this._frameCount = 0;
        return;
    }
    if ($gameTemp.isDestinationValid()) {
        this.updatePosition();
        this.updateAnimation();
        this.visible = true;
    } else {
        this._frameCount = 0;
        this.visible = false;
    }
};

Sprite_Destination.prototype.createBitmap = function() {
    const tileWidth = $gameMap.tileWidth();
    const tileHeight = $gameMap.tileHeight();
    this.bitmap = new Bitmap(tileWidth, tileHeight);
    this.bitmap.fillAll("white");
    this.anchor.x = 0.5;
    this.anchor.y = 0.5;
    this.blendMode = 1;
};

Sprite_Destination.prototype.updatePosition = function() {
    const tileWidth = $gameMap.tileWidth();
    const tileHeight = $gameMap.tileHeight();
    const x = $gameTemp.destinationX();
    const y = $gameTemp.destinationY();
    this.x = ($gameMap.adjustX(x) + 0.5) * tileWidth;
    this.y = ($gameMap.adjustY(y) + 0.5) * tileHeight;
};

Sprite_Destination.prototype.updateAnimation = function() {
    this._frameCount++;
    this._frameCount %= 20;
    this.opacity = (20 - this._frameCount) * 6;
    this.scale.x = 1 + this._frameCount / 20;
    this.scale.y = this.scale.x;
};

//-----------------------------------------------------------------------------
// Spriteset_Base
//
// The superclass of Spriteset_Map and Spriteset_Battle.

function Spriteset_Base() {
    this.initialize(...arguments);
}

Spriteset_Base.prototype = Object.create(Sprite.prototype);
Spriteset_Base.prototype.constructor = Spriteset_Base;

Spriteset_Base.prototype.initialize = function() {
    Sprite.prototype.initialize.call(this);
    this.setFrame(0, 0, Graphics.width, Graphics.height);
    this.loadSystemImages();
    this.createLowerLayer();
    this.createUpperLayer();
    this._animationSprites = [];
};

Spriteset_Base.prototype.destroy = function(options) {
    this.removeAllAnimations();
    Sprite.prototype.destroy.call(this, options);
};

Spriteset_Base.prototype.loadSystemImages = function() {
    //
};

Spriteset_Base.prototype.createLowerLayer = function() {
    this.createBaseSprite();
    this.createBaseFilters();
};

Spriteset_Base.prototype.createUpperLayer = function() {
    this.createPictures();
    this.createTimer();
    this.createOverallFilters();
};

Spriteset_Base.HIDE_EMPTY_PICTURES = true;
/**
 * A filter left in place between its effects redraws its picture for nothing:
 * VisuMZ_3_ActSeqImpact keeps a colour split, a motion blur and a zoom blur on
 * every map and battle, and a motion blur on every battler, all at zero. Such a
 * filter now answers that it is off while its values change nothing, so any way of
 * starting an effect works, and the engine's own idle tint passes can be skipped
 * too. What a plugin asks of `enabled` is kept, and still wins when it says off. Where
 * see-through things lie over each other a pixel can come out one step of 255
 * apart, because the picture is rounded once less. False runs them all the time.
 *
 * @type boolean
 */
Spriteset_Base.REST_IDLE_FILTERS = true;

/** For the pixi-filters that do nothing at zero: whether this one is there. */
Spriteset_Base.IDLE_FILTERS = {
    RGBSplitFilter: f => Spriteset_Base._isZeroPoint(f.red) && Spriteset_Base._isZeroPoint(f.green) && Spriteset_Base._isZeroPoint(f.blue),
    MotionBlurFilter: f => Spriteset_Base._isZeroPoint(f.velocity),
    ZoomBlurFilter: f => f.strength === 0
};

Spriteset_Base._isZeroPoint = function(value) {
    return !!value && (value[0] ?? value.x) === 0 && (value[1] ?? value.y) === 0;
};

/** Teaches the filters that `host` starts with to rest; see REST_IDLE_FILTERS. */
Spriteset_Base.restIdleFilters = function(host) {
    const known = typeof PIXI !== "undefined" && PIXI.TextureSource && PIXI.filters;
    if (!known || !host || !host.filters) return;
    for (const filter of host.filters) {
        const name = Object.keys(this.IDLE_FILTERS).find(key => known[key] && filter.constructor === known[key]);
        // One with drawing code of its own may do more than its values say.
        if (!name || Object.prototype.hasOwnProperty.call(filter, "apply") || filter._rrRestsIdle) continue;
        const isIdle = this.IDLE_FILTERS[name];
        let asked = filter.enabled;
        filter._rrRestsIdle = true;
        Object.defineProperty(filter, "enabled", {
            configurable: true,
            enumerable: true,
            get: () => asked && !(Spriteset_Base.REST_IDLE_FILTERS && isIdle(filter)),
            set: value => { asked = value; }
        });
    }
};

Spriteset_Base.prototype.update = function() {
    if (!this._rrIdleFiltersKnown) {
        this._rrIdleFiltersKnown = true;
        Spriteset_Base.restIdleFilters(this._baseSprite);
    }
    if (Spriteset_Base.HIDE_EMPTY_PICTURES && this._pictureContainer && typeof $gameScreen !== "undefined" && $gameScreen && $gameScreen._pictures) {
        const pics = $gameScreen._pictures;
        let any = false;
        for (let i = 1; i < pics.length; i++) if (pics[i]) { any = true; break; }
        if (any) {
            this._pictureContainer.visible = true;
            this._pictureContainer.renderable = true;
            this._pictureContainer.__rrUpdatesChildren = true;
            this._rrPicsIdle = 0;
        } else if (this._pictureContainer.visible) {
            if ((this._rrPicsIdle = (this._rrPicsIdle || 0) + 1) >= 2) {
                this._pictureContainer.visible = false;
                this._pictureContainer.renderable = false;
                this._pictureContainer.__rrUpdatesChildren = false;
            }
        } else {
            this._pictureContainer.__rrUpdatesChildren = false;
        }
    }
    Sprite.prototype.update.call(this);
    this.updateBaseFilters();
    this.updateOverallFilters();
    this.updatePosition();
    this.updateAnimations();
};

Spriteset_Base.prototype.createBaseSprite = function() {
    this._baseSprite = new PIXI.Container();
    this._baseSprite.__rrUpdatesChildren = true;
    this._blackScreen = new ScreenSprite();
    this._blackScreen.opacity = 255;
    this.addChild(this._baseSprite);
    this._baseSprite.addChild(this._blackScreen);
};

Spriteset_Base.prototype.createBaseFilters = function() {
    this._baseColorFilter = new ColorFilter();
    this._baseColorFilter.allowNeutralSceneSkip?.(this);
    // v8: assign the full array in one go (the setter stores a frozen copy
    // so .push on it afterwards fails).
    this._baseSprite.filters = [this._baseColorFilter];
};

// A picture's sprite is made when the picture is first shown, not for all of
// them as the scene starts. `false` makes every one at the start, as before.
Spriteset_Base.PICTURE_SLOTS = true;
Spriteset_Base.prototype.createPictures = function() {
    const rect = this.pictureContainerRect();
    this._pictureContainer = new PIXI.Container();
    this._pictureContainer.__rrUpdatesChildren = true;
    this._pictureContainer.setFrame(rect.x, rect.y, rect.width, rect.height);
    for (let i = 1; i <= $gameScreen.maxPictures(); i++) {
        const empty = Spriteset_Base.PICTURE_SLOTS && !$gameScreen.picture(i);
        this._pictureContainer.addChild(empty ? new Sprite_PictureSlot(i, this) : new Sprite_Picture(i));
    }
    this.addChild(this._pictureContainer);
};

Spriteset_Base.prototype.pictureContainerRect = function() {
    return new Rectangle(0, 0, Graphics.width, Graphics.height);
};

Spriteset_Base.prototype.createTimer = function() {
    this._timerSprite = new Sprite_Timer();
    this.addChild(this._timerSprite);
    if ($dataSystem.rrLegacyVariableLimit) {
        this._rrTimer2Sprite = new Sprite_Timer(1);
        this.addChild(this._rrTimer2Sprite);
    }
};

Spriteset_Base.prototype.createOverallFilters = function() {
    this._overallColorFilter = new ColorFilter();
    this._overallColorFilter.allowNeutralSceneSkip?.(this);
    // v8: assign the full array in one go (the setter stores a frozen copy
    // so .push on it afterwards fails).
    this.filters = [this._overallColorFilter];
};

Spriteset_Base.prototype.updateBaseFilters = function() {
    const filter = this._baseColorFilter;
    filter.setColorTone($gameScreen.tone());
};

Spriteset_Base.prototype.updateOverallFilters = function() {
    const filter = this._overallColorFilter;
    filter.setBlendColor($gameScreen.flashColor());
    filter.setBrightness($gameScreen.brightness());
};

Spriteset_Base.prototype.updatePosition = function() {
    const screen = $gameScreen;
    const scale = screen.zoomScale();
    this.scale.x = scale;
    this.scale.y = scale;
    this.x = Math.round(-screen.zoomX() * (scale - 1));
    this.y = Math.round(-screen.zoomY() * (scale - 1));
    this.x += Math.round(screen.shake());
};

Spriteset_Base.prototype.findTargetSprite = function(/*target*/) {
    return null;
};

Spriteset_Base.prototype.updateAnimations = function() {
    for (const sprite of this._animationSprites) {
        if (!sprite.isPlaying()) {
            // MV-format animations get one grace tick before removal. MV
            // removes finished animations on the tick AFTER their duration
            // hits zero (the owner sprite checks isPlaying at the start of
            // its next update), so a looping animation retriggered exactly
            // at its duration hands off seamlessly: the old sprite still
            // shows its last frame on the tick the fresh sprite hasn't
            // drawn yet. Removing eagerly leaves that tick blank — flags
            // animated via "show, wait duration-1, repeat" blink. The
            // grace is stamped with the frame count, not a boolean:
            // updateAnimations runs twice per tick on the map (once via
            // Spriteset_Base.update, once from Spriteset_Map.update, as in
            // stock MZ), and a boolean would be consumed within one tick.
            // The sprite stops running updatePosition once finished, so
            // keep it glued to its (possibly scrolling) target during the
            // grace tick to avoid a one-frame position jump.
            if (window.Sprite_AnimationMV &&
                sprite instanceof Sprite_AnimationMV &&
                sprite._rrEndGraceTick === undefined) {
                sprite._rrEndGraceTick = Graphics.frameCount;
                if (sprite.updatePosition) {
                    try { sprite.updatePosition(); } catch (e) { /* keep last position */ }
                }
            } else if (sprite._rrEndGraceTick === Graphics.frameCount) {
                // Same tick as the grace mark: keep for this render.
            } else {
                this.removeAnimation(sprite);
            }
        }
    }
    this.processAnimationRequests();
    // Re-sync playing MV animation positions AFTER the display-tree child cascade has
    // updated every target Sprite_Character: an animation sorted ahead of its target
    // (e.g. `<animation z: 4>` on an Above-Characters `z = 5` event) otherwise reads
    // last frame's target position and drifts in the player's walking direction.
    for (const sprite of this._animationSprites) {
        if (sprite && sprite.isPlaying() && typeof sprite.updatePosition === "function") {
            try { sprite.updatePosition(); } catch (e) { /* keep last position */ }
        }
    }
};

Spriteset_Base.prototype.processAnimationRequests = function() {
    for (;;) {
        const request = $gameTemp.retrieveAnimation();
        if (request) {
            this.createAnimation(request);
        } else {
            break;
        }
    }
};

Spriteset_Base.prototype.createAnimation = function(request) {
    const animation = $dataAnimations[request.animationId];
    const targets = request.targets;
    const mirror = request.mirror;
    let delay = this.animationBaseDelay();
    const nextDelay = this.animationNextDelay();
    const first = this._animationSprites.length;
    // The layer Show Animation chose, while this request's sprites are made.
    this._requestedAnimationZ = request.rrLayer;
    try {
        if (this.isAnimationForEach(animation)) {
            for (const target of targets) {
                this.createAnimationSprite([target], animation, mirror, delay);
                delay += nextDelay;
            }
        } else {
            this.createAnimationSprite(targets, animation, mirror, delay);
        }
    } finally {
        this._requestedAnimationZ = undefined;
    }
    // One nothing waits for (reactor_hit_animations.js): isAnimationPlaying leaves it out.
    if (request.rrNoWait) for (const sprite of this._animationSprites.slice(first)) sprite._rrNoWait = true;
};

// prettier-ignore
Spriteset_Base.prototype.createAnimationSprite = function(
    targets, animation, mirror, delay
) {
    const mv = this.isMVAnimation(animation);
    const sprite = new (mv ? Sprite_AnimationMV : Sprite_Animation)();
    const targetSprites = this.makeTargetSprites(targets);
    const baseDelay = this.animationBaseDelay();
    const previous = delay > baseDelay ? this.lastAnimationSprite() : null;
    if (this.animationShouldMirror(targets[0])) {
        mirror = !mirror;
    }
    sprite.targetObjects = targets;
    const authored = this.authoredAnimationZ(targets);
    // Below the characters of a 3D map: drawn on its ground, in the scene (Reactor3D.FloorEffects).
    const floor = typeof Reactor3D !== "undefined" && Reactor3D.FloorEffects
        && Reactor3D.FloorEffects.wanted(this, animation, authored, targetSprites);
    if (floor) Reactor3D.FloorEffects.setup(this, sprite, () => sprite.setup(targetSprites, animation, mirror, delay, previous));
    else sprite.setup(targetSprites, animation, mirror, delay, previous);
    this._effectsContainer.addChild(sprite);

    /*
     * An event may say for itself which layer its animations play on.
     *
     * Where an animation belongs is a question about the *scene*, not about
     * the engine: a spell cast over a character should be in front of the
     * furniture, and a glow on a console set into a table should be behind the
     * table's own top. One map will want both, so the answer cannot be a
     * setting — it is written on the event the animation is played on, which is
     * the only place that knows.
     *
     *   <animation z: 6>   put this event's animations on layer 6
     *   <animation over>   put them where RPG Maker puts them, above everything
     *
     * The layers are the tilemap's own: 0 the ground tiles, 3 the characters,
     * 4 the tiles drawn over characters — which in 3D is the star-flagged pass
     * — and 8 where an animation goes by default. A half above a layer sits
     * clear of everything on it.
     *
     * Between 0 and 3 is the floor: over the ground, under every character. In
     * 3D the characters that are models are drawn with the ground, so there an
     * Effekseer animation is drawn in the scene too, lying on the ground.
     *
     * Read in both views. 2D has the same question and no way to answer it,
     * since an animation there is always at 8 and so always over everything.
     */
    if (authored !== null) sprite.z = authored;

    /*
     * In 3D, an animation played *on* something belongs where that thing is.
     *
     * An animation carries no `z`, so the tilemap's sort leaves it wherever it
     * was added — which is last, and therefore in front of everything. In 2D
     * that is the convention and it is fine: the map is flat, and an effect
     * over the top of it reads as an effect.
     *
     * 3D draws the world in two passes, one below the characters and one above
     * them, and an animation floating over both is in front of the entire map
     * however far away the thing playing it is. A banner animating on a wall
     * at the back of a street drew over the sign standing in front of it.
     *
     * But only for animations that have somewhere to be. Head, centre and feet
     * are all positions on a target, so they take the target's own place in the
     * sort and are covered by whatever covers it. Screen animations are not on
     * the map at all — they are played over the whole view, and clipping one
     * behind a building would be a bug rather than a fix. The author has
     * already said which of the two this is.
     *
     * Only on a map with a 3D scene: `_reactor3d` is a Spriteset_Map field, so
     * battle animations keep the convention they have always had.
     */
    if (authored === null && this._reactor3d && !this.isScreenAnimation(animation)) {
        const host = targetSprites && targetSprites[0];
        const hostZ = host && typeof host.z === "number" ? host.z : null;
        // 3 is where an ordinary character sits, which is what an animation
        // with no host to ask should be treated as.
        //
        // A hair in front of its host, never level with it. The tilemap breaks
        // a tie in `z` on `y`, and an animation's `y` moves while a pass
        // sprite's is fixed at zero, so an animation given exactly its host's
        // z crosses that comparison mid-playback and flips from in front of
        // the thing it is playing on to behind it, frame by frame. The half
        // is invisible to every other `z` in the tilemap, which are whole
        // numbers a layer apart, and says the thing that is actually meant:
        // an animation played *on* something is in front of it.
        sprite.z = hostZ === null ? 3 : hostZ + 0.5;
    }
    /*
     * Sorted whichever way the `z` was decided, the default included.
     *
     * The holder sorts its children inside its own update, and MZ creates
     * animation sprites *after* the spriteset has updated its children — so a
     * sprite added this frame is still wherever `addChild` left it, which is
     * last, and last means in front of everything. It takes its proper place
     * on the frame after.
     *
     * One frame is enough to see. A looping animation restarts every few
     * frames, so three of them on a table flickered continuously between in
     * front of it and behind it, and no amount of getting the `z` right could
     * settle it: on the frame it appeared the sprite was not being sorted by
     * `z` at all.
     */
    const holder = this._effectsContainer;
    if (holder && typeof holder._sortChildren === "function") holder._sortChildren();
    this._animationSprites.push(sprite);
    if (mv && sprite._rrPrimeFirstFrame) {
        sprite._rrPrimeFirstFrame();
    }
};

/**
 * The layer an event asks its animations to play on, or null for the default.
 *
 *   <animation z: 6>   an exact layer
 *   <animation over>   where RPG Maker puts one, above everything
 *
 * Read off the *event*, because that is the thing the animation is played on
 * and the only thing that knows what it is. A map-wide setting cannot answer
 * it: one room will hold a console whose glow belongs under the table top it is
 * set into and a brazier whose flame belongs over everything, and both are
 * right.
 *
 * The first target that has asked wins. An animation played on several targets
 * at once is one sprite on one layer, so there is a single answer to give, and
 * taking the first stated one is at least predictable — where averaging or
 * refusing would be neither.
 *
 * `Game_Player`, followers and vehicles carry no note, so they never answer and
 * never need to: an animation on the player is on the thing the camera is
 * following, which is exactly the case the default already suits.
 */
Spriteset_Base.prototype.authoredAnimationZ = function(targets) {
    // A Show Animation command that names its layer has the last word.
    if (typeof this._requestedAnimationZ === "number") return this._requestedAnimationZ;
    if (!targets) return null;
    for (const target of targets) {
        // `event()` is the *data* record, which is where a note lives; the
        // Game_Event beside it is the running state and has none.
        const data = target && typeof target.event === "function" ? target.event() : null;
        const note = data && typeof data.note === "string" ? data.note : "";
        if (!note) continue;
        const stated = note.match(/<\s*anim(?:ation)?\s+z\s*:\s*(-?\d+(?:\.\d+)?)\s*>/i);
        if (stated) {
            const z = Number(stated[1]);
            if (Number.isFinite(z)) return z;
        }
        // The shorthand for the one layer that has a name worth using.
        if (/<\s*anim(?:ation)?\s+over\s*>/i.test(note)) return Spriteset_Base.ANIMATION_Z;
    }
    return null;
};

/** Where RPG Maker puts an animation: above the tiles drawn over characters. */
Spriteset_Base.ANIMATION_Z = 8;

Spriteset_Base.prototype.isMVAnimation = function(animation) {
    return !!animation.frames;
};

Spriteset_Base.prototype.makeTargetSprites = function(targets) {
    const targetSprites = [];
    for (const target of targets) {
        const targetSprite = this.findTargetSprite(target);
        if (targetSprite) {
            targetSprites.push(targetSprite);
        }
    }
    return targetSprites;
};

Spriteset_Base.prototype.lastAnimationSprite = function() {
    return this._animationSprites[this._animationSprites.length - 1];
};

/**
 * Whether an animation is played across the screen rather than on a target.
 *
 * The author already said which. MZ's `displayType` is 2 for screen — 0 is
 * each target, 1 the centre of them all — and MV says the same thing with
 * `position` 3. Nothing here is inferred.
 */
Spriteset_Base.prototype.isScreenAnimation = function(animation) {
    if (!animation) return false;
    return this.isMVAnimation(animation)
        ? animation.position === 3
        : animation.displayType === 2;
};

Spriteset_Base.prototype.isAnimationForEach = function(animation) {
    const mv = this.isMVAnimation(animation);
    return mv ? animation.position !== 3 : animation.displayType === 0;
};

Spriteset_Base.prototype.animationBaseDelay = function() {
    return 8;
};

Spriteset_Base.prototype.animationNextDelay = function() {
    return 12;
};

Spriteset_Base.prototype.animationShouldMirror = function(target) {
    return target && target.isActor && target.isActor();
};

Spriteset_Base.prototype.removeAnimation = function(sprite) {
    this._animationSprites.remove(sprite);
    this._effectsContainer.removeChild(sprite);
    for (const target of sprite.targetObjects) {
        if (target.endAnimation) {
            target.endAnimation();
        }
    }
    sprite.destroy();
};

Spriteset_Base.prototype.removeAllAnimations = function() {
    for (const sprite of this._animationSprites.clone()) {
        this.removeAnimation(sprite);
    }
};

Spriteset_Base.prototype.isAnimationPlaying = function() {
    return this._animationSprites.some(sprite => !sprite._rrNoWait);
};

//-----------------------------------------------------------------------------
// Spriteset_Map
//
// The set of sprites on the map screen.

function Spriteset_Map() {
    this.initialize(...arguments);
}

Spriteset_Map.prototype = Object.create(Spriteset_Base.prototype);
Spriteset_Map.prototype.constructor = Spriteset_Map;

Spriteset_Map.prototype.initialize = function() {
    Spriteset_Base.prototype.initialize.call(this);
    this._balloonSprites = [];
};

// (Spriteset_Map.prototype.destroy is defined once below — it folds the
// culled sprites back in AND removes balloons before the destroy cascade.)

Spriteset_Map.prototype.loadSystemImages = function() {
    Spriteset_Base.prototype.loadSystemImages.call(this);
    ImageManager.loadSystem("Balloon");
    ImageManager.loadSystem("Shadow1");
};

Spriteset_Map.prototype.createLowerLayer = function() {
    Spriteset_Base.prototype.createLowerLayer.call(this);
    this.createParallax();
    this.createTilemap();
    this.createCharacters();
    this.createShadow();
    this.createDestination();
    this.createWeather();
};

/**
 * Keep the sprites that carry an animation or a balloon in place on a 3D map.
 *
 * A character whose own sprite is never shown (an event without a graphic, or one drawn by its model) has it updated
 * only every few updates (`Sprite_Character.throttleModelSprites`). An animation or balloon playing on it is shown,
 * and takes its place from that sprite: while the map scrolled it stood still for three frames and jumped on the
 * fourth. Only those sprites are placed here, with the camera just aimed and before the effects read them, so a map
 * full of such events still costs nothing. A shown sprite is placed by its own update.
 */
Spriteset_Map.prototype.updateReactor3DEffectTargets = function() {
    const place = sprite => {
        if (sprite && sprite._character && !sprite.visible && sprite.updatePosition) sprite.updatePosition();
    };
    for (const animation of this._animationSprites || []) {
        for (const target of animation._targets || []) place(target);
    }
    for (const balloon of this._balloonSprites || []) place(balloon._target);
};

Spriteset_Map.prototype.update = function() {
    this.updateReactor2DCamera();
    // Aim the camera before anything projects through it.
    //
    // Character sprites place themselves during the child update below, and
    // the 3D world is rendered from the camera in `updateReactor3D` after it.
    // Aiming in between meant the sprites used last frame's camera and the
    // world used this frame's — a frame apart. Standing still the two agree,
    // which is why this looked fine until something moved; walking, everything
    // drawn away from the focus slid by a frame of camera motion, and the
    // further up the screen it was the more it slid, because perspective
    // moves a distant point further per unit of camera travel than a near one.
    // A sign over a shopfront drifted against its own building.
    if (this._reactor3d) this.updateReactor3DCamera();
    if (this._reactor3d) this.updateReactor3DEffectTargets();
    // Tilemap.update() drives its PIXI 8 transform and mesh synchronization.
    // Give it this frame's camera before the child cascade; assigning the
    // origin afterwards made the update path process the previous frame and
    // left correctness to a render callback that culling can detach.
    this.updateTilemap();
    Spriteset_Base.prototype.update.call(this);
    this.updateReactor3D();
    this.updateReactorLighting2D();
    this.updateTileset();
    if (!this._reactor3d || this._reactor3d.arrival || (this._parallax && this._parallax.visible)) this.updateParallax();
    if (!this._reactor3d || this._reactor3d.arrival || (this._shadowSprite && this._shadowSprite.visible)) this.updateShadow();
    this.updateWeather();
    this.updateAnimations();
    this.updateBalloons();
    // Runs AFTER child updates: plugin windows (event mini labels) force
    // visible=true inside their own update, so hiding must win afterwards
    // — the render pass is what the hide targets. Character-sprite flags
    // are consumed on the NEXT frame's update; the margin absorbs the lag.
    // Which sprites are parked off screen is a picture's question too: asked in the frame's last update (it places
    // every character on screen to answer). `Spriteset_Map.CULL_ONCE_A_FRAME = false` asks in every update.
    if (!Spriteset_Map.CULL_ONCE_A_FRAME || !this._reactor3d || typeof SceneManager === "undefined" || SceneManager._finalUpdateOfFrame !== false) this.updateOffscreenCulling();
    else this.updateParkedWindows();
};

/**
 * In an update that leaves the culling pass to the frame's last: windows parked off the display list still take their
 * update, as those on it just did, so a plugin label's fade or timer runs at the game's pace whether parked or not.
 */
Spriteset_Map.prototype.updateParkedWindows = function() {
    const holder = this._rrCullHolder;
    if (!holder || !holder.children.length) return;
    for (let i = holder.children.length - 1; i >= 0; i--) {
        const child = holder.children[i];
        if (!(child instanceof Window_Base) || !child.update) continue;
        child._rrCulled = false;
        child.update();
        child._rrCulled = true;
    }
};

// Scale only the map, its weather and native world lighting. Pictures,
// timers and scene UI retain their normal coordinates. The map's display
// origin already accounts for the focus offset, including edge clamping.
Spriteset_Map.prototype.updateReactor2DCamera = function() {
    const zoom = $gameMap.reactorCameraZoom();
    const x = $gameMap.reactorCameraOffset("x");
    const y = $gameMap.reactorCameraOffset("y");
    const previous = $gameMap._reactorCamera2DState;
    if (!previous || previous.zoom !== zoom || previous.x !== x || previous.y !== y) {
        // Preserve ordinary saved/scripted scroll positions until framing
        // actually changes. Store on the map so reopening a menu does not
        // recenter it, and loading a save retains the same framing state.
        if (previous || zoom !== 1 || x !== 0 || y !== 0) {
            $gamePlayer.center($gamePlayer._realX, $gamePlayer._realY);
        }
        $gameMap._reactorCamera2DState = { zoom, x, y };
    }
    if (zoom !== 1 || (this._reactorCameraAppliedZoom !== undefined && this._reactorCameraAppliedZoom !== 1)) {
        this._baseSprite.scale.set(zoom, zoom);
        if (this._weather) this._weather.scale.set(zoom, zoom);
        this._reactorCameraAppliedZoom = zoom;
    }
};

// Viewport culling. Big maps can carry hundreds of events, each with a
// character sprite and often a plugin overlay window (event mini labels),
// yielding 10k+ display objects of which only a small fraction is on
// screen. PIXI v8 spends real time on every object IN THE TREE each frame
// — measured ~1.3µs/object even when invisible (visibility only gates
// drawing, not tree processing) — so culled objects must be DETACHED from
// the stage, not just hidden. Detached objects are parked in an off-stage
// holder; culled windows keep their update() running (called manually) so
// their own show/fade logic can bring them back, and character sprites
// re-enter exactly where their game object says. The margin keeps
// oversized sprites and fast scrolls safe. Set
// `window.$reactorDisableCulling` to true to turn this off for debugging.
Spriteset_Map.CULL_ONCE_A_FRAME = true;
Spriteset_Map.CULL_STILL_STRIDE = 15;
/** On a 3D map, the 384 px (8-tile) culling margin safely allows running offscreen culling every N frames while walking (1: every frame). */
Spriteset_Map.CULL_WALK_STRIDE = 4;
Spriteset_Map.prototype.updateOffscreenCulling = function() {
    const disabled = typeof window !== "undefined" && window.$reactorDisableCulling;
    if (!disabled && this._reactor3d && this._rrCullHolder && this._characterSprites) {
        const cam = this._reactor3d.viewport && this._reactor3d.viewport.camera ? this._reactor3d.viewport.camera() : null;
        if (cam && typeof $gamePlayer !== "undefined" && $gamePlayer) {
            const p = cam.position, q = cam.quaternion, pl = $gamePlayer;
            const st = this._rrCullStill || (this._rrCullStill = { x: NaN, y: NaN, z: NaN, qx: 0, qy: 0, qz: 0, qw: 1, px: NaN, py: NaN, n: -1, left: 0, walkLeft: 0 });
            if (Spriteset_Map.CULL_STILL_STRIDE > 1 && st.left > 0 && st.n === this._characterSprites.length
                && Math.abs(p.x - st.x) < 0.04 && Math.abs(p.y - st.y) < 0.04 && Math.abs(p.z - st.z) < 0.04
                && Math.abs(q.x * st.qx + q.y * st.qy + q.z * st.qz + q.w * st.qw) > 0.9999
                && st.px === pl._realX && st.py === pl._realY) {
                st.left--;
                this.updateParkedWindows();
                return;
            }
            if (Spriteset_Map.CULL_WALK_STRIDE > 1 && st.walkLeft > 0 && st.n === this._characterSprites.length
                && Math.abs(p.x - st.x) < 1.5 && Math.abs(p.y - st.y) < 1.5 && Math.abs(p.z - st.z) < 1.5
                && Math.abs(q.x * st.qx + q.y * st.qy + q.z * st.qz + q.w * st.qw) > 0.995) {
                st.walkLeft--;
                this.updateParkedWindows();
                return;
            }
            st.x = p.x; st.y = p.y; st.z = p.z; st.qx = q.x; st.qy = q.y; st.qz = q.z; st.qw = q.w;
            st.px = pl._realX; st.py = pl._realY; st.n = this._characterSprites.length;
            st.left = Spriteset_Map.CULL_STILL_STRIDE - 1;
            st.walkLeft = Spriteset_Map.CULL_WALK_STRIDE - 1;
        }
    }
    if (!this._rrCullHolder) {
        // Deliberately NOT part of the display tree (that is the point).
        // destroy() below folds it back in so teardown cascades normally.
        this._rrCullHolder = new PIXI.Container();
        this._rrCullHolder.__rrUpdatesChildren = true;
    }
    const margin = 384;
    const minX = -margin;
    const cameraZoom = $gameMap.reactorCameraZoom?.() || 1;
    const maxX = Graphics.width / cameraZoom + margin;
    const minY = -margin;
    const maxY = Graphics.height / cameraZoom + margin;
    let reattachedToTilemap = false;
    // Counted in passes of this function, not updates: on a 3D map it runs once a frame, and a frame of two or four
    // updates would land the update count on the same beat every time, so half or more of the sprites were never asked.
    const tick = (this._rrCullPass = ((this._rrCullPass || 0) + 1) & 0xffff);
    for (const sprite of this._characterSprites) {
        sprite._rrCullPassSeen = tick;
        const character = sprite._character;
        // A sprite its model draws is never shown either way: whether it is parked is asked every fourth update, not
        // every one (each asks where the character stands on screen, a 3D projection: 0.5 ms an update for the
        // Reactor Room's 30 on the laptop while walking, 2026-11-08). One not yet updated is asked as before.
        if (!disabled && sprite._rrDrawnByModel && sprite.z !== undefined && ((tick + (sprite._rrCullSeed || (sprite._rrCullSeed = 1 + (this._rrCullSeeds = (this._rrCullSeeds || 0) + 1)))) & 3) !== 0) continue;
        let culled = false;
        if (!disabled && character && character !== $gamePlayer) {
            if (this._reactor3d && sprite._rrDrawnByModel && !sprite.visible
                && !(sprite.children && sprite.children.length)
                && !(sprite._animationSprites && sprite._animationSprites.length)) {
                // Invisible 3D-rendered character sprites contribute zero 2D pixels; detach them from PIXI's
                // live display tree so PIXI v8 composite does not walk them every refresh.
                culled = true;
            } else {
                const sx = character.screenX();
                const sy = character.screenY();
                // Cull on the drawn extent, not the anchor point: large event
                // graphics (parallax-mapping roof pieces spanning many tiles)
                // stay visible long after their anchor (bottom-center) leaves
                // the margin. Width/height are 0 until the bitmap loads, which
                // degrades to the old point test.
                const halfW = (sprite.width || 0) / 2;
                const spriteH = sprite.height || 0;
                culled =
                    sx + halfW < minX || sx - halfW > maxX ||
                    sy < minY || sy - spriteH > maxY;
                if (sprite._reactorMapModel) {
                    const y = sy - Reactor3D.flatModelLift(character) * $gameMap.tileHeight();
                    const anchor = sprite.anchor ? sprite.anchor.y : 0.5;
                    culled = sx + halfW < minX || sx - halfW > maxX
                        || y + spriteH * (1 - anchor) < minY || y - spriteH * anchor > maxY;
                }
            }
        }
        // Never park a sprite that hasn't completed a first update: its z
        // is still undefined, and one undefined z NaN-poisons the tilemap's
        // sort comparator — JavaScript sorts with inconsistent comparators
        // produce ARBITRARY order (characters over roofs, layer flips).
        // Let it update once; it can cull next frame.
        if (culled && sprite.z === undefined) {
            culled = false;
        }
        if (culled && !sprite._rrCulled) {
            sprite._rrCullParent = sprite.parent;
            this._rrCullHolder.addChild(sprite);
        } else if (!culled && sprite._rrCulled) {
            const parent = sprite._rrCullParent || this._tilemap;
            parent.addChild(sprite);
            if (parent === this._tilemap) reattachedToTilemap = true;
            sprite._rrCullParent = null;
        }
        sprite._rrCulled = culled;
    }
    // A culled sprite is off the display list, so the scene's update cascade
    // no longer reaches it. It still updates: plugins hang their own sprites
    // (lights, shadows, labels) elsewhere in the tree and steer them from
    // Sprite_Character.update, and those would otherwise freeze at the last
    // on-screen position. Only the drawing is saved, which is the expensive part.
    // A sprite a plugin took out of the map while it was parked is let go: the plugin removed it from the tilemap
    // and from _characterSprites, as it would on RPG Maker, but it was here and not on the tilemap, so it stayed and
    // went on being updated, often with its character cleared (Hendrix Action Engine removing a defeated event:
    // "Cannot read properties of null (reading 'screenX')" every frame from then on).
    const parked = this._rrCullHolder.children;
    for (let i = parked.length - 1; i >= 0; i--) {
        const sprite = parked[i];
        if (sprite instanceof Sprite_Character && (sprite._rrCullPassSeen !== tick || !sprite._character)) {
            this._rrCullHolder.removeChild(sprite);
            sprite._rrCulled = false;
            sprite._rrCullParent = null;
        }
    }
    for (const sprite of parked) {
        if (typeof sprite.update === "function") sprite.update();
    }
    // Reattachment appends at the end of the tilemap's children — AFTER
    // this frame's z-sort already ran. Without an immediate re-sort the
    // render draws the appended sprites above the upper tile layer for a
    // frame (and continuously while walking keeps sprites crossing the
    // margin), which reads as characters standing on top of roofs.
    if (reattachedToTilemap && this._tilemap && this._tilemap._sortChildren) {
        this._tilemap._sortChildren();
    }
    // Plugin overlays attached directly to the spriteset (YEP event mini
    // labels and the like). Only windows are considered — core containers
    // (tilemap, parallax, weather, ...) are never touched. A window is
    // parked when it contributes no pixels: hidden, positioned far
    // offscreen, or fully transparent (opacity AND contentsOpacity 0 with
    // no pause sign showing — e.g. hundreds of dormant textless mini
    // labels). The pause sign is judged by the window's `pause` flag, not
    // its sprite's `visible` (the sprite stays visible with alpha 0 on
    // every open window).
    for (let i = this.children.length - 1; i >= 0; i--) {
        const child = this.children[i];
        if (!(child instanceof Window_Base)) continue;
        if (disabled) continue;
        if (this._rrWindowDormant(child, minX, Graphics.width + margin, minY, Graphics.height + margin)) {
            // Parked this tick. The display-tree cascade in Spriteset_Base
            // .update already ran its update() a moment ago, so the catch-up
            // loop below must skip it or it steps twice on the transition
            // frame — a doubled openness/animation step, and a repeat of any
            // side effect a plugin's update() performs.
            child._rrCulled = true;
            child._rrParkedThisTick = true;
            this._rrCullHolder.addChild(child);
        }
    }
    // Parked windows: keep their logic alive and bring them back the frame
    // they have something to show.
    for (let i = this._rrCullHolder.children.length - 1; i >= 0; i--) {
        const child = this._rrCullHolder.children[i];
        if (!(child instanceof Window_Base)) continue;
        if (child._rrParkedThisTick) {
            child._rrParkedThisTick = false;
            continue;
        }
        child._rrCulled = false;   // let update() run normally
        if (child.update) child.update();
        if (disabled || !this._rrWindowDormant(child, minX, Graphics.width + margin, minY, Graphics.height + margin)) {
            this.addChild(child);
        } else {
            child._rrCulled = true;
        }
    }
};

Spriteset_Map.prototype._rrWindowDormant = function(child, minX, maxX, minY, maxY) {
    if (!child.visible) return true;
    // Cull on the drawn extent, not the anchor point — the same correction the
    // character-sprite branch above already carries. Window.move assigns x/y as
    // the TOP-LEFT corner with width/height extending right and down, so a
    // window wider than the margin can still overlap the viewport while its
    // corner sits outside it. Culled objects are detached from the display
    // tree, so getting this wrong makes them disappear rather than flicker.
    const width = child.width || 0;
    const height = child.height || 0;
    if (child.x + width < minX || child.x > maxX ||
        child.y + height < minY || child.y > maxY) {
        return true;
    }
    // A transparent frame and transparent contents do not mean the window
    // draws nothing: _contentsBackSprite and anything added through
    // addInnerChild (Sprite_Gauge, Sprite_Name, Sprite_StateIcon) are siblings
    // in the client area with their own alpha, which contentsOpacity never
    // touches. Only park on opacity when there is nothing else drawing.
    if (child.opacity !== 0 || child.contentsOpacity !== 0 || child.pause) return false;
    // (Every window's client area also holds its clip mask and its cursor sprite. Counted as something drawing,
    // they kept every transparent window on the stage: Star Shift Rebellion's Moletown drew 134 textless event
    // labels, each a colour filter's pass for its window tone, and ran at 100 to 200 frames a second where it runs
    // at over 700 without them, 2026-11-17. The cursor counts only while it shows a rectangle.)
    const area = child._clientArea;
    if (!area) return true;
    for (let i = 0; i < area.children.length; i++) {
        const inner = area.children[i];
        if (inner === child._contentsSprite || inner === child._contentsBackSprite || inner === child._clipMask) continue;
        if (inner === child._cursorSprite) {
            const rect = child._cursorRect;
            if (inner.visible && rect && rect.width > 0 && rect.height > 0) return false;
            continue;
        }
        return false;
    }
    return true;
};

// Culled objects live outside the display tree; fold them back in before
// teardown so the normal destroy cascade reaches them (no leaked textures
// on map transfer). Balloons must end here too: a balloon-wait interpreter
// polls the character's _balloonPlaying flag, and only removeAllBalloons
// clears it — skipping it soft-locks the event after a mid-balloon scene
// change.
Spriteset_Map.prototype.destroy = function(options) {
    this.removeAllBalloons();
    this.releaseReactor3D(true);
    this.destroyReactorLighting2D();
    if (this._rrCullHolder) {
        for (const child of this._rrCullHolder.children.slice()) {
            this.addChild(child);
        }
        this._rrCullHolder.destroy();
        this._rrCullHolder = null;
    }
    Spriteset_Base.prototype.destroy.call(this, options);
};

/**
 * Give back the map's 3D world. With the spriteset, and earlier when another
 * map is loading: the scene left behind is not drawn again, and holding its
 * world through the next map's load put two maps in memory at once.
 */
Spriteset_Map.prototype.releaseReactor3D = function(now) {
    // Geometry, materials and textures are GPU allocations the collector cannot
    // reclaim; leaving them behind leaks a whole map's worth per transfer. The
    // viewport itself outlives the map and is only hidden.
    // Asked early while a border is being crossed: the world past the border is in this scene still, and
    // the map entered takes it (and this one) as its spriteset is made. Let go with the spriteset instead.
    if (!now && this._reactor3d && Reactor3D.Neighbors && Reactor3D.Neighbors.crossing) return;
    if (this._reactor3d) {
        // A world left over a border stands on past it in the map entered (Reactor3D.Neighbors): it is that map's to let go.
        // So does one a battle is fought in (Reactor3D.StandingMap): it waits for this map to come back.
        const standing = !!this._reactor3d.scene._rrStanding, kept = standing || !!this._reactor3d.scene._neighborKept;
        if (!kept) {
            const bodies = this._reactor3d.scene._neighborBodies;
            if (bodies && Reactor3D.Neighbors) for (const side of Object.keys(bodies)) Reactor3D.Neighbors.removeBody(this._reactor3d.scene, side);
            this._reactor3d.scene.destroy();
        }
        if (Reactor3D.Neighbors && Reactor3D.Neighbors.live === this._reactor3d && !standing) Reactor3D.Neighbors.live = null;
        if (!(kept && Reactor3D.Neighbors && Reactor3D.Neighbors.crossing)) this._reactor3d.viewport.setVisible(false);
        this._reactor3d = null;
        this.destroyReactor3DSprite();
        // Whatever this map borrowed from the lighting plugin is given back, unless the next map's
        // spriteset has lit its own already (it updates while its map loads, before this one is let go).
        if (this._reactor3dLit) {
            if (!Reactor3D._lightingOwner || Reactor3D._lightingOwner === this) {
                Reactor3D.suppressFlatLighting(false);
                Reactor3D.setLights([]);
                Reactor3D.setAmbient(null);
                Reactor3D._seamLight = null;
                Reactor3D._lightingOwner = null;
            }
            this._reactor3dLit = false;
        }
    }
};

Spriteset_Map.prototype.hideCharacters = function() {
    for (const sprite of this._characterSprites) {
        if (!sprite.isTile() && !sprite.isObjectCharacter()) {
            sprite.hide();
        }
    }
};

Spriteset_Map.prototype.createParallax = function() {
    this._parallax = new TilingSprite();
    this._parallax.move(0, 0, Graphics.width, Graphics.height);
    this._baseSprite.addChild(this._parallax);
};

Spriteset_Map.prototype.createTilemap = function() {
    const tilemap = new Tilemap();
    tilemap.tileWidth = $gameMap.tileWidth();
    tilemap.tileHeight = $gameMap.tileHeight();
    tilemap.setData($gameMap.width(), $gameMap.height(), $gameMap.data());
    tilemap.setTileFlips($dataMap && $dataMap.rrTileFlips);
    tilemap.setTileDecals($dataMap && $dataMap.rrTileDecals);
    tilemap.horizontalWrap = $gameMap.isLoopHorizontal();
    tilemap.verticalWrap = $gameMap.isLoopVertical();
    this._baseSprite.addChild(tilemap);
    this._effectsContainer = tilemap;
    this._tilemap = tilemap;
    this.loadTileset();
    this.createReactor3D();
};

/**
 * Swap the ground for a 3D scene, keeping everything else as it is.
 *
 * The Tilemap object stays: characters, the shadow sprite, the destination
 * marker and every plugin-authored sprite parent to it, and the effects
 * container is it. Only its two ground layers are hidden, so what disappears is
 * the drawn tiles rather than the machinery around them. The 3D ground renders
 * on its own canvas underneath, which is what leaves character sprites as
 * ordinary PIXI sprites drawn over it — the HD-2D arrangement, and the reason
 * plugins that touch Sprite_Character keep working.
 */
/**
 * Whether every tileset sheet this map draws from has finished loading.
 *
 * `createTilemap` starts the sheet loads and builds the 3D scene in the same
 * breath, but the textures come from those bitmaps — so building immediately
 * reads them empty and the map comes up blank. The 2D tilemap has no such
 * problem: it redraws itself as each sheet arrives.
 */
Spriteset_Map.prototype.isReactor3DTilesetReady = function() {
    const bitmaps = this._tilemap && this._tilemap.bitmaps;
    if (!bitmaps || !bitmaps.length) return false;
    return bitmaps.every(bitmap => !bitmap || !bitmap.isReady || bitmap.isReady());
};

Spriteset_Map.prototype.createReactor3D = function() {
    this._reactor3d = null;
    if (typeof Reactor3D === "undefined") return;
    // Every map starts by covering the 3D canvas again. A 2D map must draw on
    // an opaque canvas as it always has, and leaving the previous map's
    // transparency behind would show the page through it.
    Reactor3D.setGameCanvasTransparent(false);
    if (!Reactor3D.shouldRender3D($dataMap)) {
        // A map that asked for 3D and did not get it looks exactly like a map
        // that never asked, so the reason is said out loud rather than left to
        // be guessed at. Only for maps that asked: an ordinary 2D map is not a
        // problem and must not print anything.
        const blocker = Reactor3D.renderBlocker($dataMap);
        if (blocker && Reactor3D.isMap3D($dataMap)) {
            console.warn(`Reactor3D: this map is not being drawn in 3D — ${blocker}.`);
        }
        return;
    }

    // Wait for the sheets. `update` tries again each frame until they land,
    // which costs nothing and is how the 2D tilemap already behaves.
    if (!this.isReactor3DTilesetReady()) {
        this._reactor3dPending = true;
        return;
    }
    this._reactor3dPending = false;

    const viewport = Reactor3D.acquireViewport();
    if (!viewport) return;   // acquireViewport has already said why
    // Shadows on before the map's first lit program is built, where the map wants them (Reactor3D.Shadows.prime):
    // switched on at the first frame, every program built until then was built again with them.
    try { if (Reactor3D.Shadows && Reactor3D.Shadows.prime) Reactor3D.Shadows.prime(viewport._renderer, null, $dataMap); }
    catch (error) { console.warn("Reactor3D: shadows could not be readied ahead of the map.", error); }

    // Building the scene must not be able to take the map down with it.
    //
    // This runs inside `createTilemap`, which runs inside `onMapLoaded`, which
    // the scene calls from `isReady` — and `isReady` only marks the map loaded
    // *after* it returns. So a throw in here left the scene retrying the whole
    // map load every frame forever: a white screen, and a fresh WebGL context
    // each time until the browser began evicting live ones. 3D is a view of the
    // map; it can fail, and the map still has to draw.
    try {
        // Crossed into over a border: the world that stood past it is this map's, as it stands.
        const crossed = Reactor3D.Neighbors && Reactor3D.Neighbors.adopt($gameMap.mapId());
        if (crossed) this._reactor3dAdoptedAt = Graphics.frameCount;
        // Back from a battle fought on this map: the world it was fought in.
        const adopted = crossed || (Reactor3D.StandingMap && Reactor3D.StandingMap.adopt($gameMap.mapId()));
        // Opened while the map is still loading: its pieces and water are laid over the frames of that wait
        // (Reactor3D.Arrival, updateReactor3DArrival).
        const arrival = !adopted && this.isReactor3DArrivalTime() ? this.reactor3DArrivalJob() : null;
        const scene = adopted || new Reactor3D.MapScene($dataMap, this._tilemap.bitmaps, arrival ? Reactor3D.Arrival.options($dataMap) : undefined);
        const settings = ($dataMap.reactor3d && $dataMap.reactor3d.camera) || {};
        const camera = Reactor3D.createCamera(settings);
        viewport.setScene(scene.scene(), camera);
        viewport.setVisible(true);

        this._reactor3d = { viewport, scene, camera, settings, arrival };
        // Entered over a border: the view goes on turning from where it was, in this map's own tiles.
        const neighbors = Reactor3D.Neighbors, cross = neighbors && neighbors.crossing;
        const view = cross && (scene._neighborBodies || cross.level) && neighbors.live ? neighbors.live.cameraCurrent : null;
        if (view) {
            this._reactor3d.cameraCurrent = Object.assign({}, view, { x: view.x - cross.offset.x, z: view.z - cross.offset.z });
            // Through an opening: the same height, in this map's own measure.
            if (cross.level && Number.isFinite(view.y)) this._reactor3d.cameraCurrent.y = view.y - cross.offset.y;
        }
        this._tilemap.lowerLayerVisible = false;
        if (this._tilemap._lowerLayer) this._tilemap._lowerLayer.visible = false;
        if (this._tilemap._upperLayer) this._tilemap._upperLayer.visible = false;
        // Aim it before anything is drawn. `createCamera` leaves the camera at
        // the origin and only the frame update moves it, so the first frame
        // was rendered from the map's corner looking off the edge.
        this.updateReactor3DCamera();

        // One line per map on the debug (Verbose) channel, because an empty
        // 3D view has several causes that look identical on screen and none
        // of them throw. `bounds` against `camera` is what tells "nothing was
        // built" from "nothing is in view".
        if (!scene._neighborBodies) console.debug("Reactor3D: 3D scene built.", Object.assign(scene.report(), {
            bounds: scene.extent ? scene.extent() : "n/a",
            camera: [camera.position.x, camera.position.y, camera.position.z]
                .map(n => Math.round(n * 10) / 10).join(", ")
        }));
        // A parallax would sit over the 3D ground and hide it. 3D maps do not
        // draw one yet; this is why, rather than an oversight.
        if (this._parallax) this._parallax.visible = false;
        // The 3D ground is drawn *into* the PIXI scene rather than onto a
        // canvas behind it, so everything that composites against the map —
        // the screen tone, fog, lighting overlays, blend modes — reaches it
        // the way it reaches the 2D tilemap. Stacked canvases put it out of
        // their reach: a MULTIPLY fog had nothing to multiply against and
        // composited as a flat wash, which is why fog read heavier in 3D.
        this.createReactor3DSprite(viewport, scene);
    } catch (error) {
        console.error("Reactor3D: building the 3D scene failed; "
            + "the map is being drawn in 2D instead.", error);
        this._reactor3d = null;
        // Failed for a reason that will not change by trying again next frame.
        this._reactor3dPending = false;
        this._reactor3dFailed = true;
        // The ground layers were never hidden if we threw before that, but say
        // so plainly rather than relying on where the throw landed.
        this._tilemap.lowerLayerVisible = true;
        if (this._tilemap._lowerLayer) this._tilemap._lowerLayer.visible = true;
        if (this._tilemap._upperLayer) this._tilemap._upperLayer.visible = true;
        if (this._parallax) this._parallax.visible = true;
        this.suppressReactor3DGroundParallaxes(false);
        this.destroyReactor3DSprite();
        Reactor3D.viewport()?.setVisible(false);
    }
};

/**
 * Put the 3D render into the PIXI scene, underneath everything else.
 *
 * The three.js canvas becomes a texture on a full-screen sprite sitting where
 * the tilemap's ground used to be. It costs one full-canvas texture upload per
 * frame — what a video sprite costs — and it buys back every effect that
 * assumed the map was in the scene.
 */
Spriteset_Map.prototype.createReactor3DSprite = function(viewport, scene) {
    this.destroyReactor3DSprite();
    const shared = !!(viewport.isShared && viewport.isShared());
    const webgpu = !!(viewport.isWebGPU && viewport.isWebGPU());
    const canvas = viewport.canvas ? viewport.canvas() : null;
    if ((!canvas && !shared) || typeof PIXI === "undefined") return;

    const modelsInWorld = typeof Reactor3D !== "undefined" && Reactor3D.hasEventModels
        && typeof $dataMap !== "undefined" && Reactor3D.hasEventModels($dataMap);
    const wantsAbove = !!(scene && ((scene.hasAbove && scene.hasAbove())
        || (typeof Reactor3D !== "undefined" && Reactor3D.mapHasAboveEvents
            && Reactor3D.mapHasAboveEvents(typeof $dataMap !== "undefined" ? $dataMap : null))));
    const wantsLights = !!(Reactor3D.wantsLights3D($dataMap) && Reactor3D.lightModeFor($dataMap) === "flat");
    // Or something over the map needs the world under it in the same picture (Reactor3D.WebGPU.Stage).
    const wantsScreenFilter = this._rrWorldInStage ? true : typeof ReactorScreenFilter !== "undefined" && typeof $dataMap !== "undefined" && $dataMap
        ? (typeof ReactorScreenFilter.hasActive === "function"
            ? ReactorScreenFilter.hasActive($dataMap)
            : (() => {
                const sfRecord = ReactorScreenFilter.normalize ? ReactorScreenFilter.normalize($dataMap.screenFilter) : null;
                return !!(sfRecord && sfRecord.strength > 0 && (!ReactorScreenFilter.isShown || ReactorScreenFilter.isShown(sfRecord)));
            })())
        : false;
    // Zero-copy WebGPU direct compositing on full 3D maps: #reactor3dCanvas sits at z-index 0
    // behind transparent #gameCanvas (z-index 1), avoiding per-frame full-screen canvas copies.
    // Maps with an active Screen Filter route through the PIXI sprite so the filter curves and
    // styles the 3D scene together with 2D sprites/pictures instead of covering #reactor3dCanvas.
    const directWebGPU = webgpu && modelsInWorld && !wantsLights && !wantsScreenFilter;
    if (directWebGPU && Reactor3D.WebGPU) {
        if (this._blackScreen) this._blackScreen.visible = false;
        Reactor3D.WebGPU.setDirectComposite(viewport, true, this);
    } else {
        if (this._blackScreen) this._blackScreen.visible = true;
        if (webgpu && Reactor3D.WebGPU) Reactor3D.WebGPU.setDirectComposite(viewport, false, this);
        viewport.detachFromPage();
    }

    // Two sprites, sandwiching the characters, mirroring what the 2D tilemap
    // does with its lower and upper layers: the ground goes below them and the
    // star-flagged tiles above, so a character can walk behind a tree or
    // through a doorway here as well. On a shared context each shows the
    // render target its pass draws into; on the canvas path each takes its
    // own copy of the canvas, because both are read from it in the same frame.
    const make = (holder, index, slot) => {
        if (directWebGPU) {
            const sprite = new PIXI.Sprite(PIXI.Texture.EMPTY);
            sprite.visible = false;
            holder.addChildAt(sprite, Math.min(index, holder.children.length));
            return { sprite, texture: PIXI.Texture.EMPTY, shared: true, directWebGPU: true, viewport, generation: viewport.generation() };
        }
        if (shared) {
            // The pass's target, or its small target enlarged as PIXI draws it (Viewport.passSprite).
            const sprite = viewport.passSprite ? viewport.passSprite(slot) : new PIXI.Sprite(viewport.passTexture(slot));
            const texture = sprite.texture;
            sprite.width = Graphics.width;
            sprite.height = Graphics.height;
            holder.addChildAt(sprite, Math.min(index, holder.children.length));
            return { sprite, texture, shared: true, generation: viewport.generation() };
        }
        const surface = document.createElement("canvas");
        surface.width = canvas.width;
        surface.height = canvas.height;
        const texture = PIXI.Texture.from(surface);
        const sprite = new PIXI.Sprite(texture);
        sprite.width = Graphics.width;
        sprite.height = Graphics.height;
        holder.addChildAt(sprite, Math.min(index, holder.children.length));
        return { sprite, texture, surface, context: surface.getContext("2d") };
    };

    /*
     * Inside the tilemap, at the layer it stands in for.
     *
     * The ground pass replaces the tilemap's *lower* layer exactly as the pass
     * below replaces its upper one, so it belongs in the same place: a child of
     * the tilemap sorted to `z` 0. Parked outside the tilemap instead, anything
     * a plugin adds *inside* it draws over the 3D ground — and parallax plugins
     * do exactly that. MultiParallax adds a TilingSprite per layer to the
     * tilemap, so the world vanished beneath them while the star-flagged pass,
     * sorted to 4, came through untouched. The symptom reads as a Reactor bug
     * with no obvious cause: tiles marked `*` appear in 3D and tiles marked `X`
     * or `O` do not.
     *
     * Sorting rather than suppressing is what keeps a backdrop a backdrop. A
     * layer the author put behind the map — MultiParallax documents `z: -1` for
     * exactly this — is still behind it, so a starfield or a warp-speed streak
     * shows around and beneath the world instead of being turned off with it.
     */
    this._reactor3dBelow = make(this._tilemap, 0, "below");
    this._reactor3dBelow.sprite.z = 0;
    // The upper pass goes *inside* the tilemap, as its last child — which is
    // exactly the place the tilemap's own upper layer occupied, above the
    // characters and below everything a plugin hangs off the spriteset. Made a
    // sibling of the tilemap instead, it floated over fog and weather that
    // ought to cover it.
    // The pass also exists when any event page is "Above characters": on a
    // map with event models those events render as billboards in this pass,
    // and it is created once here — a page switch must not need it later.
    this._reactor3dAbove = scene && ((scene.hasAbove && scene.hasAbove())
        || (typeof Reactor3D !== "undefined" && Reactor3D.mapHasAboveEvents
            && Reactor3D.mapHasAboveEvents(typeof $dataMap !== "undefined" ? $dataMap : null)))
        ? make(this._tilemap, this._tilemap.children.length, "above")
        : null;
    if (this._reactor3dAbove) {
        // The tilemap re-sorts its children by `z` every frame, so the index
        // it was added at means nothing. With no `z` it sorted as 0 — under
        // every character at 3 — and you walked in front of everything the
        // pass contained however carefully the geometry was routed into it.
        // Four is where the 2D tilemap's own upper layer sits, which is the
        // job this pass is doing.
        this._reactor3dAbove.sprite.z = 4;
    }
    // And the lights above all of it, added rather than drawn: light does not
    // cover what is beneath it, and fog and weather are things light falls on.
    // On the spriteset itself rather than the base sprite, so the screen tone
    // does not dim the lights along with the world.
    // Only for the flat quads: in volume mode the lights are in the world's
    // own materials and bodies, and an extra full-screen pass would add
    // nothing to the frame but its cost.
    this._reactor3dLights = Reactor3D.wantsLights3D($dataMap)
        && Reactor3D.lightModeFor($dataMap) === "flat"
        ? make(this, this.children.length, "lights")
        : null;
    if (this._reactor3dLights) {
        const sprite = this._reactor3dLights.sprite;
        // v8 names blend modes, v5-v7 number them.
        const modes = typeof PIXI !== "undefined" && PIXI.BLEND_MODES;
        sprite.blendMode = modes && modes.ADD !== undefined ? modes.ADD : "add";
    }
};

Spriteset_Map.prototype.destroyReactor3DSprite = function() {
    let hadDirect = false, directViewport = null;
    for (const key of ["_reactor3dBelow", "_reactor3dAbove", "_reactor3dLights"]) {
        const pass = this[key];
        if (!pass) continue;
        if (pass.directWebGPU) { hadDirect = true; directViewport = pass.viewport; }
        if (pass.sprite.parent) pass.sprite.parent.removeChild(pass.sprite);
        pass.sprite.destroy({ texture: false, baseTexture: false });
        // A shared pass texture belongs to the viewport, which reuses it for
        // the next map; only the canvas path owns its copies.
        if (!pass.shared) pass.texture.destroy(false);
        this[key] = null;
    }
    if (hadDirect && typeof Reactor3D !== "undefined" && Reactor3D.WebGPU) {
        if (this._blackScreen) this._blackScreen.visible = true;
        Reactor3D.WebGPU.setDirectComposite(directViewport, false, this);
    }
};

/**
 * Hand this frame's 3D render to PIXI.
 *
 * The canvas is the texture's source, so only the upload has to be asked for;
 * v8 keeps that on `source`, v5-v7 on `baseTexture`.
 */
Spriteset_Map.prototype.updateReactor3DTexture = function(pass, from) {
    // A shared or direct-WebGPU pass is already composited on the GPU.
    if (!pass || pass.shared || pass.directWebGPU) return;
    // Copied off the three canvas rather than pointed at it: the second pass
    // overwrites the first on that canvas within the same frame, so each needs
    // its own surface to hold.
    // The render's size follows the frame rate, so the surface follows it.
    const resized = pass.surface.width !== from.width || pass.surface.height !== from.height;
    if (resized) {
        pass.surface.width = from.width;
        pass.surface.height = from.height;
    } else {
        pass.context.clearRect(0, 0, pass.surface.width, pass.surface.height);
    }
    pass.context.drawImage(from, 0, 0);
    const source = pass.texture.source || pass.texture.baseTexture;
    if (source && source.update) source.update();
    else if (source) source.needsUpdate = true;
    if (resized) {
        pass.sprite.width = Graphics.width;
        pass.sprite.height = Graphics.height;
    }
};

/**
 * Whoever may stand as a model: the events, the player and the visible followers (an actor bound to a
 * model in the database sidecar walks the map as that model). One list, refilled in place each frame; the
 * sync only walks it.
 */
Spriteset_Map.prototype.reactor3DModelCharacters = function() {
    const characters = this._reactor3dModelWalkers || (this._reactor3dModelWalkers = []);
    characters.length = 0;
    for (const event of $gameMap.events()) if (event) characters.push(event);
    if (typeof $gamePlayer !== "undefined" && $gamePlayer) {
        characters.push($gamePlayer);
        const followers = $gamePlayer.followers && $gamePlayer.followers();
        if (followers && followers.visibleFollowers) {
            for (const follower of followers.visibleFollowers()) characters.push(follower);
        }
    }
    return characters;
};

/** Whether the map this spriteset draws is still loading (its scene not started): the time its world is laid in parts. */
Spriteset_Map.prototype.isReactor3DArrivalTime = function() {
    const A = Reactor3D.Arrival, scene = typeof SceneManager !== "undefined" ? SceneManager._scene : null;
    return !!(A && A.enabled && scene instanceof Scene_Map && !scene.isStarted() && (!scene._spriteset || scene._spriteset === this));
};

/** What the world's later parts are laid from: the map as the scene's build reads it (event tiles written in) and its loader. */
Spriteset_Map.prototype.reactor3DArrivalJob = function() {
    let map = $dataMap;
    try { map = Reactor3D.mapWithEventTiles($dataMap, Reactor3D.currentTilesetId()); } catch (error) { map = $dataMap; }
    // Its models are asked for while it loads too: each is built the moment its files are in, before the map shows.
    const models = () => { if (typeof $gameMap !== "undefined" && $gameMap && this._reactor3d && this._reactor3d.scene.syncCharacterModels) this._reactor3d.scene.syncCharacterModels(this.reactor3DModelCharacters()); };
    return { map, load: name => Reactor3D.defaultMaterialLoader(name), models, stage: 0, frame: -1, drawn: -1 };
};

/**
 * Called on every frame of the map's loading wait (Scene_Map.isReady): the 3D world, built without its
 * pieces and water, has them laid a few chunks a frame (Reactor3D.Arrival.BUDGET_MS). A world whose
 * tile sheets were still loading as the spriteset was made is built here once they are in. True once the
 * world stands whole, or there is none to wait for.
 */
Spriteset_Map.prototype.updateReactor3DArrival = function() {
    if (typeof Reactor3D === "undefined") return true;
    if (this._reactor3dPending && !this._reactor3dFailed) {
        if (!this.isReactor3DTilesetReady()) return true;
        this.createReactor3D();
    }
    const state = this._reactor3d, job = state && state.arrival;
    if (!job) return true;
    // Once a frame however often the wait is asked: on its last update (a slow frame's catch-up runs several).
    if (job.frame === Graphics.frameCount || (SceneManager.isFinalUpdateOfFrame && !SceneManager.isFinalUpdateOfFrame())) return false;
    job.frame = Graphics.frameCount;
    let done = true;
    try {
        done = Reactor3D.Arrival.step(state.scene, job, Reactor3D.Arrival.BUDGET_MS);
        // Overlap WebGPU shadow & room/piece/early-model pipeline compilation with Stage 5 async GLB loading
        // so Dawn compiles shaders off-thread while GLB files are downloading and parsing!
        if (!done && job.stage >= 5 && Reactor3D.isWebGPU && Reactor3D.isWebGPU() && Reactor3D.WebGPU && Reactor3D.WebGPU.Warmup && state.viewport && state.viewport._renderer) {
            const wScene = state.scene && state.scene.scene ? state.scene.scene() : null;
            const wCam = state.viewport.camera ? state.viewport.camera() : null;
            if (wScene && wCam) {
                if (!job.wgpuStage5Init) {
                    job.wgpuStage5Init = true;
                    try {
                        this.updateReactor3DLights(state);
                        if (state.scene.updateSky) state.scene.updateSky(wCam, Graphics.frameCount);
                        if (state.scene.updateWater) state.scene.updateWater(Graphics.frameCount);
                    } catch (_) {}
                }
                try { Reactor3D.WebGPU.Warmup.warmStage5(state.viewport._renderer, wScene, wCam); } catch (_) {}
            }
        }
        // Laid: the world is drawn, unseen, on the frames left of the wait, so its programs are built and its
        // pictures sent before the map shows (an integrated GPU builds them in the background and the draw
        // leaves out what is not ready; a GPU that builds them on the spot does it in the first of these).
        if (done && job.drawn < 0) job.drawn = 0;
        if (job.drawn >= 0 && !this.updateReactor3DWarm(job)) done = false;
    } catch (error) {
        console.error("Reactor3D: part of the 3D scene could not be laid.", error);
        Reactor3D.Arrival.abandon(state.scene);
        done = true;
    }
    if (done) {
        state.arrival = null;
        // Reset catch-up tick accumulator right as arrival finishes so frame 1 of the new map never
        // runs 4x catch-up updates (`upd_n=4`) for the dark loading frame that just completed!
        if (typeof SceneManager !== "undefined" && SceneManager) {
            SceneManager._elapsedTime = 0;
            SceneManager._smoothDeltaTime = 1;
        }
    }
    return done;
};

/** Whatever of a staged world is still to lay, laid at once (its models are not waited for). */
Spriteset_Map.prototype.finishReactor3DArrival = function() {
    const state = this._reactor3d, job = state && state.arrival, A = Reactor3D.Arrival;
    if (!job) return;
    state.arrival = null;
    try {
        while (job.stage < 5 && !A.step(state.scene, job, Infinity)) { /* the next part */ }
    } catch (error) {
        console.error("Reactor3D: part of the 3D scene could not be laid.", error);
        A.abandon(state.scene);
    }
    A.pacing = false;
    if (Reactor3D.ShaderWarmup) Reactor3D.ShaderWarmup.unseenUntil = 0;
};

/** One unseen draw of a map still loading (updateReactor3DArrival). True once nothing waits to be drawn, or the wait is spent. */
Spriteset_Map.prototype.updateReactor3DWarm = function(job) {
    const state = this._reactor3d, A = Reactor3D.Arrival;
    if (!A.WARM_MS) return true;
    // WebGPU smooth arrival: run 1 unseen updateReactor3D pass FIRST (so lights, sky, water, foliage, & models are
    // mounted), then finish DrawBatches, StillParts, StillInstances, texture uploads, geometry buffers, async ubershader
    // compilation, shadow pre-bake, and <0.5 ms sky EnvProbe behind the dark fade screen BEFORE opening the map!
    const isWebGPU = !!(Reactor3D.isWebGPU && Reactor3D.isWebGPU() && Reactor3D.WebGPU && Reactor3D.WebGPU.Warmup);
    if (isWebGPU && state && state.viewport && state.viewport._renderer && state.scene && state.scene.scene) {
        const nowW = performance.now();
        if (!job.wgpuStart) job.wgpuStart = nowW;
        if (Reactor3D.ShaderWarmup) Reactor3D.ShaderWarmup.unseenUntil = nowW + 300;
        const joins = Reactor3D.ModelJoins;
        if (joins && joins.queue && joins.queue.length > 0 && (nowW - job.wgpuStart) < 1200) {
            A.pacing = true;
            try { joins.drain(); } finally { A.pacing = false; }
            if (joins.queue.length > 0 && (nowW - job.wgpuStart) < 500) return false;
        }
        // Sync lights, sky, water, & character models on tick 0, and re-sync character models whenever
        // async GLB loads finish (ModelJoins) or every 12 arrival ticks — avoids burning 700+ ms re-running
        // syncCharacterModels on all 200+ arrival ticks while still mounting late party/NPC GLBs before reveal!
        job.wgpuTick = (job.wgpuTick || 0) + 1;
        const ccPending = !!(Reactor3D.ClothChains && Reactor3D.ClothChains._dressDeferred);
        const needCmSync = !job.wgpuSynced || ccPending || (joins && joins.queue && joins.queue.length > 0) || (job.wgpuTick % 12) === 0;
        if (needCmSync) {
            if (Reactor3D.ClothChains) Reactor3D.ClothChains._dressDeferred = false;
            state.warming = true;
            try {
                if (!job.wgpuSynced) {
                    job.wgpuSynced = true;
                    // Kick off async JSON/tileset prefetch for linked above/below levels in parallel during arrival
                    // so multi-level worlds don't start cold-loading from disk on live frame 1!
                    if (Reactor3D.levelsOf && Reactor3D.Neighbors && Reactor3D.Neighbors.request && typeof $dataMap !== "undefined" && $dataMap) {
                        const lvPre = Reactor3D.levelsOf($dataMap);
                        if (lvPre && lvPre !== Reactor3D.NO_LEVELS) {
                            if (lvPre.above && lvPre.above.map) { try { Reactor3D.Neighbors.request(lvPre.above.map); } catch (_) {} }
                            if (lvPre.below && lvPre.below.map) { try { Reactor3D.Neighbors.request(lvPre.below.map); } catch (_) {} }
                        }
                    }
                    if (state.scene.updateSky) state.scene.updateSky(state.viewport.camera ? state.viewport.camera() : null, Graphics.frameCount);
                    if (state.scene.updateWater) state.scene.updateWater(Graphics.frameCount);
                    this.updateReactor3DLights(state);
                    if (state.scene.updateParticles) state.scene.updateParticles($dataMap, state.viewport.camera ? state.viewport.camera() : null, Graphics.frameCount);
                }
                if (job.models) { try { job.models(); } catch (_) {} }
                else if (state.scene.syncCharacterModels && typeof $gameMap !== "undefined" && $gameMap) {
                    state.scene.syncCharacterModels(this.reactor3DModelCharacters());
                }
            } finally {
                state.warming = false;
            }
            // Yield a frame after initial character sync / paced ClothChains._dress so the loading spinner keeps
            // animating instead of stacking syncCharacterModels + DrawBatches + StillParts + warmArrival into a 430 ms lockup!
            if ((Reactor3D.ClothChains && Reactor3D.ClothChains._dressDeferred) || (performance.now() - nowW) > 18) {
                return false;
            }
        }
        // Finish batching pieces/LayeredPieces behind the dark fade screen so 14k-piece towns never stall 60 ms live!
        if (Reactor3D.DrawBatches && Reactor3D.DrawBatches.flush) {
            try { Reactor3D.DrawBatches.flush(state.viewport._renderer); } catch (_) {}
            if (Reactor3D.DrawBatches.hasMore && Reactor3D.DrawBatches.hasMore() && (nowW - job.wgpuStart) < 2400) {
                return false;
            }
        }
        // Settle initial static props/vehicles into StillParts + StillInstances behind the dark fade screen
        // so parked vehicles, trees, and props are already hardware-instanced & pipeline-warmed before frame 1!
        const SPw = Reactor3D.StillParts;
        if (SPw && SPw.enabled && SPw.update) {
            const spT0 = performance.now();
            for (let pass = 0; pass < 4 && (performance.now() - spT0) < 35; pass++) {
                try { SPw.update(state.scene); } catch (_) { break; }
            }
            if ((nowW - job.wgpuStart) < 400 && SPw._records && SPw._records.size > 0) {
                let plannedProps = 0;
                for (const rec of SPw._records) {
                    if (!rec.skip && rec.prop && !rec.groups.length && rec.planned.length > 0) {
                        plannedProps++;
                        break;
                    }
                }
                if (plannedProps > 0) return false;
            }
        }
        if (Reactor3D.StillInstances && Reactor3D.StillInstances.enabled && Reactor3D.StillInstances.update) {
            try { Reactor3D.StillInstances.update(Reactor3D.StillParts, true); } catch (_) {}
        }
        const wScene = state.scene.scene();
        const wCam = state.viewport.camera ? state.viewport.camera() : null;
        if (wScene && wCam && !job.wgpuPreDone) {
            const donePre = Reactor3D.WebGPU.Warmup.warmArrival(state.viewport._renderer, wScene, wCam, 18.0);
            const stPre = Reactor3D.WebGPU.Materials._sceneState.get(wScene);
            const pipesLeft = !!(Reactor3D.WebGPU.Warmup._inFlight > 0 || (stPre && stPre.warmPriority && stPre.warmPriority.length > 0));
            const maxWarmMs = pipesLeft ? 8500 : 5500;
            if (!donePre && (nowW - job.wgpuStart) < maxWarmMs) return false;
            job.wgpuPreDone = true;
            // Yield 1 frame after warmArrival finishes before running the unseen drawReactor3D so the final
            // warming tick never stacks Shadows/EnvProbe + drawReactor3D into a 315+ ms lockup!
            if (!job.wgpuPreYielded) { job.wgpuPreYielded = true; return false; }
        }
    }
    // Nothing is seen yet: more programs are started a draw than a frame of play allows (a map opened again,
    // its programs built already, has hundreds of new materials to ask about and nothing to build).
    const warmup = Reactor3D.ShaderWarmup, pace = warmup ? warmup.COMPILES_PER_FRAME : 0, serial = warmup ? warmup.SERIAL_COMPILES_PER_FRAME : 0;
    if (warmup && A.WARM_COMPILES) warmup.COMPILES_PER_FRAME = Math.max(pace, A.WARM_COMPILES);
    if (warmup && A.WARM_SERIAL_COMPILES) warmup.SERIAL_COMPILES_PER_FRAME = Math.max(serial, A.WARM_SERIAL_COMPILES);
    // (And the reads between these draws go more at a time: `ShaderWarmup.readSoon`. It lapses by itself.)
    if (warmup) {
        warmup.unseenUntil = performance.now() + 250;
        if (warmup.drainUnseenReads) warmup.drainUnseenReads();
    }
    state.warming = true;
    try { this.updateReactor3D(); } finally { state.warming = false; if (warmup) { warmup.COMPILES_PER_FRAME = pace; warmup.SERIAL_COMPILES_PER_FRAME = serial; } }
    if (warmup && warmup.drainUnseenReads) warmup.drainUnseenReads();
    if (!job.drawn && Reactor3D.LightVolume && Reactor3D.LightVolume.warmAhead && state && state.viewport && state.viewport._renderer) {
        try { Reactor3D.LightVolume.warmAhead(state.viewport._renderer); } catch (_) {}
    }
    if (!job.drawn && Reactor3D.GpuEffects && Reactor3D.GpuEffects.forViewport && state && state.viewport && typeof effekseer !== "undefined" && typeof Graphics !== "undefined" && Graphics._effekseerGL) {
        try { Reactor3D.GpuEffects.forViewport(state.viewport); } catch (_) {}
    }
    // (The wait is counted from the end of the first draw, which builds what cannot be built in the background.)
    const now = performance.now();
    if (!job.drawn++) job.warmFrom = now;
    // On WebGPU, warmArrival already pre-batched, uploaded, compiled, and rendered shadows/EnvProbe behind the fade.
    // On the first unseen draw (`!job.wgpuFirstDrawDone`), custom-openings / Effekseer quads / late character meshes
    // may enqueue 1-3 additional pipelines; let those finish compiling behind the dark fade screen (capped at +800 ms)
    // before lifting the curtain so live frame 1 starts immediately at full speed!
    if (isWebGPU && job.wgpuPreDone) {
        const wScene2 = state && state.scene && state.scene.scene ? state.scene.scene() : null;
        const wCam2 = state && state.viewport && state.viewport.camera ? state.viewport.camera() : null;
        if (!job.wgpuFirstDrawDone) {
            job.wgpuFirstDrawDone = true;
            job.wgpuFirstDrawAt = now;
            if (wScene2 && wCam2 && Reactor3D.WebGPU.Warmup.pending(wScene2)) {
                Reactor3D.WebGPU.Warmup.warmArrival(state.viewport._renderer, wScene2, wCam2, 20.0);
                return false;
            }
        } else if (wScene2 && wCam2 && Reactor3D.WebGPU.Warmup.pending(wScene2) && (now - (job.wgpuFirstDrawAt || now)) < 800) {
            Reactor3D.WebGPU.Warmup.warmArrival(state.viewport._renderer, wScene2, wCam2, 20.0);
            return false;
        }
        if (warmup) warmup.unseenUntil = 0;
        return true;
    }
    if (job.drawn <= 1) return false;
    const joins = Reactor3D.ModelJoins;
    if (joins && joins.queue && joins.queue.length > 0 && now - job.warmFrom < A.WARM_MS) {
        A.pacing = true;
        try { joins.drain(); } finally { A.pacing = false; }
        return false;
    }
    // Let StillParts finish merging initial static props & parked vehicles behind the loading screen rather than hitching frames 1-10.
    const SP = Reactor3D.StillParts;
    if (job.drawn < 8 && SP && SP.enabled && SP._records && SP._records.size > 0 && now - job.warmFrom < A.WARM_MS) {
        let pendingProps = 0;
        for (const rec of SP._records) {
            if (!rec.skip && rec.prop && !rec.groups.length && (rec.planned.length || SP._tick >= rec.buildAt)) { pendingProps++; break; }
        }
        if (pendingProps > 0) return false;
    }
    const hidden = warmup ? warmup.lastHidden : 0;
    const compilingNow = warmup ? (warmup._inFlight || 0) + (warmup._toRead ? warmup._toRead.length : 0) : 0;
    if (!hidden && (!compilingNow || now - job.warmFrom >= A.WARM_MS)) return true;
    const spent = now - job.warmFrom;
    if (spent < A.WARM_MS) return false;
    // Still getting fewer: held on (WARM_HOLD_MS), unless it has stood still a while.
    // While shaders are actively compiling or queued to read (or textures actively uploading), use WARM_STALL_ACTIVE_MS
    // instead of aborting after 3 s mid-batch with 1,000+ meshes invisible.
    if (!(job.fewest <= hidden)) { job.fewest = hidden; job.fellAt = now; }
    const renderer = state && state.viewport ? state.viewport._renderer : null;
    const q = warmup && renderer && warmup._queues ? warmup._queues.get(renderer) : null;
    const activeWork = !!(warmup && (warmup._inFlight > 0 || (warmup._toRead && warmup._toRead.length > 0) || (q && ((q.list && q.list.length > 0) || (q.bands && q.bands.length > 0)))));
    const stallMs = activeWork ? (A.WARM_STALL_ACTIVE_MS || 12000) : (A.WARM_STALL_MS || 0);
    return !A.WARM_HOLD_MS || spent >= A.WARM_HOLD_MS || now - job.fellAt >= stallMs;
};

/**
 * Follow the player and draw the 3D pass.
 *
 * Runs before the 2D updates so character sprites, which project through this
 * camera, read a camera already aimed at this frame's position rather than the
 * previous one — otherwise they trail the ground by a frame while scrolling.
 */
Spriteset_Map.prototype.updateReactor3D = function() {
    // The sheets may have landed since `createTilemap` ran. Retried here rather
    // than waited for up front, because the scene must not stall on a sheet
    // that never arrives — a missing file leaves a 2D map, not a hung game.
    if (this._reactor3dPending && !this._reactor3dFailed) {
        this.createReactor3D();
    }
    // Change Tileset: built again from the new sheets, here so that the frame drawn below is the new world's.
    if (this._reactor3dRetile) this.retileReactor3D();

    const state = this._reactor3d;
    if (!state) return;
    // Outermost over every plugin's wrapper, once they have all wrapped it (a flag check after that).
    if (!Sprite_Character.prototype.update.__rrThrottle) Sprite_Character.throttleModelSprites();
    // The map started before its world was all laid (a readiness check that passed over the wait): the rest now.
    // (An update while it still loads, which a plugin may ask for, leaves the laying to the wait.)
    if (state.arrival && !state.warming && !this.isReactor3DArrivalTime()) this.finishReactor3DArrival();

    // Everything past this point exists to produce the frame that is about
    // to be shown: it syncs the camera, the character instances and the
    // animation frame from current game state, then renders the passes.
    // All of it is recomputed from scratch each time and none of it
    // accumulates, so on a catch-up tick whose results are overwritten
    // before anyone sees them it is pure waste — and the expensive kind,
    // being two full-screen scene renders on the GPU.
    if (typeof SceneManager !== "undefined" && SceneManager.isFinalUpdateOfFrame
        && !SceneManager.isFinalUpdateOfFrame()) {
        return;
    }
    // The Options window offers the setting once a 3D map has been drawn on this machine.
    if (!ConfigManager.reactor3dSeen) { ConfigManager.reactor3dSeen = true; ConfigManager.save(); }

    // The camera is aimed once per update, at the top of `update`: every aim
    // steps a camera transition and the turn ease by one frame.
    // The maps past the borders the player is near: read, built beside this one, let go when left behind.
    // Skipped while unseen arrival draws warm the current map so neighbor building does not delay map entry.
    if (Reactor3D.Neighbors && !(state.warming && Reactor3D.Arrival && Reactor3D.Arrival.SKIP_NEIGHBORS_WARM)) Reactor3D.Neighbors.update(state, this._tilemap.bitmaps);
    // The map over or under this one, seen through the openings between them.
    if (Reactor3D.Levels) Reactor3D.Levels.update(state);
    // The custom openings of this map, and the Stargate Gun's ends on it.
    // Skipped during unseen arrival warmup (matching SKIP_NEIGHBORS_WARM) so loading a tunnel doesn't block on building a 512x512 target map!
    if (Reactor3D.Openings && Reactor3D.Openings.update && !(state.warming && Reactor3D.Arrival && Reactor3D.Arrival.SKIP_NEIGHBORS_WARM)) Reactor3D.Openings.update(state);
    if (state.scene.updateSky) state.scene.updateSky(state.viewport.camera ? state.viewport.camera() : null, Graphics.frameCount);
    if (state.scene.updateWater) state.scene.updateWater(Graphics.frameCount);
    const hasWater = !!(state.scene._waterMeshes && state.scene._waterMeshes.length);
    const hasDoors = !!(state.scene._doors && state.scene._doors.length);
    const hasFoliage = !!(state.scene._foliageGroup && state.scene._foliageGroup.children && state.scene._foliageGroup.children.length);
    if (state.scene.updateRipples && (hasWater || hasDoors || hasFoliage)) {
        // One list kept and refilled: water ripples, doors, and foliage walk it this frame (skip synthetic static 3D props).
        const walkers = this._reactor3dRippleWalkers || (this._reactor3dRippleWalkers = []);
        walkers.length = 0;
        walkers.push($gamePlayer);
        for (const follower of $gamePlayer.followers().visibleFollowers()) walkers.push(follower);
        const rippleEvents = typeof $gameMap._authoredEventsList === "function" ? $gameMap._authoredEventsList() : $gameMap.events();
        for (let i = 0, n = rippleEvents.length; i < n; i++) walkers.push(rippleEvents[i]);
        state.scene.updateRipples(Graphics.frameCount, walkers);
    }
    // Inside a built house the roof and any wall in the way are cut around the player.
    if (state.scene.updateCutaway) state.scene.updateCutaway(state.viewport.camera ? state.viewport.camera() : null, $dataMap, $gamePlayer, this.reactor3DCompany());
    this.updateReactor3DLights(state);
    // The map's fireflies and smoke, after the lights they are lit by.
    if (state.scene.updateParticles) state.scene.updateParticles($dataMap, state.viewport.camera ? state.viewport.camera() : null, Graphics.frameCount);
    state.scene.updateDestination($gameTemp, $dataMap, Graphics.frameCount);
    // Warm any template that landed after the scene started (the pass
    // marks each template once, so steady-state this is a no-op scan).
    if (Reactor3D.warmLoadedTemplates) Reactor3D.warmLoadedTemplates();
    if (state.scene.syncCharacterModels && typeof $gameMap !== "undefined" && $gameMap) {
        state.scene.syncCharacterModels(this.reactor3DModelCharacters());
    }
    if (state.scene.syncCharacterBillboards) {
        state.scene.syncCharacterBillboards(this._characterSprites);
    }
    if (state.scene.setAnimationFrame) {
        const frame = this._tilemap && Number.isFinite(this._tilemap.animationFrame)
            ? this._tilemap.animationFrame : 0;
        state.scene.setAnimationFrame(frame);
    }
    // On a screen 60 does not divide, the world is drawn on the refreshes
    // Graphics.FramePacing picks, between this update and the last.
    if (typeof Graphics !== "undefined" && Graphics.FramePacing && Graphics.FramePacing.drawsWorld(this)) return;
    if (this.reactor3DKeepsLastPicture(state)) return;
    this.drawReactor3D(state);
};

/**
 * The update a border is crossed in (Reactor3D.Neighbors): the scene of the map entered is the world that stood
 * past the border, and the game does not move on this update. The passes still hold the map left's last picture
 * of that same world, and they show it again; the map entered draws from the next update. The crossing frame
 * then makes the new scene without also drawing the world (a third of it on a fast machine, a whole frame of
 * the GPU on an integrated one). Only where every pass this map shows was drawn together in that last draw,
 * `Neighbors.KEEP_PICTURE` updates back at most.
 */
Spriteset_Map.prototype.reactor3DKeepsLastPicture = function(state) {
    const viewport = state && state.viewport, N = Reactor3D.Neighbors;
    if (this._reactor3dAdoptedAt !== Graphics.frameCount || !N || !viewport || !viewport.drawnAt || !(viewport.isShared && viewport.isShared())) return false;
    const drawn = viewport.drawnAt("below");
    if (!(drawn >= Graphics.frameCount - N.KEEP_PICTURE)) return false;
    if (this._reactor3dAbove && viewport.drawnAt("above") !== drawn) return false;
    if (this._reactor3dLights && viewport.drawnAt("lights") !== drawn) return false;
    return true;
};

/** The passes of this frame's world, from the camera as it stands. */
Spriteset_Map.prototype.drawReactor3D = function(state) {
    // Skip redundant 3D map renders while an opaque full-screen encounter shatter layer covers 100% of the screen.
    if (!state.warming && typeof SceneManager !== "undefined" && SceneManager._scene
        && SceneManager._scene._shatterLayer && SceneManager._scene._shatterLayer.visible) {
        return;
    }
    // Count actual world pictures, including the refreshes between game updates.
    if (!state.warming) {
        Reactor3D.Quality.mapOpened($gameMap.mapId());
        Reactor3D.Quality.worldTick(performance.now());
    }
    // The flat copy of whatever the ground was built from, every frame: a
    // parallax plugin rebuilds its layers on its own schedule.
    this.suppressReactor3DGroundParallaxes(true);
    const canvas = state.viewport.canvas ? state.viewport.canvas() : null;
    if (this._reactor3dBelow && this._reactor3dBelow.directWebGPU && Reactor3D.WebGPU) {
        Reactor3D.WebGPU.ensureDirectComposite(state.viewport, this);
    }

    // Ground first, then — if the map has anything the 2D tilemap would have
    // drawn over the characters — the upper pass. Both come off the same
    // canvas, one after the other. On a map with event models the characters
    // are billboards inside the scene, so the star-flagged tiles render WITH
    // them under one depth buffer ("world") and the upper texture carries
    // only the above-characters event overlay; split passes there would
    // stamp a structure's top flat over a character standing in front of it.
    const modelsInWorld = typeof Reactor3D !== "undefined" && Reactor3D.hasEventModels
        && typeof $dataMap !== "undefined" && Reactor3D.hasEventModels($dataMap);
    // A resize replaced the shared pass textures; the sprites follow.
    if (this._reactor3dBelow && this._reactor3dBelow.shared && state.viewport.generation
        && this._reactor3dBelow.generation !== state.viewport.generation()) {
        this.createReactor3DSprite(state.viewport, state.scene);
    }
    const split = this._reactor3dAbove || this._reactor3dLights;
    // One depth buffer for everything on a map with models (see setPass).
    state.scene.modelsInWorld = !!modelsInWorld;
    // Anchored Effekseer effects are drawn from this frame's camera and handed to their in-scene quads before
    // the passes render. Skip during hidden WebGPU warming draws so Effekseer's WebGL1 gl.getParameter() never
    // blocks synchronously against Dawn's concurrent DXC shader compilation on the GPU process thread!
    if (!state.warming && typeof Reactor3D !== "undefined" && Reactor3D.EffekseerScene) Reactor3D.EffekseerScene.render(state.viewport);
    const drawPasses = () => {
        state.viewport.renderPass(state.scene,
            modelsInWorld ? "world" : (split ? "below" : "all"), "below");
        this.updateReactor3DTexture(this._reactor3dBelow, canvas);
        if (this._reactor3dAbove) {
            if (modelsInWorld) {
                // With modelsInWorld, setPass("overlay") hides every group, so the pass is guaranteed empty.
                const sprite = this._reactor3dAbove.sprite;
                if (sprite && Reactor3D.EmptyPass.hideEmpty) sprite.renderable = false;
            } else {
                const aboveEmpty = state.viewport.renderPass(state.scene, "above", "above");
                this.updateReactor3DTexture(this._reactor3dAbove, canvas);
                const sprite = this._reactor3dAbove.sprite;
                if (sprite && Reactor3D.EmptyPass.hideEmpty) sprite.renderable = !aboveEmpty;
            }
        }
        if (this._reactor3dLights) {
            state.viewport.renderPass(state.scene, "lights", "lights");
            this.updateReactor3DTexture(this._reactor3dLights, canvas);
            this.keepReactor3DLightsOnTop();
        }
    };
    const ubo = typeof Reactor3D !== "undefined" && Reactor3D.SceneUniformBlock;
    if (ubo && ubo.enabled && typeof ubo.batch === "function" && state.viewport._renderer) {
        ubo.batch(state.viewport._renderer, drawPasses);
    } else {
        drawPasses();
    }

    if (!state.warming) {
        Graphics.worldFrameCount = (Graphics.worldFrameCount || 0) + 1;
        if (Reactor3D.FramePressure) Reactor3D.FramePressure.frame();
    }

};

/**
 * Point the camera at the player.
 *
 * Split out so the scene can be aimed the moment it is built rather than on
 * the first frame update — otherwise the first frame is drawn from wherever
 * `createCamera` left the camera, which is the origin.
 */
/**
 * Give the scene this frame's lights, if the map asked for them.
 *
 * Collected from whichever lighting plugin is installed and translated into map
 * coordinates by a shim, so a lantern becomes a sphere of light pooling on the
 * ground and a torch a cone down a corridor, rather than a circle painted flat
 * over the world.
 *
 * A map that has not asked keeps the plugin's own 2D lightmap and a fully lit
 * scene, which is exactly what it had before.
 */
Spriteset_Map.prototype.updateReactor3DLights = function(state) {
    const wants = Reactor3D.wantsLights3D($dataMap);
    // A Quality level may gather and place the lights every few updates (Quality.lightsEvery): what was placed last
    // stands meanwhile, a carried torch a step behind.
    // Counted in its own calls (one a drawn frame), not in updates: at 1.4 updates a frame those were mostly two apart.
    const Q = Reactor3D.Quality, qEvery = Q && Q.lightsEvery ? Q.lightsEvery() : 1;
    const pMoving = !!(typeof $gamePlayer !== "undefined" && $gamePlayer
        && ($gamePlayer._realX !== this._rrLightLastPx || $gamePlayer._realY !== this._rrLightLastPy || $gamePlayer._rrFree));
    if (typeof $gamePlayer !== "undefined" && $gamePlayer) {
        this._rrLightLastPx = $gamePlayer._realX;
        this._rrLightLastPy = $gamePlayer._realY;
    }
    // Standing still, every fourth, as long as the lights stand still too: one on a moving arm, or breathing, is
    // gathered every time (it stepped 15 times a second beside an arm that moved 60).
    const every = pMoving || this._rrLightsMoved ? qEvery : Math.max(qEvery, 4);
    this._rrLightsSkip = every > 1 && wants === this._reactor3dLit ? ((this._rrLightsSkip || 0) + 1) % every : 0;
    if (this._rrLightsSkip !== 0) return;
    // The lighting is this spriteset's until another takes it: one left behind gives back only its own.
    Reactor3D._lightingOwner = this;
    // Near a border with a neighboring map's world past it, the two maps' lighting meets (Neighbors.lightBlend).
    Reactor3D._seamLight = wants && Reactor3D.Neighbors && Reactor3D.Neighbors.lightBlend
        ? Reactor3D.Neighbors.lightBlend(state.scene, $dataMap, $gamePlayer) : null;
    if (wants !== this._reactor3dLit) {
        this._reactor3dLit = wants;
        this._reactor3dAmbientKey = null;
        Reactor3D.setAmbient(wants ? Reactor3D.seamAmbient(Reactor3D.ambientFor($dataMap)) : null);
    } else if (wants) {
        // An AmbientLight command eases the map's ambient over time; only a
        // changed value reaches the compositor, so a steady frame allocates
        // nothing.
        const ambient = Reactor3D.seamAmbient(Reactor3D.ambientFor($dataMap));
        const key = ambient.intensity * 16777216 + ambient.colour;
        if (key !== this._reactor3dAmbientKey) {
            this._reactor3dAmbientKey = key;
            Reactor3D.setAmbient(ambient);
        }
    }
    // The plugin's flat lightmap goes away while its lights are being drawn for
    // real, and comes straight back otherwise. Applied every frame rather than
    // on the change, because a plugin is entitled to rebuild its own overlay
    // whenever it likes -- and because walking from one lit 3D map to another
    // never crosses this boundary at all, so a one-shot would leave the second
    // map's freshly built overlay covering it.
    Reactor3D.suppressFlatLighting(wants);
    const lights = wants ? Reactor3D.collectLights() : [];
    this._rrLightsMoved = this.reactor3DLightsMoved(lights);
    Reactor3D.setLights(lights);
    // Around the player, because that is what the camera is looking at: the
    // scene can only carry so many lights before the shader that samples them
    // stops compiling, so the budget goes to the ones that can be seen.
    let focus = null;
    if ($gamePlayer) {
        focus = this._rrLightFocus || (this._rrLightFocus = { x: 0, y: 0 });
        focus.x = $gamePlayer._realX;
        focus.y = $gamePlayer._realY;
    }
    if (state.scene.syncLights) state.scene.syncLights(focus);
};

/** Whether any light differs from the last gathering: its place, aim, reach, colour or brightness. */
Spriteset_Map.prototype.reactor3DLightsMoved = function(lights) {
    const FIELDS = 9, size = lights.length * FIELDS;
    let was = this._rrLightsWere, moved = false;
    if (!was || was.length < size) { was = this._rrLightsWere = new Float64Array(size + FIELDS * 8); moved = true; }
    if (this._rrLightsCount !== lights.length) { this._rrLightsCount = lights.length; moved = true; }
    const note = (at, value) => { const v = +value || 0; if (was[at] !== v) { was[at] = v; moved = true; } };
    for (let i = 0, at = 0; i < lights.length; i++, at += FIELDS) {
        const l = lights[i];
        note(at, l.x); note(at + 1, l.y); note(at + 2, l.height); note(at + 3, l.groundY); note(at + 4, l.yaw);
        note(at + 5, l.pitch); note(at + 6, l.radius); note(at + 7, l.intensity); note(at + 8, l.colour);
    }
    return moved;
};

/**
 * Keep the light pass the last thing drawn.
 *
 * Plugins add their own layers to the spriteset long after it is built — fog,
 * weather, overlays — and each one lands on top of whatever is already there.
 * Light is the one thing that should be over all of it, so its place is
 * re-asserted rather than claimed once. Only when something has actually got
 * above it, so an ordinary frame costs a comparison.
 */
/**
 * Put away the flat copy of a parallax the 3D ground has already drawn.
 *
 * A parallax plugin adds a TilingSprite per layer to the tilemap, and the 3D
 * ground pass sits inside the tilemap too — sorted above them, so a backdrop
 * stays a backdrop. That is right for a starfield and wrong for the layer the
 * ground was *built from*: the same picture is then on screen twice, once laid
 * on the world and once pasted flat over it, at slightly different depths.
 *
 * Only the ones the ground took. `parallaxGroundLayers` is the same list the
 * ground was built from — map-pinned layers, the `!` ones — so a layer that
 * scrolls or loops is untouched and keeps drawing exactly as it did.
 *
 * `renderable` rather than `visible`, and every frame, for the same reason as
 * the lighting overlays: the plugin owns `visible` and rebuilds its layers
 * whenever it likes.
 */
//-----------------------------------------------------------------------------
// Flat lighting
//
// The same lighting model the 3D pass uses, composited in two dimensions: a
// multiply layer carrying the ambient level plus each light's illumination — so
// darkness dims the world while lights reveal the floor and sprites beneath
// them even at darkness 0 — and a container of additive haze sprites above it,
// sharing the 3D pass's own falloff pictures so a lamp reads the same in either
// renderer. Native lights only: a lighting plugin's 2D overlay is its own and
// stays untouched.

/** The falloff pictures as PIXI textures, shared across every spriteset. */
function reactorFlatLightTexture(kind) {
    const key = kind === "cone" ? "_coneLightPixi" : kind === "beam" ? "_beamLightPixi" : "_roundLightPixi";
    if (!Reactor3D[key]) {
        const canvas = kind === "beam" ? Reactor3D.beamLightCanvas()
            : kind === "cone" ? Reactor3D.flatConeLightCanvas() : Reactor3D.roundLightCanvas();
        Reactor3D[key] = PIXI.Texture.from(canvas);
    }
    return Reactor3D[key];
}

Spriteset_Map.prototype.updateReactorLighting2D = function() {
    if (typeof Reactor3D === "undefined" || !Reactor3D.lightingEnabled) return;
    // The 3D light pass renders these same lights when it exists; the flat
    // composite covers every other case, including a 3D map that fell back.
    // Database > Reactor Features can leave 2D lighting to a lighting plugin.
    const active = !this._reactor3dLights
        && !(this._reactor3dBelow && Reactor3D.lightModeFor($dataMap) === "volume")
        && typeof $dataMap !== "undefined" && Reactor3D.lightingEnabled($dataMap)
        && (typeof ReactorFeatures === "undefined" || ReactorFeatures.on("mapLighting2D"));
    if (!active) {
        if (this._reactorFlatLights) this.destroyReactorLighting2D();
        return;
    }
    if (!this._reactorFlatLights) this.createReactorLighting2D();
    const state = this._reactorFlatLights;
    if (!state) return;

    const cameraZoom = $gameMap.reactorCameraZoom?.() || 1;
    if (cameraZoom !== 1 || (state.cameraZoom !== undefined && state.cameraZoom !== 1)) {
        state.glow.scale.set(cameraZoom, cameraZoom);
        state.cameraZoom = cameraZoom;
    }
    const ambient = Reactor3D.ambientFor($dataMap);
    const ambientTint = Reactor3D.flatAmbientTint(ambient);
    state.darkness.width = Graphics.width;
    state.darkness.height = Graphics.height;

    this.syncReactorFlatLights(
        state,
        Reactor3D.nativeLights($dataMap).concat(Reactor3D.modelEffectLights()),
        ambient,
        ambientTint,
        cameraZoom
    );
    this.keepReactorLighting2DOnTop();
};

Spriteset_Map.prototype.createReactorLighting2D = function() {
    if (typeof PIXI === "undefined") return;
    const modes = PIXI.BLEND_MODES;
    const darkness = new PIXI.Sprite(PIXI.Texture.WHITE);
    // Native v8 blend funcs, set as values and NEVER registered as BlendMode
    // extensions — registration forces the back-buffer filter path, which is
    // off, and the overlay would draw as an opaque quad.
    darkness.blendMode = modes && modes.MULTIPLY !== undefined ? modes.MULTIPLY : "multiply";
    const glow = new PIXI.Container();
    glow.__rrUpdatesChildren = true;
    // On the spriteset, not the base sprite: the screen tone must not dim
    // the lights along with the world — the same parent the 3D pass chose.
    this.addChild(darkness);
    this.addChild(glow);
    this._reactorFlatLights = {
        darkness,
        glow,
        sprites: [],
        lightMapStage: null,
        lightMapAmbient: null,
        lightMapLights: null,
        lightMapSprites: [],
        lightMapTexture: null,
        lightMapW: 0,
        lightMapH: 0,
        lightMapContextGen: -1
    };
};

Spriteset_Map.prototype.destroyReactorLighting2D = function() {
    const state = this._reactorFlatLights;
    if (!state) return;
    if (state.darkness && typeof PIXI !== "undefined" && state.darkness.texture !== PIXI.Texture.WHITE) {
        state.darkness.texture = PIXI.Texture.WHITE;
    }
    if (state.lightMapStage) {
        state.lightMapStage.destroy({ children: true, texture: false, textureSource: false });
        state.lightMapStage = null;
    }
    if (state.lightMapTexture) {
        state.lightMapTexture.destroy(true);
        state.lightMapTexture = null;
    }
    for (const part of [state.darkness, state.glow]) {
        if (part.parent) part.parent.removeChild(part);
        part.destroy({ children: true, texture: false, textureSource: false });
    }
    this._reactorFlatLights = null;
};

/**
 * Pool the light sprites and place this frame's lights into them.
 *
 * Sprites are reused in order and the leftovers hidden, so a steady map
 * allocates nothing per frame; every sprite shares one of three textures, so
 * hundreds of lights batch into a couple of draws. When ambient darkness is
 * active, the same lights also render into a half-res multiply lightmap so
 * lit areas reveal the floor and characters underneath even at darkness 0.
 */
Spriteset_Map.prototype.syncReactorFlatLights = function(state, lights, ambient, ambientTint, cameraZoom) {
    const tw = $gameMap.tileWidth();
    const th = $gameMap.tileHeight();
    const margin = 96;
    const modes = typeof PIXI !== "undefined" ? PIXI.BLEND_MODES : null;
    const addMode = modes && modes.ADD !== undefined ? modes.ADD : "add";
    const resolvedTint = ambientTint !== undefined ? ambientTint : 0xffffff;
    const zoom = cameraZoom || 1;
    const renderer = typeof Graphics !== "undefined" && Graphics._app ? Graphics._app.renderer : null;
    const glLost = !!(renderer && renderer.gl && renderer.gl.isContextLost && renderer.gl.isContextLost());
    const canLightMap = resolvedTint !== 0xffffff && !!renderer && !glLost
        && typeof PIXI !== "undefined" && !!PIXI.RenderTexture && typeof PIXI.RenderTexture.create === "function";
    const ambIntensity = Math.max(0, Math.min(1, Number(ambient && ambient.intensity) || 0));
    const hazeScale = canLightMap ? (0.25 + 0.75 * ambIntensity) : 1;
    let used = 0;
    for (const light of lights) {
        const x = $gameMap.adjustX(light.x) * tw;
        const y = ($gameMap.adjustY(light.y) - (light.height || 0)) * th;
        const reach = Math.max(1, (light.radius || 0) * tw);
        if (x < -reach - margin || x > Graphics.width + reach + margin
            || y < -reach - margin || y > Graphics.height + reach + margin) continue;
        let sprite = state.sprites[used];
        if (!sprite) {
            sprite = new PIXI.Sprite();
            sprite.blendMode = addMode;
            state.glow.addChild(sprite);
            state.sprites.push(sprite);
        }
        const beam = light.type === Reactor3D.LIGHT_BEAM;
        const spot = light.type === Reactor3D.LIGHT_SPOT || beam;
        const texture = reactorFlatLightTexture(beam ? "beam" : spot ? "cone" : "round");
        const tint = light.colour !== undefined ? light.colour : 0xffffff;
        sprite.texture = texture;
        sprite.visible = true;
        if (spot) {
            // Source at the anchor, beam extending up the texture; yaw
            // arrives in the scene's anticlockwise convention, so the screen
            // rotation is its negation past the flip that points south.
            // A beam is as wide at the far end as at the source.
            sprite.anchor.set(0.5, 1);
            const spread = ((light.angle || 45) * Math.PI) / 360;
            const beamWidth = light.width === undefined ? Reactor3D.DEFAULT_BEAM_WIDTH : light.width;
            sprite.width = Math.max(2, beam ? beamWidth * tw : 2 * Math.tan(spread) * reach);
            sprite.height = Math.max(2, reach);
            sprite.rotation = Math.PI - ((light.yaw || 0) * Math.PI) / 180;
        } else {
            sprite.anchor.set(0.5, 0.5);
            sprite.rotation = 0;
            sprite.width = sprite.height = Math.max(2, reach * 2);
        }
        sprite.position.set(x, y);
        sprite.tint = tint;
        sprite.alpha = Reactor3D.flatLightOpacity(light) * hazeScale;

        if (canLightMap) {
            if (!state.lightMapStage) {
                state.lightMapStage = new PIXI.Container();
                state.lightMapStage.__rrUpdatesChildren = true;
                state.lightMapAmbient = new PIXI.Sprite(PIXI.Texture.WHITE);
                state.lightMapLights = new PIXI.Container();
                state.lightMapLights.__rrUpdatesChildren = true;
                state.lightMapStage.addChild(state.lightMapAmbient);
                state.lightMapStage.addChild(state.lightMapLights);
            }
            let lmSprite = state.lightMapSprites[used];
            if (!lmSprite) {
                lmSprite = new PIXI.Sprite();
                lmSprite.blendMode = addMode;
                state.lightMapLights.addChild(lmSprite);
                state.lightMapSprites.push(lmSprite);
            }
            lmSprite.texture = texture;
            lmSprite.visible = true;
            lmSprite.anchor.set(sprite.anchor.x, sprite.anchor.y);
            lmSprite.width = sprite.width;
            lmSprite.height = sprite.height;
            lmSprite.rotation = sprite.rotation;
            lmSprite.position.set(x, y);
            lmSprite.tint = tint;
            lmSprite.alpha = Math.max(0, Math.min(1, Number(light.intensity ?? 1)));
        }
        used++;
    }
    for (let i = used; i < state.sprites.length; i++) {
        state.sprites[i].visible = false;
    }
    for (let i = used; i < state.lightMapSprites.length; i++) {
        state.lightMapSprites[i].visible = false;
    }

    if (canLightMap && used > 0 && state.lightMapStage) {
        const gw = Math.max(1, Graphics.width);
        const gh = Math.max(1, Graphics.height);
        const rw = Math.max(1, Math.ceil(gw / 2));
        const rh = Math.max(1, Math.ceil(gh / 2));
        const gen = Reactor3D.contextGeneration || 0;
        if (!state.lightMapTexture || state.lightMapW !== rw || state.lightMapH !== rh || state.lightMapContextGen !== gen) {
            if (state.lightMapTexture) state.lightMapTexture.destroy(true);
            state.lightMapTexture = PIXI.RenderTexture.create({ width: rw, height: rh, resolution: 1 });
            state.lightMapW = rw;
            state.lightMapH = rh;
            state.lightMapContextGen = gen;
        }
        state.lightMapStage.scale.set(rw / gw, rh / gh);
        state.lightMapAmbient.width = gw;
        state.lightMapAmbient.height = gh;
        state.lightMapAmbient.tint = resolvedTint;
        state.lightMapLights.scale.set(zoom, zoom);
        renderer.render({ container: state.lightMapStage, target: state.lightMapTexture, clear: true });
        if (state.darkness.texture !== state.lightMapTexture) state.darkness.texture = state.lightMapTexture;
        state.darkness.tint = 0xffffff;
        state.darkness.width = gw;
        state.darkness.height = gh;
    } else {
        if (typeof PIXI !== "undefined" && state.darkness.texture !== PIXI.Texture.WHITE) {
            state.darkness.texture = PIXI.Texture.WHITE;
        }
        state.darkness.tint = resolvedTint;
        state.darkness.width = Graphics.width;
        state.darkness.height = Graphics.height;
    }
};

/**
 * Keep the darkness and glow the last things drawn, in that order. Plugins
 * add their own layers to the spriteset long after it is built; light is the
 * one thing that belongs over all of it. An ordinary frame costs two
 * comparisons.
 */
Spriteset_Map.prototype.keepReactorLighting2DOnTop = function() {
    const state = this._reactorFlatLights;
    if (!state || !state.glow.parent) return;
    const last = this.children.length - 1;
    if (this.children[last] === state.glow && this.children[last - 1] === state.darkness) return;
    this.setChildIndex(state.darkness, this.children.length - 1);
    this.setChildIndex(state.glow, this.children.length - 1);
};

Spriteset_Map.prototype.suppressReactor3DGroundParallaxes = function(hide) {
    if (!this._tilemap || typeof TilingSprite === "undefined") return;
    const taken = hide ? this.reactor3DGroundParallaxNames() : null;
    // Asked with every drawn picture: a map whose ground took no parallax has nothing to hide.
    if (hide && !taken.size) return;
    for (const child of this._tilemap.children) {
        if (!(child instanceof TilingSprite)) continue;
        if (!hide) {
            child.renderable = true;
            continue;
        }
        const name = Reactor3D.parallaxNameOf(child.bitmap);
        if (name && taken.has(name)) child.renderable = false;
    }
};

/** The parallaxes this map's 3D ground was built from, by name. */
Spriteset_Map.prototype.reactor3DGroundParallaxNames = function() {
    // Kept until what the list is read from changes: the map's record, its note and its own parallax.
    const map = $dataMap, held = this._rrGroundParallaxNames;
    if (held && map && held.map === map && held.note === map.note && held.parallax === map.parallaxName
        && held.loopX === map.parallaxLoopX && held.loopY === map.parallaxLoopY) return held.names;
    const names = new Set();
    for (const layer of Reactor3D.parallaxGroundLayers($dataMap)) names.add(layer.name);
    if (map) this._rrGroundParallaxNames = { map, note: map.note, parallax: map.parallaxName, loopX: map.parallaxLoopX, loopY: map.parallaxLoopY, names };
    return names;
};

Spriteset_Map.prototype.keepReactor3DLightsOnTop = function() {
    const pass = this._reactor3dLights;
    const sprite = pass && pass.sprite;
    const parent = sprite && sprite.parent;
    if (!parent) return;
    const last = parent.children.length - 1;
    if (parent.children[last] !== sprite) parent.setChildIndex(sprite, last);
};

/**
 * Point the camera at what the map says it is showing.
 *
 * Not at the player. Following the player is what the map *usually* does, and
 * taking it as the rule welds the camera to them: Scroll Map, Set Zoom, and
 * every camera plugin move `displayX`/`displayY` and the zoom, and a 3D map
 * ignored all of it — the view simply would not leave the player's shoulder.
 *
 * `displayX`/`displayY` is the same number the 2D tilemap draws from, so the
 * two views agree about where the camera is by construction rather than by
 * being kept in step, and following the player still happens for free because
 * that is what moves the display in the first place.
 */
/**
 * Who else a wall must not hide: the visible followers, then the nearest
 * events that show a character, within reach of the player. The cutaway
 * takes a bounded few, so the nearest come first.
 */
Spriteset_Map.prototype.reactor3DCompany = function() {
    // Through the player's own eyes nobody is shown through a wall: the corridor opened for
    // someone behind it was a see-through band across the wall in front of the face.
    const mode = typeof Reactor3D !== "undefined" && Reactor3D.Camera && Reactor3D.Camera.currentState ? Reactor3D.Camera.currentState().mode : "";
    if (mode === "firstPerson") {
        const empty = this._rrCompanyEmpty || (this._rrCompanyEmpty = []);
        empty.length = 0;
        return empty;
    }
    const tick = typeof Graphics !== "undefined" ? Graphics.frameCount : -1;
    const px = $gamePlayer.x, py = $gamePlayer.y, pg = $gamePlayer._reactorGround;
    const cache = this._rrCompanyCache;
    if (cache && cache.map === $gameMap && cache.px === px && cache.py === py && cache.pg === pg && cache.mode === mode
        && tick >= 0 && tick >= cache.at && tick - cache.at < 4) {
        return cache.list;
    }
    const list = cache ? cache.list : [];
    list.length = 0;
    if ($gamePlayer.followers) for (const follower of $gamePlayer.followers().visibleFollowers()) list.push(follower);
    const reach = Reactor3D.CUTAWAY_COMPANY_REACH;
    const propBase = (typeof Reactor3D !== "undefined" && Reactor3D.PROP_EVENT_BASE) || 10000;
    const pairs = this._rrCompanyPairs || (this._rrCompanyPairs = []);
    pairs.length = 0;
    for (const event of $gameMap.events()) {
        if ((event._eventId || 0) >= propBase) continue;
        if (event.isTransparent() || (!event.characterName() && !event.tileId())) continue;
        const d = Math.abs(event.x - px) + Math.abs(event.y - py);
        if (d > reach) continue;
        // Someone a floor or more below (in the house whose roof the player stands on) is not shown through it.
        if (Number.isFinite(event._reactorGround) && Number.isFinite(pg)
            && pg - event._reactorGround > Reactor3D.CUTAWAY_COMPANY_BELOW) continue;
        pairs.push({ d, event });
    }
    if (pairs.length > 1) pairs.sort((a, b) => a.d - b.d);
    for (let i = 0; i < pairs.length; i++) list.push(pairs[i].event);
    this._rrCompanyCache = { map: $gameMap, px, py, pg, mode, at: tick, list };
    return list;
};

Spriteset_Map.prototype.updateReactor3DCamera = function() {
    const state = this._reactor3d;
    if (!state) return;
    // The camera module knows the modes, the map's default and the event
    // command; the display-following view below is what it does by default.
    const cameras = typeof RPGReactorCamera3D !== "undefined" ? RPGReactorCamera3D : null;
    if (cameras && cameras.update(this)) return;
    const focus = this.reactor3DCameraFocus();
    // The floor the player is on, in a house with two.
    const near = typeof $gamePlayer !== "undefined" && $gamePlayer ? $gamePlayer._reactorGround : undefined;
    const height = Reactor3D.viewGroundAt ? Reactor3D.viewGroundAt($dataMap, focus.x + 0.5, focus.y + 0.5, near)
        : Reactor3D.groundHeightAt($dataMap, focus.x + 0.5, focus.y + 0.5, near);
    // Zoom is a scale on the 2D screen, and a distance in three dimensions:
    // zooming in halves how far away the camera stands rather than making the
    // picture bigger, which is the same thing on a flat map and the right thing
    // on this one.
    const zoom = typeof $gameScreen !== "undefined" && $gameScreen
        && typeof $gameScreen.zoomScale === "function"
        ? Number($gameScreen.zoomScale()) || 1
        : 1;
    const settings = zoom === 1
        ? state.settings
        : Object.assign({}, state.settings, {
            distance: (state.settings.distance
                || Reactor3D.defaultCameraDistance(state.camera)) / zoom
        });
    Reactor3D.aimCamera(state.camera, { x: focus.x, y: height, z: focus.y }, settings);
};

// reactor_3d.js loads before the game classes exist, so its camera hooks
// (Game_Map.setup, the interpreter wait mode, the player’s flat sprite hidden in first
// person) and its plugin command are installed here, once everything they
// wrap is defined.
if (typeof Reactor3D !== "undefined" && Reactor3D.Camera) {
    Reactor3D.Camera.installHooks();
    Reactor3D.Camera.registerCommands();
    // Speech boots with the 3D core, before the scene and interpreter classes it hooks.
    if (Reactor3D.Speech) Reactor3D.Speech.install();
}
if (typeof Reactor3D !== "undefined" && Reactor3D.installPropHooks) Reactor3D.installPropHooks();

/**
 * The centre of what the map is displaying, in map coordinates.
 *
 * `displayX` is the left-hand edge, so half a screen is added to reach the
 * middle — the point the 2D view has at its centre, which is the point the 3D
 * camera should be looking at.
 */
Spriteset_Map.prototype.reactor3DCameraFocus = function() {
    if (typeof $gameMap === "undefined" || !$gameMap || !$gameMap.displayX) {
        return { x: $gamePlayer ? $gamePlayer._realX : 0,
                 y: $gamePlayer ? $gamePlayer._realY : 0 };
    }
    const wide = $gameMap.screenTileX ? $gameMap.screenTileX() : 0;
    const tall = $gameMap.screenTileY ? $gameMap.screenTileY() : 0;
    /*
     * Given as a cell index, because that is what `aimCamera` is given.
     *
     * It adds half a tile to whatever it receives, to turn the *corner* of a
     * character's cell into the middle of it. `displayX + screenTileX / 2` is
     * not a cell corner though — it is already the exact point at the centre of
     * the view — so handing it over as-is bought a second half tile and the
     * camera looked half a cell past the middle of the screen. On screen that
     * is everything sitting slightly left of where it belongs, by a margin just
     * small enough to doubt.
     */
    return {
        x: $gameMap.displayX() + wide / 2 - 0.5,
        y: $gameMap.displayY() + tall / 2 - 0.5
    };
};

Spriteset_Map.prototype.loadTileset = function() {
    this._tileset = $gameMap.tileset();
    if (this._tileset) {
        const bitmaps = [];
        const tilesetNames = this._tileset.tilesetNames;
        for (const name of tilesetNames) {
            bitmaps.push(ImageManager.loadTileset(name));
        }
        this._tilemap.setBitmaps(bitmaps);
        this._tilemap.flags = $gameMap.tilesetFlags();
        if (this._tilemap.setTileAnimation) this._tilemap.setTileAnimation(this._tileset.rrTileFrames, this._tileset.rrWater);
    }
};

Spriteset_Map.SKIP_3D_PROP_SPRITES = true;
Spriteset_Map.prototype.createCharacters = function() {
    this._characterSprites = [];
    const is3D = Spriteset_Map.SKIP_3D_PROP_SPRITES && typeof Reactor3D !== "undefined"
        && typeof $dataMap !== "undefined" && Reactor3D.isMap3D && Reactor3D.isMap3D($dataMap);
    const propBase = typeof Reactor3D !== "undefined" && Reactor3D.PROP_EVENT_BASE || 10000;
    const events = is3D && typeof $gameMap._authoredEventsList === "function" ? $gameMap._authoredEventsList() : $gameMap.events();
    for (let i = 0; i < events.length; i++) {
        const event = events[i];
        if (is3D && event._eventId >= propBase) continue;
        this._characterSprites.push(new Sprite_Character(event));
    }
    for (const vehicle of $gameMap.vehicles()) {
        this._characterSprites.push(new Sprite_Character(vehicle));
    }
    for (const follower of $gamePlayer.followers().reverseData()) {
        this._characterSprites.push(new Sprite_Character(follower));
    }
    this._characterSprites.push(new Sprite_Character($gamePlayer));
    for (const sprite of this._characterSprites) {
        this._tilemap.addChild(sprite);
    }
};

Spriteset_Map.prototype.createShadow = function() {
    this._shadowSprite = new Sprite();
    this._shadowSprite.bitmap = ImageManager.loadSystem("Shadow1");
    this._shadowSprite.anchor.x = 0.5;
    this._shadowSprite.anchor.y = 1;
    this._shadowSprite.z = 6;
    this._tilemap.addChild(this._shadowSprite);
};

Spriteset_Map.prototype.createDestination = function() {
    this._destinationSprite = new Sprite_Destination();
    this._destinationSprite.z = 9;
    this._tilemap.addChild(this._destinationSprite);
};

Spriteset_Map.prototype.createWeather = function() {
    this._weather = new Weather();
    this.addChild(this._weather);
};

Spriteset_Map.prototype.updateTileset = function() {
    if (this._tileset !== $gameMap.tileset()) {
        this.loadTileset();
        // Change Tileset on a 3D map: the flat tilemap redraws itself from the new sheets, and a 3D world was
        // built from the old ones. One that stands is built again (`retileReactor3D`); one still waiting for
        // its sheets is built from the new ones when they are in, as it is.
        if (this._reactor3d) this._reactor3dRetile = true;
    }
};

/**
 * The 3D world built again from the tileset the map has now, once its sheets are in; the world built from the
 * old ones is drawn until then. Asked each frame by `updateReactor3D` while a change is owed, and done once:
 * the same giving back and building as a menu closing, in a spriteset that stays. The models keep their place
 * in their animations (`pauseModelPlayback`), a battle, the lights and the camera find the new world as they
 * do then, and a video or picture shown in the world is put on it again.
 */
Spriteset_Map.prototype.retileReactor3D = function() {
    const state = this._reactor3d;
    if (!state) { this._reactor3dRetile = false; return; }
    // Not while its pieces are still being laid, nor while it is being handed over a border: the next frame.
    if (state.arrival || (Reactor3D.Neighbors && Reactor3D.Neighbors.crossing) || !this.isReactor3DTilesetReady()) return;
    this._reactor3dRetile = false;
    // Surfaces in the world hold the world they were put on: let go first, as when a spriteset is destroyed.
    const media = typeof RPGReactorMediaSurfaces !== "undefined" && RPGReactorMediaSurfaces ? RPGReactorMediaSurfaces.manager : null;
    if (media && media._spriteset === this && media.teardownRuntime) media.teardownRuntime("suspend");
    this.releaseReactor3D(true);
    this.createReactor3D();
};

Spriteset_Map.prototype.updateParallax = function() {
    if (this._parallaxName !== $gameMap.parallaxName()) {
        this._parallaxName = $gameMap.parallaxName();
        this._parallax.bitmap = ImageManager.loadParallax(this._parallaxName);
    }
    if (this._parallax.bitmap) {
        const bitmap = this._parallax.bitmap;
        this._parallax.origin.x = $gameMap.parallaxOx() % bitmap.width;
        this._parallax.origin.y = $gameMap.parallaxOy() % bitmap.height;
    }
};

Spriteset_Map.prototype.updateTilemap = function() {
    this._tilemap.origin.x = $gameMap.displayX() * $gameMap.tileWidth();
    this._tilemap.origin.y = $gameMap.displayY() * $gameMap.tileHeight();
    this.updateNeighborTilemaps();
};

/**
 * A 2D map's neighbors (its Beyond the Border sides): each one's ground is a tilemap of its own under this map's,
 * drawn where the view goes past the edge (Game_Map.reactorEdgeReach) and hidden while it does not. A neighbor is
 * read in the background as a 3D map's are (Reactor3D.Neighbors.request), from the moment the map is entered.
 * Its events are not drawn; the border is crossed as before.
 */
Spriteset_Map.prototype.updateNeighborTilemaps = function() {
    const R = typeof Reactor3D !== "undefined" ? Reactor3D : null;
    const held = this._rrNeighborTilemaps || (this._rrNeighborTilemaps = {});
    if (!R || !R.Neighbors || !R.neighborsOf || this._reactor3d || typeof $gameMap.reactorEdgeReach !== "function") {
        for (const side of Object.keys(held)) if (held[side]) held[side].tilemap.visible = false;
        return;
    }
    const tw = $gameMap.tileWidth(), th = $gameMap.tileHeight();
    const dx = $gameMap.displayX(), dy = $gameMap.displayY();
    for (const side of ["north", "east", "south", "west"]) {
        let entry = held[side];
        if (!$gameMap.reactorEdgeReach(side)) { if (entry) entry.tilemap.visible = false; continue; }
        if (!entry) {
            const at = R.neighborsOf($dataMap)[side];
            const record = at ? R.Neighbors.request(at.map) : null;
            // (Asked again on the next frame until it has been read.)
            if (!record || record.state !== "ready" || !record.map) continue;
            entry = held[side] = this.createNeighborTilemap(record.map, at, side);
            if (!entry) continue;
        }
        const past = side === "west" ? dx < 0 : side === "north" ? dy < 0
            : side === "east" ? dx + $gameMap.screenTileX() > $gameMap.width() : dy + $gameMap.screenTileY() > $gameMap.height();
        entry.tilemap.visible = past;
        if (past) {
            entry.tilemap.origin.x = (dx - entry.offset.x) * tw;
            entry.tilemap.origin.y = (dy - entry.offset.z) * th;
        }
    }
};

/** The ground of a neighboring map, as a tilemap of its own placed `offset` tiles from this map's first tile. */
Spriteset_Map.prototype.createNeighborTilemap = function(map, at, side) {
    const tileset = $dataTilesets && $dataTilesets[map.tilesetId];
    if (!tileset || !Array.isArray(map.data)) return null;
    const tilemap = new Tilemap();
    tilemap.tileWidth = $gameMap.tileWidth();
    tilemap.tileHeight = $gameMap.tileHeight();
    tilemap.setData(map.width, map.height, map.data);
    tilemap.setTileFlips(map.rrTileFlips);
    tilemap.setTileDecals(map.rrTileDecals);
    tilemap.setBitmaps(tileset.tilesetNames.map(name => ImageManager.loadTileset(name)));
    tilemap.flags = tileset.flags.slice();
    if (tilemap.setTileAnimation) tilemap.setTileAnimation(tileset.rrTileFrames, tileset.rrWater);
    tilemap.visible = false;
    // Under this map's ground and everything standing on it.
    const index = this._baseSprite.children.indexOf(this._tilemap);
    this._baseSprite.addChildAt(tilemap, index < 0 ? this._baseSprite.children.length : index);
    return { tilemap, mapId: at.map, offset: Reactor3D.Neighbors.offsetOf($dataMap, side, at, map.width, map.height) };
};

Spriteset_Map.prototype.updateShadow = function() {
    const airship = $gameMap.airship();
    this._shadowSprite.x = airship.shadowX();
    this._shadowSprite.y = airship.shadowY();
    this._shadowSprite.opacity = airship.shadowOpacity();
};

Spriteset_Map.HIDE_IDLE_WEATHER = true;
Spriteset_Map.prototype.updateWeather = function() {
    const type = $gameScreen.weatherType();
    const power = $gameScreen.weatherPower();
    this._weather.type = type;
    this._weather.power = power;
    if (Spriteset_Map.HIDE_IDLE_WEATHER) {
        const active = type !== "none" || power > 0 || (this._weather._dimmerSprite && this._weather._dimmerSprite.opacity > 0);
        if (active) {
            this._weather.visible = true;
            this._weather.renderable = true;
            this._rrWeatherIdle = 0;
        } else if (this._weather.visible) {
            if ((this._rrWeatherIdle = (this._rrWeatherIdle || 0) + 1) >= 2) {
                this._weather.visible = false;
                this._weather.renderable = false;
            }
        }
        if (!this._weather.visible) return;
    }
    this._weather.origin.x = $gameMap.displayX() * $gameMap.tileWidth();
    this._weather.origin.y = $gameMap.displayY() * $gameMap.tileHeight();
};

Spriteset_Map.prototype.updateBalloons = function() {
    for (const sprite of this._balloonSprites) {
        if (!sprite.isPlaying()) {
            this.removeBalloon(sprite);
        }
    }
    this.processBalloonRequests();
};

Spriteset_Map.prototype.processBalloonRequests = function() {
    for (;;) {
        const request = $gameTemp.retrieveBalloon();
        if (request) {
            this.createBalloon(request);
        } else {
            break;
        }
    }
};

Spriteset_Map.prototype.createBalloon = function(request) {
    const targetSprite = this.findTargetSprite(request.target);
    if (targetSprite) {
        const sprite = new Sprite_Balloon();
        sprite.targetObject = request.target;
        sprite.setup(targetSprite, request.balloonId);
        this._effectsContainer.addChild(sprite);
        this._balloonSprites.push(sprite);
    }
};

Spriteset_Map.prototype.removeBalloon = function(sprite) {
    this._balloonSprites.remove(sprite);
    this._effectsContainer.removeChild(sprite);
    if (sprite.targetObject.endBalloon) {
        sprite.targetObject.endBalloon();
    }
    sprite.destroy();
};

Spriteset_Map.prototype.removeAllBalloons = function() {
    for (const sprite of this._balloonSprites.clone()) {
        this.removeBalloon(sprite);
    }
};

Spriteset_Map.prototype.findTargetSprite = function(target) {
    return this._characterSprites.find(sprite => sprite.checkCharacter(target));
};

Spriteset_Map.prototype.animationBaseDelay = function() {
    return 0;
};

//-----------------------------------------------------------------------------
// Spriteset_Battle
//
// The set of sprites on the battle screen.

function Spriteset_Battle() {
    this.initialize(...arguments);
}

Spriteset_Battle.prototype = Object.create(Spriteset_Base.prototype);
Spriteset_Battle.prototype.constructor = Spriteset_Battle;

Spriteset_Battle.prototype.initialize = function() {
    Spriteset_Base.prototype.initialize.call(this);
    this._battlebackLocated = false;
};

Spriteset_Battle.prototype.loadSystemImages = function() {
    Spriteset_Base.prototype.loadSystemImages.call(this);
    ImageManager.loadSystem("Shadow2");
    ImageManager.loadSystem("Weapons1");
    ImageManager.loadSystem("Weapons2");
    ImageManager.loadSystem("Weapons3");
};

Spriteset_Battle.prototype.createLowerLayer = function() {
    Spriteset_Base.prototype.createLowerLayer.call(this);
    this.createBackground();
    this.createBattleback();
    this.createBattleField();
    this.createEnemies();
    this.createActors();
};

Spriteset_Battle.prototype.createBackground = function() {
    this._backgroundFilter = new PIXI.BlurFilter();
    this._backgroundSprite = new Sprite();
    this._backgroundSprite.bitmap = SceneManager.backgroundBitmap();
    this._backgroundSprite.filters = [this._backgroundFilter];
    this._baseSprite.addChild(this._backgroundSprite);
};

Spriteset_Battle.prototype.createBattleback = function() {
    this._back1Sprite = new Sprite_Battleback(0);
    this._back2Sprite = new Sprite_Battleback(1);
    this._baseSprite.addChild(this._back1Sprite);
    this._baseSprite.addChild(this._back2Sprite);
};

Spriteset_Battle.prototype.createBattleField = function() {
    const width = Graphics.boxWidth;
    const height = Graphics.boxHeight;
    const x = (Graphics.width - width) / 2;
    const y = (Graphics.height - height) / 2;
    this._battleField = new Sprite();
    this._battleField.setFrame(0, 0, width, height);
    this._battleField.x = x;
    this._battleField.y = y - this.battleFieldOffsetY();
    this._baseSprite.addChild(this._battleField);
    this._effectsContainer = this._battleField;
};

Spriteset_Battle.prototype.battleFieldOffsetY = function() {
    return 24;
};

Spriteset_Battle.prototype.update = function() {
    Spriteset_Base.prototype.update.call(this);
    this.updateActors();
    this.updateBattleback();
    this.updateAnimations();
};

Spriteset_Battle.prototype.updateBattleback = function() {
    if (!this._battlebackLocated) {
        this._back1Sprite.adjustPosition();
        this._back2Sprite.adjustPosition();
        this._battlebackLocated = true;
    }
};

Spriteset_Battle.prototype.createEnemies = function() {
    const enemies = $gameTroop.members();
    const sprites = [];
    for (const enemy of enemies) {
        sprites.push(new Sprite_Enemy(enemy));
    }
    sprites.sort(this.compareEnemySprite.bind(this));
    for (const sprite of sprites) {
        this._battleField.addChild(sprite);
    }
    this._enemySprites = sprites;
};

Spriteset_Battle.prototype.compareEnemySprite = function(a, b) {
    if (a.y !== b.y) {
        return a.y - b.y;
    } else {
        return b.spriteId - a.spriteId;
    }
};

Spriteset_Battle.prototype.createActors = function() {
    this._actorSprites = [];
    if ($gameSystem.isSideView()) {
        for (let i = 0; i < $gameParty.maxBattleMembers(); i++) {
            const sprite = new Sprite_Actor();
            this._actorSprites.push(sprite);
            this._battleField.addChild(sprite);
        }
    }
};

Spriteset_Battle.prototype.updateActors = function() {
    const members = $gameParty.battleMembers();
    for (let i = 0; i < this._actorSprites.length; i++) {
        this._actorSprites[i].setBattler(members[i]);
    }
};

Spriteset_Battle.prototype.findTargetSprite = function(target) {
    return this.battlerSprites().find(sprite => sprite.checkBattler(target));
};

Spriteset_Battle.prototype.battlerSprites = function() {
    return this._enemySprites.concat(this._actorSprites);
};

Spriteset_Battle.prototype.isEffecting = function() {
    return this.battlerSprites().some(sprite => sprite.isEffecting());
};

Spriteset_Battle.prototype.isAnyoneMoving = function() {
    return this.battlerSprites().some(sprite => sprite.isMoving());
};

Spriteset_Battle.prototype.isBusy = function() {
    return this.isAnimationPlaying() || this.isAnyoneMoving();
};

// A database-sidecar enemy renders as a live 3D model: its battler bitmap
// is an offscreen Three render refreshed here every frame. Wrapped after
// the class body above so the assignment lands on the final prototype.
const _reactorSpriteEnemyUpdate = Sprite_Enemy.prototype.update;
Sprite_Enemy.prototype.update = function() {
    _reactorSpriteEnemyUpdate.call(this);
    if (typeof Reactor3D !== "undefined" && Reactor3D.updateEnemyModelSprite) {
        Reactor3D.updateEnemyModelSprite(this);
    }
};

// A character shown as a 3D model needs no walking sheet on disk: the
// stale 2D characterName an actor kept from before going 3D would 404
// the map. Track the names so isImageChanged stays quiet, load nothing.
const _reactorSpriteCharacterUpdateBitmap = Sprite_Character.prototype.updateBitmap;
Sprite_Character.prototype.updateBitmap = function() {
    if (typeof Reactor3D !== "undefined" && Reactor3D.characterModelSpec && this._character
        && !this._character.tileId()) {
        // Whether the party is 2D or 3D comes from the async database
        // sidecar; until it answers, don't commit the player or a
        // follower to a sheet that may not exist. Leaving the tracked
        // names untouched keeps isImageChanged true, so this retries
        // every frame until the answer arrives.
        const isPartySprite =
            (typeof Game_Player !== "undefined" && this._character instanceof Game_Player)
            || (typeof Game_Follower !== "undefined" && this._character instanceof Game_Follower);
        if (isPartySprite && Reactor3D.isDatabaseSidecarReady && !Reactor3D.isDatabaseSidecarReady()) {
            if (!this.bitmap) this.bitmap = new Bitmap(1, 1);
            return;
        }
        if (Reactor3D.characterModelSpec(this._character)) {
            if (this._rrLook) this.clearReactorLook();
            this._tilesetId = $gameMap.tilesetId();
            this._tileId = 0;
            this._characterName = this._character.characterName();
            this._characterIndex = this._character.characterIndex();
            if (!this.bitmap) this.bitmap = new Bitmap(1, 1);
            return;
        }
    }
    // A battle unit with no picture or model of its own shows its record's look (below).
    if (this.updateReactorLook()) return;
    _reactorSpriteCharacterUpdateBitmap.call(this);
};

// A battler-slot actor binding renders the actor as a live 3D model in
// side view, the same way a bound enemy renders. The wrappers sit here,
// after every class body, for the same prototype-replacement reason.
const _reactorSpriteActorUpdate = Sprite_Actor.prototype.update;
Sprite_Actor.prototype.update = function() {
    _reactorSpriteActorUpdate.call(this);
    if (typeof Reactor3D !== "undefined" && Reactor3D.updateActorModelSprite) {
        Reactor3D.updateActorModelSprite(this);
    }
};

const _reactorSpriteActorUpdateBitmap = Sprite_Actor.prototype.updateBitmap;
Sprite_Actor.prototype.updateBitmap = function() {
    if (typeof Reactor3D !== "undefined" && Reactor3D.actorSlotSpec && this._actor
        && Reactor3D.actorSlotSpec(this._actor.actorId(), "battler")) {
        if (this._mainSprite && !this._mainSprite.bitmap) {
            this._mainSprite.bitmap = new Bitmap(1, 1);
        }
        return;
    }
    _reactorSpriteActorUpdateBitmap.call(this);
};

const _reactorSpriteActorUpdateFrame = Sprite_Actor.prototype.updateFrame;
Sprite_Actor.prototype.updateFrame = function() {
    const state = this._reactorBattler;
    if (state && state.ready) {
        // The model render is one full-bitmap frame, never motion cells.
        Sprite_Battler.prototype.updateFrame.call(this);
        this._mainSprite.setFrame(0, 0, state.size, state.size);
        this.setFrame(0, 0, state.size, state.size);
        return;
    }
    _reactorSpriteActorUpdateFrame.call(this);
};

// A bound enemy needs no battler art on disk: the model render owns the
// sprite's bitmap, so skip the stock image load entirely rather than
// fetch (or crash on) a file the project never shipped.
const _reactorSpriteEnemyUpdateBitmap = Sprite_Enemy.prototype.updateBitmap;
Sprite_Enemy.prototype.updateBitmap = function() {
    if (typeof Reactor3D !== "undefined" && Reactor3D.databaseModelSpec && this._enemy
        && Reactor3D.databaseModelSpec("enemies", this._enemy.enemyId())) {
        // Plugins freely read this.bitmap (state icon placement, overlays),
        // so hold an empty one until the model render replaces it.
        if (!this.bitmap) this.bitmap = new Bitmap(1, 1);
        if (!this._reactorVisibilityInit) {
            this._reactorVisibilityInit = true;
            this.initVisibility();
        }
        return;
    }
    _reactorSpriteEnemyUpdateBitmap.call(this);
};

//-----------------------------------------------------------------------------

// A live map scene can outlast its world: loading a save from a map-based
// title screen replaces $gameMap while the old scene still updates through
// its fade-out frames, and every plugin sprite keyed by map id (layer
// graphics, parallax stores) then reads the wrong map's data — a per-frame
// TypeError storm that stalls the scene transition. A spriteset serves
// exactly the map it was built for; once $gameMap moves on, it holds still
// until the new scene replaces it.
const _reactorSpritesetMapInitialize = Spriteset_Map.prototype.initialize;
Spriteset_Map.prototype.initialize = function() {
    this._reactorBuiltForMapId = typeof $gameMap !== "undefined" && $gameMap ? $gameMap.mapId() : 0;
    _reactorSpritesetMapInitialize.apply(this, arguments);
};

// Each priority set (a page's, or a command's) is counted, so the spriteset knows to look for sorted-above events again.
const _reactorSetPriorityType = Game_CharacterBase.prototype.setPriorityType;
Game_CharacterBase.prototype.setPriorityType = function(priorityType) {
    if (priorityType !== this._priorityType) Game_CharacterBase._rrPrioritySerial = (Game_CharacterBase._rrPrioritySerial || 0) + 1;
    return _reactorSetPriorityType.apply(this, arguments);
};

const _reactorSpritesetMapStaleUpdate = Spriteset_Map.prototype.update;
Spriteset_Map.prototype.update = function() {
    if (this._reactorBuiltForMapId && typeof $gameMap !== "undefined" && $gameMap
        && $gameMap.mapId() !== this._reactorBuiltForMapId) {
        return;
    }
    // The sorted-above events, looked up by every character sprite this frame.
    // One list for the spriteset's life, refilled in place.
    // On a 3D map with none, it is looked for again only when a priority is set (a page turned) or a sprite comes or goes.
    const sprites = this._characterSprites || [];
    const sorted = this._reactorSortedAbove || (this._reactorSortedAbove = []);
    const serial = Game_CharacterBase._rrPrioritySerial || 0;
    if (!this._reactor3d || this._rrHasSortedAbove !== false || this._rrSortedSerial !== serial || this._rrSortedCount !== sprites.length) {
        sorted.length = 0;
        for (let i = 0; i < sprites.length; i++) {
            const character = sprites[i]._character;
            if (character && character.isSortedAbovePriority && character.isSortedAbovePriority()) sorted.push(sprites[i]);
        }
        this._rrHasSortedAbove = sorted.length > 0;
        this._rrSortedSerial = serial;
        this._rrSortedCount = sprites.length;
    }
    _reactorSpritesetMapStaleUpdate.apply(this, arguments);
    // Where the sprites were just put, for the frames drawn between updates (Graphics.FramePacing.posed).
    if (typeof Graphics !== "undefined" && Graphics.FramePacing && Graphics.FramePacing.posed) Graphics.FramePacing.posed(this);
};

//-----------------------------------------------------------------------------
// A 3D battler's render target is GPU memory; it goes with its sprite. Kept at
// the end of the file: Sprite_Enemy's prototype is replaced above, and a
// wrapper installed earlier would wrap the wrong object.

(function() {
    if (typeof Sprite_Battler === "undefined") return;
    // Sprite_Battler has no destroy of its own: its parent's is asked for when called, so a plugin that
    // replaces Sprite.prototype.destroy after this file loads still runs for battlers.
    const _destroy = function() { return Object.getPrototypeOf(Sprite_Battler.prototype).destroy.apply(this, arguments); };
    Sprite_Battler.prototype.destroy = function() {
        if (typeof Reactor3D !== "undefined" && Reactor3D.releaseBattlerState) {
            Reactor3D.releaseBattlerState(this._reactorBattler);
            if (this._mainSprite) Reactor3D.releaseBattlerState(this._mainSprite._reactorBattler);
        }
        // A collapse still running when the scene ends owns one Texture per
        // shard, each subscribed to the battler source's resize event.
        if (this.destroyParticleCollapse) this.destroyParticleCollapse();
        return _destroy.apply(this, arguments);
    };
})();

// A character flash requested by Game_Interpreter.rrFlashCharacter: a blend
// colour that fades out over the flash's frames.
(function() {
    const _update = Sprite_Character.prototype.update;
    Sprite_Character.prototype.update = function() {
        _update.call(this);
        const f = this._character && this._character._rrFlash;
        if (!f) return;
        const t = f.duration / f.total;
        this.setBlendColor([f.color[0] | 0, f.color[1] | 0, f.color[2] | 0, Math.round((f.color[3] | 0) * t)]);
        f.duration--;
        if (f.duration <= 0) {
            this._character._rrFlash = null;
            this.setBlendColor([0, 0, 0, 0]);
        }
    };
})();

//-----------------------------------------------------------------------------
// Character sheets with their own frame count, named "Name[8F]" (as the 3D
// Character Builder exports them) or "Name[F8]" (the VX Ace Victor Engine
// Multi Frames convention). On by default; an explicit false rrMultiFrames
// in System.json restores three-frame cutting. An [NF] sheet has N frames per
// row, cycles 0..N-1 and rests on frame 0; with [8D] too, each of its eight
// blocks is N frames wide.
//-----------------------------------------------------------------------------

const _rrMultiPatternWidth = Sprite_Character.prototype.patternWidth;
Sprite_Character.prototype.patternWidth = function() {
    const n = this._tileId > 0 ? 0 : Game_CharacterBase.rrFramesOf(this._characterName);
    if (!n || !this.bitmap) return _rrMultiPatternWidth.call(this);
    return this._isBigCharacter ? this.bitmap.width / n : this.bitmap.width / (n * 4);
};

const _rrMultiBlockX = Sprite_Character.prototype.characterBlockX;
Sprite_Character.prototype.characterBlockX = function() {
    const n = Game_CharacterBase.rrFramesOf(this._characterName);
    if (!n) return _rrMultiBlockX.call(this);
    return this._isBigCharacter ? 0 : (this._character.characterIndex() % 4) * n;
};

//-----------------------------------------------------------------------------
// Character sheets tagged "[8D]" (ImageManager.isEightDirCharacter): eight
// blocks of 3 frames x 4 rows (N frames with [NF]), cut as an eight-character sheet whatever the
// "$" says. Blocks 0, 2 and 4 face down, left, right and up; the block to the
// right of each holds its diagonals, rows down-left, down-right, up-left and
// up-right. A character on block 0 shows block 2 while it dashes; on block 0,
// 2 or 4 it shows the block to the right while it faces or steps diagonally.
// Blocks 1, 3, 5, 6 and 7 show as chosen. A sheet without the tag is cut as
// it always was.
//-----------------------------------------------------------------------------

Sprite_Character.RR_DIAGONAL_ROW = Object.freeze({ 1: 0, 3: 1, 7: 2, 9: 3 });

/** The way a character faces among eight: the step it is taking, else the diagonal it last took, else its direction. */
Sprite_Character.rrFacing8 = function(character) {
    if (character.isDirectionFixed()) {
        // Held to its page's direction, a diagonal included.
        return character._rrPageDir8 && character._originalDirection === character.direction() ? character._rrPageDir8 : character.direction();
    }
    if (character.isMoving()) {
        const dx = character._x - character._realX, dy = character._y - character._realY;
        if (Math.abs(dx) > 0.001 && Math.abs(dy) > 0.001) return dy > 0 ? (dx > 0 ? 3 : 1) : (dx > 0 ? 9 : 7);
        if (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001) return character.direction();
    }
    const d8 = character._reactorDir8;
    return d8 === 1 || d8 === 3 || d8 === 7 || d8 === 9 ? d8 : character.direction();
};

/** Whether a character is dashing as it moves: the player, or a follower keeping up with a dashing player. */
Sprite_Character.rrRunning8 = function(character) {
    if (!character.isMoving()) return false;
    if (character.isDashing()) return true;
    return typeof Game_Follower !== "undefined" && character instanceof Game_Follower && !character._rrOrder
        && (!!character._rrRun || (typeof $gamePlayer !== "undefined" && !!$gamePlayer && $gamePlayer.isDashing()));
};

const _rr8DUpdateCharacterFrame = Sprite_Character.prototype.updateCharacterFrame;
Sprite_Character.prototype.updateCharacterFrame = function() {
    if (this._rr8DName !== this._characterName) {
        this._rr8DName = this._characterName;
        this._rr8DSheet = !!this._characterName && ImageManager.isEightDirCharacter(this._characterName);
    }
    this._rr8D = null;
    if (this._rr8DSheet) {
        const character = this._character, base = character.characterIndex();
        let block = base, row = -1;
        if (base === 0 || base === 2 || base === 4) {
            if (base === 0 && Sprite_Character.rrRunning8(character)) block = 2;
            const diagonal = Sprite_Character.RR_DIAGONAL_ROW[Sprite_Character.rrFacing8(character)];
            if (diagonal !== undefined) { block += 1; row = diagonal; }
        }
        this._rr8D = { block, row };
    }
    _rr8DUpdateCharacterFrame.call(this);
};

const _rr8DBlockX = Sprite_Character.prototype.characterBlockX;
Sprite_Character.prototype.characterBlockX = function() {
    return this._rr8D ? (this._rr8D.block % 4) * (Game_CharacterBase.rrFramesOf(this._characterName) || 3) : _rr8DBlockX.call(this);
};

const _rr8DBlockY = Sprite_Character.prototype.characterBlockY;
Sprite_Character.prototype.characterBlockY = function() {
    return this._rr8D ? Math.floor(this._rr8D.block / 4) * 4 : _rr8DBlockY.call(this);
};

const _rr8DPatternY = Sprite_Character.prototype.characterPatternY;
Sprite_Character.prototype.characterPatternY = function() {
    return this._rr8D && this._rr8D.row >= 0 ? this._rr8D.row : _rr8DPatternY.call(this);
};

//-----------------------------------------------------------------------------
// Character sheets tagged "[1D]" (ImageManager.isOneDirCharacter): one row per
// character, shown whichever way the character faces: a prop that looks the
// same from every side (a tree in the wind, a lamp). A "$" sheet is that one
// row; otherwise eight characters, four across and two down, a row each. With
// [NF] the row has N frames. [8D] wins over [1D].
//-----------------------------------------------------------------------------

/** Whether a sprite shows a [1D] sheet (and no [8D] one). */
Sprite_Character.prototype.rrOneDir = function() {
    if (this._rr1DName !== this._characterName) {
        this._rr1DName = this._characterName;
        this._rr1DSheet = !!this._characterName && !!ImageManager.isOneDirCharacter && ImageManager.isOneDirCharacter(this._characterName)
            && !ImageManager.isEightDirCharacter(this._characterName);
    }
    return this._tileId > 0 ? false : this._rr1DSheet;
};

const _rr1DPatternHeight = Sprite_Character.prototype.patternHeight;
Sprite_Character.prototype.patternHeight = function() {
    if (!this.bitmap || !this.rrOneDir()) return _rr1DPatternHeight.call(this);
    return this._isBigCharacter ? this.bitmap.height : this.bitmap.height / 2;
};

const _rr1DBlockY = Sprite_Character.prototype.characterBlockY;
Sprite_Character.prototype.characterBlockY = function() {
    if (!this.rrOneDir()) return _rr1DBlockY.call(this);
    return this._isBigCharacter ? 0 : Math.floor(this._character.characterIndex() / 4);
};

const _rr1DPatternY = Sprite_Character.prototype.characterPatternY;
Sprite_Character.prototype.characterPatternY = function() {
    return this.rrOneDir() ? 0 : _rr1DPatternY.call(this);
};

//-----------------------------------------------------------------------------
// The look of a battle unit with no picture of its own. Such an event is
// never invisible (ReactorFight.eventLook, by the rule in
// reactor_fight_look.js): it stands as its record's character sheet, as an
// enemy's battler picture, or as a plain figure in its side's color. A sheet
// is cut and walked like an event's own. A picture or a figure is one frame,
// its art trimmed and fit to the tiles a unit's picture takes and drawn once
// into a bitmap of that size; a 3D scene's billboard reads the larger copy
// kept beside it. These pictures are held apart from ImageManager's cache: a
// picture whose file is missing makes its unit a plain figure, never a load
// error.
//-----------------------------------------------------------------------------

const ReactorLookPictures = {
    // The longest side of the copy a 3D scene's billboard is drawn from, in pixels.
    FULL_MAX: 512,
    // The width of a plain figure's larger copy, in pixels.
    FIGURE_WIDE: 256,
    _entries: new Map(),
    _byLook: new WeakMap(),

    /** The pictures of a look of kind "picture" or "figure": { state: "loading" | "ready" | "failed", full, ... }. */
    of(look) {
        let entry = this._byLook.get(look);
        if (entry && this._entries.get(entry.key) === entry) return entry;
        entry = look.kind === "picture" ? this.picture(look.folder, look.name, look.hue) : this.figure(look.color);
        this._byLook.set(look, entry);
        return entry;
    },

    /** A plain figure in a color: ready at once. */
    figure(color) {
        const key = "figure:" + color;
        let entry = this._entries.get(key);
        if (!entry) {
            const rule = ReactorFightLook, wide = this.FIGURE_WIDE, tall = Math.round(wide * rule.TILES_TALL / rule.TILES_WIDE);
            const full = new Bitmap(wide, tall);
            rule.drawFigure(full.context, 0, 0, wide, tall, color);
            full._baseTexture.update();
            entry = { key, state: "ready", figure: true, color, hue: 0, source: null, full, flats: new Map() };
            this._entries.set(key, entry);
        }
        return entry;
    },

    /** A battler picture from img/<folder>, its hue turned: loading until its file has been read. */
    picture(folder, name, hue) {
        const key = folder + "/" + name + ":" + hue;
        let entry = this._entries.get(key);
        if (!entry) {
            const encoded = "img/" + folder + "/" + Utils.encodeURI(name);
            const explicit = (ImageManager._imageExtensions || []).some(extension => encoded.toLowerCase().endsWith(extension));
            const url = explicit ? encoded : encoded + ".png";
            entry = { key, state: "loading", figure: false, color: "", hue, source: Bitmap.load(url, explicit ? [url + ".png"] : []), full: null, flats: new Map() };
            this._entries.set(key, entry);
        }
        return entry;
    },

    /** Whether an entry's pictures can be drawn; a loading one is looked at again. */
    ready(entry) {
        if (entry.state !== "loading") return entry.state === "ready";
        const source = entry.source;
        if (source.isError() || source._degradedToBlank) this.fail(entry);
        else if (source.isReady()) this.bake(entry);
        return entry.state === "ready";
    },

    fail(entry) {
        const source = entry.source, watched = Bitmap._loadWatchList;
        entry.state = "failed";
        entry.source = null;
        if (!source) return;
        // Nothing waits for it any more: it is not tried again, and it is nobody's load error.
        const at = watched ? watched.indexOf(source) : -1;
        if (at >= 0) watched.splice(at, 1);
        source.destroy();
    },

    /** The loaded file becomes the picture a unit stands as: its margin cut off, its hue turned, no larger than FULL_MAX. */
    bake(entry) {
        const source = entry.source, rule = ReactorFightLook;
        try {
            const width = source.width, height = source.height, context = source.context;
            const pixels = context.getImageData(0, 0, width, height);
            const box = rule.trim(pixels.data, width, height);
            if (!box) { this.fail(entry); return; }
            if (entry.hue) { rule.rotateHue(pixels.data, entry.hue); context.putImageData(pixels, 0, 0); }
            // A creature drawn high over its shadow stands just over it (ReactorFightLook.art).
            const art = rule.art(pixels.data, width, box);
            const scale = Math.min(1, this.FULL_MAX / Math.max(art.width, art.height));
            const full = new Bitmap(Math.max(1, Math.round(art.width * scale)), Math.max(1, Math.round(art.height * scale)));
            const target = full.context;
            target.imageSmoothingEnabled = true;
            target.imageSmoothingQuality = "high";
            rule.drawArt(target, source.canvas, box, art, full.width, full.height);
            full._baseTexture.update();
            entry.full = full;
            entry.state = "ready";
            entry.source = null;
            source.destroy();
        } catch (error) {
            console.warn("A unit's battler picture could not be read; it stands as a plain figure.", error);
            this.fail(entry);
        }
    },

    /** The picture at `width` by `height` pixels: what the sprite of a unit shows on the map. */
    flat(entry, width, height) {
        const key = width * 8192 + height;
        let bitmap = entry.flats.get(key);
        if (!bitmap) {
            bitmap = new Bitmap(width, height);
            const context = bitmap.context;
            if (entry.figure) {
                ReactorFightLook.drawFigure(context, 0, 0, width, height, entry.color);
            } else {
                context.imageSmoothingEnabled = true;
                context.imageSmoothingQuality = "high";
                context.drawImage(entry.full.canvas, 0, 0, entry.full.width, entry.full.height, 0, 0, width, height);
            }
            bitmap._baseTexture.update();
            entry.flats.set(key, bitmap);
        }
        return bitmap;
    },

    /** Every picture goes, with the 3D scene's copy of it: when the game drops its images (a new map). */
    clear() {
        const sheets = typeof Reactor3D !== "undefined" && Reactor3D ? Reactor3D._sheetTextures : null;
        for (const entry of this._entries.values()) {
            if (entry.source) this.fail(entry);
            if (entry.full) {
                const sheet = sheets ? sheets.get(entry.full) : null;
                if (sheet && sheet.texture && sheet.texture.dispose) sheet.texture.dispose();
                entry.full.destroy();
            }
            for (const flat of entry.flats.values()) flat.destroy();
            entry.flats.clear();
            entry.full = null;
            entry.state = "failed";
        }
        this._entries.clear();
    }
};

const _reactorLookImageClear = ImageManager.clear;
ImageManager.clear = function() {
    _reactorLookImageClear.call(this);
    ReactorLookPictures.clear();
};

/**
 * Shows a battle unit that has no picture of its own as its record's look.
 * True when the look is this sprite's picture: the event's own (empty) sheet
 * is then not asked for.
 */
Sprite_Character.prototype.updateReactorLook = function() {
    const character = this._character;
    const fight = typeof ReactorFight !== "undefined" ? ReactorFight : null;
    const look = fight && fight.eventLook && character && typeof character.event === "function" && !character.tileId() && !character.characterName()
        ? fight.eventLook(character) : null;
    const kind = look ? look.kind : "";
    if (kind !== "character" && kind !== "picture" && kind !== "figure") {
        if (this._rrLook) this.clearReactorLook();
        return false;
    }
    const state = this._rrLook || (this._rrLook = {
        look: null, sheet: false, shown: false, entry: null, full: null, frame: { x: 0, y: 0, width: 0, height: 0 }, wide: 0, tall: 0, tileWidth: 0, tileHeight: 0
    });
    if (kind === "character") {
        if (state.look !== look) {
            state.look = look; state.sheet = true; state.shown = true; state.entry = null; state.full = null;
            this._tileId = 0;
            this._characterName = look.characterName;
            this._characterIndex = look.characterIndex;
            // The stock step loads the sheet by that name, with whatever a plugin keeps per sheet (its frame count).
            this.setCharacterBitmap();
        }
        return true;
    }
    const pictures = ReactorLookPictures;
    let entry = pictures.of(look);
    // A picture whose file is not there: the plain figure.
    if (!pictures.ready(entry) && entry.state === "failed") entry = pictures.figure(look.color);
    const shown = entry.state === "ready";
    const tileWidth = $gameMap.tileWidth(), tileHeight = $gameMap.tileHeight();
    if (state.look === look && state.entry === entry && state.shown === shown && state.tileWidth === tileWidth && state.tileHeight === tileHeight && this.bitmap) return true;
    state.look = look; state.sheet = false; state.entry = entry; state.shown = shown; state.tileWidth = tileWidth; state.tileHeight = tileHeight;
    this._tileId = 0;
    this._characterName = "";
    this._characterIndex = 0;
    // The stock step for an event with no sheet first: what a plugin keeps per sheet is then set, and the bitmap is the empty one.
    this.setCharacterBitmap();
    if (!shown) {
        // Still being read: nothing to show for these frames.
        state.full = null;
        return true;
    }
    // A typed size makes the picture that many tiles wide.
    const sized = typeof Reactor3D !== "undefined" && Reactor3D.eventSizeAt && typeof $dataMap !== "undefined" && $dataMap ? Reactor3D.eventSizeAt($dataMap, character.eventId()) : null;
    const fit = ReactorFightLook.fit(entry.full.width, entry.full.height, tileWidth, tileHeight, sized ? sized[0] : 1);
    state.full = entry.full;
    state.frame.width = entry.full.width; state.frame.height = entry.full.height;
    state.wide = fit.width / tileWidth; state.tall = fit.height / tileHeight;
    this.bitmap = pictures.flat(entry, fit.width, fit.height);
    return true;
};

/** The event shows its own picture again (it changed page, was given a picture, or is no unit any more). */
Sprite_Character.prototype.clearReactorLook = function() {
    this._rrLook = null;
    // The stock path reads the event's picture afresh.
    this._tilesetId = -1;
};

// A unit's look is cut as its kind asks. A picture or a figure is one frame, whole, set here and not through the
// sheet's own frame functions: a plugin that replaces those (its own frame counts) has no say in a picture that is
// no sheet. A record's sheet is cut by the stock step and whatever wraps or replaces its parts, once, from the
// record's block of the sheet.
const _rrLookIsEmpty = Sprite_Character.prototype.isEmptyCharacter;
Sprite_Character.prototype.isEmptyCharacter = function() {
    const look = this._rrLook;
    return look ? !look.shown : _rrLookIsEmpty.call(this);
};

const _rrLookPatternWidth = Sprite_Character.prototype.patternWidth;
Sprite_Character.prototype.patternWidth = function() {
    const look = this._rrLook;
    return look && !look.sheet ? this.bitmap.width : _rrLookPatternWidth.call(this);
};

const _rrLookPatternHeight = Sprite_Character.prototype.patternHeight;
Sprite_Character.prototype.patternHeight = function() {
    const look = this._rrLook;
    return look && !look.sheet ? this.bitmap.height : _rrLookPatternHeight.call(this);
};

const _rrLookUpdateFrame = Sprite_Character.prototype.updateFrame;
Sprite_Character.prototype.updateFrame = function() {
    const look = this._rrLook;
    if (!look) { _rrLookUpdateFrame.call(this); return; }
    if (!look.sheet) {
        const width = this.bitmap.width, height = this.bitmap.height;
        const depth = this._bushDepth > 0 ? Math.min(this._bushDepth, height) : 0;
        this.updateHalfBodySprites();
        if (depth > 0 && this._upperBody && this._lowerBody) {
            this._upperBody.setFrame(0, 0, width, height - depth);
            this._lowerBody.setFrame(0, height - depth, width, depth);
            this.setFrame(0, 0, 0, height);
        } else {
            this.setFrame(0, 0, width, height);
        }
        return;
    }
    // The step cuts the block the character's index names. The event has no picture, so its own index names
    // nothing: for the length of the step it is the record's, and the frame (with its halves in a bush) is cut
    // once, where it belongs. A sheet of one character has no blocks, and the step asks for none.
    const character = this._character, own = character._characterIndex, index = look.look.characterIndex;
    if (own === index) { _rrLookUpdateFrame.call(this); return; }
    character._characterIndex = index;
    try {
        _rrLookUpdateFrame.call(this);
    } finally {
        character._characterIndex = own;
    }
};

// A sprite parked off screen skips its bitmap step, and a 3D scene still stands its billboard up wherever the
// camera sees it. A unit's look is kept up for a parked sprite too: a picture that was still being read when the
// sprite was parked is shown when it arrives, a side that changes repaints the figure, and a unit that falls or
// is given a picture of its own stops standing as its record. A parked sprite with no look is asked on the look's
// beat, each event on its own frame of it, whether its event has become a unit (a page turned by a switch).
const _rrLookUpdate = Sprite_Character.prototype.update;
Sprite_Character.prototype.update = function() {
    if (this._rrCulled && (this._rrLook || this.isReactorLookBeat())) this.updateReactorLook();
    _rrLookUpdate.call(this);
};

/** Whether this is the frame of the look's beat on which this sprite's event is asked what it stands as. */
Sprite_Character.prototype.isReactorLookBeat = function() {
    const character = this._character;
    if (!character || typeof character.eventId !== "function" || typeof ReactorFight === "undefined" || !ReactorFight) return false;
    return (Graphics.frameCount + character.eventId()) % (ReactorFight.LOOK_BEAT || 12) === 0;
};
