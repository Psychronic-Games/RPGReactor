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
    const STORAGE_KEY = 'rr-touch-ui-mode';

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

    /** Compute new zoom factor from a two-finger pinch gesture. */
    function pinchZoomFactor(startDist, currentDist, startZoom, minZoom = 0.25, maxZoom = 4) {
        if (!(startDist > 0) || !(currentDist > 0) || !(startZoom > 0)) return startZoom || 1;
        const ratio = currentDist / startDist;
        return Math.max(minZoom, Math.min(maxZoom, startZoom * ratio));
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
            this._onResize = () => this.sync();
        }

        _tt(text) {
            return (this.win?.I18n && typeof this.win.I18n.tText === 'function')
                ? this.win.I18n.tText(text)
                : text;
        }

        _readStoredMode() {
            try {
                const storage = this.win?.localStorage;
                return normalizeMode(storage?.getItem(STORAGE_KEY) || 'auto');
            } catch (_) {
                return 'auto';
            }
        }

        getMode() {
            return this.mode;
        }

        setMode(mode) {
            this.mode = normalizeMode(mode);
            try { this.win?.localStorage?.setItem(STORAGE_KEY, this.mode); } catch (_) { /* ignore */ }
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
            this._bindPinchGestures();
        }

        sync() {
            this.active = shouldActivate(this.mode, this.win);
            if (this.doc?.body?.classList) {
                this.doc.body.classList.toggle('rr-touch-ui', this.active);
            }
            if (!this.active) this.setDrawerOpen(false);
            if (this.active) this._ensureBar();
            if (this.barEl) this.barEl.style.display = this.active ? 'flex' : 'none';
        }

        _ensureBar() {
            if (!this.doc?.body || this.barEl) return;
            const backdrop = this.doc.createElement('div');
            backdrop.id = 'rr-touch-drawer-backdrop';
            backdrop.className = 'rr-touch-drawer-backdrop';
            backdrop.style.display = 'none';
            backdrop.addEventListener('click', () => this.setDrawerOpen(false));
            this.doc.body.appendChild(backdrop);
            this.backdropEl = backdrop;

            const bar = this.doc.createElement('div');
            bar.id = 'rr-touch-bar';
            bar.className = 'rr-touch-bar project-only';
            this.doc.body.appendChild(bar);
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

        _bindPinchGestures() {
            const container = this.doc?.getElementById?.('canvas-container');
            if (!container || container._rrPinchBound) return;
            container._rrPinchBound = true;
            let pinch = null;
            const distOf = touches => Math.hypot(
                touches[0].clientX - touches[1].clientX,
                touches[0].clientY - touches[1].clientY
            );
            const midOf = touches => ({
                x: (touches[0].clientX + touches[1].clientX) / 2,
                y: (touches[0].clientY + touches[1].clientY) / 2
            });
            container.addEventListener('touchstart', e => {
                if (e.touches && e.touches.length === 2) {
                    const tm = this.win?.reactor?.tilemapManager;
                    pinch = {
                        startDist: distOf(e.touches),
                        startZoom: tm?.zoom || 1,
                        lastMid: midOf(e.touches)
                    };
                }
            }, { passive: true });
            container.addEventListener('touchmove', e => {
                if (!pinch || !e.touches || e.touches.length !== 2) return;
                const tm = this.win?.reactor?.tilemapManager;
                const mid = midOf(e.touches);
                const dx = mid.x - pinch.lastMid.x;
                const dy = mid.y - pinch.lastMid.y;
                pinch.lastMid = mid;
                container.scrollLeft -= dx;
                container.scrollTop -= dy;
                if (tm && typeof tm.setZoom === 'function') {
                    const nextZoom = pinchZoomFactor(pinch.startDist, distOf(e.touches), pinch.startZoom);
                    tm.setZoom(nextZoom);
                }
            }, { passive: true });
            container.addEventListener('touchend', e => {
                if (!e.touches || e.touches.length < 2) pinch = null;
            }, { passive: true });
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
        STORAGE_KEY,
        normalizeMode,
        detectTouchViewport,
        shouldActivate,
        pinchZoomFactor,
        TouchUIManager,
        instance
    };
    root.RRTouchUI = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
