// RPG Reactor - Tiled atlases
//
// The four pictures a map exported for Tiled draws its tiles from (TiledMap.js
// says why): in each, the tile at position N is Reactor's tile N, so Tiled's
// tile numbers and Reactor's ids are the same numbers.
//
//   tiles      64 columns   ids 0 to 2047      the B to G sheets, then A5
//   autotiles  48 columns   ids 2048 to 8191   a row per autotile kind, a column per piece
//   shadows    16 tiles     the sixteen quarter-shadow patterns
//   regions    256 tiles    region 0 to 255, each numbered
//
// Every tile is drawn by the editor's own canvas tile drawer, so the pictures
// show exactly what the map does. Animated water is drawn at its first frame.

(function (root) {
    'use strict';

    function canvasOf(width, height) {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = false;
        return { canvas, ctx };
    }

    /**
     * Draw the four atlases.
     *   tilemap     the TilemapManager (its drawTileToCanvas draws one tile by id)
     *   images      the tileset's sheets, as loadTilesetImagesForPreview gives them
     *   tileSize    the project's tile size
     *   regionColor region id -> 0xRRGGBB, optional
     * Returns { tiles, autotiles, shadows, regions }, each a canvas.
     */
    function build({ tilemap, images, tileSize, regionColor = null }) {
        const T = root.RRTiledMap;
        const size = tileSize;

        const tiles = canvasOf(T.TILE_ATLAS_COLUMNS * size, Math.ceil(T.TILE_ATLAS_COUNT / T.TILE_ATLAS_COLUMNS) * size);
        for (let id = 1; id < T.TILE_ATLAS_COUNT; id++) {
            tilemap.drawTileToCanvas(tiles.ctx, id, id % T.TILE_ATLAS_COLUMNS, Math.floor(id / T.TILE_ATLAS_COLUMNS), images, size);
        }

        const autotiles = canvasOf(T.AUTOTILE_COLUMNS * size, Math.ceil(T.AUTOTILE_COUNT / T.AUTOTILE_COLUMNS) * size);
        for (let local = 0; local < T.AUTOTILE_COUNT; local++) {
            tilemap.drawTileToCanvas(autotiles.ctx, T.AUTOTILE_BASE + local, local % T.AUTOTILE_COLUMNS, Math.floor(local / T.AUTOTILE_COLUMNS), images, size);
        }

        // Quarter shadows: bit 0 top-left, 1 top-right, 2 bottom-left, 3 bottom-right.
        const shadows = canvasOf(T.SHADOW_COUNT * size, size);
        shadows.ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
        for (let bits = 1; bits < T.SHADOW_COUNT; bits++) {
            for (let quarter = 0; quarter < 4; quarter++) {
                if (!(bits & (1 << quarter))) continue;
                shadows.ctx.fillRect(bits * size + (quarter % 2) * size / 2, Math.floor(quarter / 2) * size / 2, size / 2, size / 2);
            }
        }

        const regions = canvasOf(T.REGION_COLUMNS * size, Math.ceil(T.REGION_COUNT / T.REGION_COLUMNS) * size);
        regions.ctx.textAlign = 'center';
        regions.ctx.textBaseline = 'middle';
        regions.ctx.font = `bold ${Math.max(8, Math.round(size * 0.38))}px sans-serif`;
        for (let id = 1; id < T.REGION_COUNT; id++) {
            const x = (id % T.REGION_COLUMNS) * size, y = Math.floor(id / T.REGION_COLUMNS) * size;
            const color = regionColor ? Number(regionColor(id)) || 0 : 0;
            const rgb = color ? [color >> 16 & 255, color >> 8 & 255, color & 255]
                : hueToRgb((id * 47) % 360);
            regions.ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.75)`;
            regions.ctx.fillRect(x, y, size, size);
            regions.ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
            regions.ctx.strokeRect(x + 0.5, y + 0.5, size - 1, size - 1);
            regions.ctx.fillStyle = '#ffffff';
            regions.ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
            regions.ctx.lineWidth = 3;
            regions.ctx.strokeText(String(id), x + size / 2, y + size / 2);
            regions.ctx.lineWidth = 1;
            regions.ctx.fillText(String(id), x + size / 2, y + size / 2);
        }

        return { tiles: tiles.canvas, autotiles: autotiles.canvas, shadows: shadows.canvas, regions: regions.canvas };
    }

    /** A hue as a mid-bright colour, for regions the project gives no colour. */
    function hueToRgb(hue) {
        const c = 0.6, x = c * (1 - Math.abs((hue / 60) % 2 - 1)), m = 0.3;
        const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
        return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
    }

    /** A canvas as the bytes of a PNG file. */
    function toPng(canvas) {
        return Buffer.from(canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, ''), 'base64');
    }

    const api = { build, toPng };
    if (root) root.RRTiledAtlas = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null));
