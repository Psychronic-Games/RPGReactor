//=============================================================================
// reactor_screen_fx.js - Screen texts, named sprites and particle effects
//=============================================================================
// Three script-driven screen features, all kept in $gameScreen so they save:
//
//   $gameScreen.rrWriteText(id, x, y, text, fixed, color, pictureId) and the
//   rrAppendLine / rrAppendText / rrChangeText / rrMoveText / rrRemoveText /
//   rrRemoveAllTexts family draw text at a screen position (or, fixed, a map
//   position) in the window font, in a text colour of the window skin, with
//   \V[n], \N[n], \P[n], \G and \C[n] codes. A text belongs to a picture:
//   it shows while that picture does, just above it and at its opacity.
//
//   $gameScreen.rrSpriteAdd(name, image, blend, layer, x, y, scale, angle, z)
//   and the rrSprite* family are pictures addressed by name instead of
//   number, on one of 2003 1.12's map layers as pictures are (1 over the
//   parallax, 2-6 among the tiles and characters, 7-8 with the pictures,
//   9 over the windows, 10 over those, none over all) with a z order within
//   it (lower in front), a map binding that scrolls with the map, eased moves,
//   scales, opacity, rotation and colour fades.
//
//   $gameScreen.rrPfxCreate(name, "burst" | "stream") and the rrPfx*
//   family define particle effects (texture, amount, velocity, angle,
//   colours, growth, timeout, gravity, layer) and burst or stream them at a
//   point. Live particles are not saved; the definitions are.
//
// The RPG Maker 2000/2003 importer targets these for the DynRPG text,
// sprite and particle-effect plugins, but they are ordinary engine features.

