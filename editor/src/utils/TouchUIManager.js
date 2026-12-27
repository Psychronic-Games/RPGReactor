/**
 * TouchUIManager - Alternate touch-first UI mode for phones and tablets.
 *
 * Modes:
 *   'auto' (default) - activates on coarse-pointer / touch devices with compact viewports
 *   'on'             - always activates touch targets, slide-out sidebar drawer, and quick bar
 *   'off'            - forces standard desktop layout
 */
(function(root) {
    'use strict';

    const MODES = Object.freeze(['auto', 'on', 'off']);
    /** The editor's own settings record: OptionsManager writes the choice there (`touchUI`), this only reads it. */
    const SETTINGS_KEY = 'rr-settings';
    /** A second finger this soon after the first makes both a pinch, and what the first one drew is taken back. */
    const PINCH_WITHIN = 400;

    function normalizeMode(mode) {
        return MODES.includes(mode) ? mode : 'auto';
    }

    function detectTouchViewport(win = (typeof window !== 'undefined' ? window : null)) {
        if (!win) return false;
        const coarse = typeof win.matchMedia === 'function'
            ? win.matchMedia('(pointer: coarse)').matches
            : false;
        const touchPoints = Number(win.navigator?.maxTouchPoints || 0) > 0;
        const narrow = Number(win.innerWidth || 0) > 0 && Number(win.innerWidth) <= 1024;
        return coarse || (touchPoints && narrow);
    }

    function shouldActivate(mode, win = (typeof window !== 'undefined' ? window : null)) {
        const clean = normalizeMode(mode);
        if (clean === 'on') return true;
        if (clean === 'off') return false;
        return detectTouchViewport(win);
    }

    class TouchUIManager {
        constructor(options = {}) {
            this.win = options.window || (typeof window !== 'undefined' ? window : null);
            this.doc = options.document || (typeof document !== 'undefined' ? document : null);
            this.mode = normalizeMode(options.mode || this._readStoredMode());
            this.active = false;
            this.drawerOpen = false;
            this.barEl = null;
            this.backdropEl = null;
            this._touches = new Map(); // pointerId -> { x, y }, the fingers on the map
            this._pinch = null;
            this._onResize = () => this.sync();
        }

        _tt(text) {
            return (this.win?.I18n && typeof this.win.I18n.tText === 'function')
                ? this.win.I18n.tText(text)
                : text;
        }

        _readStoredMode() {
            try {
                return normalizeMode(JSON.parse(this.win.localStorage.getItem(SETTINGS_KEY)).touchUI);
            } catch (_) {
                return 'auto';
            }
        }

        getMode() {
            return this.mode;
        }

        setMode(mode) {
            this.mode = normalizeMode(mode);
            this.sync();
            return this.mode;
        }

        isActive() {
            return this.active;
        }

        setDrawerOpen(open) {
            this.drawerOpen = !!open && this.active;
            if (this.doc?.body?.classList) {
                this.doc.body.classList.toggle('rr-touch-drawer-open', this.drawerOpen);
            }
            if (this.backdropEl) {
                this.backdropEl.style.display = this.drawerOpen ? 'block' : 'none';
            }
        }

        toggleDrawer() {
            this.setDrawerOpen(!this.drawerOpen);
        }

        init() {
            this.sync();
            if (this.win?.addEventListener) {
                this.win.addEventListener('resize', this._onResize);
                this.win.addEventListener('rr-language-changed', () => this._renderBar());
            }
            this._bindPinch();
        }

        sync() {
            const wasActive = this.active;
            this.active = shouldActivate(this.mode, this.win);
            if (this.doc?.body?.classList) {
                this.doc.body.classList.toggle('rr-touch-ui', this.active);
            }
            if (!this.active) this.setDrawerOpen(false);
            if (this.active) this._ensureBar();
            if (this.active !== wasActive && this.win?.dispatchEvent && typeof Event === 'function') {
                // The map panel changed size with the layout: the canvas follows as it does the window's.
                this.win.dispatchEvent(new Event('resize'));
            }
        }

        _ensureBar() {
            // In the project's own screen: hidden with it on the welcome screen, and under every window.
            const host = this.doc?.getElementById?.('editor-ui');
            if (!host || this.barEl) return;
            const backdrop = this.doc.createElement('div');
            backdrop.id = 'rr-touch-drawer-backdrop';
            backdrop.className = 'rr-touch-drawer-backdrop';
            backdrop.style.display = 'none';
            backdrop.addEventListener('click', () => this.setDrawerOpen(false));
            host.appendChild(backdrop);
            this.backdropEl = backdrop;

            const bar = this.doc.createElement('div');
            bar.id = 'rr-touch-bar';
            bar.className = 'rr-touch-bar';
            host.appendChild(bar);
            this.barEl = bar;
            this._renderBar();
        }

        _renderBar() {
            if (!this.barEl) return;
            const tt = text => this._tt(text);
            const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
            const buttons = [
                { action: 'drawer', label: tt('Panels') },
                { action: 'pencil', label: tt('Paint') },
                { action: 'eraser', label: tt('Erase') },
                { action: 'events', label: tt('Events') },
                { action: 'undo', label: tt('Undo') },
                { action: 'redo', label: tt('Redo') },
                { action: 'database', label: tt('Database') },
                { action: 'playtest', label: tt('Playtest') }
            ];
            this.barEl.innerHTML = buttons.map(b =>
                `<button type="button" class="rr-touch-bar-btn" data-touch-action="${b.action}">${esc(b.label)}</button>`
            ).join('');
            this.barEl.querySelectorAll('.rr-touch-bar-btn').forEach(btn => {
                btn.addEventListener('click', () => this._handleBarAction(btn.dataset.touchAction));
            });
        }

        _handleBarAction(action) {
            const ui = this.win?.reactor?.uiManager;
            switch (action) {
                case 'drawer': this.toggleDrawer(); break;
                case 'pencil':
                    ui?.setDrawTool?.('pencil');
                    this.setDrawerOpen(false);
                    break;
                case 'eraser':
                    ui?.handleToolbarAction?.('eraser');
                    break;
                case 'events':
                    ui?.handleToolbarAction?.('toggle-event-mode');
                    break;
                case 'undo':
                    ui?.handleToolbarAction?.('undo');
                    break;
                case 'redo':
                    ui?.handleToolbarAction?.('redo');
                    break;
                case 'database':
                    this.setDrawerOpen(false);
                    ui?.handleToolbarAction?.('open-database');
                    break;
                case 'playtest':
                    this.setDrawerOpen(false);
                    ui?.handleToolbarAction?.('playtest');
                    break;
            }
        }

        /**
         * Two fingers on the flat map zoom and scroll it. Heard on the window, before PIXI and the map's tools: from the
         * second finger until the last one lifts, none of it paints a tile or drags an event.
         */
        _bindPinch() {
            const container = this.doc?.getElementById?.('canvas-container');
            if (!container || !this.win?.addEventListener) return;
            const onMap = target => target === container || (target?.tagName === 'CANVAS' && container.contains(target));
            this.win.addEventListener('pointerdown', e => {
                if (!this.active || e.pointerType !== 'touch' || !onMap(e.target)) return;
                if (this.win.reactor?.mapEditor3D?.enabled) return;
                this._touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
                if (this._touches.size === 1) {
                    this._firstTouch = { at: Date.now(), mark: this.win.reactor?.mapHistory?.mark() };
                } else {
                    if (!this._pinch) this._startPinch();
                    e.stopImmediatePropagation();
                }
            }, true);
            this.win.addEventListener('pointermove', e => {
                const touch = this._touches.get(e.pointerId);
                if (!touch) return;
                const before = this._fingers();
                touch.x = e.clientX;
                touch.y = e.clientY;
                if (!this._pinch) return;
                e.stopImmediatePropagation();
                if (before) this._movePinch(before, this._fingers());
            }, true);
            const lift = e => {
                if (!this._touches.delete(e.pointerId)) return;
                if (this._pinch) this._pinch.scale = null;
                if (this._touches.size === 0) this._endPinch();
            };
            this.win.addEventListener('pointerup', lift, true);
            this.win.addEventListener('pointercancel', lift, true);
            this.win.addEventListener('blur', () => { this._touches.clear(); this._endPinch(); });
            // The browser's own page zoom and scroll, where touch-action (styles.css) does not stop them.
            container.addEventListener('touchmove', e => {
                if (this._pinch && e.cancelable) e.preventDefault();
            }, { passive: false });
        }

        _tilemap() {
            return this.win?.reactor?.projectController?.getTilemapManager?.() || null;
        }

        /** The first two fingers: how far apart they are and the point between them. */
        _fingers() {
            const [a, b] = this._touches.values();
            if (!b) return null;
            return { distance: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        }

        _startPinch() {
            const reactor = this.win.reactor, tilemap = this._tilemap(), first = this._firstTouch;
            const history = reactor?.mapHistory, events = reactor?.eventManager;
            if (events?.isDragging) events.finishDragging();
            if (first.mark && Date.now() - first.at <= PINCH_WITHIN) history.backTo(first.mark);
            else history?.settle();
            events?.resetMapClickTracking?.();
            tilemap?.beginViewportGesture();
            this._pinch = { tilemap, scale: null };
        }

        _movePinch(before, now) {
            const pinch = this._pinch, tilemap = pinch.tilemap;
            if (!tilemap?.currentMap || !tilemap.container) return;
            // The scale the fingers ask for, kept apart from the map's own: that one goes in whole-pixel steps.
            if (pinch.scale === null) pinch.scale = tilemap.container.scale.x;
            if (before.distance > 0 && now.distance > 0) pinch.scale *= now.distance / before.distance;
            tilemap.pinchZoomTo(pinch.scale, before.x, before.y);
            tilemap.setViewportTransform(tilemap.container.x + now.x - before.x, tilemap.container.y + now.y - before.y);
            tilemap.updateScrollbars();
        }

        _endPinch() {
            if (!this._pinch) return;
            const tilemap = this._pinch.tilemap;
            this._pinch = null;
            tilemap?.endViewportGesture();
            tilemap?.scheduleVirtualViewportRefresh();
        }
    }

    const instance = new TouchUIManager();
    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => instance.init(), { once: true });
        } else {
            instance.init();
        }
    }

    const api = {
        MODES,
        SETTINGS_KEY,
        normalizeMode,
        detectTouchViewport,
        shouldActivate,
        TouchUIManager,
        instance
    };
    root.RRTouchUI = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
