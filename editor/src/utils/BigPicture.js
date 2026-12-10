/**
 * A picture bigger than one texture, in the editor's flat map view.
 *
 * A graphics card takes a texture up to MAX_TEXTURE_SIZE a side: 16384 on most
 * Windows machines and on Intel graphics. A parallax or an image layer painted
 * over a whole map passes that easily (6500 x 17000 for a map of 135 x 354
 * tiles of 48 px), and drawn as one texture it is black. Such a picture is cut
 * once into squares that fit (`BIG_TILE` a side, a whole number of 16 to 64 px
 * tiles) and drawn by a node that stands in for the PIXI.Sprite or
 * PIXI.TilingSprite that would have shown it: as a sprite it is the whole
 * picture (width and height scale it); repeating, it is `width` x `height` of
 * the picture repeated both ways, moved by `tilePosition`. The game does the
 * same in its Sprite and TilingSprite (`Bitmap.bigTilesOf` in the runtime);
 * the layout rule is the same (`big-parallax.test.cjs`).
 *
 * The squares of a picture are shared by every node that shows it, and those
 * of the last picture no node shows are kept, so a map drawn again does not
 * cut them again.
 */
(function(root) {
    'use strict';

    const limits = new WeakMap();
    const held = new Map();
    let idle = null;
    let NodeClass = null;

    const BigPicture = {
        BIG_TILE: 4032,
        /** The largest side drawn as one texture; 0 asks the graphics card. Set lower to see the squares on a card that takes more. */
        maxTextureSide: 0,

        limit(gl) {
            if (BigPicture.maxTextureSide > 0) return BigPicture.maxTextureSide;
            if (!gl || gl.isContextLost?.()) return 16384;
            if (!limits.has(gl)) limits.set(gl, Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 16384);
            return limits.get(gl);
        },

        /** Whether a loaded texture is too big for this context and must be shown by `create`. */
        isBig(texture, gl) {
            const width = texture?.source?.width || 0, height = texture?.source?.height || 0;
            if (width <= 2048 && height <= 2048) return false;
            const limit = BigPicture.limit(gl);
            return width > limit || height > limit;
        },

        /**
         * Where a picture's squares lie in a view, the picture repeated both
         * ways and its pixel (ox, oy) at the view's top left; written into
         * `out` (reused), the count returned. The runtime's `Bitmap.bigTileCells`.
         */
        cells(list, width, height, viewWidth, viewHeight, ox, oy, out) {
            if (!(viewWidth > 0) || !(viewHeight > 0) || !list.length) return 0;
            ox = ((ox % width) + width) % width;
            oy = ((oy % height) + height) % height;
            let count = 0;
            const side = list.side;
            if (side > 0 && list.cols > 0 && list.rows > 0 && viewWidth < width && viewHeight < height) {
                const cols = list.cols, rows = list.rows;
                const rWrap = oy + viewHeight > height, cWrap = ox + viewWidth > width;
                const rA0 = 0, rA1 = rWrap ? Math.floor((oy + viewHeight - height - 1e-6) / side) : -1;
                const rB0 = Math.floor(oy / side), rB1 = rWrap ? rows - 1 : Math.min(rows - 1, Math.floor((oy + viewHeight - 1e-6) / side));
                const cA0 = 0, cA1 = cWrap ? Math.floor((ox + viewWidth - width - 1e-6) / side) : -1;
                const cB0 = Math.floor(ox / side), cB1 = cWrap ? cols - 1 : Math.min(cols - 1, Math.floor((ox + viewWidth - 1e-6) / side));
                for (let rPass = 0; rPass < 2; rPass++) {
                    const r0 = rPass === 0 ? rA0 : rB0, r1 = rPass === 0 ? rA1 : rB1;
                    if (r1 < r0) continue;
                    const yShift = rPass === 0 ? height - oy : -oy;
                    for (let r = r0; r <= r1; r++) {
                        const rowBase = r * cols;
                        for (let cPass = 0; cPass < 2; cPass++) {
                            const c0 = cPass === 0 ? cA0 : cB0, c1 = cPass === 0 ? cA1 : cB1;
                            if (c1 < c0) continue;
                            const xShift = cPass === 0 ? width - ox : -ox;
                            for (let c = c0; c <= c1; c++) {
                                const i = rowBase + c, tile = list[i];
                                const x = tile.x + xShift, y = tile.y + yShift;
                                const left = x > 0 ? x : 0, right = x + tile.w < viewWidth ? x + tile.w : viewWidth;
                                if (right <= left) continue;
                                const top = y > 0 ? y : 0, bottom = y + tile.h < viewHeight ? y + tile.h : viewHeight;
                                if (bottom <= top) continue;
                                const cell = out[count] || (out[count] = { tile: 0, x: 0, y: 0, fx: 0, fy: 0, w: 0, h: 0 });
                                cell.tile = i;
                                cell.x = left;
                                cell.y = top;
                                cell.fx = left - x;
                                cell.fy = top - y;
                                cell.w = right - left;
                                cell.h = bottom - top;
                                count++;
                            }
                        }
                    }
                }
                return count;
            }
            for (let i = 0; i < list.length; i++) {
                const tile = list[i];
                let x0 = tile.x - ox;
                while (x0 + tile.w - width > 0) x0 -= width;
                let y0 = tile.y - oy;
                while (y0 + tile.h - height > 0) y0 -= height;
                for (let x = x0; x < viewWidth; x += width) {
                    const left = Math.max(0, x);
                    const right = Math.min(viewWidth, x + tile.w);
                    if (right <= left) continue;
                    for (let y = y0; y < viewHeight; y += height) {
                        const top = Math.max(0, y);
                        const bottom = Math.min(viewHeight, y + tile.h);
                        if (bottom <= top) continue;
                        const cell = out[count] || (out[count] = { tile: 0, x: 0, y: 0, fx: 0, fy: 0, w: 0, h: 0 });
                        cell.tile = i;
                        cell.x = left;
                        cell.y = top;
                        cell.fx = left - x;
                        cell.fy = top - y;
                        cell.w = right - left;
                        cell.h = bottom - top;
                        count++;
                    }
                }
            }
            return count;
        },

        /** The squares of a loaded picture (PIXI.Assets gives one texture source per file), cut from its image the first time. */
        acquire(texture) {
            const source = texture.source, key = source, width = source.width, height = source.height;
            let tiles = held.get(key);
            if (tiles && (tiles.width !== width || tiles.height !== height)) {
                held.delete(key);
                if (idle === tiles) idle = null;
                BigPicture._free(tiles);
                tiles = null;
            }
            if (!tiles) {
                const side = BigPicture.BIG_TILE;
                const list = [];
                list.side = side;
                list.cols = Math.ceil(width / side);
                list.rows = Math.ceil(height / side);
                tiles = { key, width, height, side, list, refs: 0 };
                for (let y = 0; y < height; y += side) {
                    for (let x = 0; x < width; x += side) {
                        const w = Math.min(side, width - x), h = Math.min(side, height - y);
                        const canvas = document.createElement('canvas');
                        canvas.width = w;
                        canvas.height = h;
                        canvas.getContext('2d').drawImage(source.resource, x, y, w, h, 0, 0, w, h);
                        list.push({
                            x, y, w, h,
                            source: new PIXI.CanvasSource({
                                resource: canvas, scaleMode: 'nearest', addressMode: 'clamp-to-edge',
                                autoGenerateMipmaps: false, label: `${source.label || 'picture'} @${x},${y}`
                            })
                        });
                    }
                }
                held.set(key, tiles);
            }
            if (idle === tiles) idle = null;
            tiles.refs++;
            return tiles;
        },

        release(tiles) {
            if (!tiles || --tiles.refs > 0) return;
            if (idle && idle !== tiles) {
                held.delete(idle.key);
                BigPicture._free(idle);
            }
            idle = tiles;
        },

        _free(tiles) {
            for (const tile of tiles.list) {
                const canvas = tile.source.resource;
                tile.source.destroy();
                if (canvas) {
                    canvas.width = 0;
                    canvas.height = 0;
                }
            }
            tiles.list = [];
        },

        /** Every picture let go (a project closed). */
        clear() {
            for (const tiles of held.values()) BigPicture._free(tiles);
            held.clear();
            idle = null;
        },

        /**
         * A node showing a big picture: as a PIXI.Sprite would (`repeat` false),
         * or as a PIXI.TilingSprite of `width` x `height` would.
         */
        create(texture, { repeat = false, width = 0, height = 0 } = {}) {
            if (!NodeClass) NodeClass = makeNodeClass();
            return new NodeClass(BigPicture.acquire(texture), repeat, width, height);
        }
    };

    function makeNodeClass() {
        const containerWidth = Object.getOwnPropertyDescriptor(PIXI.Container.prototype, 'width');
        const containerHeight = Object.getOwnPropertyDescriptor(PIXI.Container.prototype, 'height');
        return class BigPictureNode extends PIXI.Container {
            constructor(tiles, repeat, width, height) {
                super();
                this.label = 'big picture';
                this.rrBigPicture = tiles;
                this._repeat = !!repeat;
                this._viewWidth = Math.round(width) || tiles.width;
                this._viewHeight = Math.round(height) || tiles.height;
                this._cells = [];
                this._pieces = [];
                this._laid = null;
                this.tilePosition = new PIXI.ObservablePoint({ _onUpdate: () => this._lay() }, 0, 0);
                this._lay();
            }

            // Repeating, its size is the view's; as a sprite, setting it scales the picture.
            get width() { return this._repeat ? this._viewWidth * Math.abs(this.scale.x) : containerWidth.get.call(this); }
            set width(value) {
                if (!this._repeat) { containerWidth.set.call(this, value); return; }
                this._viewWidth = Math.max(0, Math.round(value));
                this._lay();
            }
            get height() { return this._repeat ? this._viewHeight * Math.abs(this.scale.y) : containerHeight.get.call(this); }
            set height(value) {
                if (!this._repeat) { containerHeight.set.call(this, value); return; }
                this._viewHeight = Math.max(0, Math.round(value));
                this._lay();
            }

            _lay() {
                const tiles = this.rrBigPicture;
                if (!tiles || this.destroyed) return;
                const vw = this._repeat ? this._viewWidth : tiles.width, vh = this._repeat ? this._viewHeight : tiles.height;
                const ox = this._repeat ? -Math.round(this.tilePosition.x) : 0, oy = this._repeat ? -Math.round(this.tilePosition.y) : 0;
                const key = `${vw},${vh},${ox},${oy}`;
                if (this._laid === key) return;
                this._laid = key;
                const count = BigPicture.cells(tiles.list, tiles.width, tiles.height, vw, vh, ox, oy, this._cells);
                const pieces = this._pieces;
                for (let n = 0; n < count; n++) {
                    const cell = this._cells[n], source = tiles.list[cell.tile].source;
                    let piece = pieces[n];
                    if (!piece || piece.texture.source !== source) {
                        const texture = new PIXI.Texture({ source, frame: new PIXI.Rectangle(cell.fx, cell.fy, cell.w, cell.h), dynamic: true });
                        if (piece) {
                            const old = piece.texture;
                            piece.texture = texture;
                            old.destroy();
                        } else {
                            piece = new PIXI.Sprite(texture);
                            pieces.push(piece);
                            this.addChild(piece);
                        }
                    } else {
                        const frame = piece.texture.frame;
                        if (frame.x !== cell.fx || frame.y !== cell.fy || frame.width !== cell.w || frame.height !== cell.h) {
                            frame.x = cell.fx;
                            frame.y = cell.fy;
                            frame.width = cell.w;
                            frame.height = cell.h;
                            piece.texture.update();
                        }
                    }
                    piece.position.set(cell.x, cell.y);
                    piece.visible = true;
                }
                for (let n = count; n < pieces.length; n++) pieces[n].visible = false;
            }

            destroy() {
                if (this.destroyed) return;
                const tiles = this.rrBigPicture;
                this.rrBigPicture = null;
                this._pieces = [];
                // The squares' sources are shared; each piece's texture is its own.
                super.destroy({ children: true, texture: true });
                BigPicture.release(tiles);
            }
        };
    }

    root.RRBigPicture = BigPicture;
    if (typeof module !== 'undefined' && module.exports) module.exports = BigPicture;
})(typeof window !== 'undefined' ? window : globalThis);