(function() {
    "use strict";

    const EASING = { linear: 0, in: 1, out: 2, inout: 3 };
    function easingType(name) {
        const n = String(name || "linear").toLowerCase().replace(/\s+/g, "");
        if (/in\/out|inout/.test(n)) return EASING.inout;
        if (/out$/.test(n)) return EASING.out;
        if (/in$/.test(n)) return EASING.in;
        return EASING.linear;
    }
    const msToFrames = ms => Math.max(1, Math.round((Number(ms) || 0) * 60 / 1000));
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

    // ---- state on Game_Screen ---------------------------------------------------

    const _clear = Game_Screen.prototype.clear;
    Game_Screen.prototype.clear = function() {
        _clear.call(this);
        this._rrTexts = {};
        this._rrTextRev = 0;
        this._rrSpriteIds = {};
        this._rrSpriteNext = 101;
        this._rrParticles = {};
        this._rrParticleBursts = [];
    };

    Game_Screen.prototype.maxPictures = function() {
        const limit = typeof $dataSystem !== "undefined" && $dataSystem && $dataSystem.advanced && $dataSystem.advanced.picturesUpperLimit;
        return Math.max(100, Number(limit) || 0);
    };

    // ---- screen texts ----------------------------------------------------------------

    Game_Screen.prototype.rrTexts = function() { return this._rrTexts || (this._rrTexts = {}); };
    Game_Screen.prototype.rrText = function(id) { return this.rrTexts()[String(id)] || null; };
    Game_Screen.prototype._rrTouchText = function(t) { t.rev = (this._rrTextRev = (this._rrTextRev || 0) + 1); };

    Game_Screen.prototype.rrWriteText = function(id, x, y, text, fixed, color, layer) {
        const t = { x: Number(x) || 0, y: Number(y) || 0, lines: [String(text ?? "")], fixed: fixed === true || fixed === "fixed", color: Number(color) || 0, layer: Number(layer) || 0, rev: 0 };
        this.rrTexts()[String(id)] = t;
        this._rrTouchText(t);
    };
    Game_Screen.prototype.rrAppendLine = function(id, text) { const t = this.rrText(id); if (t) { t.lines.push(String(text ?? "")); this._rrTouchText(t); } };
    Game_Screen.prototype.rrAppendText = function(id, text) { const t = this.rrText(id); if (t) { t.lines[t.lines.length - 1] = (t.lines[t.lines.length - 1] || "") + String(text ?? ""); this._rrTouchText(t); } };
    Game_Screen.prototype.rrChangeText = function(id, text, color) { const t = this.rrText(id); if (t) { t.lines = [String(text ?? "")]; if (color !== undefined && color !== null && color !== "end") t.color = Number(color) || 0; this._rrTouchText(t); } };
    Game_Screen.prototype.rrMoveText = function(id, x, y) { const t = this.rrText(id); if (t) { t.x = Number(x) || 0; t.y = Number(y) || 0; } };
    Game_Screen.prototype.rrRemoveText = function(id) { delete this.rrTexts()[String(id)]; this._rrTextRev = (this._rrTextRev || 0) + 1; };
    Game_Screen.prototype.rrRemoveAllTexts = function() { this._rrTexts = {}; this._rrTextRev = (this._rrTextRev || 0) + 1; };
    Game_Screen.prototype.rrTextAlign = function(id, align) { const t = this.rrText(id); if (t) { t.align = /center|right/i.test(String(align)) ? String(align).toLowerCase() : "left"; this._rrTouchText(t); } };

    /** The window text codes a screen text understands, with \C[n] left in place for the drawer. */
    function expandCodes(text) {
        let s = String(text || "");
        for (let i = 0; i < 4; i++) {
            const before = s;
            s = s.replace(/\\V\[(\d+)\]/gi, (_, n) => String($gameVariables.value(Number(n))));
            s = s.replace(/\\N\[(\d+)\]/gi, (_, n) => { const a = $gameActors.actor(Number(n)); return a ? a.name() : ""; });
            s = s.replace(/\\P\[(\d+)\]/gi, (_, n) => { const a = $gameParty.members()[Number(n) - 1]; return a ? a.name() : ""; });
            s = s.replace(/\\G/g, TextManager.currencyUnit);
            // the text plugin's own: \i[n] / \I[n] an item's name / description (an imported 2003 item id lives in
            // one of the three tables), \t[n] / \T[n] a skill's, \x[id] another screen text's first line
            s = s.replace(/\\([iI])\[(\d+)\]/g, (_, c, n) => { const it = $dataItems[n] || $dataWeapons[n] || $dataArmors[n]; return it ? (c === "i" ? it.name : it.description) : ""; });
            s = s.replace(/\\([tT])\[(\d+)\]/g, (_, c, n) => { const sk = $dataSkills[n]; return sk ? (c === "t" ? sk.name : sk.description) : ""; });
            s = s.replace(/\\[xX]\[([^\]]*)\]/g, (_, id) => { const t = $gameScreen.rrText(id); return t ? String(t.lines[0] ?? "") : ""; });
            if (s === before) break;
        }
        return s.replace(/\\\\/g, "\\");
    }

    function Sprite_RRText() { this.initialize(...arguments); }
    Sprite_RRText.prototype = Object.create(Sprite.prototype);
    Sprite_RRText.prototype.constructor = Sprite_RRText;
    Sprite_RRText.prototype.initialize = function(id) {
        Sprite.prototype.initialize.call(this);
        this._textId = id;
        this._rev = -1;
        this._values = "";
    };
    Sprite_RRText.prototype.redraw = function(t) {
        const fontSize = $gameSystem.mainFontSize ? $gameSystem.mainFontSize() : 26;
        const lineHeight = fontSize + 2;   // the text plugin stacks lines at the glyph height plus 2
        const lines = t.lines.map(expandCodes);
        const fontFace = $gameSystem.mainFontFace ? $gameSystem.mainFontFace() : "sans-serif";
        // One measuring bitmap for every text; a text whose \V[n] counts down redraws often.
        const measure = Sprite_RRText._measure || (Sprite_RRText._measure = new Bitmap(1, 1));
        measure.fontFace = fontFace;
        measure.fontSize = fontSize;
        let width = 1;
        for (const line of lines) width = Math.max(width, measure.measureTextWidth(line.replace(/\\C\[\d+\]/gi, "")) + 4);
        const bitmap = new Bitmap(Math.ceil(width), Math.max(1, lines.length * lineHeight));
        bitmap.fontFace = fontFace;
        bitmap.fontSize = fontSize;
        bitmap.outlineWidth = Math.min(2, bitmap.outlineWidth);
        lines.forEach((line, row) => {
            const plainWidth = measure.measureTextWidth(line.replace(/\\C\[\d+\]/gi, ""));
            let x = t.align === "center" ? Math.round((width - plainWidth) / 2) : t.align === "right" ? Math.round(width - plainWidth) : 0, color = t.color;   // lines line up inside the box
            for (const part of line.split(/(\\C\[\d+\])/i)) {
                const m = /^\\C\[(\d+)\]$/i.exec(part);
                if (m) { color = Number(m[1]); continue; }
                if (!part) continue;
                bitmap.textColor = ColorManager.textColor(clamp(color, 0, 31));
                const w = bitmap.measureTextWidth(part);
                bitmap.drawText(part, x, row * lineHeight, w + 4, lineHeight, "left");
                x += w;
            }
        });
        const old = this.bitmap;
        this.bitmap = bitmap;
        if (old) old.destroy();
        this._values = lines.join("\n") + "|" + t.color;
        // Only a line with a text code can change without a new revision (a variable, a name, another text).
        this._hasCodes = t.lines.some(line => String(line).includes("\\"));
    };
    // The text's bitmap is this sprite's own: it goes with the sprite when the scene ends (as Sprite_Timer's
    // does), not when the garbage collector gets to it.
    Sprite_RRText.prototype.destroy = function(options) {
        if (this.bitmap) this.bitmap.destroy();
        Sprite.prototype.destroy.call(this, options);
    };
    Sprite_RRText.prototype.update = function() {
        Sprite.prototype.update.call(this);
        const t = $gameScreen.rrText(this._textId);
        if (!t) { this.visible = false; return; }
        // A text belongs to a picture (the plugin's last argument): it shows while that picture is shown,
        // just above it and at its opacity, so fading the picture fades the text. 0 is no picture.
        const owner = t.layer > 0 ? $gameScreen.picture(t.layer) : null;
        if (t.layer > 0 && !owner) { this.visible = false; return; }
        this.visible = true;
        this.opacity = owner ? owner.opacity() : 255;
        if (t.rev !== this._rev || (this._hasCodes && t.lines.map(expandCodes).join("\n") + "|" + t.color !== this._values)) {
            this._rev = t.rev;
            this.redraw(t);
        }
        // "center" puts the text's middle on x and "right" its end; the plugin's 2 px drop stays
        const shift = t.align === "center" ? Math.round(this.bitmap.width / 2) : t.align === "right" ? this.bitmap.width : 0;
        // "fixed" fixes the text to the map, so it scrolls with it; otherwise it stays on the screen.
        if (!t.fixed || !$gameMap || typeof $gameMap.displayX !== "function" || !(SceneManager._scene instanceof Scene_Map)) { this.x = t.x - shift; this.y = t.y + 2; }
        else { this.x = Math.round(t.x - $gameMap.displayX() * $gameMap.tileWidth()) - shift; this.y = Math.round(t.y - $gameMap.displayY() * $gameMap.tileHeight()) + 2; }
        this.z = this._rrZ !== undefined ? this._rrZ : t.layer;
    };

    // ---- named sprites over pictures --------------------------------------------------

    function spriteState(picture) { return picture._rrSprite || (picture._rrSprite = { layer: 0, mapBound: false, colorTween: null, tone: null }); }

    Game_Screen.prototype.rrSpriteId = function(name, create) {
        const key = String(name);
        const ids = this._rrSpriteIds || (this._rrSpriteIds = {});
        if (ids[key]) return ids[key];
        if (!create) return 0;
        // Named sprites take the slots above the game's own pictures: 101 up when the project
        // has room (advanced.picturesUpperLimit), else the upper half of whatever there is.
        const max = this.maxPictures();
        const configured = typeof $dataSystem !== "undefined" && $dataSystem && $dataSystem.advanced && Number($dataSystem.advanced.rrNamedSpriteBase);
        const first = configured && configured < max ? configured : max > 200 ? 101 : Math.max(1, Math.floor(max / 2) + 1);
        let next = this._rrSpriteNext && this._rrSpriteNext >= first && this._rrSpriteNext <= max ? this._rrSpriteNext : first;
        const used = new Set(Object.values(ids));
        for (let tries = 0; tries <= max - first; tries++) {
            const id = next;
            next = next >= max ? first : next + 1;
            if (!used.has(id)) { ids[key] = id; this._rrSpriteNext = next; return id; }
        }
        // Every slot is taken: a game that names sprites by a counter leaves faded ones behind, so the
        // oldest one that is invisible and done moving gives up its slot.
        for (const [name, id] of Object.entries(ids)) {
            const p = this.picture(id);
            if (!p || (p.opacity() <= 0 && !p._rrTweening())) { this.erasePicture(id); delete ids[name]; ids[key] = id; return id; }
        }
        return 0;
    };
    Game_Screen.prototype.rrSpritePicture = function(name) { const id = this.rrSpriteId(name, false); return id ? this.picture(id) : null; };

    /** The picture file a sprite names: the plugin's "Picture/…" or "Picture 2/…" root folders are the pictures folder. */
    function pictureName(image) {
        let n = String(image || "").replace(/\\/g, "/").replace(/\.(png|bmp|xyz|jpe?g|gif)$/i, "");
        n = n.replace(/^\/?Picture\//i, "");
        return n;
    }
    const BLEND = { mix: 0, normal: 0, add: 1, additive: 1, multiply: 2, screen: 3, sub: 2 };

    Game_Screen.prototype.rrSpriteAdd = function(name, image, blend, layer, x, y, scale, angle, z) {
        const id = this.rrSpriteId(name, true);
        if (!id) return;
        const s = scale === undefined || scale === null || scale === "" || isNaN(Number(scale)) ? 100 : Number(scale);   // 0 is a real start size: sprites grow in from it
        this.showPicture(id, pictureName(image), 1, Number(x) || 0, Number(y) || 0, s, s, 255, BLEND[String(blend || "mix").toLowerCase()] || 0);
        const picture = this.picture(id);
        picture._angle = Number(angle) || 0;
        const st = spriteState(picture);
        st.layer = Number(layer) || 0;
        st.z = Number(z) || 0;
        st.mapBound = false;
        st.tone = null;
        st.colorTween = null;
    };
    Game_Screen.prototype.rrSpriteRemove = function(name) {
        const id = this.rrSpriteId(name, false);
        if (id) { this.erasePicture(id); delete this._rrSpriteIds[String(name)]; }
    };
    Game_Screen.prototype.rrSpriteRemoveAll = function() { for (const name of Object.keys(this._rrSpriteIds || {})) this.rrSpriteRemove(name); };
    Game_Screen.prototype.rrSpriteBind = function(name, target) {
        const p = this.rrSpritePicture(name);
        if (!p) return;
        const st = spriteState(p);
        st.mapBound = target === "map" || (typeof target === "number" && target > 0);
    };
    Game_Screen.prototype.rrSpriteZ = function(name, z) { const p = this.rrSpritePicture(name); if (p) spriteState(p).z = Number(z) || 0; };
    Game_Screen.prototype.rrSpriteLayer = function(name, layer) { const p = this.rrSpritePicture(name); if (p) spriteState(p).layer = Number(layer) || 0; };
    Game_Screen.prototype.rrSpriteImage = function(name, image) {
        const p = this.rrSpritePicture(name);
        if (p) p._name = pictureName(image);
    };
    // The plugin moves, scales and fades a sprite on separate clocks: a fade keeps running under a
    // later move. Each property tweens on its own, outside the picture's single MZ move.
    const TARGET = { x: "_targetX", y: "_targetY", scaleX: "_targetScaleX", scaleY: "_targetScaleY", opacity: "_targetOpacity" };
    function setTween(p, key, target, ms, easing) {
        const frames = msToFrames(ms);
        const tw = p._rrTweens || (p._rrTweens = {});
        tw[key] = { start: p["_" + key], target, whole: frames, left: frames, easing: easingType(easing) };
    }
    function ease(t, type) {   // MZ's calcEasing, exponent 2
        const easeIn = x => x * x, easeOut = x => 1 - (1 - x) * (1 - x);
        switch (type) { case 1: return easeIn(t); case 2: return easeOut(t); case 3: return t < 0.5 ? easeIn(t * 2) / 2 : easeOut(t * 2 - 1) / 2 + 0.5; default: return t; }
    }
    Game_Picture.prototype._rrStepTweens = function() {
        const tw = this._rrTweens;
        if (!tw) return;
        for (const key of Object.keys(tw)) {
            const t = tw[key];
            t.left--;
            this["_" + key] = t.left <= 0 ? t.target : t.start + (t.target - t.start) * ease(1 - t.left / t.whole, t.easing);
            this[TARGET[key]] = this["_" + key];
            if (t.left <= 0) delete tw[key];
        }
    };
    Game_Picture.prototype._rrTweening = function() { return !!this._rrTweens && Object.keys(this._rrTweens).length > 0; };
    Game_Screen.prototype.rrSpriteOpacity = function(name, opacity) { const p = this.rrSpritePicture(name); if (p) setTween(p, "opacity", clamp(Number(opacity) || 0, 0, 255), 0); };
    Game_Screen.prototype.rrSpriteOpacityTo = function(name, opacity, ms, easing) { const p = this.rrSpritePicture(name); if (p) setTween(p, "opacity", clamp(Number(opacity) || 0, 0, 255), ms, easing); };
    // The x and y moves run on their own clocks: a move on one axis (null, or an offset of 0) leaves the other
    // travelling, so Deep 8's rabbit hops (move by 0, -60) on its way across to the hero (move x to).
    const given = (v) => v !== null && v !== undefined;
    Game_Screen.prototype.rrSpriteMoveTo = function(name, x, y, ms, easing) { const p = this.rrSpritePicture(name); if (p) { if (given(x)) setTween(p, "x", Number(x) || 0, ms, easing); if (given(y)) setTween(p, "y", Number(y) || 0, ms, easing); } };
    Game_Screen.prototype.rrSpriteMoveBy = function(name, dx, dy, ms, easing) { const p = this.rrSpritePicture(name); if (p) { if (Number(dx)) setTween(p, "x", p._x + Number(dx), ms, easing); if (Number(dy)) setTween(p, "y", p._y + Number(dy), ms, easing); } };
    Game_Screen.prototype.rrSpriteScaleTo = function(name, sx, sy, ms, easing) { const p = this.rrSpritePicture(name); if (p) { if (sx !== null && sx !== undefined) setTween(p, "scaleX", Number(sx) || 0, ms, easing); if (sy !== null && sy !== undefined) setTween(p, "scaleY", Number(sy) || 0, ms, easing); } };
    // A sprite's angle turns clockwise, as a picture's does, but rotating *by* a positive amount turns it
    // counter-clockwise (settled against Deep 8's shipped player: its trees fall right at -90, and the
    // halves of a tree tilted by -50 are added at angle 50).
    Game_Screen.prototype.rrSpriteRotateBy = function(name, degrees, ms, easing) {
        const p = this.rrSpritePicture(name);
        if (!p) return;
        const state = p.reactorPictureState ? p.reactorPictureState() : null;
        const frames = msToFrames(ms);
        if (state) state.angleTween = { start: p._angle, target: p._angle - (Number(degrees) || 0), duration: frames, whole: frames, easing: easingType(easing) };
        else p._angle -= Number(degrees) || 0;
    };
    /** Turn to an absolute angle (clockwise, as rrSpriteAdd's), going "cw" or "ccw" the short way round the circle in that direction. */
    Game_Screen.prototype.rrSpriteRotateTo = function(name, direction, degrees, ms, easing) {
        const p = this.rrSpritePicture(name);
        if (!p) return;
        const ccw = /^cc/i.test(String(direction));
        let target = Number(degrees) || 0;
        const turn = ((target - p._angle) % 360 + 360) % 360;   // clockwise distance, 0-359
        target = p._angle + (ccw ? (turn === 0 ? 0 : turn - 360) : turn);
        const state = p.reactorPictureState ? p.reactorPictureState() : null;
        const frames = msToFrames(ms);
        if (state && frames > 1) state.angleTween = { start: p._angle, target, duration: frames, whole: frames, easing: easingType(easing) };
        else p._angle = target;
    };
    Game_Screen.prototype.rrSpriteBlend = function(name, blend) { const p = this.rrSpritePicture(name); if (p) p._blendMode = BLEND[String(blend || "mix").toLowerCase()] || 0; };
    Game_Screen.prototype.rrSpriteRotateForever = function(name, direction, msPerTurn) {
        const id = this.rrSpriteId(name, false);
        if (!id) return;
        const frames = msToFrames(msPerTurn || 1000);
        const sign = /^c?cw?w$/i.test(String(direction)) && /^cc|cww/i.test(String(direction)) ? -1 : 1;
        this.rotatePicture(id, sign * (360 / frames) * 2);
    };
    Game_Screen.prototype.rrSpriteRotateStop = function(name) { const id = this.rrSpriteId(name, false); if (id) this.rotatePicture(id, 0); };
    /** Colour as the plugin gives it, a 2003 picture colour: r, g, b and sat in percent, 100 unchanged (most of Deep 8's calls reset with 100, 100, 100, 100) → an MZ tone. */
    function toneOf(r, g, b, sat) {
        const t = v => clamp(Math.round(((v === undefined || v === null || isNaN(Number(v)) ? 100 : Number(v)) - 100) * 2.55), -255, 255);
        const gray = sat === undefined || sat === null || isNaN(Number(sat)) ? 0 : clamp(Math.round((100 - Number(sat)) * 2.55), 0, 255);
        return [t(r), t(g), t(b), gray];
    }
    Game_Screen.prototype.rrSpriteColor = function(name, r, g, b, sat) { const id = this.rrSpriteId(name, false); if (id) this.tintPicture(id, toneOf(r, g, b, sat), 1); };
    Game_Screen.prototype.rrSpriteColorTo = function(name, r, g, b, sat, ms) { const id = this.rrSpriteId(name, false); if (id) this.tintPicture(id, toneOf(r, g, b, sat), msToFrames(ms)); };
    Game_Screen.prototype.rrSpritePosition = function(name, variableX, variableY) {
        const p = this.rrSpritePicture(name);
        if (variableX) $gameVariables.setValue(Number(variableX), p ? Math.round(p.x()) : 0);
        if (variableY) $gameVariables.setValue(Number(variableY), p ? Math.round(p.y()) : 0);
    };

    // Sprite_Picture: map binding and layer placement.
    const _Sprite_Picture_updatePosition = Sprite_Picture.prototype.updatePosition;
    Sprite_Picture.prototype.updatePosition = function() {
        _Sprite_Picture_updatePosition.apply(this, arguments);
        const p = this.picture();
        const st = p && p._rrSprite;
        if (st && st.mapBound && $gameMap && SceneManager._scene instanceof Scene_Map) {
            this.x -= Math.round($gameMap.displayX() * $gameMap.tileWidth());
            this.y -= Math.round($gameMap.displayY() * $gameMap.tileHeight());
        }
        // Pixel art lands on whole pixels, as the old engines place it (EasyRPG centres with width / 2 in
        // integers): a centred picture of odd size otherwise sits half a pixel off and its rows double or
        // drop, which reads as blur next to window text (Deep 8's 320x77 "Shift: Info" bar).
        if (this.rotation === 0 && $dataSystem && $dataSystem.advanced && $dataSystem.advanced.pixelatedRendering === true) {
            const left = this.x - this.anchor.x * this.width, top = this.y - this.anchor.y * this.height;
            this.x += Math.round(left) - left;
            this.y += Math.round(top) - top;
        }
    };

    // Map layers of 2003 1.12, shared by pictures and named sprites (EasyRPG's GetPriorityForMapLayer, the
    // sprite plugin's settled against Deep 8's shipped player): 1 with the panorama, 2 over the lower tiles,
    // 3 under characters, 4 with the player, 5 over the upper tiles, 6 over flying characters, 7 the pictures,
    // 8 over them (animations), 9 over the windows, 10 over those (timers); 0 is not shown on the map.
    // A sprite never given a layer is over all of them (11). Within a layer a picture is ordered by id x 10
    // and a sprite by its z, a lower z in front: the title's letters (z 5) cover the glows behind them (z 13),
    // and patched to z 1 the glows cover the letters.
    function spriteLayer(layer) { const n = Math.floor(Number(layer) || 0); return n < 1 || n > 10 ? 11 : n; }
    const legacyPictureLayers = () => !!(typeof $dataSystem !== "undefined" && $dataSystem && $dataSystem.rrPictureLayers);
    /** The map layer a picture draws on, or null to leave it where MZ puts it. */
    function mapLayerOf(p) {
        if (p._rrSprite) return spriteLayer(p._rrSprite.layer);
        if (p._rrMapLayer !== undefined) return p._rrMapLayer;
        return legacyPictureLayers() ? 7 : null;
    }
    function layerZ(n) {
        if (n === 1) return "panorama";
        if (n >= 2 && n <= 6) return { 2: 0.5, 3: 1.5, 4: 3.5, 5: 4.5, 6: 5.5 }[n];
        if (n >= 9) return "top";
        return null;   // 7 and 8: the picture container
    }

    Game_Screen.prototype.rrPictureLayer = function(id, mapLayer, battleLayer) {
        const p = this.picture(id);
        if (!p) return;
        p._rrMapLayer = Math.max(0, Math.min(10, Number(mapLayer) || 0));
        p._rrBattleLayer = Math.max(0, Math.min(5, Number(battleLayer) || 0));
    };
    const _Game_Picture_show = Game_Picture.prototype.show;
    Game_Picture.prototype.show = function() {
        _Game_Picture_show.apply(this, arguments);
        this._rrMapLayer = undefined;
        this._rrBattleLayer = undefined;
    };
    /** Whether a picture is shown where the party is: 2003 1.12 keeps a picture without a battle layer out of battles. */
    function pictureShownHere(p) {
        if ($gameParty.inBattle()) return p._rrSprite ? true : p._rrBattleLayer !== undefined ? p._rrBattleLayer > 0 : !legacyPictureLayers();
        const layer = mapLayerOf(p);
        return layer === null || layer > 0;
    }
    const _Sprite_Picture_updateLayer = Sprite_Picture.prototype.update;
    Sprite_Picture.prototype.update = function() {
        _Sprite_Picture_updateLayer.apply(this, arguments);
        const p = this.picture();
        if (p && this.visible && !pictureShownHere(p)) this.visible = false;
    };

    const _Spriteset_Map_update = Spriteset_Map.prototype.update;
    Spriteset_Map.prototype.update = function() {
        _Spriteset_Map_update.call(this);
        this._rrPlaceLayeredPictures();
        this._rrUpdateTexts();
        this._rrUpdateParticles();
    };
    const _Spriteset_Battle_update = Spriteset_Battle.prototype.update;
    Spriteset_Battle.prototype.update = function() {
        _Spriteset_Battle_update.call(this);
        this._rrUpdateTexts();
        this._rrUpdateParticles();
    };

    /** A holder just over the parallax and under the tiles for layer 1, created on first use. */
    Spriteset_Map.prototype._rrUnderParallaxLayer = function() {
        if (!this._rrUnderParallax) {
            this._rrUnderParallax = new Sprite();
            const at = this._parallax && this._parallax.parent === this._baseSprite ? this._baseSprite.getChildIndex(this._parallax) + 1 : 0;
            this._baseSprite.addChildAt(this._rrUnderParallax, at);
        }
        return this._rrUnderParallax;
    };
    /** A holder over the scene's windows for layer 9 and sprites never given a layer. */
    Spriteset_Map.prototype._rrTopLayer = function() {
        // the spriteset's own scene, never SceneManager._scene: while the map hands over to a menu the
        // current scene is already the menu, and the map's pictures must not follow into it
        const scene = this.parent;
        this._rrTop = this._rrTop || new Sprite();
        if (!scene) return this._rrTop;
        const windows = scene._windowLayer && scene._windowLayer.parent === scene ? scene.getChildIndex(scene._windowLayer) : scene.children.length - 1;
        if (this._rrTop.parent !== scene) scene.addChildAt(this._rrTop, Math.min(scene.children.length, windows + 1));
        else if (scene.getChildIndex(this._rrTop) !== windows + 1 && scene.getChildIndex(this._rrTop) < windows) scene.setChildIndex(this._rrTop, windows);
        return this._rrTop;
    };
    Spriteset_Map.prototype._rrPlaceLayeredPictures = function() {
        if (!this._pictureContainer || !this._tilemap) return;
        const container = this._pictureContainer, tilemap = this._tilemap;
        if (container.__rrUpdatesChildren === false && !this._rrHasLayeredPics) return;
        const all = (this._rrPictureSprites || (this._rrPictureSprites = container.children.filter(c => c instanceof Sprite_Picture || c instanceof Sprite_PictureSlot)));
        let moved = null;
        let anyLayered = false;
        // Indexed: runs every frame, and allocates nothing while no picture moves.
        for (let i = 0; i < all.length; i++) {
            const sprite = all[i];
            const p = sprite.picture();
            if (!p || !p.name()) continue;
            const layer = mapLayerOf(p);
            if (layer === null || layer === 0) continue;
            anyLayered = true;
            const slot = layerZ(layer);
            const want = slot === "panorama" ? this._rrUnderParallaxLayer() : slot === "top" ? this._rrTopLayer() : typeof slot === "number" ? tilemap : container;
            // a picture is ordered by id x 10, a sprite by its own z (a lower z in front), both within their layer
            const order = p._rrSprite ? -(Number(p._rrSprite.z) || 0) : (sprite._pictureId || 0) * 10;
            const wantZ = typeof slot === "number" ? slot + order / 1e6 : layer * 1e6 + order;
            if (sprite.parent !== want) { if (sprite.parent) sprite.parent.removeChild(sprite); want.addChild(sprite); (moved || (moved = new Set())).add(want); }
            if (sprite.z !== wantZ) { sprite.z = wantZ; (moved || (moved = new Set())).add(want); }
        }
        this._rrHasLayeredPics = anyLayered;
        if (!moved) return;
        for (const holder of moved) {
            if (holder === tilemap) { if (typeof tilemap._sortChildren === "function") tilemap._sortChildren(); }
            else holder.children.sort(byPictureZ);
        }
    };
    /** Pictures and sprites in a holder: by z, then picture id. */
    const byPictureZ = (a, b) => ((a.z || 0) - (b.z || 0)) || ((a._pictureId || 0) - (b._pictureId || 0));

    /** Whether an object has any own key, without listing them. */
    const hasAny = (object) => {
        for (const key in object) if (Object.prototype.hasOwnProperty.call(object, key)) return true;
        return false;
    };

    // Texts live in their own container above the pictures.
    Spriteset_Base.prototype._rrUpdateTexts = function() {
        // Every game runs this each frame; most never write a screen text.
        if (!hasAny($gameScreen._rrTexts) && !hasAny(this._rrTextSprites)) return;
        if (!this._rrTextContainer) {
            this._rrTextContainer = new Sprite();
            this._rrTextSprites = {};
            const parent = this._pictureContainer ? this._pictureContainer.parent : this;
            parent.addChild(this._rrTextContainer);
            if (this._pictureContainer) parent.setChildIndex(this._rrTextContainer, parent.getChildIndex(this._pictureContainer) + 1);
        }
        const texts = $gameScreen.rrTexts();
        for (const id of Object.keys(texts)) {
            if (!this._rrTextSprites[id]) { const s = new Sprite_RRText(id); this._rrTextSprites[id] = s; this._rrTextContainer.addChild(s); }
        }
        for (const id of Object.keys(this._rrTextSprites)) {
            if (!texts[id]) {
                const gone = this._rrTextSprites[id];
                if (gone.parent) gone.parent.removeChild(gone);
                delete this._rrTextSprites[id];
                if (gone.bitmap) gone.bitmap.destroy();
                gone.destroy();
            }
        }
        // A text draws just over the picture it belongs to, wherever that picture's layer put it (EasyRPG leaves
        // room at each picture's priority for the text plugin): Deep 8's title pages would otherwise sit under
        // the layer-10 black they fade in from.
        const layered = legacyPictureLayers();
        const pictures = this._rrPictureSprites || (this._pictureContainer ? this._pictureContainer.children : []);
        const resort = new Set();
        for (const id of Object.keys(this._rrTextSprites)) {
            const sprite = this._rrTextSprites[id], t = texts[id];
            const owner = layered && t && t.layer > 0 ? pictures.find(p => p._pictureId === t.layer) : null;
            const parent = owner && owner.parent ? owner.parent : this._rrTextContainer;
            sprite._rrZ = parent === this._rrTextContainer ? undefined : owner.z + (parent === this._tilemap ? 1e-7 : 1);
            if (sprite.parent !== parent) { if (sprite.parent) sprite.parent.removeChild(sprite); parent.addChild(sprite); resort.add(parent); }
            if (sprite._rrZ !== undefined && sprite.z !== sprite._rrZ) { sprite.z = sprite._rrZ; resort.add(parent); }
        }
        this._rrTextContainer.children.sort((a, b) => ((a.z || 0) - (b.z || 0)) || (String(a._textId) < String(b._textId) ? -1 : 1));
        for (const parent of resort) {
            if (parent === this._rrTextContainer) continue;
            if (parent === this._tilemap) { if (typeof parent._sortChildren === "function") parent._sortChildren(); }
            else parent.children.sort((a, b) => ((a.z || 0) - (b.z || 0)) || ((a._pictureId || 0) - (b._pictureId || 0)));
        }
    };

    // ---- particle effects --------------------------------------------------------------------

    const PFX_DEFAULT = () => ({ type: "burst", texture: "", amount: 50, simul: 2, velocity: [30, 30], angle: [0, 360], color0: [100, 100, 100], color1: [100, 100, 100], growth: [1, 1], randomPos: [0, 0], timeout: [30, 0], layer: 0, gravity: null, acceleration: null, interval: 1, screenRelative: false, generating: "standard", radius: 30, randomRadius: 0, streams: {}, tick: 0 });
    Game_Screen.prototype.rrPfx = function(name) { return (this._rrParticles || (this._rrParticles = {}))[String(name)] || null; };
    Game_Screen.prototype.rrPfxCreate = function(name, type) {
        const e = PFX_DEFAULT();
        e.type = String(type || "burst").toLowerCase() === "stream" ? "stream" : "burst";
        if (e.type === "stream") { e.amount = 10; e.simul = 1; }
        (this._rrParticles || (this._rrParticles = {}))[String(name)] = e;
    };
    Game_Screen.prototype.rrPfxDestroy = function(name) { if (this._rrParticles) delete this._rrParticles[String(name)]; };
    Game_Screen.prototype.rrPfxDestroyAll = function() { this._rrParticles = {}; };
    Game_Screen.prototype.rrPfxExists = function(name, switchId) { const has = !!this.rrPfx(name); if (switchId) $gameSwitches.setValue(Number(switchId), has); return has; };
    /** One setting: texture, amount, simul, velocity, angle, color0, color1, growth, randomPos, timeout, layer, gravity, screenRelative, generating, radius, randomRadius. */
    Game_Screen.prototype.rrPfxSet = function(name, key, ...values) {
        const e = this.rrPfx(name);
        if (!e) return;
        const nums = values.map(v => (typeof v === "number" ? v : Number(v)));
        switch (key) {
            case "texture": e.texture = pictureName(values[0]); break;
            case "amount": e.amount = Math.max(0, nums[0] || 0); break;
            case "simul": e.simul = Math.max(1, nums[0] || 1); break;
            case "velocity": e.velocity = [nums[0] || 0, nums[1] || 0]; break;
            case "angle": e.angle = [nums[0] || 0, nums[1] === undefined || isNaN(nums[1]) ? 360 : nums[1]]; break;
            case "color0": e.color0 = [nums[0] || 0, nums[1] || 0, nums[2] || 0]; break;
            case "color1": e.color1 = [nums[0] || 0, nums[1] || 0, nums[2] || 0]; break;
            case "growth": e.growth = [Number.isFinite(nums[0]) ? nums[0] : 1, Number.isFinite(nums[1]) ? nums[1] : 1]; break;   // 0 is a real size: Yavar-5's rocks and flames grow from nothing
            case "randomPos": e.randomPos = [nums[0] || 0, nums[1] || 0]; break;
            case "timeout": e.timeout = [Math.max(1, nums[0] || 30), nums[1] || 0]; break;
            case "layer": e.layer = nums[0] || 0; break;
            case "gravity": e.gravity = [nums[0] || 0, nums[1] || 0]; break;
            case "acceleration": e.acceleration = [nums[0] || 0, nums[1] || 0, nums[2] || 0]; break;
            case "interval": e.interval = Math.max(1, nums[0] || 1); break;
            case "screenRelative": e.screenRelative = values[0] === true || String(values[0]).toLowerCase() === "true"; break;
            case "generating": e.generating = String(values[0]).toLowerCase() === "radial" ? "radial" : "standard"; break;
            case "radius": e.radius = nums[0] || 0; break;
            case "randomRadius": e.randomRadius = nums[0] || 0; break;
            default: break;
        }
    };
    Game_Screen.prototype.rrPfxBurst = function(name, x, y) { if (this.rrPfx(name)) (this._rrParticleBursts || (this._rrParticleBursts = [])).push({ name: String(name), x: Number(x) || 0, y: Number(y) || 0 }); };
    Game_Screen.prototype.rrPfxStart = function(name, stream, x, y) { const e = this.rrPfx(name); if (e) e.streams[String(stream)] = { x: Number(x) || 0, y: Number(y) || 0 }; };
    Game_Screen.prototype.rrPfxStop = function(name, stream) { const e = this.rrPfx(name); if (e) delete e.streams[String(stream)]; };
    Game_Screen.prototype.rrPfxStopAll = function(name) { const e = this.rrPfx(name); if (e) e.streams = {}; };
    Game_Screen.prototype.rrPfxSetPosition = function(name, stream, x, y) { const e = this.rrPfx(name); const s = e && e.streams[String(stream)]; if (s) { s.x = Number(x) || 0; s.y = Number(y) || 0; } };

    const rand = (spread) => (Math.random() * 2 - 1) * spread;
    function spawn(effect, ox, oy, layer) {
        const particles = [];
        for (let i = 0; i < effect.amount; i++) {
            let x = ox, y = oy, dir;
            if (effect.generating === "radial") {
                const a = (effect.angle[0] + rand(effect.angle[1] / 2)) * Math.PI / 180;
                const r = effect.radius + rand(effect.randomRadius);
                x += Math.cos(a) * r; y -= Math.sin(a) * r; dir = a;
            } else {
                x += rand(effect.randomPos[0]); y += rand(effect.randomPos[1]);
                dir = (effect.angle[0] + rand(effect.angle[1] / 2)) * Math.PI / 180;
            }
            const speed = (effect.velocity[0] + rand(effect.velocity[1])) / 60;
            particles.push({ x, y, vx: Math.cos(dir) * speed, vy: -Math.sin(dir) * speed, age: 0, life: effect.timeout[0] + effect.timeout[1], delay: effect.timeout[1], effect, layer });
        }
        return particles;
    }

    Spriteset_Base.prototype._rrUpdateParticles = function() {
        if (!this._rrParticleSprites) {
            this._rrParticleHolders = {};
            this._rrParticles = [];
            this._rrParticleSprites = [];
        }
        // Every game runs this each frame; most never start an effect.
        const pending = $gameScreen._rrParticleBursts;
        if (!this._rrParticles.length && !this._rrParticlesShown && !(pending && pending.length) && !hasStream($gameScreen._rrParticles)) return;
        this._rrParticlesShown = true;
        // A burst or stream point is on the screen when it fires; an effect that is not screen-relative then
        // stays where it was on the map while the view moves (so it is stored in map pixels).
        const onMap = SceneManager._scene instanceof Scene_Map && $gameMap;
        const dx = onMap ? Math.round($gameMap.displayX() * $gameMap.tileWidth()) : 0, dy = onMap ? Math.round($gameMap.displayY() * $gameMap.tileHeight()) : 0;
        const at = (e, x, y) => (e.screenRelative ? [x, y] : [x + dx, y + dy]);
        const bursts = $gameScreen._rrParticleBursts || [];
        while (bursts.length) {
            const b = bursts.shift();
            const e = $gameScreen.rrPfx(b.name);
            if (e && e.type === "burst") this._rrParticles.push(...spawn(e, ...at(e, b.x, b.y), e.layer));
        }
        for (const e of Object.values($gameScreen._rrParticles || {})) {
            if (e.type !== "stream") continue;
            e.tick = (e.tick || 0) + 1;
            if (e.tick % Math.max(1, e.interval || 1) !== 0) continue;
            for (const s of Object.values(e.streams)) { const one = Object.assign({}, e, { amount: Math.max(1, Math.round(e.amount)) }); this._rrParticles.push(...spawn(one, ...at(e, s.x, s.y), e.layer)); }
        }
        const live = [];
        for (const p of this._rrParticles) {
            p.age++;
            if (p.age > p.life) continue;
            if (p.effect.gravity) { const g = p.effect.gravity[0] * Math.PI / 180, s = p.effect.gravity[1] / 600; p.vx += Math.cos(g) * s; p.vy -= Math.sin(g) * s; }
            if (p.effect.acceleration) { const [ax, ay, str] = p.effect.acceleration; const ddx = ax - p.x, ddy = ay - p.y, d = Math.max(1, Math.hypot(ddx, ddy)); p.vx += ddx / d * str / 600; p.vy += ddy / d * str / 600; }
            p.x += p.vx; p.y += p.vy;
            live.push(p);
        }
        this._rrParticles = live.length > 6000 ? live.slice(live.length - 6000) : live;
        // The frame after the last one dies still runs, to hide the sprites.
        if (!this._rrParticles.length) this._rrParticlesShown = false;
        while (this._rrParticleSprites.length < this._rrParticles.length) { const s = new Sprite(); s.anchor.x = 0.5; s.anchor.y = 0.5; this._rrParticleSprites.push(s); }
        // One picture lookup per texture a frame, not one per particle: thousands of live particles each
        // rebuilt the same URL through the loader every frame.
        let textures = null;
        this._rrParticleSprites.forEach((sprite, i) => {
            const p = this._rrParticles[i];
            if (!p) { if (sprite.parent) sprite.parent.removeChild(sprite); sprite.visible = false; return; }
            const wantParent = this._rrParticleHolder(p.layer);
            if (sprite.parent !== wantParent) { if (sprite.parent) sprite.parent.removeChild(sprite); wantParent.addChild(sprite); }
            sprite.visible = true;
            const e = p.effect;
            let bitmap;
            if (e.texture) {
                textures = textures || new Map();
                bitmap = textures.get(e.texture);
                if (!bitmap) { bitmap = ImageManager.loadPicture(e.texture); textures.set(e.texture, bitmap); }
            } else bitmap = this._rrParticleDot();
            if (sprite.bitmap !== bitmap) sprite.bitmap = bitmap;
            const t = Math.max(0, Math.min(1, p.age / Math.max(1, p.life)));
            const size = e.growth[0] + (e.growth[1] - e.growth[0]) * t;
            sprite.scale.x = sprite.scale.y = size;
            // colours are 0-255 multipliers of the texture, so 100 draws it at 39%: measured against the shipped
            // Deep 8 player, whose "RetardHorns" spore cloud (20 -> 100 over a particle's life) settles at 13% of
            // the texture's colour where a percent reading gave 37%. A tint only darkens; 255 draws unchanged.
            const c0 = e.color0, c1 = e.color1;
            const r = Math.round(clamp(Math.round(c0[0] + (c1[0] - c0[0]) * t), 0, 255));
            const g = Math.round(clamp(Math.round(c0[1] + (c1[1] - c0[1]) * t), 0, 255));
            const b = Math.round(clamp(Math.round(c0[2] + (c1[2] - c0[2]) * t), 0, 255));
            sprite.tint = (r << 16) | (g << 8) | b;
            sprite.opacity = p.age <= p.delay ? 255 : Math.round(255 * (1 - (p.age - p.delay) / Math.max(1, e.timeout[0])));
            sprite.x = e.screenRelative ? p.x : p.x - dx;
            sprite.y = e.screenRelative ? p.y : p.y - dy;
        });
    };
    /**
     * The holder a particle layer draws in: the same map layers as sprites and pictures (EasyRPG's particle
     * plugin), with an unset layer (0) over everything, so Deep 8's engine exhaust shows over its ship and
     * the rocks of Yavar-5 fly over the planet. In battle every layer shares one holder over the pictures.
     */
    const hasStream = (effects) => {
        // A stream stopped (rrPfxStop) keeps its settings and has no points left: nothing to run for.
        for (const name in effects) {
            const e = effects[name];
            if (e && e.type === "stream") for (const id in e.streams) return true;
        }
        return false;
    };
    const destroySpriteset = Spriteset_Base.prototype.destroy;
    Spriteset_Base.prototype.destroy = function(options) {
        // The sprites waiting for a particle hang in no layer, so nothing else would destroy them; their textures
        // listen to pictures that outlive the scene.
        for (const sprite of this._rrParticleSprites || []) if (!sprite.parent && !sprite.destroyed) sprite.destroy();
        this._rrParticleSprites = null;
        destroySpriteset.call(this, options);
        this._rrDot?.destroy();
        this._rrDot = null;
    };
    Spriteset_Base.prototype._rrParticleHolder = function(layer) {
        const n = this._tilemap ? spriteLayer(layer) : 0;
        let holder = this._rrParticleHolders[n];
        // Layers 9 and up sit in the top layer, which stays in this spriteset's own scene: already there, nothing to do
        // (this runs once per live particle per frame; re-adding and sorting each time cost thousands of sorts a frame).
        if (holder && holder.parent && (n < 9 || (holder.parent === this._rrTop && this._rrTop.parent && this._rrTop.parent === this.parent))) return holder;
        holder = holder || (this._rrParticleHolders[n] = new Sprite());
        if (!this._tilemap) { this.addChild(holder); return holder; }
        const slot = layerZ(n);
        const parent = slot === "panorama" ? this._rrUnderParallaxLayer() : slot === "top" ? this._rrTopLayer() : typeof slot === "number" ? this._tilemap : this._pictureContainer;
        holder.z = typeof slot === "number" ? slot + 0.9 : n * 1e6 + 9e5;   // over the sprites and pictures of its layer
        parent.addChild(holder);
        if (parent === this._tilemap) { if (typeof parent._sortChildren === "function") parent._sortChildren(); }
        else parent.children.sort((a, b) => ((a.z || 0) - (b.z || 0)) || ((a._pictureId || 0) - (b._pictureId || 0)));
        return holder;
    };
    Spriteset_Base.prototype._rrParticleDot = function() {
        if (!this._rrDot) { this._rrDot = new Bitmap(4, 4); this._rrDot.fillAll("#ffffff"); }
        return this._rrDot;
    };
})();

