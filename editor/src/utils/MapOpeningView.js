/**
 * MapOpeningView - the other side of a custom opening, seen through it in the 3D map view.
 *
 * The game draws, through each custom opening in sight, what stands past it (Reactor3D.Openings.prepareViews): the
 * far end's place on this map, or the world of the map it leads to, built unseen where it stands (O.addBody). The map
 * view does the same by the same steps: the other map is read from the project's files as last saved
 * (RRMapNeighborView.record), its world built a part a frame and never shown but through the opening.
 *
 * It is scenery: nothing here is picked or writes a file. The Surroundings tick leaves the openings plain.
 */
(function(root) {
    'use strict';

    const R = () => root.Reactor3D;
    const frame = fn => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 0));

    const api = {
        state(editor) {
            return editor._openingView || (editor._openingView = { frame: 0 });
        },

        shown() { return !root.RRMapEdges || root.RRMapEdges.visible(); },

        /** The other maps this map's openings lead to (a way back written into this map among them), the most the game keeps. */
        targets(map) {
            const O = R()?.Openings, id = Number(map && map.id) || 0, out = [];
            if (!O || !id) return out;
            for (const end of O.withBacks(O.of(map), id)) {
                const to = end.to && Number(end.to.map);
                if (to > 0 && to !== id && out.indexOf(to) < 0) out.push(to);
            }
            return out.slice(0, O.MOST_BODIES);
        },

        /**
         * Bring the worlds the openings lead to in line with the map as it stands: one no longer led to, or whose files
         * changed, goes; one kept from the scene before stands in this one. A world is built on a later frame
         * (`building`: this is that frame) and laid a part a frame after.
         */
        sync(editor, building = false) {
            const E = R(), O = E && E.Openings, N = E && E.Neighbors, view = root.RRMapNeighborView;
            const scene = editor && editor.mapScene, map = editor && editor.currentMap && editor.currentMap();
            if (!O || !N || !view || !editor.enabled || !scene || !scene._scene || !map) return;
            view.own(editor, map);
            const wanted = this.shown() ? this.targets(map) : [];
            let again = false, changed = false;
            for (const mapId of Array.from(O.bodies.keys())) {
                const body = O.bodies.get(mapId), record = wanted.indexOf(mapId) >= 0 ? view.record(editor, mapId) : null;
                if (!record || record.state === 'failed' || (record.state === 'ready' && body.viewKey !== record.stamp)) { O.removeBody(mapId); changed = true; }
            }
            for (const mapId of wanted) {
                const record = view.record(editor, mapId);
                if (!record || record.state === 'failed') continue;
                if (record.state !== 'ready') { again = true; continue; }
                let body = O.bodies.get(mapId);
                if (!body) {
                    if (!building) { again = true; continue; }
                    body = O.addBody(scene, record, record.bitmaps, record.host);
                    if (!body) continue;
                    body.viewKey = record.stamp;
                    changed = true;
                    again = true;
                } else if (body.stage) {
                    if (building) { try { N.stage(body); } catch (error) { body.stage = 0; } changed = true; }
                    again = again || !!body.stage;
                }
                // Kept from the scene before: into this one. Never drawn but through an opening.
                if (body.group.parent !== scene._scene) { scene._scene.add(body.group); body.group.updateMatrixWorld(true); changed = true; }
                body.group.visible = false;
                if (body.scene._sky) body.scene._sky.visible = false;
            }
            if (again) this.soon(editor);
            if (changed) editor.requestRender?.();
        },

        /** Each frame the view draws: the far side of each opening in sight, drawn into its picture first. */
        render(editor, scene) {
            const O = R()?.Openings, group = editor && editor._rrOpenings, map = editor && editor.currentMap && editor.currentMap();
            if (!O || !O.prepareViews || !group || !map || !editor.camera || !this.shown()) return;
            O.prepareViews(editor.renderer, editor.mapScene, scene, editor.camera, { group, mapData: map });
        },

        /** The scene is about to be destroyed: the worlds leave it whole, to stand in the next one. */
        hold(editor) {
            const O = R()?.Openings;
            if (O) for (const body of O.bodies.values()) body.group.parent?.remove(body.group);
        },

        /** Every world is let go (the view closes, or shows another project). */
        dispose(editor) {
            const O = R()?.Openings;
            if (O && O.dropBodies) O.dropBodies();
            if (O && O.dropViews) O.dropViews();
        },

        /** The frame after next: what is still to read, build or lay is worked on then, once the view has drawn. */
        soon(editor) {
            const state = this.state(editor);
            if (state.frame) return;
            state.frame = frame(() => {
                state.frame = frame(() => {
                    state.frame = 0;
                    try { this.sync(editor, true); } catch (error) { console.warn('Custom openings:', error); }
                });
            });
        },

        init() {
            if (typeof document === 'undefined' || this._bound) return;
            this._bound = true;
            const again = () => {
                const editor = root.reactor?.mapEditor3D;
                if (editor?.enabled && editor.mapScene) { try { this.sync(editor); } catch (error) { console.warn('Custom openings:', error); } }
            };
            document.addEventListener('rr-map-edited', event => { if (!event.detail || event.detail.surround) again(); });
            document.addEventListener('rr-surround-view', again);
            if (typeof window !== 'undefined') window.addEventListener('focus', again);
        }
    };

    root.RRMapOpeningView = api;
    if (typeof document !== 'undefined') {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => api.init());
        else api.init();
    }
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
