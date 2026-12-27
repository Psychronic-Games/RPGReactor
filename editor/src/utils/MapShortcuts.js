// RPG Reactor - Map keyboard shortcuts
//
// Which key does what on the flat map. Kept apart from UIManager so the table
// can be read, and tested in Node, without the editor:
//   const MS = require('./MapShortcuts.js'); MS.resolve({ key: 'b' })
//
// Drawing tools take one letter each, as they do in Tiled: B the pencil
// (Tiled's Stamp Brush), R the rectangle, C the circle, F the fill, E the
// eraser, S the shadow pen. Ctrl with +, - and 0 zooms in, out and back to
// 100%; Ctrl+/ fits the whole map in the panel. The arrows scroll by a tile.
// X and Y mirror what is in hand left-right and top-bottom, Z turns it a
// quarter clockwise and Shift+Z back (Tiled's keys for the same). D turns
// random mode on and off; Ctrl+G asks for a tile to go to.
//
// resolve() only names the action. Whether the map has the keys at all (no
// dialog up, no text field, not the 3D view) is the caller's to decide.

(function (root) {
    'use strict';

    const TOOLS = { b: 'pencil', r: 'rectangle', c: 'circle', f: 'fill' };
    const TOGGLES = { e: 'eraser', s: 'shadow-pen', d: 'random-mode' };
    const FLIPS = { x: 'flipH', y: 'flipV', z: 'rotateCW' };
    const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

    /** The key each toolbar button, and each button under the palette that turns the brush, answers to: for its tooltip. */
    const KEY_OF = {
        pencil: 'B', rectangle: 'R', circle: 'C', fill: 'F', eraser: 'E', 'shadow-pen': 'S', 'random-mode': 'D',
        flipH: 'X', flipV: 'Y', rotateCW: 'Z', rotateCCW: 'Shift+Z'
    };

    /**
     * The map action a key press asks for, or null.
     *   { type: 'tool', tool }      pencil | rectangle | circle | fill
     *   { type: 'toggle', action }  eraser | shadow-pen
     *   { type: 'zoom', to }        'in' | 'out' | 'actual' | 'fit'
     *   { type: 'scroll', dx, dy }  in tiles
     *   { type: 'flip', op }        flipH | flipV | rotateCW | rotateCCW
     *   { type: 'goto' }            ask for a tile and go there
     */
    function resolve(event) {
        if (!event || typeof event.key !== 'string') return null;
        const command = !!(event.ctrlKey || event.metaKey);
        if (event.altKey) return null;

        if (command) {
            // Shift is allowed: on most layouts "+" is Shift+"=".
            switch (event.key) {
                case '+': case '=': return { type: 'zoom', to: 'in' };
                case '-': case '_': return event.shiftKey && event.key === '-' ? null : { type: 'zoom', to: 'out' };
                case '0': return event.shiftKey ? null : { type: 'zoom', to: 'actual' };
                case '/': return event.shiftKey ? null : { type: 'zoom', to: 'fit' };
                case 'g': case 'G': return event.shiftKey || event.repeat ? null : { type: 'goto' };
            }
            return null;
        }
        if (event.shiftKey) {
            // Shift+Z turns back. A held key keeps turning, a quarter a repeat.
            return event.key.toLowerCase() === 'z' ? { type: 'flip', op: 'rotateCCW' } : null;
        }

        const arrow = ARROWS[event.key];
        if (arrow) return { type: 'scroll', dx: arrow[0], dy: arrow[1] };

        const letter = event.key.toLowerCase();
        if (FLIPS[letter]) return event.repeat && letter !== 'z' ? null : { type: 'flip', op: FLIPS[letter] };
        // A held letter is one choice, not a stream of them (a held E would flicker the eraser).
        if (event.repeat) return null;
        if (TOOLS[letter]) return { type: 'tool', tool: TOOLS[letter] };
        if (TOGGLES[letter]) return { type: 'toggle', action: TOGGLES[letter] };
        return null;
    }

    /** A tooltip with its key after it: "Fill Tool (F)". Left alone when it already ends with that key. */
    function withKey(title, name) {
        const key = KEY_OF[name];
        const text = String(title == null ? '' : title);
        if (!key || !text) return text;
        const suffix = ` (${key})`;
        return text.endsWith(suffix) ? text : text + suffix;
    }

    const api = { resolve, withKey, KEY_OF };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.RRMapShortcuts = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null));