// ---- picture effects: rotation and wave, as RPG Maker 2003 had them ------------
// $gameScreen.rrPictureEffect(id, mode, power): mode 1 spins the picture by
// power/256 of a turn per frame; mode 2 ripples it, each scanline shifted
// sideways by 4·power·sin(phase + row·2π/32) with the phase advancing 8/256
// of a turn a frame (a 32 px wavelength in the picture's own pixels);
// mode 0 stops either and squares the picture up. The ripple is a WebGL
// filter, so on a renderer without PIXI's GlProgram the picture stays still.
(function() {
    function waveFilter() {
        if (!PIXI.GlProgram || !PIXI.Filter || !PIXI.defaultFilterVert) return null;
        const fragment = `
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform vec4 uInputClamp;
uniform float uDepth;
uniform float uPhase;
uniform float uWavelength;
void main() {
    float row = vTextureCoord.y * uInputSize.y;
    float offset = 2.0 * uDepth * sin(uPhase + row * 6.2831853 / uWavelength);
    vec2 uv = vec2(vTextureCoord.x - offset / uInputSize.x, vTextureCoord.y);
    if (uv.x < uInputClamp.x || uv.x > uInputClamp.z) { finalColor = vec4(0.0); return; }
    finalColor = texture(uTexture, uv);
}`;
        try {
            const glProgram = PIXI.GlProgram.from({ vertex: PIXI.defaultFilterVert, fragment, name: "rr-picture-wave" });
            const filter = new PIXI.Filter({ glProgram, resources: { rrWave: { uDepth: { value: 0, type: "f32" }, uPhase: { value: 0, type: "f32" }, uWavelength: { value: 32, type: "f32" } } } });
            filter.padding = 4;
            return filter;
        } catch (e) { console.error("rrPictureEffect: wave filter unavailable", e); return null; }
    }

    Game_Screen.prototype.rrPictureEffect = function(id, mode, power) {
        const p = this.picture(Number(id));
        if (!p) return;
        mode = Number(mode) || 0; power = Number(power) || 0;
        p._rrEffect = mode === 1 || mode === 2 ? { mode, power, phase: 0 } : null;
        if (mode === 1) { p._rotationSpeed = power * 360 / 256 * 2; }
        else { p._rotationSpeed = 0; if (mode === 0) p._angle = 0; }
    };

    const _Game_Picture_update = Game_Picture.prototype.update;
    Game_Picture.prototype.update = function() {
        _Game_Picture_update.call(this);
        const e = this._rrEffect;
        if (e && e.mode === 2) e.phase = (e.phase + 8) % 256;
        this._rrStepTweens();
    };

    const _Sprite_Picture_updateOther = Sprite_Picture.prototype.updateOther;
    Sprite_Picture.prototype.updateOther = function() {
        _Sprite_Picture_updateOther.apply(this, arguments);
        const p = this.picture();
        const e = p && p._rrEffect;
        if (e && e.mode === 2 && e.power !== 0) {   // a negative power is the same wave, mirrored
            if (!this._rrWaveFilter) { this._rrWaveFilter = waveFilter(); if (!this._rrWaveFilter) return; }
            if (!this.filters || !this.filters.includes(this._rrWaveFilter)) this.filters = [...(this.filters || []), this._rrWaveFilter];
            const u = this._rrWaveFilter.resources.rrWave.uniforms;
            u.uDepth = 2 * e.power * (this.scale.x || 1);
            u.uPhase = e.phase * 2 * Math.PI / 256;
            u.uWavelength = 32 * Math.abs(this.scale.y || 1);
            this._rrWaveFilter.padding = Math.ceil(4 * Math.abs(e.power) * (this.scale.x || 1)) + 2;
        } else if (this._rrWaveFilter && this.filters && this.filters.includes(this._rrWaveFilter)) {
            this.filters = this.filters.filter(f => f !== this._rrWaveFilter);
        }
    };

    // RPG Maker 2003 1.12 spritesheet pictures: the image is cols × rows frames and the picture shows one,
    // counted row by row, or steps through them every `speed` frames (erasing itself after one pass when
    // `once`). A frame outside the sheet with no animation shows nothing. EasyRPG's rules.
    Game_Screen.prototype.rrPictureFrames = function(id, cols, rows, frame, speed, once) {
        const p = this.picture(Number(id));
        if (!p) return;
        p._rrSheet = { cols: Math.max(1, Number(cols) || 1), rows: Math.max(1, Number(rows) || 1), frame: Number(frame) || 0, speed: Math.max(0, Number(speed) || 0), once: !!once, frames: 0 };
    };

    const _Game_Picture_updateSheet = Game_Picture.prototype.update;
    Game_Picture.prototype.update = function() {
        _Game_Picture_updateSheet.call(this);
        const s = this._rrSheet;
        if (!s || s.speed <= 0 || ++s.frames <= s.speed) return;
        s.frames = 1;
        if (++s.frame >= s.cols * s.rows) {
            s.frame = 0;
            if (s.once) this._rrSheetDone = true;
        }
    };

    const _Game_Screen_updatePictures = Game_Screen.prototype.updatePictures;
    Game_Screen.prototype.updatePictures = function() {
        _Game_Screen_updatePictures.call(this);
        for (let i = 0; i < this._pictures.length; i++) if (this._pictures[i] && this._pictures[i]._rrSheetDone) this._pictures[i] = null;
    };

    const _Sprite_Picture_updateSheet = Sprite_Picture.prototype.update;
    Sprite_Picture.prototype.update = function() {
        _Sprite_Picture_updateSheet.call(this);
        const picture = this.picture(), s = picture && picture._rrSheet, bmp = this.bitmap;
        if (!bmp || !bmp.isReady()) return;
        if (s && s.cols * s.rows > 1) {
            if (s.speed === 0 && (s.frame < 0 || s.frame >= s.cols * s.rows)) { this.visible = false; return; }
            const sw = Math.floor(bmp.width / s.cols), sh = Math.floor(bmp.height / s.rows);
            this.setFrame(sw * (s.frame % s.cols), sh * (Math.floor(s.frame / s.cols) % s.rows), sw, sh);
            this._rrSheetFrame = true;
        } else if (this._rrSheetFrame) {
            this.setFrame(0, 0, bmp.width, bmp.height);
            this._rrSheetFrame = false;
        }
    };

    // RPG Maker 2000/2003 erase a picture when the party changes map, unless the Show Picture
    // said to keep it (2003's own flag). System.json rrPicturesEraseOnMapChange turns that on,
    // so MV and MZ pictures keep persisting. Named sprites are not pictures there: their slots
    // (advanced.rrNamedSpriteBase up) are left alone.
    Game_Screen.prototype.rrKeepPicture = function(id) {
        const p = this.picture(Number(id));
        if (p) p._rrKeep = true;
    };

    // The sprite plugin's named sprites go with the map too: Deep 8 never removes the ship it lands on
    // map 25, and the old player shows no trace of it on map 27.
    Game_Screen.prototype.rrEraseOnMapChange = function() {
        this.rrSpriteRemoveAll();
        const base = Number($dataSystem.advanced && $dataSystem.advanced.rrNamedSpriteBase) || Infinity;
        for (let id = 1; id < base && id <= this.maxPictures(); id++) {
            const p = this.picture(id);
            if (p && !p._rrKeep) this.erasePicture(id);
        }
    };

    // A 2000/2003 picture shown "fixed to the map" is placed on the screen like any other, then moves
    // with every map scroll after that, so it stays over the same ground (trees drawn as pictures).
    Game_Screen.prototype.rrPictureFixToMap = function(id) {
        const p = this.picture(Number(id));
        if (p) p._rrFixedToMap = true;
    };

    Game_Screen.prototype.rrScrollFixedPictures = function(dx, dy) {
        for (const p of this._pictures) {
            if (!p || !p._rrFixedToMap) continue;
            p._x -= dx; p._targetX -= dx;
            p._y -= dy; p._targetY -= dy;
        }
    };

    // The distance the view really moved, in pixels: a looping map wraps, an edge stops it.
    const scrolled = (before, after, size) => {
        let d = after - before;
        if (size > 0 && Math.abs(d) > size / 2) d -= Math.sign(d) * size;
        return d;
    };
    for (const name of ["scrollDown", "scrollUp", "scrollLeft", "scrollRight"]) {
        const base = Game_Map.prototype[name];
        Game_Map.prototype[name] = function(distance) {
            const x = this._displayX, y = this._displayY;
            base.call(this, distance);
            if (typeof $gameScreen === "undefined" || !$gameScreen) return;
            const dx = scrolled(x, this._displayX, this.isLoopHorizontal() ? this.width() : 0) * this.tileWidth();
            const dy = scrolled(y, this._displayY, this.isLoopVertical() ? this.height() : 0) * this.tileHeight();
            if (dx || dy) $gameScreen.rrScrollFixedPictures(dx, dy);
        };
    }

    // The importer predates the dedicated flag, so existing imports opt in
    // through their legacy panorama metadata unless explicitly disabled.
    const legacyTone = () => !!($dataSystem && ($dataSystem.rrLegacyTone === true
        || ($dataSystem.rrLegacyTone !== false && $dataSystem.rrLegacyParallax)));
    const _Spriteset_Base_updateBaseFilters = Spriteset_Base.prototype.updateBaseFilters;
    Spriteset_Base.prototype.updateBaseFilters = function() {
        this._baseColorFilter.setLegacyTone?.(legacyTone());
        _Spriteset_Base_updateBaseFilters.call(this);
    };
    const _Sprite_Picture_updateTone = Sprite_Picture.prototype.updateTone;
    Sprite_Picture.prototype.updateTone = function() {
        _Sprite_Picture_updateTone.call(this);
        this._colorFilter?.setLegacyTone?.(legacyTone());
    };

    // Older conversions encoded Show Picture's initial tone as a one-frame
    // tween. A following Move Picture then replaced it before its first tick.
    // Repair that exact generated sequence when an existing import is played.
    const _Game_Interpreter_command234InitialTone = Game_Interpreter.prototype.command234;
    Game_Interpreter.prototype.command234 = function(params) { params = params || this._params || [];
        const previous = this._list?.[this._index - 1];
        if (legacyTone() && params[2] === 1 && !params[3]
            && previous?.code === 231 && previous.parameters[0] === params[0]) {
            params = params.slice();
            params[2] = 0;
        }
        return _Game_Interpreter_command234InitialTone.call(this, params);
    };

    // Changing a legacy panorama yields until the new file can be drawn.
    // Keeping the old name meanwhile also keeps the old plane visible.
    const legacyBitmapReady = (bitmap) => {
        if (bitmap.isError?.()) ImageManager.throwLoadError(bitmap);
        if (bitmap.isReady()) return true;
        ImageManager._checkStalledBitmap?.(bitmap);
        return false;
    };
    const _Game_Interpreter_command284 = Game_Interpreter.prototype.command284;
    Game_Interpreter.prototype.command284 = function(params) { params = params || this._params || [];
        if (!$dataSystem || !$dataSystem.rrLegacyParallax || !params[0]) {
            this._rrPendingParallax = null;
            return _Game_Interpreter_command284.call(this, params);
        }
        let request = this._rrPendingParallax;
        if (request && request.mapId !== $gameMap.mapId()) {
            this._rrPendingParallax = null;
            return true;
        }
        // The map by its id only, and the picture out of what a save writes: the interpreter is saved inside
        // $gameMap, and a request holding $gameMap made every save while a picture loaded fail ("Object too
        // deep"; audit, 2026-12-06). A request a load brought back asks for its picture again.
        if (!request || request.name !== params[0] || !request.bitmap) {
            request = this._rrPendingParallax = { mapId: $gameMap.mapId(), name: params[0] };
            Object.defineProperty(request, "bitmap", { value: ImageManager.loadParallax(params[0]), enumerable: false, writable: true, configurable: true });
        }
        if (!legacyBitmapReady(request.bitmap)) return false;
        this._rrPendingParallax = null;
        return _Game_Interpreter_command284.call(this, params);
    };

    const _Game_Interpreter_clearParallax = Game_Interpreter.prototype.clear;
    Game_Interpreter.prototype.clear = function() {
        this._rrPendingParallax = null;
        return _Game_Interpreter_clearParallax.apply(this, arguments);
    };

    // Legacy teleport erase/show defaults are independent, persistent settings.
    // A None erase followed by Cut show must never acquire MZ's black fade.
    Game_Interpreter.prototype.rrChangeScreenTransition = function(which, effect) {
        const slots = $gameSystem._rrLegacyTransitions || ($gameSystem._rrLegacyTransitions = []);
        slots[Math.max(0, Math.min(5, Number(which) || 0))] = Math.max(0, Math.min(20, Number(effect) || 0));
    };
    const legacyTransition = (show) => {
        const defaults = $dataSystem && $dataSystem.rrLegacyTransitions;
        if (!defaults) return null;
        const index = show ? 1 : 0, saved = $gameSystem._rrLegacyTransitions;
        return saved && saved[index] !== undefined ? saved[index] : defaults[index];
    };
    Scene_Map.prototype._rrClearTransferZoom = function() {
        const zoom = this._rrTransferZoom;
        if (!zoom) return;
        this._rrTransferZoom = null;
        if (zoom.sprite.parent) zoom.sprite.parent.removeChild(zoom.sprite);
        zoom.sprite.destroy();
        zoom.bitmap.destroy();
    };
    Scene_Map.prototype._rrDrawTransferZoom = function() {
        const z = this._rrTransferZoom;
        if (!z) return;
        const w = Graphics.width, h = Graphics.height, last = z.frames - 1;
        let frame = Math.min(z.frames - 2, z.frames - this._fadeDuration);
        if (z.show) frame = Math.max(0, z.frames - 2 - frame);
        const crop = (length, target) => {
            const near = length / 4, far = length * 3 / 4;
            let pos = Math.max(near, Math.min(target, far)) * frame / last;
            const size = length * (last - frame) / last;
            const edge = target < near ? last * target / near - last : target > far ? last * (target - far) / (length - far) : 0;
            if (edge && frame > 0) {
                const fixedPos = pos * Math.abs(edge) / frame;
                const fixedSize = length * (last - Math.abs(edge)) / last;
                pos += frame < Math.abs(edge) ? (edge > 0 ? length - size : 0) - pos
                    : edge > 0 ? length - fixedPos - fixedSize : -fixedPos;
            }
            return [Math.floor(pos), Math.max(1, Math.floor(size))];
        };
        const [x, cw] = crop(w, z.x), [y, ch] = crop(h, z.y);
        z.sprite.setFrame(x, y, cw, ch);
        z.sprite.scale.set(w / cw, h / ch);
    };
    Scene_Map.prototype._rrStartLegacyTransfer = function(show, effect) {
        this._rrClearTransferZoom();
        this._rrLegacyTransferBusy = true;
        if (effect === 20) { this._fadeDuration = 0; return; }
        if (effect === 19) {
            this._fadeDuration = 1;
            this._fadeOpacity = show ? 0 : 255;
            this._fadeSign = show ? 1 : -1;
            this.updateColorFilter();
            return;
        }
        if (effect !== 16) {
            // Other legacy wipes retain a fade fallback; source timing is 41
            // frames, while the authored fade itself takes 35.
            if (show) this.startFadeIn(effect === 0 ? 35 : 41, false);
            else this.startFadeOut(effect === 0 ? 35 : 41, false);
            return;
        }
        this._fadeOpacity = 0;
        this._fadeDuration = 41;
        this._fadeSign = 1;
        this.updateColorFilter();
        const bitmap = SceneManager.snap(), sprite = new Sprite(bitmap);
        this.addChild(sprite);
        this._rrTransferZoom = { bitmap, sprite, frames: 41, show,
            x: Math.max(0, Math.min(Graphics.width, $gamePlayer.screenX())),
            y: Math.max(0, Math.min(Graphics.height, $gamePlayer.screenY() - 8)) };
        this._rrDrawTransferZoom();
    };
    for (const [name, show] of [["fadeOutForTransfer", false], ["fadeInForTransfer", true]]) {
        const original = Scene_Map.prototype[name];
        Scene_Map.prototype[name] = function() {
            const effect = legacyTransition(show);
            if (effect === null) return original.apply(this, arguments);
            if (!show) {
                // An incoming autorun can immediately teleport again. Its
                // pending reveal must not replace the new outgoing effect.
                this._rrPendingTransferShow = undefined;
                if ($gameTemp._rrTransferBackdrop) $gameTemp._rrTransferBackdrop.destroy();
                $gameTemp._rrTransferBackdrop = effect === 20 ? SceneManager.snap() : null;
                this._rrStartLegacyTransfer(false, effect);
                this._rrClearTransferLoadGuard();
            } else {
                // Execute the incoming map's first event batch, then wait for
                // its requested pictures/parallax before revealing any layer.
                this._rrPendingTransferShow = effect;
                this._rrTransferPrimed = false;
                this._rrTransferWarmups = 0;
                const bitmap = $gameTemp._rrTransferBackdrop || new Bitmap(Graphics.width, Graphics.height);
                if (!$gameTemp._rrTransferBackdrop) bitmap.fillAll("#000000");
                $gameTemp._rrTransferBackdrop = null;
                const sprite = new Sprite(bitmap);
                this.addChild(sprite);
                this._rrTransferLoadGuard = { bitmap, sprite };
            }
        };
    }
    const _Scene_Map_updateFade = Object.prototype.hasOwnProperty.call(Scene_Map.prototype, "updateFade")
        ? Scene_Map.prototype.updateFade : null;
    Scene_Map.prototype.updateFade = function() {
        const base = _Scene_Map_updateFade || Object.getPrototypeOf(Scene_Map.prototype).updateFade;
        base.call(this);
        if (this._rrTransferZoom) {
            this._rrDrawTransferZoom();
            // changeScene ran before this tick. Keep the outgoing final
            // crop until terminate, rather than flash its full map once.
            if (this._fadeDuration <= 0 && this._rrTransferZoom.show) this._rrClearTransferZoom();
        }
    };
    const _Scene_Map_updateMain = Scene_Map.prototype.updateMain;
    Scene_Map.prototype.updateMain = function() {
        if (this._rrPendingTransferShow !== undefined) {
            if (this._rrTransferPrimed && !ImageManager.isReady()) return;
            this._rrTransferPrimed = true;
        }
        if (this._rrLegacyTransferBusy) {
            if (this._fadeDuration > 0) return;
            this._rrLegacyTransferBusy = false;
        }
        _Scene_Map_updateMain.call(this);
    };
    Scene_Map.prototype._rrClearTransferLoadGuard = function() {
        const guard = this._rrTransferLoadGuard;
        if (!guard) return;
        this._rrTransferLoadGuard = null;
        if (guard.sprite.parent) guard.sprite.parent.removeChild(guard.sprite);
        guard.sprite.destroy();
        guard.bitmap.destroy();
    };
    const _Scene_Map_updateTransferReady = Scene_Map.prototype.update;
    Scene_Map.prototype.update = function() {
        _Scene_Map_updateTransferReady.call(this);
        if (SceneManager.isSceneChanging?.()) return;
        if (this._rrPendingTransferShow === undefined || !this._rrTransferPrimed) return;
        // Sprite updates precede event logic. Prime currently shown pictures
        // now, then let the sprites bind their ready textures on the next tick.
        for (const picture of $gameScreen._pictures) {
            if (picture && picture.name()) ImageManager.loadPicture(picture.name());
        }
        if (++this._rrTransferWarmups < 2 || !ImageManager.isReady()) return;
        const spriteset = this._spriteset;
        if (spriteset?._parallax && spriteset._parallaxName !== $gameMap.parallaxName()) return;
        for (const sprite of spriteset?._rrPictureSprites || []) {
            const picture = sprite.picture();
            if (picture && picture.name() && (sprite._pictureName !== picture.name() || !sprite.bitmap?.isReady())) return;
        }
        const effect = this._rrPendingTransferShow;
        this._rrPendingTransferShow = undefined;
        this._rrClearTransferLoadGuard();
        this._rrStartLegacyTransfer(true, effect);
    };
    const _Scene_Map_terminateZoom = Scene_Map.prototype.terminate;
    Scene_Map.prototype.terminate = function() {
        this._rrClearTransferZoom();
        this._rrClearTransferLoadGuard();
        _Scene_Map_terminateZoom.apply(this, arguments);
    };

    // RPG Maker 2000/2003 panoramas that neither scroll nor loop move with the camera in proportion
    // (System.json rrLegacyParallax): across the map's scroll range the image slides from its left edge
    // to its right, so one as large as the map is fixed to it. MZ pins such a parallax to the screen.
    // EasyRPG's Parallax::ResetPositionX/Y.
    const legacyPanorama = (bitmapSize, screen, tiles, tile, display, loops) => {
        if (loops) return null;
        const perScreen = Math.ceil(screen / tile);
        if (tiles <= perScreen || bitmapSize <= screen) return 0;
        const range = (tiles - perScreen) * tile;
        return Math.floor(Math.min(range, bitmapSize - screen) * display * tile / range);
    };
    // A leading ! is an ordinary legacy filename, not MZ's zero-parallax
    // directive. Loop toggles retain the old visible phase on the same image.
    const _Game_Map_setupParallax = Game_Map.prototype.setupParallax;
    Game_Map.prototype.setupParallax = function() {
        _Game_Map_setupParallax.call(this);
        if ($dataSystem && $dataSystem.rrLegacyParallax) this._parallaxZero = false;
    };
    const _Game_Map_changeParallax = Game_Map.prototype.changeParallax;
    Game_Map.prototype.changeParallax = function(name, loopX, loopY, sx, sy) {
        const legacy = $dataSystem && $dataSystem.rrLegacyParallax;
        let ox = null, oy = null;
        if (legacy && name && name === this._parallaxName) {
            const bitmap = ImageManager.loadParallax(name);
            if (bitmap.isReady()) {
                if (loopX && !this._parallaxLoopX) ox = legacyPanorama(bitmap.width, Graphics.width,
                    this.width(), this.tileWidth(), this.displayX(), this.isLoopHorizontal());
                if (loopY && !this._parallaxLoopY) oy = legacyPanorama(bitmap.height, Graphics.height,
                    this.height(), this.tileHeight(), this.displayY(), this.isLoopVertical());
            }
        }
        _Game_Map_changeParallax.apply(this, arguments);
        if (legacy) {
            this._parallaxZero = false;
            if (ox !== null) this._parallaxX = ox * 2 / this.tileWidth();
            if (oy !== null) this._parallaxY = oy * 2 / this.tileHeight();
        }
    };
    const _Spriteset_Map_updateParallax = Spriteset_Map.prototype.updateParallax;
    Spriteset_Map.prototype.updateParallax = function() {
        const name = $gameMap.parallaxName();
        // Direct/plugin swaps get the same last-ready-plane protection as
        // event command284; no completion callback can publish a stale name.
        const pending = $dataSystem && $dataSystem.rrLegacyParallax && name
            && this._parallaxName !== name && !legacyBitmapReady(ImageManager.loadParallax(name));
        if (!pending) _Spriteset_Map_updateParallax.call(this);
        this.rrPlaceLegacyParallax();
    };
    // Also placed for the frames drawn between ticks (Graphics.FramePacing.draw), from the blended camera.
    Spriteset_Map.prototype.rrPlaceLegacyParallax = function() {
        const bitmap = this._parallax && this._parallax.bitmap;
        if (!bitmap || !bitmap.isReady() || !$dataSystem || !$dataSystem.rrLegacyParallax || $gameMap._parallaxZero) return;
        const tw = $gameMap.tileWidth(), th = $gameMap.tileHeight();
        const ox = legacyPanorama(bitmap.width, Graphics.width, $gameMap.width(), tw, $gameMap.displayX(), $gameMap._parallaxLoopX || $gameMap.isLoopHorizontal());
        const oy = legacyPanorama(bitmap.height, Graphics.height, $gameMap.height(), th, $gameMap.displayY(), $gameMap._parallaxLoopY || $gameMap.isLoopVertical());
        if (ox !== null) this._parallax.origin.x = ox;
        if (oy !== null) this._parallax.origin.y = oy;
    };

    // A loaded save or a re-entered map scene brings the map data back as authored: re-apply the
    // 2000/2003 tile substitutions $gameMap keeps (Game_Map.rrTileSubstitute, reactor_objects_legacy.js).
    // RPG Maker 2000/2003 Erase Screen lasts through teleports but not through another scene: handing the map
    // to the save screen, the menu or a shop shows it again (EasyRPG's Scene_Map::TransitionOut clears
    // screen_erased_by_event for all but battle and debug). Deep 8 erases the screen for its menu map and
    // saves from there, so without this every save came back to black. System.json rrLegacyEraseScreen.
    const _Scene_Map_terminate = Scene_Map.prototype.terminate;
    Scene_Map.prototype.terminate = function() {
        const next = SceneManager._nextScene;
        const keeps = !next || next instanceof Scene_Map || next instanceof Scene_Battle || (typeof Scene_Debug !== "undefined" && next instanceof Scene_Debug) || next instanceof Scene_Gameover || next instanceof Scene_Title;
        if (!keeps && $dataSystem && $dataSystem.rrLegacyEraseScreen && $gameScreen.brightness() < 255) {
            $gameScreen._brightness = 255;
            $gameScreen._fadeOutDuration = 0;
            $gameScreen._fadeInDuration = 0;
        }
        _Scene_Map_terminate.apply(this, arguments);
    };

    const _Scene_Map_onMapLoaded = Scene_Map.prototype.onMapLoaded;
    Scene_Map.prototype.onMapLoaded = function() {
        _Scene_Map_onMapLoaded.call(this);
        if ($gameMap._rrTileSub) $gameMap.rrApplyTileSub(false);
    };

    const _Game_Player_performTransfer = Game_Player.prototype.performTransfer;
    Game_Player.prototype.performTransfer = function() {
        if (this.isTransferring() && $dataSystem && $dataSystem.rrPicturesEraseOnMapChange
            && this._newMapId !== $gameMap.mapId()) {
            $gameScreen.rrEraseOnMapChange();
        }
        _Game_Player_performTransfer.call(this);
    };
})();

//-----------------------------------------------------------------------------
// Map screen filters (Screen Layers > Screen Filter)
//
// MapNNN.json > screenFilter: { type, strength, camera }. `type` is a key of
// ReactorScreenFilter.TYPES, `strength` 0 to 100 (100 when left out), and
// `camera: true` writes REC, the camera's number and the clock on the picture.
//
// One WebGL filter on the map's spriteset. A 3D map's picture is drawn into
// that spriteset as sprites, so 2D and 3D maps take the same path. Windows are
// outside the spriteset and stay clear. It runs before the spriteset's own
// colour filter, so a fade to black covers the noise too. A map without the
// setting gets no filter and costs nothing.
(function() {
    "use strict";

    // What each look is made of at full strength; anything left out is none.
    // Sizes in pixels are for a screen 624 high and grow with it.
    // curve: bulge of the glass; fringe: colour split in pixels; wobble: line
    // jitter in pixels; glitch: torn blocks; scan: scanline darkness; grain:
    // noise; vignette: dark corners; band: a bar rolling down the picture;
    // mono: share of colour taken away; contrast, gain: 1 is unchanged; dust:
    // film scratches and specks; pixel: block size in pixels; tint: r, g, b.
    const TYPES = {
        crt: { curve: 0.12, fringe: 1.2, scan: 0.38, grain: 0.04, vignette: 0.45, band: 0.04, contrast: 1.08, gain: 1.15 },
        cctv: { curve: 0.06, scan: 0.28, grain: 0.16, vignette: 0.5, band: 0.07, mono: 0.9, contrast: 1.05, gain: 1.35, tint: [0.88, 1, 0.92] },
        vhs: { fringe: 3, wobble: 2.2, scan: 0.14, grain: 0.12, vignette: 0.25, band: 0.05, mono: 0.2, contrast: 0.94, gain: 1.05, tint: [1.04, 0.98, 1.02] },
        film: { grain: 0.18, vignette: 0.6, mono: 1, contrast: 1.12, dust: 1, tint: [1.08, 0.98, 0.8] },
        nightVision: { scan: 0.18, grain: 0.2, vignette: 0.75, mono: 1, contrast: 1.1, gain: 1.5, tint: [0.25, 1, 0.35] },
        mono: { mono: 1, contrast: 1.08 },
        sepia: { mono: 1, vignette: 0.2, tint: [1.12, 0.94, 0.7] },
        glitch: { fringe: 2, glitch: 1, scan: 0.12, grain: 0.06 },
        pixel: { pixel: 6 },
        gameboy: { gameboy: 1, pixel: 3, contrast: 1.08 },
        ps1: { dither: 1, pixel: 3, contrast: 1.06, vignette: 0.15 },
        thermal: { thermal: 1, scan: 0.14, grain: 0.06, vignette: 0.45 },
        hologram: { fringe: 2.2, scan: 0.34, band: 0.08, wobble: 0.6, grain: 0.05, mono: 0.65, contrast: 1.12, gain: 1.18, tint: [0.38, 0.96, 1.28], vignette: 0.3 },
        underwater: { wave: 1, bloom: 0.22, vignette: 0.35, contrast: 0.96, tint: [0.72, 0.96, 1.18] },
        heatHaze: { heat: 1, bloom: 0.25, contrast: 1.08, gain: 1.06, tint: [1.14, 0.98, 0.82], vignette: 0.18 },
        dream: { bloom: 1, vignette: 0.42, mono: 0.15, contrast: 0.92, gain: 1.08, tint: [1.1, 1.02, 0.92] },
        horror: { pulse: 1, vignette: 0.55, grain: 0.14, mono: 0.55, contrast: 1.18, gain: 0.92, tint: [0.96, 0.88, 0.9] },
        astral: { invert: 1, fringe: 1.4, vignette: 0.45, contrast: 1.08, tint: [0.85, 0.95, 1.15] }
    };

    const FRAGMENT = `
precision highp float;
in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uInputClamp;
uniform vec4 uShape;   // curve, fringe, wobble, glitch
uniform vec4 uLook;    // scan, grain, vignette, band
uniform vec4 uColour;  // mono, contrast, gain, dust
uniform vec4 uTint;    // r, g, b, pixel
uniform vec4 uFx;      // gameboy, thermal, invert, dither
uniform vec4 uFx2;     // wave, heat, bloom, pulse
uniform float uTime;

float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}
float bayer4(vec2 p) {
    vec2 c = mod(floor(p), 4.0);
    int idx = int(c.y) * 4 + int(c.x);
    float m = 0.0;
    if (idx == 0) m = 0.0; else if (idx == 1) m = 8.0; else if (idx == 2) m = 2.0; else if (idx == 3) m = 10.0;
    else if (idx == 4) m = 12.0; else if (idx == 5) m = 4.0; else if (idx == 6) m = 14.0; else if (idx == 7) m = 6.0;
    else if (idx == 8) m = 3.0; else if (idx == 9) m = 11.0; else if (idx == 10) m = 1.0; else if (idx == 11) m = 9.0;
    else if (idx == 12) m = 15.0; else if (idx == 13) m = 7.0; else if (idx == 14) m = 13.0; else m = 5.0;
    return (m + 0.5) / 16.0 - 0.5;
}
vec3 gameboyRamp(float l) {
    float q = floor(clamp(l, 0.0, 0.999) * 4.0);
    if (q < 0.5) return vec3(0.059, 0.220, 0.059);
    if (q < 1.5) return vec3(0.188, 0.384, 0.188);
    if (q < 2.5) return vec3(0.545, 0.675, 0.059);
    return vec3(0.608, 0.737, 0.059);
}
vec3 thermalRamp(float l) {
    vec3 c0 = vec3(0.03, 0.02, 0.22);
    vec3 c1 = vec3(0.36, 0.05, 0.51);
    vec3 c2 = vec3(0.84, 0.13, 0.16);
    vec3 c3 = vec3(1.00, 0.61, 0.08);
    vec3 c4 = vec3(1.00, 0.99, 0.91);
    float t = clamp(l, 0.0, 1.0) * 4.0;
    if (t < 1.0) return mix(c0, c1, t);
    if (t < 2.0) return mix(c1, c2, t - 1.0);
    if (t < 3.0) return mix(c2, c3, t - 2.0);
    return mix(c3, c4, t - 3.0);
}
vec3 at(vec2 px) {
    return texture(uTexture, clamp(px * uInputSize.zw, uInputClamp.xy, uInputClamp.zw)).rgb;
}
void main() {
    vec2 size = uOutputFrame.zw;
    vec2 uv = vTextureCoord * uInputSize.xy / size;
    vec2 mid = uv * 2.0 - 1.0;
    // The glass: the middle stays, the corners fall outside the picture.
    mid *= 1.0 + uShape.x * mid.yx * mid.yx;
    uv = mid * 0.5 + 0.5;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { finalColor = vec4(0.0, 0.0, 0.0, 1.0); return; }

    vec2 px = uv * size;
    float tick = floor(uTime * 24.0);
    float unit = size.y / 624.0;
    if (uFx2.x > 0.0) {
        px.x += sin(uv.y * 18.0 + uTime * 2.2) * 4.5 * unit * uFx2.x;
        px.y += cos(uv.x * 14.0 + uTime * 1.7) * 3.0 * unit * uFx2.x;
    }
    if (uFx2.y > 0.0) {
        float rise = smoothstep(0.05, 0.85, uv.y);
        px.x += (sin(uv.y * 42.0 - uTime * 7.5) * 0.65 + sin(uv.y * 23.0 + uv.x * 11.0 - uTime * 5.0) * 0.35) * 4.0 * unit * uFx2.y * (0.35 + 0.65 * rise);
    }
    float block = floor(uTint.w * unit + 0.5);
    if (block > 1.0) px = (floor(px / block) + 0.5) * block;
    float wobble = uShape.z * unit;
    if (wobble > 0.0) {
        float line = floor(px.y / 2.0);
        px.x += (hash(vec2(line, tick)) - 0.5) * wobble + sin(uv.y * 9.0 + uTime * 1.7) * wobble * 0.5;
        // The torn edge at the foot of a worn tape.
        px.x += smoothstep(0.95, 1.0, uv.y) * (hash(vec2(line, tick + 7.0)) - 0.2) * wobble * 12.0;
    }
    float fringe = uShape.y * unit;
    if (uShape.w > 0.0) {
        // A few blocks slip sideways in short bursts, about one second in three.
        float beat = floor(uTime * 8.0);
        float burst = step(0.66, hash(vec2(floor(uTime * 1.3), 3.0)));
        float strip = floor(uv.y * 18.0);
        float torn = burst * step(0.72, hash(vec2(strip, beat)));
        px.x += torn * (hash(vec2(strip, beat + 11.0)) - 0.5) * size.x * 0.12 * uShape.w;
        fringe += torn * 6.0 * uShape.w * unit;
    }

    vec3 colour = at(px);
    if (fringe > 0.0) {
        colour.r = at(px + vec2(fringe, 0.0)).r;
        colour.b = at(px - vec2(fringe, 0.0)).b;
    }
    if (uFx2.z > 0.0) {
        float rad = 3.5 * unit;
        vec3 blur = (at(px + vec2(rad, 0.0)) + at(px - vec2(rad, 0.0)) + at(px + vec2(0.0, rad)) + at(px - vec2(0.0, rad))
            + at(px + vec2(rad, rad)) + at(px - vec2(rad, rad)) + at(px + vec2(rad, -rad)) + at(px - vec2(rad, -rad))) * 0.125;
        colour += max(blur - vec3(0.32), vec3(0.0)) * 1.15 * uFx2.z;
    }

    if (uFx.z > 0.0) {
        colour = mix(colour, vec3(1.0) - colour, uFx.z);
    }
    float grey = dot(colour, vec3(0.299, 0.587, 0.114));
    colour = mix(colour, vec3(grey), uColour.x);
    colour = ((colour - 0.5) * uColour.y + 0.5) * uColour.z * uTint.rgb;
    if (uFx.x > 0.0) {
        float luma = dot(clamp(colour, 0.0, 1.0), vec3(0.299, 0.587, 0.114));
        vec3 gb = gameboyRamp(luma);
        if (block >= 2.0) {
            vec2 gcell = mod(uv * size, block);
            float grid = step(1.0, gcell.x) * step(1.0, gcell.y);
            gb *= 1.0 - (1.0 - grid) * 0.12 * uFx.x;
        }
        colour = mix(colour, gb, uFx.x);
    }
    if (uFx.y > 0.0) {
        float luma = dot(clamp(colour, 0.0, 1.0), vec3(0.299, 0.587, 0.114));
        colour = mix(colour, thermalRamp(luma), uFx.y);
    }
    if (uFx.w > 0.0) {
        vec2 dpos = block > 1.0 ? floor(uv * size / block) : floor(uv * size);
        float d = bayer4(dpos) * (1.0 / 6.0);
        vec3 quant = floor(clamp(colour + vec3(d), 0.0, 1.0) * 6.0 + 0.5) / 6.0;
        colour = mix(colour, quant, uFx.w);
    }

    if (uLook.x > 0.0) {
        float pitch = max(2.0, floor(size.y / 240.0 + 0.5));
        colour *= 1.0 - uLook.x * step(pitch * 0.5, mod(uv.y * size.y, pitch));
    }
    colour += (hash(floor(uv * size) + vec2(tick * 17.0, tick * 5.0)) - 0.5) * uLook.y * uTint.rgb;
    if (uLook.w > 0.0) {
        float down = fract(uv.y - uTime * 0.12);
        colour += uLook.w * smoothstep(0.82, 0.97, down) * (1.0 - smoothstep(0.97, 1.0, down));
    }
    if (uColour.w > 0.0) {
        float slow = floor(uTime * 6.0);
        float scratch = step(0.7, hash(vec2(slow, 1.0))) * step(abs(uv.x - hash(vec2(slow, 2.0))) * size.x, 0.8);
        vec2 cell = floor(uv * size / (4.0 * unit));
        float speck = step(0.9996, hash(cell + slow * 13.0));
        colour += (scratch * 0.25 - speck * 0.5) * uColour.w;
        colour *= 1.0 - 0.05 * uColour.w * hash(vec2(slow, 5.0));
    }
    if (uFx2.w > 0.0) {
        float beat = 0.5 + 0.5 * sin(uTime * 2.8);
        float edge = smoothstep(0.32, 1.55, dot(mid, mid));
        colour = mix(colour, vec3(0.42, 0.02, 0.04), edge * uFx2.w * (0.35 + 0.35 * beat));
    }
    colour *= 1.0 - uLook.z * smoothstep(0.35, 1.7, dot(mid, mid));
    finalColor = vec4(clamp(colour, 0.0, 1.0), 1.0);
}`;

    const OPS = ["=", ">=", "<="];

    function normalizeWhen(when) {
        if (!when || typeof when !== "object") return null;
        const variable = Math.floor(Number(when.variable) || 0);
        if (variable < 1) return null;
        const op = OPS.includes(when.op) ? when.op : "=";
        const raw = Number(when.value);
        return { variable, op, value: Number.isFinite(raw) ? raw : 0 };
    }

    /** A map's setting (legacy screenFilter or rrImageLayers filter entry) made safe to use; null where there is nothing to draw. */
    function normalize(setting) {
        if (!setting || typeof setting !== "object") return null;
        const type = setting.kind === "filter" ? setting.filter : setting.type;
        if (!Object.prototype.hasOwnProperty.call(TYPES, type)) return null;
        const given = setting.strength === undefined || setting.strength === null || setting.strength === "" ? 100 : Number(setting.strength);
        const strength = Number.isFinite(given) ? Math.max(0, Math.min(100, given)) : 100;
        const camera = setting.camera === true;
        if (!(strength > 0 || camera)) return null;
        const out = { type, strength, camera };
        const sw = Math.floor(Number(setting.switch) || 0);
        if (sw > 0) out.switch = sw;
        const when = normalizeWhen(setting.when);
        if (when) out.when = when;
        return out;
    }

    /** Every valid screen filter on a map, bottom-to-top: rrImageLayers filter layers in stored order, plus legacy map.screenFilter if present. */
    function list(mapData) {
        if (!mapData || typeof mapData !== "object") return [];
        const out = [];
        const layers = Array.isArray(mapData.rrImageLayers) ? mapData.rrImageLayers : null;
        if (layers) {
            for (let i = 0; i < layers.length; i++) {
                const entry = layers[i];
                if (!entry || entry.kind !== "filter") continue;
                const rec = normalize(entry);
                if (rec) {
                    rec.index = i;
                    out.push(rec);
                }
            }
        }
        if (mapData.screenFilter) {
            const legacy = normalize(mapData.screenFilter);
            if (legacy) {
                legacy.index = Infinity;
                out.push(legacy);
            }
        }
        return out;
    }

    /** Whether any screen filter on the map is currently active (strength > 0 and conditions pass). */
    function hasActive(mapData) {
        const items = list(mapData);
        for (let i = 0; i < items.length; i++) {
            if (items[i].strength > 0 && isShown(items[i])) return true;
        }
        return false;
    }

    /** Stored rrImageLayers index of the topmost active filter (strength > 0), Infinity for legacy map.screenFilter, or -1 if none. */
    function activeTopIndex(mapData) {
        const items = list(mapData);
        let top = -1;
        for (let i = 0; i < items.length; i++) {
            if (items[i].strength > 0 && isShown(items[i]) && items[i].index > top) top = items[i].index;
        }
        return top;
    }

    /** Whether any above-characters screen layer (image, video, or UI) sits above the topmost active filter. */
    function hasPostFilterImageLayer(mapData, topIndex) {
        if (!(topIndex >= 0) || !Number.isFinite(topIndex) || !mapData || !Array.isArray(mapData.rrImageLayers)) return false;
        for (let i = topIndex + 1; i < mapData.rrImageLayers.length; i++) {
            const entry = mapData.rrImageLayers[i];
            if (!entry || entry.kind === "filter") continue;
            if (entry.kind === "video" && entry.movie) return true;
            if (entry.kind === "ui" && Number(entry.interfaceId) > 0) return true;
            if (entry.name && entry.layer === "over") return true;
        }
        return false;
    }

    /** Whether a normalized screen filter's switch/variable conditions currently pass. */
    function isShown(record) {
        if (!record) return false;
        if (record.switch > 0) {
            if (typeof $gameSwitches === "undefined" || !$gameSwitches || !$gameSwitches.value(record.switch)) return false;
        }
        if (record.when) {
            if (typeof $gameVariables === "undefined" || !$gameVariables) return false;
            const actual = Number($gameVariables.value(record.when.variable));
            const target = record.when.value;
            if (record.when.op === ">=") { if (!(actual >= target)) return false; }
            else if (record.when.op === "<=") { if (!(actual <= target)) return false; }
            else if (actual !== target) return false;
        }
        return true;
    }

    /** The shader's values for a look at a strength: each part runs from nothing to its full amount. */
    function uniforms(type, strength) {
        const t = TYPES[type], s = strength / 100;
        const part = name => (t[name] || 0) * s;
        const around = value => 1 + ((value === undefined ? 1 : value) - 1) * s;
        const tint = t.tint || [1, 1, 1];
        return {
            uShape: [part("curve"), part("fringe"), part("wobble"), part("glitch")],
            uLook: [part("scan"), part("grain"), part("vignette"), part("band")],
            uColour: [part("mono"), around(t.contrast), around(t.gain), part("dust")],
            uTint: [around(tint[0]), around(tint[1]), around(tint[2]), t.pixel ? Math.max(1, Math.round(around(t.pixel))) : 0],
            uFx: [part("gameboy"), part("thermal"), part("invert"), part("dither")],
            uFx2: [part("wave"), part("heat"), part("bloom"), part("pulse")]
        };
    }

    function create(type, strength) {
        if (!PIXI.GlProgram || !PIXI.Filter || !PIXI.defaultFilterVert) return null;
        try {
            const values = { uTime: { value: 0, type: "f32" } };
            for (const [name, value] of Object.entries(uniforms(type, strength))) values[name] = { value: new Float32Array(value), type: "vec4<f32>" };
            const glProgram = PIXI.GlProgram.from({ vertex: PIXI.defaultFilterVert, fragment: FRAGMENT, name: "rr-screen-filter" });
            const filter = new PIXI.Filter({ glProgram, resources: { rrScreen: values } });
            // The scene's neutral colour passes may still be skipped around it (ColorFilter._scenePassCanSkip).
            filter._rrOpaquePass = true;
            filter.resolution = "inherit";
            return filter;
        } catch (e) { console.error("Screen filter unavailable", e); return null; }
    }

    globalThis.ReactorScreenFilter = { TYPES, OPS, normalize, list, hasActive, activeTopIndex, isShown, uniforms, create };

    const two = n => String(n).padStart(2, "0");

    /** REC, the camera (the map's number) and the clock, along the top (a message window covers the foot) and under the filter. */
    function drawCamera(bitmap, now) {
        const w = bitmap.width, line = bitmap.fontSize + 8;
        const x = Math.round(w * 0.05), y = Math.round(bitmap.height * 0.05);
        bitmap.clear();
        if (now.getSeconds() % 2 === 0) bitmap.drawCircle(x + 7, y + line / 2, 7, "#ff3030");
        bitmap.drawText("REC", x + 22, y, w / 3, line, "left");
        bitmap.drawText("CAM " + two($gameMap.mapId()), w - x - w / 3, y, w / 3, line, "right");
        bitmap.drawText(now.getFullYear() + "-" + two(now.getMonth() + 1) + "-" + two(now.getDate()) + "  "
            + two(now.getHours()) + ":" + two(now.getMinutes()) + ":" + two(now.getSeconds()), x, y + line, w / 2, line, "left");
    }

    Spriteset_Map.prototype._rrClearScreenFilter = function() {
        const filters = this._rrScreenFilters || (this._rrScreenFilter ? [this._rrScreenFilter] : []);
        const host = this._rrScreenFilterHost || this;
        const camera = this._rrCameraSprite;
        const cameraHost = this._rrCameraHost || this;
        this._rrScreenFilters = null;
        this._rrScreenFilter = null;
        this._rrScreenFilterHost = null;
        this._rrCameraSprite = null;
        this._rrCameraHost = null;
        if (filters.length) {
            if (host && Array.isArray(host.filters)) {
                const kept = host.filters.filter(f => !filters.includes(f));
                host.filters = kept.length ? kept : null;
            }
            for (let i = 0; i < filters.length; i++) filters[i].destroy();
        }
        if (camera) {
            if (cameraHost && typeof cameraHost.removeChild === "function") cameraHost.removeChild(camera);
            const bitmap = camera.bitmap;
            camera.destroy();
            bitmap.destroy();
        }
    };

    // Looked at each update, not once at the start: play can cross into
    // another map without a new spriteset, and switch/variable conditions can flip mid-map.
    Spriteset_Map.prototype._rrUpdateScreenFilter = function() {
        const map = typeof $dataMap !== "undefined" ? $dataMap : null;
        const setting = map ? map.screenFilter : null;
        const layers = map ? map.rrImageLayers : null;
        if (map !== this._rrScreenFilterMap || setting !== this._rrScreenFilterSetting || layers !== this._rrScreenFilterLayers) {
            this._rrScreenFilterMap = map;
            this._rrScreenFilterSetting = setting;
            this._rrScreenFilterLayers = layers;
            this._rrScreenFilterRecords = list(map);
            this._rrScreenFilterSig = undefined;
        }
        const records = this._rrScreenFilterRecords || [];
        const active = [];
        let wantCamera = false, topIndex = -1;
        for (let i = 0; i < records.length; i++) {
            const rec = records[i];
            if (!isShown(rec)) continue;
            if (rec.camera) wantCamera = true;
            if (rec.strength > 0) {
                active.push(rec);
                if (rec.index > topIndex) topIndex = rec.index;
            }
        }
        const postImage = hasPostFilterImageLayer(map, topIndex) && !!this._baseSprite;
        const sig = (postImage ? "B|" : "S|") + (wantCamera ? "C|" : "") + active.map(r => r.type + ":" + r.strength).join(",");
        if (sig !== this._rrScreenFilterSig) {
            this._rrScreenFilterSig = sig;
            this._rrClearScreenFilter();
            const host = postImage ? this._baseSprite : this;
            const created = [];
            for (let i = 0; i < active.length; i++) {
                const f = create(active[i].type, active[i].strength);
                if (f) created.push(f);
            }
            if (created.length) {
                this._rrScreenFilters = created;
                this._rrScreenFilter = created[0];
                this._rrScreenFilterHost = host;
                host.filters = created.concat(host.filters || []);
            }
            // Seamless neighbor crossing or condition flip on a WebGPU 3D map switches between
            // Direct WebGPU (#reactor3dCanvas behind #gameCanvas) and PIXI-composited 3D sprites.
            if (this._reactor3d && this._reactor3dBelow && typeof this.createReactor3DSprite === "function") {
                const wantsFilter = created.length > 0;
                if (wantsFilter && this._reactor3dBelow.directWebGPU) {
                    this.createReactor3DSprite(this._reactor3d.viewport, this._reactor3d.scene);
                } else if (!wantsFilter && !this._reactor3dBelow.directWebGPU
                    && this._reactor3d.viewport && this._reactor3d.viewport.isWebGPU && this._reactor3d.viewport.isWebGPU()) {
                    this.createReactor3DSprite(this._reactor3d.viewport, this._reactor3d.scene);
                }
            }
            if (wantCamera) {
                const bitmap = new Bitmap(Graphics.width, Graphics.height);
                bitmap.fontFace = "monospace";
                bitmap.fontSize = Math.max(14, Math.round(Graphics.height / 30));
                this._rrCameraSprite = new Sprite(bitmap);
                this._rrCameraSecond = -1;
                this._rrCameraHost = host;
                host.addChild(this._rrCameraSprite);
            }
        }
        const live = this._rrScreenFilters;
        if (live && live.length) {
            // Kept small so the noise stays fine-grained however long the map is open.
            this._rrScreenFilterTime = ((this._rrScreenFilterTime || 0) + 1 / 60) % 600;
            for (let i = 0; i < live.length; i++) {
                live[i].resources.rrScreen.uniforms.uTime = this._rrScreenFilterTime;
            }
        }
        if (this._rrCameraSprite) {
            const now = new Date();
            if (now.getSeconds() !== this._rrCameraSecond) {
                this._rrCameraSecond = now.getSeconds();
                drawCamera(this._rrCameraSprite.bitmap, now);
            }
        }
    };

    const _Spriteset_Map_update = Spriteset_Map.prototype.update;
    Spriteset_Map.prototype.update = function() {
        _Spriteset_Map_update.call(this);
        this._rrUpdateScreenFilter();
    };

    const _Spriteset_Map_destroy = Spriteset_Map.prototype.destroy;
    Spriteset_Map.prototype.destroy = function() {
        this._rrClearScreenFilter();
        _Spriteset_Map_destroy.apply(this, arguments);
    };
})();
