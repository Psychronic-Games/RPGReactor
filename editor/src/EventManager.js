// RPG Reactor - Event Manager
// Handles event creation, editing, and management on maps

const EVENT_DOUBLE_CLICK_INTERVAL = 500;

class EventManager {
    constructor(projectController, databaseManager) {
        this.projectController = projectController;
        this.databaseManager = databaseManager;
        this.currentMap = null;
        this.selectedEvent = null;
        this.clipboard = null; // For cut/copy/paste
        this.eventMode = false; // Whether event editing mode is active
        this.eventSprites = new Map(); // Map of event ID to sprite
        this.eventContainer = null; // Pixi container for event sprites
        this.contextMenu = null;
        this.findDialog = null;
        this.currentSearchResults = [];
        this.currentSearchIndex = 0;
        this.hoverHighlight = null; // Graphics for hover highlighting
        this.selectionHighlight = null; // Graphics for selection highlighting (stays on clicked tile)
        this.selectedTileX = null; // Currently selected tile X
        this.selectedTileY = null; // Currently selected tile Y
        this.isDragging = false; // Whether we're currently dragging an event
        this.draggedEvent = null; // The event being dragged
        this.dragOffset = { x: 0, y: 0 }; // Offset from event position to mouse position
        this.startingPositionContainer = null; // Container for starting position markers
        this.contextMenuCloseHandler = null; // Context menu close handler reference
        this.tilesetPaletteViewer = null; // Reference to tileset palette viewer for tile selection
        this.sidebarResizer = null; // Reference to sidebar resizer for updating handle visibility
        this._eventInteractionContainer = null;
        this._eventContextMenuCanvas = null;
        this._eventContextMenuHandler = null;
        this._lastMapClickTime = 0;
        this._lastMapClickX = null;
        this._lastMapClickY = null;

        // Undo/Redo system
        this.undoStack = [];
        this.redoStack = [];
        this.maxUndoSteps = 50; // Maximum number of undo steps to store

        // Event editor
        this.eventEditor = null; // Will be initialized when needed

        // Callbacks
        this.onCoordinatesChange = null; // Callback for when mouse coordinates change
        this.onUndoStateChange = null; // Callback for when undo/redo availability changes

        // Setup event editor modal close button
        this.setupEventEditorModal();
    }

    // Set tileset palette viewer reference
    setTilesetPaletteViewer(viewer) {
        this.tilesetPaletteViewer = viewer;
    }

    // Set sidebar resizer reference
    setSidebarResizer(resizer) {
        this.sidebarResizer = resizer;
    }

    // Undo/Redo system methods
    // An event's 3D models live in the map sidecar (map.reactor3d.events),
    // keyed by event id — not in the event itself. Copy, paste, delete,
    // and undo must all carry that entry along or models silently detach.
    _eventModelStore(create = false) {
        const map = this.currentMap;
        if (!map) return null;
        if (!map.reactor3d || typeof map.reactor3d !== 'object') {
            if (!create) return null;
            map.reactor3d = { version: 1, mode: '3d' };
        }
        if (!map.reactor3d.events || typeof map.reactor3d.events !== 'object') {
            if (!create) return null;
            map.reactor3d.events = {};
        }
        return map.reactor3d.events;
    }

    _eventModels(eventId) {
        const store = this._eventModelStore();
        const entry = store && store[String(eventId)];
        return entry ? JSON.parse(JSON.stringify(entry)) : null;
    }

    _setEventModels(eventId, models) {
        const key = String(eventId);
        if (models && Object.keys(models).length) {
            this._eventModelStore(true)[key] = JSON.parse(JSON.stringify(models));
            return;
        }
        const store = this._eventModelStore();
        if (!store) return;
        delete store[key];
        if (!Object.keys(store).length) delete this.currentMap.reactor3d.events;
    }

    _eventModelsSnapshot() {
        const store = this._eventModelStore();
        return store ? JSON.parse(JSON.stringify(store)) : null;
    }

    _restoreEventModels(models) {
        const map = this.currentMap;
        if (!map) return;
        if (models && Object.keys(models).length) {
            if (!map.reactor3d || typeof map.reactor3d !== 'object') {
                map.reactor3d = { version: 1, mode: '3d' };
            }
            map.reactor3d.events = JSON.parse(JSON.stringify(models));
        } else if (map.reactor3d) {
            delete map.reactor3d.events;
        }
    }

    _eventHeightsSnapshot() {
        const heights = this.currentMap?.reactor3d?.eventZ;
        return heights ? JSON.parse(JSON.stringify(heights)) : null;
    }

    _restoreEventHeights(snapshot) {
        if (!Object.prototype.hasOwnProperty.call(snapshot, 'heights')) return;
        const map = this.currentMap;
        if (snapshot.heights && Object.keys(snapshot.heights).length) {
            map.reactor3d ||= { version: 1, mode: '3d' };
            map.reactor3d.eventZ = JSON.parse(JSON.stringify(snapshot.heights));
        } else if (map.reactor3d) delete map.reactor3d.eventZ;
    }

    /** The events' footprints (`reactor3d.eventSize`), for an undo step. */
    _eventSizesSnapshot() {
        const sizes = this.currentMap?.reactor3d?.eventSize;
        return sizes ? JSON.parse(JSON.stringify(sizes)) : null;
    }

    /** The footprints measured from events' models (`reactor3d.eventSizeAuto`), for an undo step. */
    _eventAutoSizesSnapshot() {
        const sizes = this.currentMap?.reactor3d?.eventSizeAuto;
        return sizes ? JSON.parse(JSON.stringify(sizes)) : null;
    }

    _restoreEventSizes(snapshot) {
        if (!snapshot || !Object.prototype.hasOwnProperty.call(snapshot, 'sizes')) return;
        const map = this.currentMap;
        if (Object.prototype.hasOwnProperty.call(snapshot, 'autoSizes')) {
            if (snapshot.autoSizes && Object.keys(snapshot.autoSizes).length) {
                map.reactor3d ||= { version: 1 };
                map.reactor3d.eventSizeAuto = JSON.parse(JSON.stringify(snapshot.autoSizes));
            } else if (map.reactor3d) delete map.reactor3d.eventSizeAuto;
        }
        if (snapshot.sizes && Object.keys(snapshot.sizes).length) {
            map.reactor3d ||= { version: 1 };
            map.reactor3d.eventSize = JSON.parse(JSON.stringify(snapshot.sizes));
        } else if (map.reactor3d) delete map.reactor3d.eventSize;
        if (map.reactor3d && typeof RRMapElevation !== 'undefined' && RRMapElevation.markEventSizes) RRMapElevation.markEventSizes(map);
    }

    _eventPlacement(eventId) {
        const sidecar = this.currentMap?.reactor3d;
        const size = sidecar?.eventSize?.[eventId];
        const auto = sidecar?.eventSizeAuto?.[eventId];
        return { height: Number(sidecar?.eventZ?.[eventId]) || 0, preview: sidecar?.eventPreviews?.[eventId] ?? null, size: Array.isArray(size) ? size.slice() : null, auto: Array.isArray(auto) ? auto.slice() : null };
    }

    _setEventPlacement(eventId, placement) {
        const map = this.currentMap;
        if (!map) return;
        // A copied event keeps its footprint; a removed one takes it with it.
        if (typeof RRMapElevation !== 'undefined' && RRMapElevation.setEventSize) RRMapElevation.setEventSize(map, eventId, placement?.size || [1, 1]);
        if (typeof RRMapElevation !== 'undefined' && RRMapElevation.setEventSizeAuto) RRMapElevation.setEventSizeAuto(map, eventId, placement?.auto || null);
        for (const [field, value] of [['eventZ', placement?.height], ['eventPreviews', placement?.preview]]) {
            const present = field === 'eventZ' ? Number.isFinite(value) && value > 0 : Number.isInteger(value) && value >= 0;
            if (present) {
                map.reactor3d ||= { version: 1, mode: '3d' };
                map.reactor3d[field] ||= {};
                map.reactor3d[field][String(eventId)] = value;
            } else if (map.reactor3d?.[field]) {
                delete map.reactor3d[field][String(eventId)];
                if (!Object.keys(map.reactor3d[field]).length) delete map.reactor3d[field];
            }
        }
    }

    _eventPreviewsSnapshot() {
        const previews = this.currentMap?.reactor3d?.eventPreviews;
        return previews ? JSON.parse(JSON.stringify(previews)) : null;
    }

    _restoreEventPreviews(snapshot) {
        if (!Object.prototype.hasOwnProperty.call(snapshot, 'previews')) return;
        const map = this.currentMap;
        if (snapshot.previews && Object.keys(snapshot.previews).length) {
            map.reactor3d ||= { version: 1, mode: '3d' };
            map.reactor3d.eventPreviews = JSON.parse(JSON.stringify(snapshot.previews));
        } else if (map.reactor3d) delete map.reactor3d.eventPreviews;
    }

    _restoreEventSelection() {
        // The event window open over the map writes OK into the event it was opened on: after an undo or redo that
        // is a copy the map no longer holds, so it follows the map's event of the same id (or OK saved to nothing).
        const editor = this.eventEditor;
        if (editor?.sourceEvent && (typeof editor.isOpen !== 'function' || editor.isOpen())) {
            const now = (this.currentMap?.events || []).find(e => e && e.id === editor.sourceEvent.id);
            if (now) editor.sourceEvent = now;
            // The step undone was the one that put the open event on the map: the window holds an event that is
            // not placed again, so OK and Apply put it back (they wrote into the copy the map had dropped).
            else editor.needsInitialCommit = true;
        }
        if (!this.selectedEvent) return;
        this.selectedEvent = this.currentMap.events.find(e => e && e.id === this.selectedEvent.id) || null;
        this.selectedTileX = this.selectedEvent?.x ?? null;
        this.selectedTileY = this.selectedEvent?.y ?? null;
    }

    saveState() {
        if (!this.currentMap) return;

        // Save a deep copy of the current events array, with the sidecar
        // model entries that belong to those events.
        const eventsData = {
            events: JSON.parse(JSON.stringify(this.currentMap.events || [])),
            models: this._eventModelsSnapshot(),
            heights: this._eventHeightsSnapshot(),
            sizes: this._eventSizesSnapshot(),
            autoSizes: this._eventAutoSizesSnapshot(),
            previews: this._eventPreviewsSnapshot(),
            vehicles: this._vehicleStartsSnapshot()
        };
        this.undoStack.push(eventsData);

        // Clear redo stack on new action
        this.redoStack = [];

        // Limit undo stack size
        if (this.undoStack.length > this.maxUndoSteps) {
            this.undoStack.shift();
        }

        // Notify about undo state change
        this.notifyUndoStateChange();
    }

    undo() {
        if (this.undoStack.length === 0) return;

        // Save current state to redo stack
        this.redoStack.push({
            events: JSON.parse(JSON.stringify(this.currentMap.events || [])),
            models: this._eventModelsSnapshot(),
            heights: this._eventHeightsSnapshot(),
            sizes: this._eventSizesSnapshot(),
            autoSizes: this._eventAutoSizesSnapshot(),
            previews: this._eventPreviewsSnapshot(),
            vehicles: this._vehicleStartsSnapshot()
        });

        // Restore previous state
        const popped = this.undoStack.pop();
        // A step that moved a vehicle is one in both directions (see moveVehicleStart).
        if (popped && popped.vehicleStep) this.redoStack[this.redoStack.length - 1].vehicleStep = true;
        const previousData = Array.isArray(popped)
            ? { events: popped, models: this._eventModelsSnapshot() }
            : popped;
        this.currentMap.events = previousData.events;
        this._restoreEventModels(previousData.models);
        this._restoreEventHeights(previousData);
        this._restoreEventSizes(previousData);
        this._restoreEventPreviews(previousData);
        this._restoreVehicleStarts(previousData);
        // The lights the step let go of (a deleted event's) or took up again are part of it, both ways.
        if (previousData.lights) { this.redoStack[this.redoStack.length - 1].lights = previousData.lights; this._applyLightLinks(previousData.lights, 'was'); }

        // Undo restores cloned data, so the selection must follow that object.
        this._restoreEventSelection();

        // Re-render events
        this.renderEvents();

        // Notify about undo state change
        this.notifyUndoStateChange();
    }

    redo() {
        if (this.redoStack.length === 0) return;

        // Save current state to undo stack
        this.undoStack.push({
            events: JSON.parse(JSON.stringify(this.currentMap.events || [])),
            models: this._eventModelsSnapshot(),
            heights: this._eventHeightsSnapshot(),
            sizes: this._eventSizesSnapshot(),
            autoSizes: this._eventAutoSizesSnapshot(),
            previews: this._eventPreviewsSnapshot(),
            vehicles: this._vehicleStartsSnapshot()
        });

        // Restore next state
        const popped = this.redoStack.pop();
        if (popped && popped.vehicleStep) this.undoStack[this.undoStack.length - 1].vehicleStep = true;
        const nextData = Array.isArray(popped)
            ? { events: popped, models: this._eventModelsSnapshot() }
            : popped;
        this.currentMap.events = nextData.events;
        this._restoreEventModels(nextData.models);
        this._restoreEventHeights(nextData);
        this._restoreEventSizes(nextData);
        this._restoreEventPreviews(nextData);
        this._restoreVehicleStarts(nextData);
        if (nextData.lights) { this.undoStack[this.undoStack.length - 1].lights = nextData.lights; this._applyLightLinks(nextData.lights, 'now'); }

        // Undo restores cloned data, so the selection must follow that object.
        this._restoreEventSelection();

        // Re-render events
        this.renderEvents();

        // Notify about undo state change
        this.notifyUndoStateChange();
    }

    canUndo() {
        return this.undoStack.length > 0;
    }

    canRedo() {
        return this.redoStack.length > 0;
    }

    clearUndoHistory() {
        this.undoStack = [];
        this.redoStack = [];
        this.notifyUndoStateChange();
    }

    notifyUndoStateChange() {
        if (this.onUndoStateChange) {
            this.onUndoStateChange(this.canUndo(), this.canRedo());
        }
    }

    // Initialize event layer and container
    initializeEventLayer(tilemapManager) {
        if (!tilemapManager || !tilemapManager.container) {
            console.warn('Cannot initialize event layer: tilemap manager not ready');
            return;
        }

        // Remove old containers if they exist and parent has changed
        if (this.eventContainer && this.eventContainer.parent !== tilemapManager.container) {
            if (this.eventContainer.parent) {
                this.eventContainer.parent.removeChild(this.eventContainer);
            }
            if (this.eventPreviewContainer?.parent) {
                this.eventPreviewContainer.parent.removeChild(this.eventPreviewContainer);
            }
            this.eventPreviewContainer = null;
            this.eventContainer = null;
        }

        if (this.hoverHighlight && this.hoverHighlight.parent !== tilemapManager.container) {
            if (this.hoverHighlight.parent) {
                this.hoverHighlight.parent.removeChild(this.hoverHighlight);
            }
            this.hoverHighlight = null;
        }

        if (this.selectionHighlight && this.selectionHighlight.parent !== tilemapManager.container) {
            if (this.selectionHighlight.parent) {
                this.selectionHighlight.parent.removeChild(this.selectionHighlight);
            }
            this.selectionHighlight = null;
        }

        if (this.editingHighlight && this.editingHighlight.parent !== tilemapManager.container) {
            if (this.editingHighlight.parent) this.editingHighlight.parent.removeChild(this.editingHighlight);
            this.editingHighlight = null;
        }

        if (this.startingPositionContainer && this.startingPositionContainer.parent !== tilemapManager.container) {
            if (this.startingPositionContainer.parent) {
                this.startingPositionContainer.parent.removeChild(this.startingPositionContainer);
            }
            this.startingPositionContainer = null;
        }

        // Create event container if it doesn't exist
        if (!this.eventContainer) {
            this.eventPreviewContainer = new PIXI.Container();
            this.eventPreviewContainer.label = 'event previews';
            tilemapManager.container.addChild(this.eventPreviewContainer);
            this.eventContainer = new PIXI.Container();
            this.eventContainer.label = 'events';
            tilemapManager.container.addChild(this.eventContainer);
            console.debug('Event container created');
        }

        // Create hover highlight graphics for the cell under the event cursor.
        if (!this.hoverHighlight) {
            this.hoverHighlight = new PIXI.Graphics();
            this.hoverHighlight.visible = false;
            tilemapManager.container.addChild(this.hoverHighlight);
        }

        // Create selection highlight graphics (stays on selected tile)
        if (!this.selectionHighlight) {
            this.selectionHighlight = new PIXI.Graphics();
            this.selectionHighlight.visible = false;
            tilemapManager.container.addChild(this.selectionHighlight);
        }

        // The outline on the event whose editor window is open, in event and tile mode alike.
        if (!this.editingHighlight) {
            this.editingHighlight = new PIXI.Graphics();
            this.editingHighlight.label = 'editing event';
            this.editingHighlight.visible = false;
            tilemapManager.container.addChild(this.editingHighlight);
        }

        // Create starting position container
        if (!this.startingPositionContainer) {
            this.startingPositionContainer = new PIXI.Container();
            this.startingPositionContainer.label = 'startingPositions';
            tilemapManager.container.addChild(this.startingPositionContainer);
        }

        this.tilemapManager = tilemapManager;
    }

    // Set the current map
    setCurrentMap(mapData) {
        this.currentMap = mapData;
        this.selectedEvent = null;
        this.selectedTileX = null;
        this.selectedTileY = null;
        this._lastMapClickTime = 0;
        this._lastMapClickX = null;
        this._lastMapClickY = null;
        // Find's results name the old map's events: Find Next must not walk them on this one.
        this.currentSearchResults = [];
        this.currentSearchIndex = 0;
        if (this._eventsListState) {
            this._eventsListState.query = '';
            this._eventsListState.folder = '';
        }
        const evSearch = typeof document !== 'undefined' && typeof document.querySelector === 'function'
            ? document.querySelector('#events-list-toolbar .rr-ev-search')
            : null;
        if (evSearch) evSearch.value = '';
        if (this.selectionHighlight) this.selectionHighlight.visible = false;
        this.hideHoverHighlight();

        // Re-initialize event layer for the new map
        if (this.tilemapManager) {
            this.initializeEventLayer(this.tilemapManager);
        }

        this.renderEvents();

        // Re-establish event interaction if event mode is active
        if (this.eventMode) {
            this.setupEventInteraction();
            this.renderStartingPositions();
        }
    }

    // Enable/disable event mode
    setEventMode(enabled) {
        // Release media authoring and its gizmos before Event mode owns the map.
        if (enabled) {
            if (typeof window !== 'undefined' && window.reactor?.claimMapTool) window.reactor.claimMapTool('events');
            else this.projectController?.mediaSurfaceManager?.close();
        }
        this.eventMode = enabled;
        if (typeof window !== 'undefined') window.RRBattleSetup?.sync(this);
        this.projectController?.mediaSurfacePreviewManager?.syncToolInteraction?.();
        console.debug(`Event mode: ${enabled ? 'enabled' : 'disabled'}`);

        if (enabled) {
            this.setupEventInteraction();
            this.renderStartingPositions(); // Show starting positions when entering event mode
            if (this.startingPositionContainer) {
                this.startingPositionContainer.visible = true;
            }
            // Set cursor for event mode
            if (this.tilemapManager && this.tilemapManager.container) {
                this.tilemapManager.container.cursor = 'default';
            }
        } else {
            this.removeEventInteraction();
            // What was picked up goes with the tool: an event left selected kept its model card and its arrows over the map.
            if (this.selectedEvent || Number.isInteger(this.selectedTileX)) this.selectEvent(null);
            // Hide starting positions when leaving event mode
            if (this.startingPositionContainer) {
                this.startingPositionContainer.visible = false;
            }
            // Restore cursor for tile editing mode
            if (this.tilemapManager && this.tilemapManager.container) {
                this.tilemapManager.container.cursor = 'crosshair';
            }
            // Hide coordinate display when leaving event mode
            if (this.onCoordinatesChange) {
                this.onCoordinatesChange(null, null);
            }
        }
    }

    // Set up right-click context menu and event interaction
    setupEventInteraction() {
        if (!this.tilemapManager || !this.tilemapManager.container) {
            console.warn('Cannot setup event interaction: tilemap manager not ready');
            return;
        }

        const container = this.tilemapManager.container;
        if (this._eventInteractionContainer === container) return;
        if (this._eventInteractionContainer) this.removeEventInteraction();
        this._eventInteractionContainer = container;
        this._eventPointerHandlers = {};
        const on = (eventName, handler) => {
            this._eventPointerHandlers[eventName] = handler;
            container.on(eventName, handler);
        };

        // Make container interactive
        container.interactive = true;
        container.cursor = 'default';

        // Disable browser context menu on the canvas
        const canvasElement = container.view || document.querySelector('canvas');
        if (canvasElement && this._eventContextMenuCanvas !== canvasElement) {
            if (this._eventContextMenuCanvas && this._eventContextMenuHandler) {
                this._eventContextMenuCanvas.removeEventListener('contextmenu', this._eventContextMenuHandler);
            }
            this._eventContextMenuHandler = (e) => {
                e.preventDefault();
                return false;
            };
            this._eventContextMenuCanvas = canvasElement;
            canvasElement.addEventListener('contextmenu', this._eventContextMenuHandler);
        }

        // Mouse leave handler
        on('pointerleave', () => {
            this.hideHoverHighlight();
            // Selection highlight stays visible even when mouse leaves.
        });

        // Right-click handler
        on('rightdown', (event) => {
            event.stopPropagation();
            event.data.originalEvent.preventDefault();
            this.resetMapClickTracking();

            // Suppress the native browser/NW.js context menu that follows this pointerdown
            const suppressContextMenu = (e) => { e.preventDefault(); e.stopPropagation(); };
            document.addEventListener('contextmenu', suppressContextMenu, { capture: true, once: true });

            // Cancel any ongoing drag
            if (this.isDragging) {
                this.isDragging = false;
                this.draggedEvent = null;
                this.dragOffset = { x: 0, y: 0 };
                if (this.tilemapManager.container) {
                    this.tilemapManager.container.cursor = 'default';
                }
            }

            const pos = event.data.getLocalPosition(container);
            const tileX = Math.floor(pos.x / this.tilemapManager.TILE_WIDTH);
            const tileY = Math.floor(pos.y / this.tilemapManager.TILE_HEIGHT);

            // Update selection to this tile
            this.selectTile(tileX, tileY);

            // Check if there's an event at this position
            const eventAtPos = this.getEventAt(tileX, tileY);

            // Use the original mouse event position for context menu
            const mouseX = event.data.originalEvent.clientX;
            const mouseY = event.data.originalEvent.clientY;

            this.showContextMenu(mouseX, mouseY, tileX, tileY, eventAtPos);
        });

        on('pointerdown', (event) => {
            this.handleMapPointerDown(event, container);
        });

        // Mouse move handler for dragging
        on('pointermove', (event) => {
            this.updateHoverHighlight(event, container);
            if (this.isDragging && this.draggedEvent) {
                this.updateDrag(event);
            }
        });

        // Mouse up handler for finishing drag
        on('pointerup', (event) => {
            if (this.isDragging) {
                this.finishDragging(event);
            }
        });

        on('pointerupoutside', (event) => {
            if (this.isDragging) {
                this.finishDragging(event);
            }
        });
    }

    // Remove event interaction
    removeEventInteraction() {
        const container = this._eventInteractionContainer;
        if (container) {
            for (const [eventName, handler] of Object.entries(this._eventPointerHandlers || {})) {
                container.off(eventName, handler);
            }
        }
        this._eventPointerHandlers = null;
        this._eventInteractionContainer = null;
        this.resetMapClickTracking();

        if (this._eventContextMenuCanvas && this._eventContextMenuHandler) {
            this._eventContextMenuCanvas.removeEventListener('contextmenu', this._eventContextMenuHandler);
            this._eventContextMenuCanvas = null;
            this._eventContextMenuHandler = null;
        }

        // Hide selection highlight when leaving event mode
        if (this.selectionHighlight) {
            this.selectionHighlight.visible = false;
        }
        this.hideHoverHighlight();

        // Clear selected tile
        this.selectedTileX = null;
        this.selectedTileY = null;

        // Cancel any ongoing drag
        this.isDragging = false;
        this.draggedEvent = null;
    }

    resetMapClickTracking() {
        this._lastMapClickTime = 0;
        this._lastMapClickX = null;
        this._lastMapClickY = null;
    }

    handleMapPointerDown(event, container = this.tilemapManager?.container) {
        if (!this.eventMode || !this.currentMap || !container ||
            event.data.button !== 0 || event.data.originalEvent?.shiftKey) {
            this.resetMapClickTracking();
            return;
        }

        const pos = event.data.getLocalPosition(container);
        const tileX = Math.floor(pos.x / this.tilemapManager.TILE_WIDTH);
        const tileY = Math.floor(pos.y / this.tilemapManager.TILE_HEIGHT);
        if (tileX < 0 || tileX >= this.currentMap.width || tileY < 0 || tileY >= this.currentMap.height) {
            this.resetMapClickTracking();
            return;
        }

        // Battle Setup has a unit or the battle start picked: the click stands it on an empty tile.
        if (typeof window !== 'undefined' && window.RRBattleSetup?.placeAt(this, tileX, tileY)) {
            this.resetMapClickTracking();
            return;
        }

        const currentTime = Date.now();
        const isDoubleClick = this.isMapDoubleClick(
            tileX, tileY, event.data.originalEvent, currentTime);

        if (isDoubleClick) {
            this.resetMapClickTracking();
            this.activateEventAt(tileX, tileY);
            return;
        }

        this._lastMapClickTime = currentTime;
        this._lastMapClickX = tileX;
        this._lastMapClickY = tileY;
        this.selectTile(tileX, tileY);

        const eventAtPos = this.getEventAt(tileX, tileY) || null;
        // A Database vehicle's placement is taken hold of like an event: dragged, it moves its start in the Database.
        const vehicleAtPos = eventAtPos ? null : this.getVehicleAt(tileX, tileY);
        if (vehicleAtPos) {
            this.selectEvent(null);
            this.selectVehicle(vehicleAtPos);
            this.selectTile(tileX, tileY);
            this.startDragging(vehicleAtPos, event);
            return;
        }
        if (!eventAtPos && this.tilesetPaletteViewer) {
            const selectedTiles = this.tilesetPaletteViewer.getSelectedTiles();
            if (selectedTiles && selectedTiles.length > 0) {
                const tile = selectedTiles[0];
                const tileId = this.eventTileIdFor(tile);
                if (tileId > 0) {
                    this.createNewEventWithTileset(tileX, tileY, tileId);
                    this.tilesetPaletteViewer.clearSelection();
                    return;
                }
            }
        }

        this.selectEvent(eventAtPos);
        if (eventAtPos) {
            this.startDragging(eventAtPos, event);
        } else {
            // Deselect the previous event without discarding the empty cell the
            // first click chose. That cell is the target of the second click
            // which opens a new event.
            this.selectTile(tileX, tileY);
        }
    }

    isMapDoubleClick(tileX, tileY, originalEvent, currentTime = Date.now()) {
        const sameTile = this._lastMapClickX === tileX && this._lastMapClickY === tileY;
        if (!sameTile) return false;
        return Number(originalEvent?.detail) >= 2 ||
            currentTime - this._lastMapClickTime <= EVENT_DOUBLE_CLICK_INTERVAL;
    }

    activateEventAt(tileX, tileY) {
        if (!this.eventMode || !this.currentMap ||
            !Number.isInteger(tileX) || !Number.isInteger(tileY) ||
            tileX < 0 || tileX >= this.currentMap.width ||
            tileY < 0 || tileY >= this.currentMap.height) return false;

        const eventAtPos = this.getEventAt(tileX, tileY);
        if (eventAtPos) this.editEvent(eventAtPos);
        else {
            const vehicle = EventManager.startingVehicles(this.currentMap).find(entry => entry.x === tileX && entry.y === tileY);
            if (vehicle) EventManager.openVehicle(vehicle);
            else this.createNewEvent(tileX, tileY);
        }
        return true;
    }

    activateEventSelection() {
        const tileX = Number.isInteger(this.selectedTileX)
            ? this.selectedTileX
            : this.selectedEvent?.x;
        const tileY = Number.isInteger(this.selectedTileY)
            ? this.selectedTileY
            : this.selectedEvent?.y;
        return this.activateEventAt(tileX, tileY);
    }

    updateHoverHighlight(pointerEvent, container = this.tilemapManager?.container) {
        if (!this.eventMode || !this.currentMap || !this.hoverHighlight || !container) {
            this.hideHoverHighlight();
            return;
        }

        const pos = pointerEvent.data.getLocalPosition(container);
        const tileX = Math.floor(pos.x / this.tilemapManager.TILE_WIDTH);
        const tileY = Math.floor(pos.y / this.tilemapManager.TILE_HEIGHT);
        // Battle Setup: a faint copy of what a click would place, on the tile it would land on.
        if (typeof window !== 'undefined' && window.RRBattleSetup) {
            const inside = tileX >= 0 && tileX < this.currentMap.width && tileY >= 0 && tileY < this.currentMap.height;
            window.RRBattleSetup.hover2D(this, inside ? { x: tileX, y: tileY } : null);
        }
        if (tileX < 0 || tileX >= this.currentMap.width ||
            tileY < 0 || tileY >= this.currentMap.height ||
            (tileX === this.selectedTileX && tileY === this.selectedTileY)) {
            this.hideHoverHighlight();
            return;
        }

        const tileWidth = this.tilemapManager.TILE_WIDTH;
        const tileHeight = this.tilemapManager.TILE_HEIGHT;
        // Every pointer move lands here, and most stay on the tile they were
        // on. Rebuilding the outline regardless re-tessellated it and
        // re-uploaded its geometry each time for an identical picture.
        // Over a sized event the whole footprint lights: any tile of it picks the event.
        const hovered = this.getEventAt(tileX, tileY);
        const [firstX, firstY, spanX, spanY] = hovered ? this._eventRect(hovered) : [tileX, tileY, 1, 1];
        const sized = spanX > 1 || spanY > 1;
        const key = `${tileX},${tileY},${tileWidth},${tileHeight}` + (sized ? `,${firstX},${firstY},${spanX},${spanY}` : '');
        if (this.hoverHighlight.visible && this.hoverHighlight._rrHoverKey === key) return;
        const color = 0xFFD700;
        this.hoverHighlight.clear();
        this.hoverHighlight.rect((sized ? firstX : tileX) * tileWidth, (sized ? firstY : tileY) * tileHeight, spanX * tileWidth, spanY * tileHeight);
        this.hoverHighlight.stroke({ color, width: 2, alpha: 0.9 });
        this.hoverHighlight.visible = true;
        this.hoverHighlight._rrHoverKey = key;
    }

    hideHoverHighlight() {
        if (this.hoverHighlight) this.hoverHighlight.visible = false;
    }

    moveEventSelection(deltaX, deltaY) {
        if (!this.eventMode || !this.currentMap) return false;
        const startX = Number.isInteger(this.selectedTileX)
            ? this.selectedTileX
            : this.selectedEvent?.x;
        const startY = Number.isInteger(this.selectedTileY)
            ? this.selectedTileY
            : this.selectedEvent?.y;
        if (!Number.isInteger(startX) || !Number.isInteger(startY)) return false;

        this._lastMapClickTime = 0;
        this._lastMapClickX = null;
        this._lastMapClickY = null;

        const tileX = Math.max(0, Math.min(this.currentMap.width - 1, startX + deltaX));
        const tileY = Math.max(0, Math.min(this.currentMap.height - 1, startY + deltaY));
        const eventAtPos = this.getEventAt(tileX, tileY) || null;
        this.selectEvent(eventAtPos);
        if (!eventAtPos) this.selectTile(tileX, tileY);
        this.hideHoverHighlight();
        return true;
    }

    // Select a tile (shows persistent highlight)
    selectTile(tileX, tileY) {
        if (!this.currentMap) return;

        // Check if tile is within map bounds
        if (tileX < 0 || tileX >= this.currentMap.width || tileY < 0 || tileY >= this.currentMap.height) {
            return;
        }

        // Update selected tile position
        this.selectedTileX = tileX;
        this.selectedTileY = tileY;

        // Update the selection highlight
        this.updateSelectionHighlight();

        // Update coordinate display in event mode
        if (this.eventMode && this.onCoordinatesChange) {
            this.onCoordinatesChange(tileX, tileY);
        }
    }

    // Update selection highlight (stays on selected tile)
    updateSelectionHighlight() {
        if (!this.selectionHighlight || !this.currentMap) return;

        if (this.selectedTileX === null || this.selectedTileY === null) {
            this.selectionHighlight.visible = false;
            return;
        }

        // Clear and redraw highlight
        this.selectionHighlight.clear();

        const tileWidth = this.tilemapManager.TILE_WIDTH;
        const tileHeight = this.tilemapManager.TILE_HEIGHT;

        // Check if there's an event at this position
        const eventAtPos = this.getEventAt(this.selectedTileX, this.selectedTileY);

        // Event-mode targets use the editor's gold selection color.
        const color = 0xFFD700;
        const alpha = eventAtPos ? 0.35 : 0.3;

        // A sized event is selected whole: every tile of its footprint.
        const [firstX, firstY, spanX, spanY] = eventAtPos ? this._eventRect(eventAtPos) : [this.selectedTileX, this.selectedTileY, 1, 1];
        const left = (spanX > 1 || spanY > 1 ? firstX : this.selectedTileX) * tileWidth;
        const top = (spanX > 1 || spanY > 1 ? firstY : this.selectedTileY) * tileHeight;

        // PIXI v8 API - draw filled rectangle
        this.selectionHighlight.rect(left, top, spanX * tileWidth, spanY * tileHeight);
        this.selectionHighlight.fill({ color: color, alpha: alpha });

        // Border (thicker for selection) - PIXI v8 API
        this.selectionHighlight.rect(left, top, spanX * tileWidth, spanY * tileHeight);
        this.selectionHighlight.stroke({ color: color, width: 3, alpha: 1.0 });

        this.selectionHighlight.visible = true;
    }

    /**
     * The event whose editor window is open stays outlined on the map while it is open, whatever
     * the mode (tile painting deselects events) and wherever the person is working: one look
     * tells which event the window holds.
     */
    updateEditingHighlight() {
        // The 3D view lights the same event's box, as it lights a selected one.
        const map3d = this.projectController?.mapEditor3D;
        if (map3d?.isEnabled?.()) map3d.syncEditingEvent?.();
        const outline = this.editingHighlight;
        if (!outline || !this.currentMap || !this.tilemapManager) return;
        const editor = this.eventEditor;
        const event = editor && editor.isOpen && editor.isOpen() ? editor.sourceEvent : null;
        if (!event || !Number.isInteger(event.x) || !Number.isInteger(event.y)) {
            outline.visible = false;
            return;
        }
        const tileWidth = this.tilemapManager.TILE_WIDTH, tileHeight = this.tilemapManager.TILE_HEIGHT;
        const [firstX, firstY, spanX, spanY] = this._eventRect(event);
        outline.clear();
        outline.rect(firstX * tileWidth, firstY * tileHeight, spanX * tileWidth, spanY * tileHeight);
        outline.fill({ color: 0xFFD700, alpha: 0.18 });
        outline.rect(firstX * tileWidth, firstY * tileHeight, spanX * tileWidth, spanY * tileHeight);
        outline.stroke({ color: 0xFFD700, width: 3, alpha: 1 });
        outline.visible = true;
        // Over the event sprites drawn since.
        if (outline.parent) outline.parent.addChild(outline);
    }

    // Show context menu
    showContextMenu(x, y, tileX, tileY, eventAtPos) {
        // Remove existing context menu if any
        this.hideContextMenu();
        // Battle Setup with something picked: a right-click takes a unit off the map.
        if (typeof window !== 'undefined' && window.RRBattleSetup?.removeAt(this, eventAtPos)) return;

        // Create context menu
        this.contextMenu = document.createElement('div');
        this.contextMenu.id = 'event-context-menu';
        this.contextMenu.style.cssText = `
            position: fixed;
            left: ${x}px;
            top: ${y}px;
            background-color: var(--color-bg-menubar);
            border: 1px solid var(--color-border);
            border-radius: 4px;
            padding: 4px 0;
            z-index: 10001;
            min-width: 200px;
            box-shadow: 0 4px 8px rgba(0, 0, 0, 0.3);
        `;

        // Check if tiles are selected from palette for creating tileset events
        const createEventAction = () => {
            console.debug('createEventAction called!');
            console.debug('tilesetPaletteViewer exists?', !!this.tilesetPaletteViewer);

            // Check if tiles are selected from palette
            if (this.tilesetPaletteViewer) {
                const selectedTiles = this.tilesetPaletteViewer.getSelectedTiles();
                console.debug('Context menu - Selected tiles from palette:', selectedTiles);
                if (selectedTiles && selectedTiles.length > 0) {
                    const tile = selectedTiles[0];
                    console.debug('Context menu - First selected tile:', tile);
                    const tileId = this.eventTileIdFor(tile);
                    console.debug('Context menu - Converted tileId:', tileId);
                    if (tileId > 0) {
                        this.createNewEventWithTileset(tileX, tileY, tileId);
                        // Clear selection after creating event to prevent creating multiple
                        this.tilesetPaletteViewer.clearSelection();
                        return;
                    }
                }
            }
            // Fall back to regular event creation
            this.createNewEvent(tileX, tileY);
            // Asked for on a deck, a bridge or an upper floor in the 3D view: it stands there.
            const pick = this.projectController?.mapEditor3D?.lastPick;
            if (pick && pick.x === tileX && pick.y === tileY && typeof window !== 'undefined') window.RRBattleSetup?.standNewEvent?.(this, pick);
        };

        // Menu items
        const shortcutPrefix = typeof navigator !== 'undefined' &&
            /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent || '')
            ? 'Cmd' : 'Ctrl';
        const folderSubmenu = eventAtPos && typeof globalThis.RREditorFolders !== 'undefined'
            ? this._buildEventFolderSubmenu(eventAtPos)
            : null;
        const sharedSubmenu = eventAtPos ? this._buildSharedTileSubmenu(x, y, tileX, tileY, eventAtPos) : null;
        const menuItems = [
            ...(sharedSubmenu ? [{ label: window.I18n ? window.I18n.tText('Events Here') : 'Events Here', submenu: sharedSubmenu }, { separator: true }] : []),
            { label: this._t('eventCtx.newEvent'), shortcut: eventAtPos ? '' : 'Enter', action: createEventAction, enabled: true },
            { label: this._t('eventCtx.editEvent'), shortcut: 'Enter', action: () => this.editEvent(eventAtPos), enabled: !!eventAtPos },
            { label: this._t('eventCtx.previewEvent'), enabled: !!eventAtPos, submenu: this._eventPreviewMenu(eventAtPos) },
            { label: this._t('quickEvent.title'), submenu: this._buildQuickEventSubmenu(tileX, tileY) },
            { label: window.I18n ? window.I18n.tText('Save as Quick Event...') : 'Save as Quick Event...', action: () => this.saveEventAsQuickEvent(eventAtPos), enabled: !!eventAtPos && typeof window !== 'undefined' && !!window.RRCustomQuickEvents },
            folderSubmenu
                ? { label: window.I18n ? window.I18n.tText('Set Folder...') : 'Set Folder...', enabled: true, submenu: folderSubmenu }
                : { label: window.I18n ? window.I18n.tText('Set Folder...') : 'Set Folder...', action: () => this.promptEventFolder(eventAtPos), enabled: !!eventAtPos && typeof globalThis.RREditorFolders !== 'undefined' },
            ...(eventAtPos && typeof window !== 'undefined' && window.RRCustomQuickEvents ? [{
                label: window.I18n ? window.I18n.tText('Manage Quick Events...') : 'Manage Quick Events...',
                action: () => window.RRCustomQuickEvents.showManagerDialog({ canPlace: false })
            }] : []),
            { label: this._t('battleSetup.title'), action: () => window.RRBattleSetup?.open(this), enabled: typeof window !== 'undefined' && !!window.RRBattleSetup },
            { separator: true },
            { label: this._t('eventCtx.cutEvent'), shortcut: `${shortcutPrefix}+X`, action: () => this.cutEvent(eventAtPos), enabled: !!eventAtPos },
            { label: this._t('eventCtx.copyEvent'), shortcut: `${shortcutPrefix}+C`, action: () => this.copyEvent(eventAtPos), enabled: !!eventAtPos },
            { label: this._t('eventCtx.pasteEvent'), shortcut: `${shortcutPrefix}+V`, action: () => this.pasteEvent(tileX, tileY), enabled: true },
            { label: this._t('eventCtx.deleteEvent'), shortcut: 'Delete', action: () => this.deleteEvent(eventAtPos), enabled: !!eventAtPos },
            { separator: true },
            { label: this._t('eventCtx.findEvent'), shortcut: `${shortcutPrefix}+F`, action: () => this.showFindDialog(), enabled: true },
            { label: this._t('eventCtx.findNext'), action: () => this.findNext(), enabled: this.currentSearchResults.length > 0 },
            { label: this._t('eventCtx.findPrev'), action: () => this.findPrevious(), enabled: this.currentSearchResults.length > 0 },
            { separator: true },
            { label: this._t('eventCtx.setStart'), submenu: [
                { label: this._t('eventCtx.player'), action: () => this.setStartingPosition(tileX, tileY, 'player') },
                { label: this._t('eventCtx.boat'), action: () => this.setStartingPosition(tileX, tileY, 'boat') },
                { label: this._t('eventCtx.ship'), action: () => this.setStartingPosition(tileX, tileY, 'ship') },
                { label: this._t('eventCtx.airship'), action: () => this.setStartingPosition(tileX, tileY, 'airship') }
            ] },
            { label: this._t('eventCtx.playerFacing'), submenu: EventManager.DIRECTIONS.map(([direction, name]) => ({
                label: `${direction === this.playerStartDirection() ? '✓ ' : ''}${window.I18n ? window.I18n.tText(name) : name}`,
                action: () => this.setPlayerStartDirection(direction)
            })) }
        ];

        menuItems.forEach(item => {
            if (item.separator) {
                const separator = document.createElement('div');
                separator.style.cssText = 'height: 1px; background: var(--color-border); margin: 4px 0;';
                this.contextMenu.appendChild(separator);
            } else if (item.submenu) {
                const menuItem = document.createElement('div');
                menuItem.className = 'context-menu-item';
                menuItem.textContent = item.label + ' ▶';
                menuItem.style.cssText = `
                    padding: 8px 16px;
                    cursor: ${item.enabled === false ? 'not-allowed' : 'pointer'};
                    font-size: 13px;
                    color: ${item.enabled === false ? 'var(--color-text-dim)' : 'var(--color-text)'};
                    position: relative;
                `;

                // Create submenu
                const submenu = document.createElement('div');
                submenu.style.cssText = `
                    position: absolute;
                    left: 100%;
                    top: 0;
                    background-color: var(--color-bg-menubar);
                    border: 1px solid var(--color-border);
                    border-radius: 4px;
                    padding: 4px 0;
                    min-width: 150px;
                    box-shadow: 0 4px 8px rgba(0, 0, 0, 0.3);
                    display: none;
                `;

                item.submenu.forEach(subItem => {
                    if (subItem.separator) {
                        const sep = document.createElement('div');
                        sep.style.cssText = 'height: 1px; background: var(--color-border); margin: 4px 0;';
                        submenu.appendChild(sep);
                        return;
                    }
                    const subMenuItem = document.createElement('div');
                    subMenuItem.className = 'context-menu-item';
                    subMenuItem.textContent = subItem.label;
                    subMenuItem.style.cssText = `
                        padding: 8px 16px;
                        cursor: pointer;
                        font-size: 13px;
                        color: var(--color-text);
                    `;

                    subMenuItem.addEventListener('click', () => {
                        if (item.enabled === false) return;
                        subItem.action();
                        this.hideContextMenu();
                    });

                    subMenuItem.addEventListener('mouseenter', () => {
                        subMenuItem.style.backgroundColor = 'var(--color-accent-tint-25)';
                    });

                    subMenuItem.addEventListener('mouseleave', () => {
                        subMenuItem.style.backgroundColor = 'transparent';
                    });

                    submenu.appendChild(subMenuItem);
                });

                menuItem.appendChild(submenu);
                menuItem.dataset.disabled = String(item.enabled === false);
                menuItem.setAttribute('role', 'menuitem');
                menuItem.setAttribute('aria-haspopup', 'true');

                const openSubmenu = () => {
                    if (item.enabled === false) return null;
                    menuItem.style.backgroundColor = 'var(--color-accent-tint-25)';
                    submenu.style.display = 'block';
                    // A submenu opened near the bottom or right edge would run
                    // off the window and be clipped to its first entry.
                    EventManager.keepSubmenuOnScreen(submenu, menuItem.getBoundingClientRect(),
                        { width: window.innerWidth, height: window.innerHeight });
                    return submenu;
                };
                menuItem._rrOpenSubmenu = () => {
                    const opened = openSubmenu();
                    return opened ? { element: opened, items: () => opened.children, close: () => { opened.style.display = 'none'; } } : null;
                };
                menuItem.addEventListener('mouseenter', openSubmenu);

                menuItem.addEventListener('mouseleave', () => {
                    menuItem.style.backgroundColor = 'transparent';
                    submenu.style.display = 'none';
                });

                this.contextMenu.appendChild(menuItem);
            } else {
                const menuItem = document.createElement('div');
                menuItem.className = 'context-menu-item';
                menuItem.dataset.disabled = String(!item.enabled);
                menuItem.setAttribute('role', 'menuitem');
                menuItem.style.cssText = `
                    padding: 8px 16px;
                    cursor: ${item.enabled ? 'pointer' : 'not-allowed'};
                    font-size: 13px;
                    color: ${item.enabled ? 'var(--color-text)' : 'var(--color-text-dim)'};
                    display: grid;
                    grid-template-columns: minmax(0, 1fr) auto;
                    gap: 24px;
                `;
                const label = document.createElement('span');
                label.textContent = item.label;
                menuItem.appendChild(label);
                if (item.shortcut) {
                    const shortcut = document.createElement('span');
                    shortcut.textContent = item.shortcut;
                    shortcut.style.cssText = 'color: var(--color-text-muted); font-size: 12px;';
                    menuItem.appendChild(shortcut);
                }

                if (item.enabled) {
                    menuItem.addEventListener('click', () => {
                        item.action();
                        this.hideContextMenu();
                    });

                    menuItem.addEventListener('mouseenter', () => {
                        menuItem.style.backgroundColor = 'var(--color-accent-tint-25)';
                    });

                    menuItem.addEventListener('mouseleave', () => {
                        menuItem.style.backgroundColor = 'transparent';
                    });
                }

                this.contextMenu.appendChild(menuItem);
            }
        });

        document.body.appendChild(this.contextMenu);

        // Adjust position if menu overflows the viewport
        const menuRect = this.contextMenu.getBoundingClientRect();
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;

        if (menuRect.bottom > viewportHeight) {
            this.contextMenu.style.top = Math.max(0, viewportHeight - menuRect.height) + 'px';
        }
        if (menuRect.right > viewportWidth) {
            this.contextMenu.style.left = Math.max(0, viewportWidth - menuRect.width) + 'px';
        }

        this.contextMenu.setAttribute('role', 'menu');
        window.RRKeyboardNavigation?.menu(this.contextMenu, {
            items: () => this.contextMenu?.children || [],
            isDisabled: row => row.dataset.disabled === 'true',
            submenu: row => row._rrOpenSubmenu?.() || null,
            close: () => this.hideContextMenu()
        });

        // Close context menu when clicking elsewhere
        const closeHandler = (e) => {
            if (this.contextMenu && !this.contextMenu.contains(e.target)) {
                this.hideContextMenu();
                document.removeEventListener('click', closeHandler);
            }
        };

        // Store the close handler so we can remove it later
        this.contextMenuCloseHandler = closeHandler;

        setTimeout(() => {
            document.addEventListener('click', closeHandler);
        }, 10);
    }

    // Hide context menu
    hideContextMenu() {
        if (this.contextMenu) {
            this.contextMenu._rrMenuKeys?.dispose();
            this.contextMenu.remove();
            this.contextMenu = null;
        }

        // Remove the close handler if it exists
        if (this.contextMenuCloseHandler) {
            document.removeEventListener('click', this.contextMenuCloseHandler);
            this.contextMenuCloseHandler = null;
        }
    }

    /** The events of a tile: `on` it, and the sized ones that `cover` it from beside (the 3D view's box answers there too). */
    eventsAt(x, y) {
        const events = (this.currentMap?.events || []).filter(Boolean);
        return {
            on: events.filter(event => event.x === x && event.y === y),
            cover: events.filter(event => {
                if (event.x === x && event.y === y) return false;
                const [x0, y0, w, h] = this._eventRect(event);
                return (w > 1 || h > 1) && x >= x0 && x < x0 + w && y >= y0 && y < y0 + h;
            })
        };
    }

    /**
     * The event a tile answers with: of several standing on it the selected one, else the last, which is drawn
     * over the others (_syncSharedTiles). With none on it, a sized event whose footprint covers it.
     */
    getEventAt(x, y) {
        if (!this.currentMap || !this.currentMap.events) return null;
        const { on, cover } = this.eventsAt(x, y);
        const selected = list => list.find(event => event.id === this.selectedEvent?.id);
        return selected(on) || on[on.length - 1] || selected(cover) || cover[0];
    }

    /** The events of a shared tile, for its menu: picking one selects it and opens the menu on it. Null for a tile with one. */
    _buildSharedTileSubmenu(x, y, tileX, tileY, current) {
        const { on, cover } = this.eventsAt(tileX, tileY);
        const here = [...on, ...cover];
        if (here.length < 2) return null;
        return here.map(event => ({
            label: `${event === current ? '✓ ' : ''}${String(event.id).padStart(3, '0')}: ${event.name || ''}`,
            action: () => {
                this.selectEvent(event);
                // After this menu has closed.
                setTimeout(() => this.showContextMenu(x, y, tileX, tileY, event), 0);
            }
        }));
    }

    /** Of the events whose squares lie on one another only the one a click picks shows its square, with how many there are. */
    _syncSharedTiles() {
        const places = new Map();
        for (const event of this.currentMap?.events || []) {
            const sprite = event && this.eventSprites?.get(event.id), marker = sprite?._rrMarker;
            if (!marker) continue;
            const key = `${sprite.x + marker.x},${sprite.y + marker.y}`;
            if (!places.has(key)) places.set(key, []);
            places.get(key).push({ event, marker });
        }
        for (const here of places.values()) {
            const shown = here.find(entry => entry.event.id === this.selectedEvent?.id) || here[here.length - 1];
            for (const entry of here) {
                const { marker } = entry, count = entry === shown && here.length > 1 ? here.length : 0;
                marker.visible = entry === shown;
                if ((marker._rrCount || 0) === count) continue;
                marker._rrCount = count;
                marker._rrCountText?.destroy();
                marker._rrCountText = count ? this._sharedTileCount(count) : null;
                if (count) marker.addChild(marker._rrCountText);
            }
        }
    }

    /** "×2" in the top right corner of an event's square. */
    _sharedTileCount(count) {
        const tw = this.tilemapManager.TILE_WIDTH;
        const text = new PIXI.Text({ text: `×${count}`, resolution: this.labelResolution(), style: { ...EventManager.nameStyle(Math.max(8, Math.round(tw * 0.29))), fontWeight: 'bold', fill: 0xffd700 } });
        text.anchor.set(1, 0);
        text.x = tw - EventManager.NAME_MARGIN * 2;
        text.y = EventManager.NAME_BOTTOM;
        text.eventMode = 'none';
        return text;
    }

    /**
     * An event's footprint on the map, `[x0, y0, w, h]`: centred on the event's own tile (a model's
     * measured one lies round the model). `at` asks about a tile it is not on yet, `size` a size it
     * does not have yet.
     */
    _eventRect(event, at = null, size = null) {
        const E = typeof RRMapElevation !== 'undefined' ? RRMapElevation : null;
        const [w, h] = size || this._eventFootprint(event.id);
        const [ox, oy] = E && E.eventFootprintOrigin && this.currentMap ? E.eventFootprintOrigin(this.currentMap, event.id, size) : [0, 0];
        return [(at ? at.x : event.x) + ox, (at ? at.y : event.y) + oy, w, h];
    }

    _eventFootprint(eventId) {
        const E = typeof RRMapElevation !== 'undefined' ? RRMapElevation : null;
        return E && E.eventSize && this.currentMap ? E.eventSize(this.currentMap, eventId) : [1, 1];
    }

    /** How far, in tiles, an event's own square stands from its tile: the middle of its footprint. */
    _eventMarkerOffset(eventId) {
        const E = typeof RRMapElevation !== 'undefined' ? RRMapElevation : null;
        return E && E.eventMarkerOffset && this.currentMap ? E.eventMarkerOffset(this.currentMap, eventId) : [0, 0];
    }

    /** Whether `event` would have every cell of its footprint at (x, y) to itself: Battle Setup asks it for a unit. */
    canPlaceEvent(event, x, y, size = null) {
        const [x0, y0, w, h] = this._eventRect(event, { x, y }, size);
        return !(this.currentMap?.events || []).some(other => {
            if (!other || other.id === event.id) return false;
            const [ox, oy, ow, oh] = this._eventRect(other);
            return ox < x0 + w && ox + ow > x0 && oy < y0 + h && oy + oh > y0;
        });
    }

    /** A Database vehicle placement chosen on the map or in the list (by identity: the placements are made afresh each draw). */
    selectVehicle(vehicle) {
        this.selectedVehicleIdentity = vehicle ? String(vehicle._rrVehicleIdentity || '') : null;
        this.updateEventListSelection();
    }

    // Select an event
    selectEvent(event) {
        if (event) this.selectedVehicleIdentity = null;
        const previousEvent = this.selectedEvent;
        this.selectedEvent = event;
        this.notifyEventSelected(event);

        // Update selected tile coordinates for yellow highlight
        if (event) {
            this.selectedTileX = event.x;
            this.selectedTileY = event.y;
            this.updateSelectionHighlight(); // Update map highlight
        } else {
            // Deselecting has to take the highlight with it, or the square an
            // event used to be on stays marked with nothing selected.
            this.selectedTileX = null;
            this.selectedTileY = null;
            this.updateSelectionHighlight();
        }

        // Update only the border color on affected sprites instead of full re-render
        if (previousEvent && previousEvent.id !== (event && event.id)) {
            this.updateEventSpriteBorder(previousEvent.id, false);
        }
        if (event) {
            this.updateEventSpriteBorder(event.id, true);
        }

        this._syncSharedTiles();
        this.updateEventListSelection(); // Update sidebar list selection
    }

    // Update just the border color on an event sprite (green=selected, white=normal)
    updateEventSpriteBorder(eventId, isSelected) {
        const sprite = this.eventSprites.get(eventId);
        if (!sprite) return;
        // A sized event's footprint takes the tone with its square.
        if (sprite._rrArea) this._drawEventFootprint(sprite._rrArea, this._eventFootprint(eventId), isSelected);
        if (sprite._rrSquare) this._drawEventSquare(sprite._rrSquare, isSelected, sprite._rrSquareAlpha ?? 0.75);
        // Its outline over a preview follows too.
        const outline = this.eventOutlines?.get(eventId);
        const event = outline && (this.currentMap?.events || []).find(e => e && e.id === eventId);
        if (outline && event) {
            const next = this.createEventOutline(event);
            const index = outline.parent ? outline.parent.getChildIndex(outline) : -1;
            if (index >= 0) { outline.parent.addChildAt(next, index); outline.parent.removeChild(outline); outline.destroy(); this.eventOutlines.set(eventId, next); }
            else next.destroy();
        }
    }

    // Select an event by ID
    /**
     * Announce the current selection.
     *
     * Announced rather than pushed at the 3D viewport directly: selection is
     * driven from the map, the events panel and the editor itself, and each of
     * those already funnels through `selectEvent`.
     */
    notifyEventSelected(event) {
        if (typeof document === 'undefined' || typeof CustomEvent !== 'function') return;
        document.dispatchEvent(new CustomEvent('rr-event-selected', {
            detail: { eventId: event ? event.id : null }
        }));
    }

    /** Event mode as the toolbar's event tool turns it on; nothing where it is on already. */
    enterEventMode() {
        if (this.eventMode) return;
        const app = typeof window !== 'undefined' ? window.reactor : null;
        if (app && app.eventManager === this && typeof app.toggleEventMode === 'function') app.toggleEventMode();
        else this.setEventMode(true);
    }

    /** A row of the Events list: the map goes to Event mode with that event selected and in view. */
    selectEventFromList(eventId) {
        if (!this.currentMap?.events?.some(entry => entry && entry.id === eventId)) return;
        this.enterEventMode();
        this.selectEventById(eventId, { reveal: true });
    }

    /** Selects an event of this map by its number; with `reveal`, the map view in use is brought to it as well (a row of the Events list). */
    selectEventById(eventId, { reveal = false } = {}) {
        if (!this.currentMap || !this.currentMap.events) return;

        const event = this.currentMap.events.find(e => e && e.id === eventId);
        if (event) {
            this.selectEvent(event);
            if (reveal) this.centerOnEvent(event);
        }
    }

    // Start dragging an event
    startDragging(event, pointerEvent) {
        // Undo state is captured lazily on the FIRST actual move — every
        // left-click on an event lands here, and an unconditional saveState
        // wiped the redo stack and pushed a full event-list snapshot even
        // when the event never moved.
        this._dragStateSaved = false;

        this.isDragging = true;
        this.draggedEvent = event;

        // Calculate offset from event position to mouse position
        const pos = pointerEvent.data.getLocalPosition(this.tilemapManager.container);
        const eventPixelX = event.x * this.tilemapManager.TILE_WIDTH;
        const eventPixelY = event.y * this.tilemapManager.TILE_HEIGHT;

        this.dragOffset.x = pos.x - eventPixelX;
        this.dragOffset.y = pos.y - eventPixelY;

        // Change cursor to grabbing
        if (this.tilemapManager.container) {
            this.tilemapManager.container.cursor = 'grabbing';
        }

        console.debug(`Started dragging event ${event.name} from (${event.x}, ${event.y})`);
    }

    // Update drag position
    updateDrag(pointerEvent) {
        if (!this.isDragging || !this.draggedEvent) return;

        const pos = pointerEvent.data.getLocalPosition(this.tilemapManager.container);

        // Calculate new tile position based on mouse position
        const newPixelX = pos.x - this.dragOffset.x;
        const newPixelY = pos.y - this.dragOffset.y;
        const newTileX = Math.floor((newPixelX + this.tilemapManager.TILE_WIDTH / 2) / this.tilemapManager.TILE_WIDTH);
        const newTileY = Math.floor((newPixelY + this.tilemapManager.TILE_HEIGHT / 2) / this.tilemapManager.TILE_HEIGHT);

        // Check if position changed
        if (newTileX !== this.draggedEvent.x || newTileY !== this.draggedEvent.y) {
            // Check bounds
            if (newTileX >= 0 && newTileX < this.currentMap.width &&
                newTileY >= 0 && newTileY < this.currentMap.height) {

                if (this.draggedEvent._rrDatabaseVehicle) {
                    // Not onto an event or another vehicle: the Database start is moved, and the placements drawn again.
                    if (this.canPlaceVehicle(this.draggedEvent, newTileX, newTileY)) {
                        if (!this._dragStateSaved) {
                            this._dragStateSaved = true;
                            this.resetMapClickTracking();
                            this.saveState();
                        }
                        this.moveVehicleStart(this.draggedEvent, newTileX, newTileY);
                        this.selectTile(newTileX, newTileY);
                        this.renderEventPreviews();
                    }
                    return;
                }
                // First real movement: capture the pre-drag state for
                // undo (the event still holds its original position here)
                if (!this._dragStateSaved) {
                    this._dragStateSaved = true;
                    this.resetMapClickTracking();
                    this.saveState();
                }
                // Update event position
                this.draggedEvent.x = newTileX;
                this.draggedEvent.y = newTileY;

                // Update selection to follow the dragged event
                this.selectTile(newTileX, newTileY);

                // Move just the dragged sprite. A full renderEvents()
                // per tile step rebuilt every event sprite and the
                // sidebar list (resetting its scroll); the final
                // renderEvents() happens once in finishDragging.
                const sprite = this.eventSprites.get(this.draggedEvent.id);
                if (sprite) {
                    sprite.x = newTileX * this.tilemapManager.TILE_WIDTH;
                    sprite.y = newTileY * this.tilemapManager.TILE_HEIGHT;
                    const outline = this.eventOutlines?.get(this.draggedEvent.id);
                    if (outline) { outline.x = sprite.x; outline.y = sprite.y; }
                    // What is drawn of the event at real size (its picture or model, its name, its ring) goes with it.
                    this.movePreviewWith(this.draggedEvent);
                    this._syncSharedTiles();
                    this.updateSelectionHighlight();
                    this.updateEditingHighlight();
                } else {
                    this.renderEvents();
                }
            }
        }
    }

    // Finish dragging
    finishDragging(pointerEvent) {
        if (!this.isDragging || !this.draggedEvent) return;

        console.debug(`Finished dragging event ${this.draggedEvent.name} to (${this.draggedEvent.x}, ${this.draggedEvent.y})`);

        // Reset cursor
        if (this.tilemapManager.container) {
            this.tilemapManager.container.cursor = 'default';
        }

        // The event open in the window follows where it was dropped; a vehicle's new start is saved to the Database.
        if (this.draggedEvent._rrDatabaseVehicle) this.saveVehicleStarts();
        else this.eventEditor?.followMapMove?.(this.draggedEvent);

        this.isDragging = false;
        this.draggedEvent = null;
        this.dragOffset = { x: 0, y: 0 };

        // Final render to update appearance
        this.renderEvents();
    }

    /**
     * The tile id a palette tile gives a new event as its picture, 0 for none.
     * On a 2D map the ground sheets (A1 to A5) give none, as in RPG Maker MZ:
     * the 2D game draws an event's tile from the B to E sheets only, so such
     * an event showed here and was invisible in play. An event that already
     * has one keeps it; this only decides what a new event is made with.
     */
    eventTileIdFor(tile, map = this.currentMap) {
        if (!tile) return 0;
        if (/^A[1-5]$/.test(String(tile.layer)) && !this.isMap3D(map)) return 0;
        return this.convertToTileId(tile.layer, tile.x, tile.y);
    }

    /** Whether the map is played in 3D: the game's own answer when its code is loaded, else `<3d>` in the Note. */
    isMap3D(map) {
        if (!map) return false;
        const world = typeof window !== 'undefined' ? window.Reactor3D : null;
        if (world && typeof world.isMap3D === 'function') {
            try { return !!world.isMap3D(map); } catch (_error) { /* read from the data below */ }
        }
        const mode = map.reactor3d && typeof map.reactor3d.mode === 'string' ? map.reactor3d.mode : null;
        return /<3d>/i.test(String(map.note || '')) && (mode === null || mode === '3d');
    }

    // Convert layer, x, y to RPG Maker tileId
    convertToTileId(layer, x, y) {
        // RPG Maker MZ tile ID calculation:
        // B-E layers: tileId = y * 8 + x (starting from 0)
        // A5 layer: tileId = 1536 + (y * 8 + x)
        // A1-A4 (autotiles): tileId = 2048 + (kind * 48) where kind is the autotile index

        if (layer === 'A1' || layer === 'A2' || layer === 'A3' || layer === 'A4') {
            // Autotiles - each tile in the palette is a "kind"
            // A1: 16 kinds (0-15)
            // A2: 32 kinds (16-47)
            // A3: 32 kinds (48-79)
            // A4: 48 kinds (80-127)

            let kindOffset = 0;
            let kindsPerRow = 8; // 8 columns in the palette

            if (layer === 'A1') {
                kindOffset = 0;
            } else if (layer === 'A2') {
                kindOffset = 16;
            } else if (layer === 'A3') {
                kindOffset = 48;
            } else if (layer === 'A4') {
                kindOffset = 80;
            }

            const kind = y * kindsPerRow + x;
            return 2048 + ((kindOffset + kind) * 48);
        } else if (layer === 'A5') {
            // A5 tiles start at 1536
            return 1536 + (y * 8 + x);
        } else if (layer === 'B' || layer === 'C' || layer === 'D' || layer === 'E') {
            // B-E sheets are 8 tiles wide but the palette shows them as a
            // 16-wide split, handing back x in 0..15 for the right half.
            // Fold that back the way MapEditor.getBaseTileIdFromPalettePosition
            // does, or every right-half tile resolves to a different tile's id.
            if (x >= 8) {
                x -= 8;
                y += 16;
            }
            const tileIndex = y * 8 + x;

            if (layer === 'B') {
                return tileIndex;
            } else if (layer === 'C') {
                return 256 + tileIndex;
            } else if (layer === 'D') {
                return 512 + tileIndex;
            } else if (layer === 'E') {
                return 768 + tileIndex;
            }
        }

        return 0; // Invalid
    }

    // Create new event with tileset graphic
    getNextEventId() {
        const events = Array.isArray(this.currentMap?.events) ? this.currentMap.events : [];
        const occupiedIds = new Set(events.filter(Boolean).map(event => Number(event.id)));
        let nextId = 1;
        while (occupiedIds.has(nextId) || events[nextId]) nextId++;
        // The numbers from 10000 up are the map's placed models (Reactor3D.PROP_EVENT_BASE), which event
        // commands name the same way: an event never takes one. 0: the map has no number left.
        const limit = (typeof Reactor3D !== 'undefined' && Reactor3D.PROP_EVENT_BASE) || 10000;
        return nextId < limit ? nextId : 0;
    }

    /** Says why no event was made: every number below the placed models' is taken. */
    _noEventNumber() {
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        if (typeof RRDialog !== 'undefined') RRDialog.alert(tt('This map cannot hold any more events.'), { title: tt('Event Editor'), kind: 'warning' });
        return null;
    }

    makeDefaultEventPage(overrides = {}) {
        const page = {
            conditions: {
                actorId: 1, actorValid: false, itemId: 1, itemValid: false,
                selfSwitchCh: 'A', selfSwitchValid: false,
                switch1Id: 1, switch1Valid: false,
                switch2Id: 1, switch2Valid: false,
                variableId: 1, variableValid: false, variableValue: 0
            },
            directionFix: false,
            image: { tileId: 0, characterName: '', direction: 2, pattern: 0, characterIndex: 0 },
            moveFrequency: 3,
            moveRoute: {
                list: [{ code: 0, indent: null, parameters: [] }],
                repeat: true, skippable: false, wait: false
            },
            moveSpeed: 3, moveType: 0, priorityType: 1,
            stepAnime: false, through: false, trigger: 0, walkAnime: true,
            list: [{ code: 0, indent: 0, parameters: [] }]
        };
        for (const [key, value] of Object.entries(overrides)) {
            if (key === 'conditions' || key === 'image' || key === 'moveRoute') {
                page[key] = { ...page[key], ...value };
            } else {
                page[key] = value;
            }
        }
        return page;
    }

    _buildQuickEventSubmenu(tileX, tileY) {
        const tt = text => (typeof window !== 'undefined' && window.I18n ? window.I18n.tText(text) : text);
        const items = [
            { label: this._t('quickEvent.transfer'), action: () => this.showQuickEventDialog('transfer', tileX, tileY) },
            { label: this._t('quickEvent.door'), action: () => this.showQuickEventDialog('door', tileX, tileY) },
            { label: this._t('quickEvent.treasure'), action: () => this.showQuickEventDialog('treasure', tileX, tileY) },
            { label: this._t('quickEvent.inn'), action: () => this.showQuickEventDialog('inn', tileX, tileY) },
            { label: this._t('quickEvent.battleStart'), action: () => this.showQuickEventDialog('battleStart', tileX, tileY) }
        ];
        const customApi = typeof window !== 'undefined' ? window.RRCustomQuickEvents : null;
        if (customApi) {
            const customTemplates = customApi.load();
            if (customTemplates.length > 0) {
                items.push({ separator: true });
                for (const template of customTemplates) {
                    const label = template.category ? `[${template.category}] ${template.name}` : template.name;
                    items.push({
                        label,
                        action: () => this.placeCustomQuickEvent(template, tileX, tileY)
                    });
                }
            }
            items.push({ separator: true });
            items.push({
                label: tt('Manage Quick Events...'),
                action: () => customApi.showManagerDialog({
                    canPlace: true,
                    onPlace: tpl => this.placeCustomQuickEvent(tpl, tileX, tileY)
                })
            });
        }
        return items;
    }

    saveEventAsQuickEvent(event) {
        const customApi = typeof window !== 'undefined' ? window.RRCustomQuickEvents : null;
        if (!event || !customApi) return;
        customApi.showSaveDialog(event);
    }

    placeCustomQuickEvent(template, x, y, values = null) {
        if (!this.currentMap) return false;
        const customApi = typeof window !== 'undefined' && window.RRCustomQuickEvents
            ? window.RRCustomQuickEvents
            : (typeof require === 'function' ? require('./event/CustomQuickEvents.js') : null);
        if (!customApi) return false;
        const commit = (resolvedValues) => {
            const made = customApi.instantiate(template, this.getNextEventId(), x, y, resolvedValues);
            if (this.commitQuickEvent(made)) {
                if (typeof window !== 'undefined') {
                    window.RRBattleSetup?.standEvent?.(this, made, this.projectController?.mapEditor3D?.lastPick);
                }
                return true;
            }
            return false;
        };
        if (values !== null) {
            return commit(values);
        }
        const placeholders = customApi.extractPlaceholders(template);
        if (placeholders.length > 0 && typeof document !== 'undefined') {
            customApi.showPlaceholderPrompt(template, commit);
            return true;
        }
        return commit({});
    }

    makeQuickEvent(x, y, name, pages) {
        const id = this.getNextEventId();
        return { id, name, note: '', pages, x, y };
    }

    quickEventMoveRoute(characterId, commands, indent = 0) {
        const list = commands.concat({ code: 0 });
        const route = { list, repeat: false, skippable: false, wait: true };
        return [
            { code: 205, indent, parameters: [characterId, route] },
            ...commands.map(command => ({ code: 505, indent, parameters: [command] }))
        ];
    }

    // The Can Receive condition text, built by the Conditional Branch editor
    // that also reopens it, so a generated chest's branch edits like any other.
    quickEventCapacityCondition(rewardKind, rewardId, amount) {
        const Editor = typeof ConditionalBranchEditor !== 'undefined'
            ? ConditionalBranchEditor : require('./event/commands/ConditionalBranchEditor.js');
        return Editor.createItemCapacityText({ type: rewardKind, id: rewardId, amount });
    }

    // The page keeps Direction Fix on so the closed graphic cannot turn toward the player,
    // which means the route has to release it (Direction Fix OFF, code 36) before its turns
    // can show the opening frames. Chests made by MZ's own Treasure quick event start with it too.
    quickEventOpenRoute(se) {
        const commands = [{ code: 36 }];
        if (se?.name) commands.push({ code: 44, parameters: [se] });
        commands.push(
            { code: 17 }, { code: 15, parameters: [3] },
            { code: 18 }, { code: 15, parameters: [3] },
            { code: 19 }, { code: 15, parameters: [3] }
        );
        return commands;
    }

    buildQuickEvent(kind, x, y, config = {}) {
        const destination = config.destination || { mapId: 1, x: 0, y: 0 };
        const image = {
            tileId: 0,
            characterName: config.characterName || '',
            characterIndex: Number(config.characterIndex) || 0,
            pattern: Number(config.pattern) || 0,
            direction: Number(config.imageDirection) || 2
        };
        const transfer = { code: 201, indent: 0, parameters: [
            0, destination.mapId, destination.x, destination.y,
            [1, 7].includes(config.direction) ? 4 : [3, 9].includes(config.direction) ? 6 : Number(config.direction) || 0,
            Number.isFinite(config.fadeType) ? config.fadeType : 0,
            // A diagonal, as Transfer Player keeps it.
            ...([1, 3, 7, 9].includes(config.direction) ? [{ rrDir8: config.direction }] : [])
        ] };
        const end = { code: 0, indent: 0, parameters: [] };

        if (kind === 'transfer') {
            const page = this.makeDefaultEventPage({
                image, priorityType: image.characterName ? 1 : 0,
                trigger: image.characterName ? 0 : 1,
                list: [transfer, end]
            });
            return this.makeQuickEvent(x, y, 'Transfer', [page]);
        }

        if (kind === 'door') {
            const routeCommands = this.quickEventOpenRoute(config.se);
            const page = this.makeDefaultEventPage({
                image: { ...image, pattern: 1, direction: 2 },
                directionFix: true,
                list: [...this.quickEventMoveRoute(0, routeCommands), transfer, end]
            });
            return this.makeQuickEvent(x, y, 'Door', [page]);
        }

        if (kind === 'treasure') {
            const rewardKind = config.rewardKind || 'item';
            const rewardId = Math.max(1, Math.floor(Number(config.rewardId)) || 1);
            const amount = Math.max(1, Math.floor(Number(config.amount)) || 1);
            const rewardCodes = { item: 126, weapon: 127, armor: 128 };
            const reward = rewardKind === 'gold'
                ? { code: 125, indent: 0, parameters: [0, 0, amount] }
                : { code: rewardCodes[rewardKind] || 126, indent: 0,
                    parameters: rewardKind === 'item'
                        ? [rewardId, 0, 0, amount]
                        : [rewardId, 0, 0, amount, false] };
            const routeCommands = this.quickEventOpenRoute(config.se);
            // Item, weapon and armor chests check for room first (gold has no cap here).
            // A full party gets the failure text and nothing else: no opening, no
            // reward, no self switch, so the chest stays closed for another try.
            const checkSpace = rewardKind !== 'gold' && config.checkSpace !== false;
            const at = checkSpace ? 1 : 0;
            const claim = [
                ...this.quickEventMoveRoute(0, routeCommands, at), { ...reward, indent: at },
                { code: 101, indent: at, parameters: ['', 0, 0, 2, ''] },
                { code: 401, indent: at, parameters: [config.message || 'You found treasure!'] },
                { code: 123, indent: at, parameters: ['A', 0] }
            ];
            const list = checkSpace ? [
                { code: 111, indent: 0, parameters: [12,
                    this.quickEventCapacityCondition(
                        { 127: 'weapon', 128: 'armor' }[reward.code] || 'item', rewardId, amount)] },
                ...claim, { code: 0, indent: 1, parameters: [] },
                { code: 411, indent: 0, parameters: [] },
                { code: 101, indent: 1, parameters: ['', 0, 0, 2, ''] },
                { code: 401, indent: 1, parameters: [config.failMessage ||
                    'You cannot carry all of this item. Make room and try again.'] },
                { code: 0, indent: 1, parameters: [] },
                { code: 412, indent: 0, parameters: [] }, end
            ] : [...claim, end];
            const page1 = this.makeDefaultEventPage({
                image: { ...image, pattern: 1, direction: 2 }, directionFix: true, list
            });
            const page2 = this.makeDefaultEventPage({
                conditions: { selfSwitchCh: 'A', selfSwitchValid: true },
                image: { ...image, pattern: 1, direction: 8 }, directionFix: true
            });
            return this.makeQuickEvent(x, y, 'Treasure', [page1, page2]);
        }

        if (kind === 'inn') {
            const price = Math.max(0, Number(config.price) || 0);
            const currency = config.currency || 'G';
            const page = this.makeDefaultEventPage({ image, list: [
                { code: 101, indent: 0, parameters: ['', 0, 0, 2, ''] },
                { code: 401, indent: 0, parameters: [config.offerMessage || `It is ${price} ${currency} per night. Would you like to stay?`] },
                { code: 102, indent: 0, parameters: [['Yes', 'No'], 1, 0, 2, 0] },
                { code: 402, indent: 0, parameters: [0, 'Yes'] },
                { code: 111, indent: 1, parameters: [7, price, 0] },
                { code: 125, indent: 2, parameters: [1, 0, price] },
                { code: 221, indent: 2, parameters: [] },
                { code: 230, indent: 2, parameters: [30] },
                { code: 314, indent: 2, parameters: [0, 0] },
                { code: 222, indent: 2, parameters: [] },
                // Each body ends on its own empty row, as the dialogs write them: the row to double-click to add to it.
                { code: 0, indent: 2, parameters: [] },
                { code: 411, indent: 1, parameters: [] },
                { code: 101, indent: 2, parameters: ['', 0, 0, 2, ''] },
                { code: 401, indent: 2, parameters: [config.failureMessage || `You do not have enough ${currency}.`] },
                { code: 0, indent: 2, parameters: [] },
                { code: 412, indent: 1, parameters: [] },
                { code: 0, indent: 1, parameters: [] },
                { code: 402, indent: 0, parameters: [1, 'No'] },
                { code: 0, indent: 1, parameters: [] },
                { code: 404, indent: 0, parameters: [] }, end
            ] });
            return this.makeQuickEvent(x, y, 'Inn', [page]);
        }
        return null;
    }

    commitQuickEvent(event, targetMap = this.currentMap) {
        if (!event || !targetMap || this.currentMap !== targetMap) return false;
        if (!(event.id > 0)) { this._noEventNumber(); return false; }
        if (event.x < 0 || event.x >= targetMap.width || event.y < 0 || event.y >= targetMap.height) return false;
        const events = targetMap.events || (targetMap.events = []);
        if (events[event.id] || events.some(entry => entry && entry.id === event.id)) return false;
        this.saveState();
        // An id is used again once its event is gone: what the map's 3D sidecar kept under it goes first.
        this._setEventModels(event.id, null);
        this._setEventPlacement(event.id, null);
        events[event.id] = event;
        this.renderEvents();
        this.selectEvent(event);
        return true;
    }

    quickEventAssetDefaults(kind) {
        const project = this.projectController.getCurrentProject?.() || this.projectController.currentProject;
        if (!project?.path || typeof RRAssetFiles === 'undefined') return {};
        // Only a door and a chest come with a picture: a transfer is an unseen tile stepped on (a chest sheet
        // found for it made it a solid chest opened with the action button), and an inn's keeper is the author's pick.
        if (kind !== 'door' && kind !== 'treasure') return {};
        const path = require('path');
        const names = RRAssetFiles.listImageReferences(path.join(project.path, 'img', 'characters'));
        const wanted = kind === 'door' ? /door/i : /chest|treasure/i;
        const characterName = names.find(name => wanted.test(RRAssetFiles.basename(name))) || '';
        return { characterName, characterIndex: 0, pattern: 1, imageDirection: 2 };
    }

    quickEventSeDefault(kind) {
        const project = this.projectController.getCurrentProject?.() || this.projectController.currentProject;
        if (!project?.path || typeof RRAssetFiles === 'undefined') return null;
        const path = require('path');
        const names = RRAssetFiles.listNames(path.join(project.path, 'audio', 'se'), RRAssetFiles.AUDIO_EXTENSIONS);
        const wanted = kind === 'door' ? /door|open/i : /treasure|chest|item|select|approve/i;
        const name = names.find(candidate => wanted.test(RRAssetFiles.basename(candidate)));
        return name ? { name, volume: 90, pitch: 100, pan: 0 } : null;
    }

    showQuickEventDialog(kind, x, y) {
        if (!this.currentMap) return;
        // A battle start asks nothing: Start Battle on Map as its dialog writes a new one, on Player Touch, once.
        if (kind === 'battleStart') {
            const made = typeof window !== 'undefined' ? window.RRBattleSetup?.battleStartEvent?.(this, x, y) : null;
            // Made on a deck, a bridge or an upper floor in the 3D view: it stands there.
            if (made && this.commitQuickEvent(made)) window.RRBattleSetup?.standEvent?.(this, made, this.projectController?.mapEditor3D?.lastPick);
            return;
        }
        const tt = (text, replacements = {}) => {
            const translated = window.I18n ? window.I18n.tText(text) : text;
            return Object.entries(replacements).reduce((result, [key, value]) => (
                result.split(`{${key}}`).join(String(value))
            ), translated);
        };
        const targetMap = this.currentMap;
        // Asked for on a deck, a bridge or an upper floor in the 3D view: the event made will stand there.
        const pick = this.projectController?.mapEditor3D?.lastPick;
        const defaults = this.quickEventAssetDefaults(kind);
        const config = {
            ...defaults,
            destination: { mapId: this.currentMap.id || 1, x, y },
            direction: 0,
            fadeType: 0,
            rewardKind: 'item', rewardId: 1, amount: 1,
            price: 0,
            currency: this.databaseManager.getSystem()?.currencyUnit || 'G'
        };
        if (kind === 'door' || kind === 'treasure') config.se = this.quickEventSeDefault(kind);
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay quick-event-overlay';
        overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.75);z-index:10005;display:flex;align-items:center;justify-content:center;';
        const dialog = document.createElement('div');
        dialog.className = 'rr-modal rr-quick-event-modal';
        dialog.style.width = 'min(560px, calc(100vw - 24px))';
        const title = { transfer: 'Transfer', door: 'Door', treasure: 'Treasure', inn: 'Inn' }[kind];
        dialog.innerHTML = `
            <div class="rr-modal-header">
                <div class="rr-modal-title">${tt('Quick Event Creation')}: ${tt(title)}</div>
                <button type="button" class="rr-modal-close" aria-label="${tt('Close')}"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>
            </div>
            <div class="rr-modal-body quick-event-body"></div>
            <div class="rr-modal-footer">
                <button class="quick-event-cancel rr-btn-secondary">${tt('Cancel')}</button>
                <button class="quick-event-create rr-btn-primary">${tt('Create')}</button>
            </div>`;
        const body = dialog.querySelector('.quick-event-body');
        const row = (label, control) => {
            const element = document.createElement('label');
            element.style.cssText = 'display:grid;grid-template-columns:150px minmax(0,1fr);align-items:center;gap:10px;color:var(--color-text);';
            const caption = document.createElement('span');
            caption.textContent = label;
            element.append(caption, control);
            body.appendChild(element);
            return element;
        };
        const select = options => {
            const control = document.createElement('select');
            control.className = 'database-field-value';
            for (const option of options) {
                const item = document.createElement('option');
                item.value = option.value;
                item.textContent = tt(option.label);
                control.appendChild(item);
            }
            return control;
        };
        const input = (type, value, min = null) => {
            const control = document.createElement('input');
            control.className = 'database-field-value';
            control.type = type;
            control.value = value;
            if (min !== null) control.min = min;
            return control;
        };

        let graphicName = null;
        if (kind !== 'transfer') {
            const group = document.createElement('div');
            group.style.cssText = 'display:flex;gap:8px;align-items:center;min-width:0;';
            graphicName = document.createElement('span');
            graphicName.style.cssText = 'flex:1;min-width:0;overflow-wrap:anywhere;color:var(--color-text);';
            graphicName.textContent = config.characterName || tt('(None)');
            const change = document.createElement('button');
            change.className = 'rr-btn-chip';
            change.textContent = tt('Change...');
            change.addEventListener('click', () => {
                new CharacterGraphicPicker(this.projectController).show(
                    config.characterName || '', config.characterIndex || 0,
                    config.pattern || 0, config.imageDirection || 2, result => {
                        Object.assign(config, result);
                        config.imageDirection = result.direction;
                        graphicName.textContent = result.characterName || tt('(None)');
                    });
            });
            group.append(graphicName, change);
            row(tt('Character Graphic:'), group);
        }

        if (kind === 'transfer' || kind === 'door') {
            const destinationGroup = document.createElement('div');
            destinationGroup.style.cssText = 'display:flex;gap:8px;align-items:center;';
            const destinationText = document.createElement('span');
            destinationText.style.flex = '1';
            const refreshDestination = () => {
                const d = config.destination;
                destinationText.textContent = tt('Map {id}: ({x}, {y})', {
                    id: d.mapId, x: d.x, y: d.y
                });
            };
            refreshDestination();
            const browse = document.createElement('button');
            browse.className = 'rr-btn-chip';
            browse.textContent = tt('Browse...');
            browse.addEventListener('click', () => {
                new TransferPlayerEditor(this.databaseManager, this.projectController).showMapPicker({
                    ...config.destination,
                    title: tt('Select Transfer Destination'),
                    onConfirm: location => { config.destination = location; refreshDestination(); }
                });
            });
            destinationGroup.append(destinationText, browse);
            row(tt('Destination:'), destinationGroup);
            const direction = select([
                { value: 0, label: 'Retain' }, { value: 2, label: 'Down' },
                { value: 4, label: 'Left' }, { value: 6, label: 'Right' }, { value: 8, label: 'Up' },
                { value: 1, label: 'Lower Left' }, { value: 3, label: 'Lower Right' },
                { value: 7, label: 'Upper Left' }, { value: 9, label: 'Upper Right' }
            ]);
            direction.addEventListener('change', () => { config.direction = Number(direction.value); });
            row(tt('Player Direction:'), direction);
            const fade = select([
                { value: 0, label: 'Black' }, { value: 1, label: 'White' }, { value: 2, label: 'None' }
            ]);
            fade.addEventListener('change', () => { config.fadeType = Number(fade.value); });
            row(tt('Fade:'), fade);
        }

        if (kind === 'treasure') {
            const rewardType = select([
                { value: 'gold', label: 'Gold' }, { value: 'item', label: 'Item' },
                { value: 'weapon', label: 'Weapon' }, { value: 'armor', label: 'Armor' }
            ]);
            rewardType.value = config.rewardKind;
            const rewardData = select([]);
            const amount = input('number', 1, 1);
            const message = input('text', tt('You found treasure!'));
            const checkSpace = input('checkbox', '');
            checkSpace.checked = true;
            checkSpace.style.justifySelf = 'start';
            const failMessage = input('text', tt('You cannot carry all of this item. Make room and try again.'));
            // The fields open on translated text, so the event gets that text even untouched.
            config.message = message.value;
            config.checkSpace = true;
            config.failMessage = failMessage.value;
            const populateRewards = () => {
                config.rewardKind = rewardType.value;
                rewardData.innerHTML = '';
                rewardData.disabled = config.rewardKind === 'gold';
                checkSpace.disabled = config.rewardKind === 'gold';
                failMessage.disabled = config.rewardKind === 'gold' || !checkSpace.checked;
                const getter = { item: 'getItems', weapon: 'getWeapons', armor: 'getArmors' }[config.rewardKind];
                for (const entry of getter ? (this.databaseManager[getter]?.() || []) : []) {
                    if (!entry?.id) continue;
                    const option = document.createElement('option');
                    option.value = entry.id;
                    option.textContent = `#${entry.id} ${entry.name || ''}`;
                    rewardData.appendChild(option);
                }
                config.rewardId = Number(rewardData.value) || 1;
            };
            rewardType.addEventListener('change', populateRewards);
            rewardData.addEventListener('change', () => { config.rewardId = Number(rewardData.value) || 1; });
            amount.addEventListener('input', () => { config.amount = Math.max(1, Number(amount.value) || 1); });
            message.addEventListener('input', () => { config.message = message.value; });
            checkSpace.addEventListener('change', () => {
                config.checkSpace = checkSpace.checked;
                failMessage.disabled = !checkSpace.checked;
            });
            failMessage.addEventListener('input', () => { config.failMessage = failMessage.value; });
            row(tt('Reward Type:'), rewardType);
            row(tt('Reward:'), rewardData);
            row(tt('Amount:'), amount);
            row(tt('Message:'), message);
            row(tt('Check Inventory Space:'), checkSpace);
            row(tt('Failure Message:'), failMessage);
            populateRewards();
        }

        if (kind === 'inn') {
            const price = input('number', 0, 0);
            price.addEventListener('input', () => { config.price = Math.max(0, Number(price.value) || 0); });
            row(tt('Price ({currency}):', { currency: config.currency }), price);
        }

        overlay.appendChild(dialog);
        document.body.appendChild(overlay);
        const close = () => overlay.remove();
        dialog.querySelector('.quick-event-cancel').addEventListener('click', close);
        dialog.querySelector('.rr-modal-close')?.addEventListener('click', close);
        // A click on the backdrop no longer closes the dialog: close deliberately.
        overlay.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
        dialog.querySelector('.quick-event-create').addEventListener('click', () => {
            if ((kind === 'door' || kind === 'treasure') && !config.characterName) {
                RRDialog.alert(tt('Choose a character graphic.'), { title: this._t('quickEvent.title'), kind: 'warning' });
                return;
            }
            const event = this.buildQuickEvent(kind, x, y, config);
            if (!this.commitQuickEvent(event, targetMap)) return;
            if (typeof window !== 'undefined') window.RRBattleSetup?.standEvent?.(this, event, pick);
            close();
        });
    }

    createNewEventWithTileset(x, y, tileId) {
        console.debug(`createNewEventWithTileset called: position (${x}, ${y}), tileId: ${tileId}`);

        if (!this.currentMap) {
            console.warn('No map loaded');
            return null;
        }
        if (x < 0 || x >= this.currentMap.width || y < 0 || y >= this.currentMap.height) {
            return null;
        }

        // Imported maps are not always indexed by event ID, so require both
        // the ID and its target storage slot to be free.
        const nextId = this.getNextEventId();
        if (!nextId) return this._noEventNumber();

        // Create new event with tileset graphic
        const newEvent = {
            id: nextId,
            name: `EV${String(nextId).padStart(3, '0')}`,
            note: '',
            pages: [{
                conditions: {
                    actorId: 1,
                    actorValid: false,
                    itemId: 1,
                    itemValid: false,
                    selfSwitchCh: 'A',
                    selfSwitchValid: false,
                    switch1Id: 1,
                    switch1Valid: false,
                    switch2Id: 1,
                    switch2Valid: false,
                    variableId: 1,
                    variableValid: false,
                    variableValue: 0
                },
                directionFix: false,
                image: {
                    tileId: tileId, // Set tileset graphic
                    characterName: '',
                    direction: 2,
                    pattern: 0,
                    characterIndex: 0
                },
                moveFrequency: 3,
                moveRoute: {
                    list: [{ code: 0, indent: null, parameters: [] }],
                    repeat: true,
                    skippable: false,
                    wait: false
                },
                moveSpeed: 3,
                moveType: 0,
                priorityType: 1, // Same level as characters
                stepAnime: false,
                through: false,
                trigger: 0,
                walkAnime: false, // Tileset events don't animate
                list: [{ code: 0, indent: 0, parameters: [] }]
            }],
            x: x,
            y: y
        };

        console.debug('Created event with image data:', JSON.stringify(newEvent.pages[0].image, null, 2));

        console.debug(`Created new tileset event ${newEvent.name} at (${x}, ${y}) with tileId ${tileId}`);

        // Show edit dialog
        this.editEvent(newEvent, { isNew: true, map: this.currentMap });
        return newEvent;
    }

    // Create new event
    createNewEvent(x, y) {
        if (!this.currentMap) {
            console.warn('No map loaded');
            return null;
        }
        if (x < 0 || x >= this.currentMap.width || y < 0 || y >= this.currentMap.height) {
            return null;
        }

        const nextId = this.getNextEventId();
        if (!nextId) return this._noEventNumber();

        // Create new event with default structure
        const newEvent = {
            id: nextId,
            name: `EV${String(nextId).padStart(3, '0')}`,
            note: '',
            pages: [{
                conditions: {
                    actorId: 1,
                    actorValid: false,
                    itemId: 1,
                    itemValid: false,
                    selfSwitchCh: 'A',
                    selfSwitchValid: false,
                    switch1Id: 1,
                    switch1Valid: false,
                    switch2Id: 1,
                    switch2Valid: false,
                    variableId: 1,
                    variableValid: false,
                    variableValue: 0
                },
                directionFix: false,
                image: {
                    tileId: 0,
                    characterName: '',
                    direction: 2,
                    pattern: 0,
                    characterIndex: 0
                },
                moveFrequency: 3,
                moveRoute: {
                    list: [{ code: 0, indent: null, parameters: [] }],
                    repeat: true,
                    skippable: false,
                    wait: false
                },
                moveSpeed: 3,
                moveType: 0,
                priorityType: 1,
                stepAnime: false,
                through: false,
                trigger: 0,
                walkAnime: true,
                list: [{ code: 0, indent: 0, parameters: [] }]
            }],
            x: x,
            y: y
        };

        console.debug(`Created new event ${newEvent.name} at (${x}, ${y})`);

        // Show edit dialog
        this.editEvent(newEvent, { isNew: true, map: this.currentMap });
        return newEvent;
    }

    // Setup event editor modal
    setupEventEditorModal() {
        const modal = document.getElementById('event-editor-modal');
        const closeBtn = document.getElementById('event-editor-close-btn');
        // Back from a pop-out window destroyed under it, the close button is wired again.
        if (!this._rewiresOnDock && typeof window !== 'undefined') {
            this._rewiresOnDock = true;
            window.addEventListener('rr-event-editor-docked', event => {
                if (event.detail && event.detail.windowGone) this.setupEventEditorModal();
            });
        }

        // The × and Escape close the window, asking first about edits not yet applied (Cancel too, in EventEditor).
        const requestClose = () => {
            if (this.eventEditor) this.eventEditor.requestClose();
            else if (modal) modal.style.display = 'none';
        };
        if (closeBtn) closeBtn.addEventListener('click', requestClose);
        if (modal && typeof window !== 'undefined' && window.RRKeyboardNavigation) {
            // Wired again after a destroyed pop-out window took the old listener with it.
            modal._rrModalKeys?.dispose?.();
            window.RRKeyboardNavigation.modal(modal, { onEscape: requestClose });
        }

        // A click on the backdrop does not close the dialog: an accidental
        // click beside it must never cost in-progress work. Close deliberately.
    }

    // Edit event
    editEvent(event, session = {}) {
        if (!event) {
            console.warn('No event to edit');
            return;
        }

        // The window floats over a live map: opening another event leaves this one, asking first
        // about edits not yet applied; the open event itself just comes forward.
        const open = this.eventEditor && this.eventEditor.isOpen && this.eventEditor.isOpen();
        if (open && !session.pendingResolved) {
            if (this.eventEditor.sourceEvent === event) {
                if (typeof RREventEditorWindow !== 'undefined' && RREventEditorWindow.isPoppedOut()) RREventEditorWindow.showPopout();
                else document.querySelector('#event-editor-modal .rr-modal')?.focus?.();
                return;
            }
            if (this.eventEditor.hasUncommittedChanges()) {
                this.eventEditor.resolvePendingChanges().then(leave => {
                    if (leave) this.editEvent(event, { ...session, pendingResolved: true });
                });
                return;
            }
            // Nothing to apply: the window stays where it is and takes the new event.
            this.eventEditor.leaveEvent();
        }

        // Initialize event editor if not already created
        if (!this.eventEditor) {
            this.eventEditor = new EventEditor(
                this,
                this.databaseManager,
                this.projectController
            );
        }

        // Get the modal and content container
        const modal = document.getElementById('event-editor-modal');
        const content = document.getElementById('event-editor-content');

        if (!modal || !content) {
            console.error('Event editor modal not found');
            return;
        }

        // Clear previous content
        content.innerHTML = '';

        // Show the event editor
        const targetMap = session.map || this.currentMap;
        let isNew = session.isNew === true;
        this.eventEditor.showEventEditor(content, event, {
            isNew,
            onCommit: (sourceEvent, committedEvent, changes = {}) => {
                if (this.currentMap !== targetMap) return false;
                const events = targetMap.events || (targetMap.events = []);
                // An undo took the open event off the map (and no other holds its number): it is placed as a new one.
                if (!isNew && !events.includes(sourceEvent) && !events.some(entry => entry && entry.id === sourceEvent.id)) isNew = true;

                if (isNew) {
                    if (events[sourceEvent.id] || events.some(entry => entry && entry.id === sourceEvent.id)) {
                        // Its number went to an event pasted or made while the window was open: it takes the
                        // next free one, and the default name that goes with it.
                        const defaultName = id => `EV${String(id).padStart(3, '0')}`;
                        const takenId = sourceEvent.id, nextId = this.getNextEventId();
                        if (!nextId) { this._noEventNumber(); return false; }
                        const draft = this.eventEditor && this.eventEditor.sourceEvent === sourceEvent ? this.eventEditor.currentEvent : null;
                        [committedEvent, draft].forEach(event => {
                            if (!event) return;
                            if (event.name === defaultName(takenId)) event.name = defaultName(nextId);
                            event.id = nextId;
                        });
                        const nameField = document.getElementById('event-name-field');
                        if (nameField && draft) nameField.value = draft.name;
                    }
                    this.saveState();
                    // An id is used again once its event is gone: what the map's 3D sidecar still kept under it
                    // (a model, a height, a size, a preview page) goes first, or the new event would wear it.
                    this._setEventModels(committedEvent.id, null);
                    this._setEventPlacement(committedEvent.id, null);
                    this._replaceEventData(sourceEvent, committedEvent);
                    events[sourceEvent.id] = sourceEvent;
                    isNew = false;
                    if (typeof window !== 'undefined') window.RRAchievements?.earn('FIRST_EVENT');
                } else {
                    if (!changes.modelsChanged && JSON.stringify(sourceEvent) === JSON.stringify(committedEvent)) return true;
                    this.saveState();
                    this._replaceEventData(sourceEvent, committedEvent);
                }

                this.selectedEvent = sourceEvent;
                return true;
            },
            // Rebuild only after the event AND its model/elevation are committed.
            onAfterCommit: () => this.renderEvents(),
            onCancel: sourceEvent => {
                if (isNew && this.selectedEvent === sourceEvent) this.selectedEvent = null;
            }
        });

        // The editor opens in its own window, where it was left (the web editor: over the map, in the page)
        const shownBefore = modal.style.display === 'flex';
        if (typeof RREventEditorWindow !== 'undefined') RREventEditorWindow.install(modal);
        modal.style.display = 'flex';
        if (typeof RREventEditorWindow !== 'undefined') RREventEditorWindow.open(modal, { shownBefore });
        this.updateEditingHighlight();

        console.debug('Event editor opened for:', event.name);
    }

    _replaceEventData(target, source) {
        for (const key of Object.keys(target)) delete target[key];
        Object.assign(target, JSON.parse(JSON.stringify(source)));
    }

    // Cut event
    cutEvent(event) {
        if (!event) return;

        this.clipboard = JSON.parse(JSON.stringify(event));
        this.clipboard.cut = true;
        this.clipboardModels = this._eventModels(event.id);
        this.clipboardPlacement = this._eventPlacement(event.id);
        this._clipboardPlacementSource = this.clipboard;
        // Where it was cut from: pasted back on that map, it is a move and keeps its number,
        // so the commands that name it (Set Movement Route, Self Switch...) still find it.
        this.clipboardFrom = { mapId: this.currentMap?.id ?? null, id: event.id };
        if (typeof ReactorClipboard !== 'undefined') {
            ReactorClipboard.write('event', { event: this.clipboard, cut: true, from: this.clipboardFrom, models: this.clipboardModels, placement: this.clipboardPlacement });
        }
        this.deleteEvent(event);
        // Pasted back on this map it keeps its number, and the lights it carried take it up again.
        const cutStep = this.undoStack?.[this.undoStack.length - 1];
        this._cutLightLinks = cutStep?.lights?.length ? { mapId: this.clipboardFrom.mapId, id: event.id, links: cutStep.lights } : null;
        console.debug('Event cut to clipboard');
    }

    // Copy event
    copyEvent(event) {
        if (!event) return;

        this.clipboard = JSON.parse(JSON.stringify(event));
        this.clipboard.cut = false;
        this.clipboardModels = this._eventModels(event.id);
        this.clipboardPlacement = this._eventPlacement(event.id);
        this._clipboardPlacementSource = this.clipboard;
        if (typeof ReactorClipboard !== 'undefined') {
            ReactorClipboard.write('event', { event: this.clipboard, cut: false, models: this.clipboardModels, placement: this.clipboardPlacement });
        }
        console.debug('Event copied to clipboard');
    }

    // Paste event
    async pasteEvent(x = this.selectedTileX, y = this.selectedTileY) {
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        if (!this.currentMap) return;
        if (!Number.isInteger(x) || !Number.isInteger(y) ||
            x < 0 || x >= this.currentMap.width || y < 0 || y >= this.currentMap.height) return;
        const targetMap = this.currentMap;

        let eventData = null;
        let eventModels = null;
        let eventPlacement = null;
        let cutFrom = null;
        if (typeof ReactorClipboard !== 'undefined') {
            const clipboardData = await ReactorClipboard.read('event');
            eventData = clipboardData?.payload?.event || null;
            eventModels = clipboardData?.payload?.models || null;
            eventPlacement = clipboardData?.payload?.placement || null;
            cutFrom = clipboardData?.payload?.cut ? clipboardData.payload.from || null : null;
        } else {
            eventData = this.clipboard;
            eventModels = this.clipboardModels || null;
            eventPlacement = this._clipboardPlacementSource === this.clipboard ? this.clipboardPlacement : null;
            cutFrom = eventData?.cut ? this.clipboardFrom || null : null;
        }
        if (this.currentMap !== targetMap) return;

        if (!eventData) {
            RRDialog.alert(tt('No event in clipboard to paste.'), { title: this._t('eventCtx.pasteEvent'), kind: 'warning' });
            return;
        }

        // A cut pasted back on its own map is a move: it keeps its number while that number is free.
        // A copy, a paste on another map, or a second paste of the same cut takes the next free one.
        const events = this.currentMap.events || (this.currentMap.events = []);
        const keptId = Number(cutFrom?.id);
        const keepsId = cutFrom && cutFrom.mapId != null && cutFrom.mapId === this.currentMap.id
            && Number.isInteger(keptId) && keptId > 0
            && !events[keptId] && !events.some(entry => entry && Number(entry.id) === keptId);
        const nextId = keepsId ? keptId : this.getNextEventId();
        if (!nextId) { this._noEventNumber(); return; }

        // Save state for undo
        this.saveState();

        // Create new event from clipboard
        const newEvent = JSON.parse(JSON.stringify(eventData));
        delete newEvent.cut;
        newEvent.id = nextId;
        newEvent.x = x;
        newEvent.y = y;
        // A named event keeps its name; one still wearing its default name takes the default for its new id.
        const defaultName = id => `EV${String(id).padStart(3, '0')}`;
        if (!newEvent.name || newEvent.name === defaultName(eventData.id)) newEvent.name = defaultName(nextId);

        // Add to map
        this.currentMap.events[nextId] = newEvent;
        // The clone keeps its 3D models, under its own id.
        this._setEventModels(nextId, eventModels);
        this._setEventPlacement(nextId, eventPlacement);
        // A cut event put back under its own number: the lights the cut let go of ride it again, in this step.
        const cut = this._cutLightLinks;
        if (keepsId && cut && cut.mapId === this.currentMap.id && cut.id === nextId) {
            this._recordLightLinks(this._applyLightLinks(cut.links, 'was').map(link => ({ id: link.id, was: link.now, now: link.was })));
            this._cutLightLinks = null;
        }

        // Clear clipboard if it was a cut operation
        if (this.clipboard && this.clipboard.cut) {
            this.clipboard = null;
        }

        this.renderEvents();
        this.selectEvent(newEvent);
        console.debug(`Event pasted at (${x}, ${y})`);
    }

    /**
     * The map's lights attached to an event (reactor3d.lights, `attach.event`) let go of it and stand where it
     * carried them. Returns what changed, `[{ id, was, now }]` (each `{ x, y, attach }`), for the undo step.
     */
    _detachEventLights(event) {
        const lights = this.currentMap?.reactor3d?.lights, links = [];
        if (!Array.isArray(lights) || !event) return links;
        const round = value => Math.round(value * 100) / 100;
        for (const light of lights) {
            if (!light || !light.attach || Number(light.attach.event) !== Number(event.id)) continue;
            const was = { x: light.x, y: light.y, attach: { ...light.attach } };
            // Attached, its x and y are offsets from the carrier's tile centre (LightingManager._lightAnchor).
            light.x = round((Number(light.x) || 0) + event.x + 0.5);
            light.y = round((Number(light.y) || 0) + event.y + 0.5);
            light.attach = null;
            links.push({ id: light.id, was, now: { x: light.x, y: light.y, attach: null } });
        }
        if (links.length) this._lightsChanged();
        return links;
    }

    /** The newest undo step also carries these light links: undoing it applies each `was`, redoing it each `now`. */
    _recordLightLinks(links) {
        const step = this.undoStack?.[this.undoStack.length - 1];
        if (step && !Array.isArray(step) && links.length) step.lights = (step.lights || []).concat(links);
    }

    /**
     * Puts recorded light links back (`side` "was") or on again ("now"). A light gone since, or changed since
     * with the Lighting tool (it no longer stands as the step left it), is not touched. Returns those applied.
     */
    _applyLightLinks(links, side) {
        const lights = this.currentMap?.reactor3d?.lights, applied = [];
        if (!Array.isArray(lights) || !Array.isArray(links)) return applied;
        const carrier = state => Number(state?.attach?.event) || 0;
        for (const link of links) {
            const from = side === 'was' ? link.now : link.was, to = side === 'was' ? link.was : link.now;
            const light = lights.find(entry => entry && entry.id === link.id);
            if (!light || !from || !to || (light.attach && light.attach.player) || carrier(light) !== carrier(from) || light.x !== from.x || light.y !== from.y) continue;
            light.x = to.x;
            light.y = to.y;
            light.attach = to.attach ? { ...to.attach } : null;
            applied.push(link);
        }
        if (applied.length) this._lightsChanged();
        return applied;
    }

    /** The Lighting tool's picture of the map's lights is drawn again. */
    _lightsChanged() {
        const lighting = this.projectController?.lightingManager || (typeof window !== 'undefined' ? window.reactor?.lightingManager : null);
        if (!lighting) return;
        lighting.revision = (lighting.revision || 0) + 1;
        lighting._needsDraw = true;
        if (lighting.active) lighting._syncPanel?.();
    }

    // Delete event
    deleteEvent(event) {
        if (!event || !this.currentMap) return;
        // Deleting the event the window has open closes the window: there is nothing left to apply to.
        if (this.eventEditor && this.eventEditor.isOpen && this.eventEditor.isOpen() && this.eventEditor.sourceEvent === event) {
            this.eventEditor.cancelChanges();
        }

        // No confirmation - just delete
        {
            // Save state for undo
            this.saveState();

            // Imported maps may contain compacted or otherwise mismatched
            // event arrays. Remove the actual object slot rather than assuming
            // its database ID is also the array index.
            const events = this.currentMap.events || [];
            let eventIndex = events.indexOf(event);
            if (eventIndex < 0) eventIndex = events.findIndex(entry => entry && entry.id === event.id);
            if (eventIndex >= 0) events[eventIndex] = null;
            this._setEventModels(event.id, null);
            this._setEventPlacement(event.id, null);
            // A light it carried stays where it stood, as the map's own: left attached, it would ride
            // the next event given this number. The undo step puts the link back.
            const links = this._detachEventLights(event);
            if (links.length) this._recordLightLinks(links);

            if (this.selectedEvent === event) {
                this.selectedEvent = null;
            }
            const mapKey = globalThis.RREditorFolders?.mapSectionKey(this.currentMap?.id);
            if (mapKey && this.databaseManager?.getEntryFolder?.(mapKey, event.id)) {
                this.databaseManager.setEntryFolder(mapKey, event.id, '');
                const projectPath = this.projectController?.projectManager?.getCurrentProject?.()?.path || this.databaseManager.projectPath;
                if (projectPath) {
                    if (this.databaseManager.saveSectionFolders) this.databaseManager.saveSectionFolders(projectPath, mapKey);
                    else if (this.databaseManager.saveEditorFolders) this.databaseManager.saveEditorFolders(projectPath);
                }
            }

            this.renderEvents();
            console.debug(`Event ${event.name} deleted`);
        }
    }

    // Show find dialog
    _t(key, params) {
        return (typeof window !== 'undefined' && window.I18n) ? window.I18n.t(key, params) : key;
    }

    showFindDialog() {
        if (this.findDialog) {
            this.findDialog.remove();
        }

        this.findDialog = document.createElement('div');
        this.findDialog.style.cssText = `
            position: fixed;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            background-color: var(--color-bg-menubar);
            border: 1px solid var(--color-border);
            border-radius: 8px;
            padding: 20px;
            z-index: 10002;
            min-width: 400px;
            box-shadow: 0 4px 20px rgba(0, 0, 0, 0.5);
        `;

        this.findDialog.innerHTML = `
            <h3 style="margin-top: 0; color: var(--color-text-strong); font-size: 16px;" data-i18n="eventFind.title">Find Event</h3>
            <div style="margin-bottom: 16px;">
                <label style="display: block; color: var(--color-text-muted); margin-bottom: 4px;" data-i18n="eventFind.searchBy">Search by name or ID:</label>
                <input type="text" id="event-search-input" style="
                    width: 100%;
                    background-color: var(--color-bg-surface);
                    border: 1px solid var(--color-border-input);
                    color: var(--color-text);
                    padding: 8px;
                    font-size: 13px;
                    border-radius: 3px;
                ">
            </div>
            <div style="display: flex; gap: 8px; justify-content: flex-end;">
                <button id="event-search-cancel" class="rr-btn-secondary" data-i18n="common.cancel">Cancel</button>
                <button id="event-search-find" class="rr-button-primary" data-i18n="eventFind.find">Find</button>
            </div>
        `;

        document.body.appendChild(this.findDialog);
        if (window.I18n && window.I18n.apply) window.I18n.apply(this.findDialog);

        const input = document.getElementById('event-search-input');
        const findBtn = document.getElementById('event-search-find');
        const cancelBtn = document.getElementById('event-search-cancel');

        input.focus();

        findBtn.addEventListener('click', () => {
            this.performSearch(input.value);
            this.findDialog.remove();
            this.findDialog = null;
        });

        cancelBtn.addEventListener('click', () => {
            this.findDialog.remove();
            this.findDialog = null;
        });

        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                this.performSearch(input.value);
                this.findDialog.remove();
                this.findDialog = null;
            } else if (e.key === 'Escape') {
                this.findDialog.remove();
                this.findDialog = null;
            }
        });
    }

    // Perform search
    performSearch(query) {
        if (!this.currentMap || !query) return;

        const lowerQuery = query.toLowerCase();
        this.currentSearchResults = [];

        // Search through events
        if (this.currentMap.events) {
            this.currentMap.events.forEach(event => {
                if (!event) return;

                if (String(event.name || '').toLowerCase().includes(lowerQuery) ||
                    String(event.id).includes(query)) {
                    this.currentSearchResults.push(event);
                }
            });
        }

        this.currentSearchIndex = 0;

        if (this.currentSearchResults.length > 0) {
            this.selectEvent(this.currentSearchResults[0]);
            this.centerOnEvent(this.currentSearchResults[0]);
            console.debug(`Found ${this.currentSearchResults.length} events matching "${query}"`);
        } else {
            const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
            RRDialog.alert(`${tt('No events found matching')} "${query}"`, { title: tt('Find Event') });
        }
    }

    /** Drops the results the map no longer holds (deleted, or put back by an undo as another object of the same number). */
    _refreshSearchResults() {
        const events = this.currentMap?.events || [];
        this.currentSearchResults = this.currentSearchResults
            .map(result => events.find(event => event && event.id === result.id))
            .filter(Boolean);
    }

    // Find next
    findNext() {
        this._refreshSearchResults();
        if (this.currentSearchResults.length === 0) return;

        this.currentSearchIndex = (this.currentSearchIndex + 1) % this.currentSearchResults.length;
        const event = this.currentSearchResults[this.currentSearchIndex];
        this.selectEvent(event);
        this.centerOnEvent(event);
    }

    // Find previous
    findPrevious() {
        this._refreshSearchResults();
        if (this.currentSearchResults.length === 0) return;

        this.currentSearchIndex = (this.currentSearchIndex - 1 + this.currentSearchResults.length) % this.currentSearchResults.length;
        const event = this.currentSearchResults[this.currentSearchIndex];
        this.selectEvent(event);
        this.centerOnEvent(event);
    }

    /**
     * Brings an event into the map view in use: the 3D view turns its
     * target to it and comes in until a tile is a working size; the 2D view
     * puts the event's tile in its middle, at the zoom it has.
     */
    centerOnEvent(event) {
        if (!event || !this.tilemapManager) return;
        const view = this.projectController && this.projectController.mapEditor3D;
        if (!(view && typeof view.frameEvent === 'function' && view.isEnabled?.() && view.frameEvent(event.id))) {
            this.centerOnTile(event.x, event.y);
        }

        // Update selection to this tile
        this.selectTile(event.x, event.y);
    }

    /** Puts the middle of a tile in the middle of the 2D map view (as near as the map's edges allow), at the zoom it has. */
    centerOnTile(x, y) {
        const tilemap = this.tilemapManager, container = tilemap && tilemap.container;
        if (!container || typeof tilemap.setViewportTransform !== 'function') return false;
        const size = typeof tilemap.viewportSize === 'function' ? tilemap.viewportSize() : null;
        if (!size || !(size.width > 0) || !(size.height > 0)) return false;
        const scale = (container.scale && container.scale.x) || 1;
        tilemap.setViewportTransform(
            size.width / 2 - (x + 0.5) * tilemap.TILE_WIDTH * scale,
            size.height / 2 - (y + 0.5) * tilemap.TILE_HEIGHT * scale,
            scale);
        tilemap.updateScrollbars?.();
        return true;
    }

    // Set starting position
    /** The facing the player starts with: System.json `startDirection`, down when unset. */
    playerStartDirection() {
        const system = this.databaseManager && this.databaseManager.getSystem ? this.databaseManager.getSystem() : null;
        const asked = Number(system && system.startDirection);
        return EventManager.DIRECTIONS.some(([direction]) => direction === asked) ? asked : 2;
    }

    /** Set the facing the player starts with, and save it with the start position. */
    async setPlayerStartDirection(direction) {
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const currentProject = this.projectController ? this.projectController.getCurrentProject() : null;
        const systemData = this.databaseManager ? this.databaseManager.getSystem() : null;
        if (!currentProject || !systemData) return;
        systemData.startDirection = EventManager.DIRECTIONS.some(([value]) => value === direction) ? direction : 2;
        try {
            await this.databaseManager.saveJSON(currentProject.path, 'System.json', systemData, { only: ['startDirection'] });
        } catch (error) {
            console.error('Error saving System.json:', error);
            RRDialog.alert(tt('Error saving starting position. Check console for details.'), { title: this._t('eventCtx.setStart'), kind: 'error' });
        }
        this.renderStartingPositions();
    }

    async setStartingPosition(x, y, type) {
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const currentProject = this.projectController.getCurrentProject();
        if (!currentProject) {
            console.warn('No project loaded');
            return;
        }

        // Get system data
        const systemData = this.databaseManager.getSystem();
        if (!systemData) {
            console.warn('System data not available');
            return;
        }

        // Get current map ID from the loaded map
        const mapId = this.currentMap ? (this.currentMap.id || 1) : 1;

        // Update starting position based on type
        switch (type) {
            case 'player':
                systemData.startMapId = mapId;
                systemData.startX = x;
                systemData.startY = y;
                console.debug(`Player starting position set to (${x}, ${y}) on map ${mapId}`);
                RRDialog.alert(`${tt('Player')} ${tt('starting position set to')} (${x}, ${y}) ${tt('on Map')} ${mapId}`, { title: this._t('eventCtx.setStart') });
                break;
            case 'boat':
                if (!systemData.boat) {
                    systemData.boat = {
                        bgm: { name: 'Ship1', pan: 0, pitch: 100, volume: 90 },
                        characterIndex: 0,
                        characterName: 'Vehicle',
                        startMapId: 0,
                        startX: 0,
                        startY: 0
                    };
                }
                systemData.boat.startMapId = mapId;
                systemData.boat.startX = x;
                systemData.boat.startY = y;
                console.debug(`Boat starting position set to (${x}, ${y}) on map ${mapId}`);
                RRDialog.alert(`${tt('Boat')} ${tt('starting position set to')} (${x}, ${y}) ${tt('on Map')} ${mapId}`, { title: this._t('eventCtx.setStart') });
                break;
            case 'ship':
                if (!systemData.ship) {
                    systemData.ship = {
                        bgm: { name: 'Ship2', pan: 0, pitch: 100, volume: 90 },
                        characterIndex: 1,
                        characterName: 'Vehicle',
                        startMapId: 0,
                        startX: 0,
                        startY: 0
                    };
                }
                systemData.ship.startMapId = mapId;
                systemData.ship.startX = x;
                systemData.ship.startY = y;
                console.debug(`Ship starting position set to (${x}, ${y}) on map ${mapId}`);
                RRDialog.alert(`${tt('Ship')} ${tt('starting position set to')} (${x}, ${y}) ${tt('on Map')} ${mapId}`, { title: this._t('eventCtx.setStart') });
                break;
            case 'airship':
                if (!systemData.airship) {
                    systemData.airship = {
                        bgm: { name: 'Ship3', pan: 0, pitch: 100, volume: 90 },
                        characterIndex: 3,
                        characterName: 'Vehicle',
                        startMapId: 0,
                        startX: 0,
                        startY: 0
                    };
                }
                systemData.airship.startMapId = mapId;
                systemData.airship.startX = x;
                systemData.airship.startY = y;
                console.debug(`Airship starting position set to (${x}, ${y}) on map ${mapId}`);
                RRDialog.alert(`${tt('Airship')} ${tt('starting position set to')} (${x}, ${y}) ${tt('on Map')} ${mapId}`, { title: this._t('eventCtx.setStart') });
                break;
        }

        // Save the System.json file
        try {
            const projectPath = currentProject.path;
            await this.databaseManager.saveJSON(projectPath, 'System.json', systemData, { only: ['startMapId', 'startX', 'startY', 'boat', 'ship', 'airship'] });
            console.debug('System.json saved with new starting position');
        } catch (error) {
            console.error('Error saving System.json:', error);
            RRDialog.alert(tt('Error saving starting position. Check console for details.'), { title: this._t('eventCtx.setStart'), kind: 'error' });
        }

        // Re-render starting position markers for the current map
        // This will show the new marker if on this map, or hide it if moved to another map
        this.renderStartingPositions();
    }

    // Render events on the map
    /**
     * Whether any event on this map draws itself with a tile rather than a
     * character sheet.
     *
     * Those are the ones that depend on the tile palette's sheets, so they are
     * the ones worth re-rendering once it has finished loading. A map without
     * any is left alone: rebuilding every sprite costs real time on a map
     * carrying hundreds of events.
     */
    hasTileGraphicEvents() {
        const events = this.currentMap && this.currentMap.events;
        if (!Array.isArray(events)) return false;
        return events.some(event =>
            event && event.pages && event.pages[0] && event.pages[0].image
            && event.pages[0].image.tileId > 0);
    }

    /** Paths are only unique within one project, so a switch drops them. */
    forgetCharacterImages() {
        if (this._characterImages) this._characterImages.clear();
        // A model's flat picture is kept by its spec, and another project may hold a model of the same name.
        if (this._modelPreviewTextures) this._modelPreviewTextures.clear();
    }

    /**
     * Preview Event draws a page's graphic at its real size and position, the
     * way the game will, under the event marker. The choice is kept per
     * event in the map's Reactor sidecar so it survives reopening the project.
     */
    _eventPreviewMenu(event) {
        if (!event) return [{ label: this._t('eventCtx.hidePreview'), action: () => {} }];
        // The page chosen here: a battle unit is drawn without one, and has nothing to hide.
        const current = EventManager.chosenPreviewPage(this.currentMap, event);
        const pages = (event.pages || []).map((page, index) => ({
            label: `${current === index ? '\u2713 ' : ''}${this._t('eventCtx.previewPage', { n: index + 1 })}`,
            action: () => this.setEventPreview(event, index)
        }));
        pages.push({ label: this._t('eventCtx.hidePreview'), enabled: current !== null, action: () => this.setEventPreview(event, null) });
        return pages;
    }

    //-------------------------------------------------------------------------
    // Units on the map
    //
    // A battle unit is drawn as what it is in both map views, by the game's
    // look rule (ReactorFightLook): the event's own picture or model, else
    // its record's model, its character sheet or its battler picture, else a
    // plain figure in its side's color. The 3D view asks the same functions.

    // The sides' colors where the look rule is not loaded (the rule's own otherwise).
    static SIDE_COLORS = { ally: '#4aa8ff', enemy: '#ff5a4a', neutral: '#e6d15a' };
    // How long what the Database says of the units' looks is kept, in milliseconds.
    static LOOK_SOURCES_MS = 1000;
    // The longest side of a battler picture kept for drawing, and the width of the plain figure's picture, in pixels.
    static LOOK_ART_MAX = 512;
    static LOOK_FIGURE_WIDE = 256;
    // A ring's radius, as a part of the tiles its unit takes.
    static RING_REACH = 0.44;
    // How far over its tile's lower edge a character stands on the 2D map, in pixels.
    static CHARACTER_LIFT = 6;
    static _units = new WeakMap();
    static _lookSources = null;
    static _lookArts = new Map();
    static _databaseWatch = null;

    /** A side's color (`ally`, `enemy`, `neutral`), as the game draws it. */
    static sideColor(team) {
        const rule = typeof ReactorFightLook !== 'undefined' ? ReactorFightLook : null;
        return rule && typeof rule.color === 'function' ? rule.color(team) : EventManager.SIDE_COLORS[team] || EventManager.SIDE_COLORS.neutral;
    }

    /** Whether page `index` of an event is given a 3D model in the map's Reactor sidecar. */
    static pageHasModel(map, event, index) {
        const pages = map && map.reactor3d && map.reactor3d.events && event ? map.reactor3d.events[String(event.id)] : null;
        const spec = pages && typeof pages === 'object' ? pages[String(index)] : null;
        return !!(spec && spec.name);
    }

    /** The page of an event Preview Event chose; null when none is chosen. */
    static chosenPreviewPage(map, event) {
        const previews = map && map.reactor3d ? map.reactor3d.eventPreviews : null;
        const page = previews && event ? previews[String(event.id)] : undefined;
        return Number.isInteger(page) && event.pages && event.pages[page] ? page : null;
    }

    /**
     * The page of an event the map draws at real size: the one Preview Event
     * chose, else, for a battle unit, the page it is a unit on (its first
     * page for a row or a Note tag), else its first page when that page is
     * given a 3D model (the game stands the event as the model, as it stands
     * a page's character as its sprite). Null: the event is its square alone.
     */
    static previewPage(map, event) {
        const chosen = EventManager.chosenPreviewPage(map, event);
        if (chosen !== null) return chosen;
        const unit = EventManager.unitOf(event);
        if (!unit || !event.pages) {
            if (!event?.pages?.[0]) return null;
            if (typeof RRVehicles !== 'undefined' && RRVehicles.vehicleOf(event)) return 0;
            return EventManager.pageHasModel(map, event, 0) ? 0 : null;
        }
        const index = unit.page > 0 ? unit.page - 1 : 0;
        return event.pages[index] ? index : null;
    }

    /**
     * The unit an event is, as the game reads it: its In battle row, a
     * `<unit: …>` tag in its Note, or a `<unit: …>` or PTBS comment on a
     * page. `{ team, record, id, page }`, `page` counted from 1 for a
     * comment and 0 otherwise; null for any other event. Kept beside the
     * event until its row, its Note or its pages change: every redraw of
     * the map asks for every event.
     */
    static unitOf(event) {
        if (!event || typeof event !== 'object') return null;
        const kept = EventManager._units.get(event), row = event.rrUnit || null, pages = event.pages || null;
        let commands = 0;
        if (!row && pages) for (const page of pages) commands += page && page.list ? page.list.length : 0;
        if (kept && kept.row === row && kept.note === event.note && kept.pages === pages && kept.commands === commands
            && (!row || (kept.team === row.team && kept.record === row.record && kept.id === row.id))) return kept.unit;
        const check = typeof RRBattleCheck !== 'undefined' ? RRBattleCheck : null;
        const forms = typeof FightCommandEditor !== 'undefined' ? FightCommandEditor : null;
        const setup = typeof RRBattleSetup !== 'undefined' ? RRBattleSetup : null;
        const reader = check && typeof check.unitOf === 'function' ? check : forms && typeof forms.unitOf === 'function' ? forms
            : setup && typeof setup.unitOf === 'function' ? setup : null;
        let unit = null;
        try { unit = reader ? reader.unitOf(event) || null : null; } catch (error) { unit = null; }
        if (unit && !(unit.page > 0)) unit.page = 0;
        EventManager._units.set(event, { row, note: event.note, pages, commands, team: row && row.team, record: row && row.record, id: row && row.id, unit });
        return unit;
    }

    /**
     * What the look rule is told of the open project: the Database's actors
     * and enemies, its model bindings, the battle presentation's choice of
     * an enemy's graphic, side view, and whether a picture file is there.
     * Kept for a moment: every unit on the map asks on each redraw.
     */
    static lookSources() {
        const app = typeof window !== 'undefined' ? window.reactor : null;
        const controller = app && app.projectController;
        const project = controller ? (controller.getCurrentProject ? controller.getCurrentProject() : controller.currentProject) : null;
        const projectPath = (project && project.path) || '';
        const now = Date.now(), kept = EventManager._lookSources;
        if (kept && kept.projectPath === projectPath && now >= kept.at && now - kept.at < EventManager.LOOK_SOURCES_MS) return kept;
        // Another project's pictures can share a name: none of them is kept.
        if (kept && kept.projectPath !== projectPath) EventManager.forgetLookArts();
        const database = app && app.databaseManager;
        const data = (database && database.data) || {};
        let bindings = null;
        try {
            if (projectPath && typeof RRDatabase3DBindings !== 'undefined' && RRDatabase3DBindings.read) bindings = RRDatabase3DBindings.read(projectPath);
        } catch (error) { bindings = null; }
        const files = new Map();
        const exists = (folder, name) => {
            const key = folder + '/' + name;
            if (!files.has(key)) {
                let there = true;
                try {
                    if (projectPath && typeof RRAssetFiles !== 'undefined' && RRAssetFiles.findImage) there = !!RRAssetFiles.findImage(require('path').join(projectPath, 'img', folder), name);
                } catch (error) { there = true; }
                files.set(key, there);
            }
            return files.get(key);
        };
        const sources = {
            at: now, projectPath,
            actors: (database && database.getActors ? database.getActors() : data.actors) || [],
            enemies: (database && database.getEnemies ? database.getEnemies() : data.enemies) || [],
            system: (database && database.getSystem ? database.getSystem() : data.system) || null,
            bindings, presentation: data.battlePresentation || null, exists
        };
        EventManager._lookSources = sources;
        return sources;
    }

    /** The model the Database gives a unit's record, as the game resolves it: an actor's character slot, an enemy's entry or the graphic its battle presentation names. */
    static boundModel(unit, sources) {
        if (!unit || !unit.record || !(unit.id > 0) || !sources) return null;
        const actor = unit.record === 'actor';
        const section = sources.bindings && sources.bindings[actor ? 'actors' : 'enemies'];
        let entry = (section && section[String(unit.id)]) || null;
        if (actor) {
            if (entry && !entry.name) entry = entry.character || null;
        } else {
            const settings = sources.presentation && sources.presentation.enemies && sources.presentation.enemies[unit.id];
            const graphic = settings && settings.graphic;
            if (graphic && graphic.mode && graphic.mode !== 'auto') entry = graphic.mode === 'model' ? graphic.model || entry : null;
        }
        return entry && entry.name ? entry : null;
    }

    /**
     * What an event stands as on the page the map draws of it; null when it
     * is no unit there. `{ kind: 'own' | 'model' | 'character' | 'picture' |
     * 'figure', team, color, page, unit }` and, by kind, `spec`,
     * `characterName` and `characterIndex`, or `folder`, `name` and `hue`.
     * Battle Setup's `lookOf` gives the answer when it is loaded, so the
     * map and the card's tiles cannot differ.
     */
    static unitLook(event, map, sources = null) {
        const unit = EventManager.unitOf(event);
        if (!unit) return null;
        const page = EventManager.previewPage(map, event);
        // A unit made by a comment is one on that page only.
        if (page === null || (unit.page > 0 && unit.page - 1 !== page)) return null;
        const from = sources || EventManager.lookSources();
        const rule = typeof ReactorFightLook !== 'undefined' ? ReactorFightLook : null;
        const image = event.pages[page] && event.pages[page].image;
        const models = map && map.reactor3d && map.reactor3d.events ? map.reactor3d.events[String(event.id)] : null;
        const model = (models && models[String(page)]) || null;
        const noted = /<\s*r3d\b/i.test(String(event.note || ''));
        const own = noted || (rule ? rule.hasOwn(image, model) : !!((image && (image.tileId > 0 || image.characterName)) || (model && model.name)));
        const list = unit.record === 'actor' ? from.actors : unit.record === 'enemy' ? from.enemies : null;
        const record = (list && unit.id > 0 && (list[unit.id] && Number(list[unit.id].id) === unit.id ? list[unit.id] : list.find(entry => entry && Number(entry.id) === unit.id))) || null;
        const given = { own, record, model: own ? null : EventManager.boundModel(unit, from), sideView: !!(from.system && from.system.optSideView) };
        if (typeof from.exists === 'function') given.exists = from.exists;
        const setup = typeof RRBattleSetup !== 'undefined' ? RRBattleSetup : null;
        let look = null;
        try { look = setup && typeof setup.lookOf === 'function' ? setup.lookOf(unit, event, given) : null; } catch (error) { look = null; }
        if (!look || !look.kind) {
            look = rule ? rule.resolve(unit, given) : { kind: own ? 'own' : given.model ? 'model' : 'figure', team: unit.team, color: EventManager.sideColor(unit.team), spec: given.model };
        }
        return Object.assign({}, look, { page, unit });
    }

    /** A look as one line of text: two looks draw the same exactly when theirs are equal. */
    static lookKey(look) {
        if (!look) return '';
        return [look.kind, look.team, look.color, look.page, look.spec ? JSON.stringify(look.spec) : '', look.characterName || '', look.characterIndex || 0,
            look.folder || '', look.name || '', look.hue || 0].join('|');
    }

    /**
     * The side an event fights on, whatever page the map draws of it:
     * `{ team, color }`, the color its look carries where it has one. Null
     * for an event that is no unit. Its ring, its outline and its mark in
     * the Events list come from this; only its picture depends on the page.
     */
    static unitSide(event, map, sources = null) {
        const unit = EventManager.unitOf(event);
        if (!unit) return null;
        const look = EventManager.unitLook(event, map, sources);
        return { team: unit.team, color: look && look.color ? look.color : EventManager.sideColor(unit.team) };
    }

    /**
     * What the units stand as was said anew outside the map (a record's
     * picture or sheet in the Database, a file in the project's folders):
     * this map's units are drawn again from what is said now, in both views.
     */
    static looksChanged() {
        EventManager._lookSources = null;
        const app = typeof window !== 'undefined' ? window.reactor : null;
        const manager = app && app.eventManager;
        if (!manager || !manager.currentMap || !manager.eventContainer || typeof manager.renderEvents !== 'function') return false;
        manager.renderEvents();
        return true;
    }

    /**
     * The Database window lies over the map while a record is edited: when
     * it closes, the units are drawn again (`looksChanged`). One watch for
     * the editor, set when a map's events are first drawn; true once set.
     */
    static watchDatabase() {
        if (EventManager._databaseWatch) return true;
        if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return false;
        const viewer = document.getElementById('database-viewer');
        if (!viewer || !viewer.classList) return false;
        let open = viewer.classList.contains('active');
        const watch = new MutationObserver(() => {
            const now = viewer.classList.contains('active');
            if (open && !now) EventManager.looksChanged();
            open = now;
        });
        watch.observe(viewer, { attributes: true, attributeFilter: ['class'] });
        EventManager._databaseWatch = watch;
        return true;
    }

    /** An image file under the project's img folder, decoded where its pixels can be read; null when it is not there. */
    static async readPicture(projectPath, folder, name) {
        if (!projectPath || typeof RRAssetFiles === 'undefined' || !RRAssetFiles.findImage) return null;
        const found = RRAssetFiles.findImage(require('path').join(projectPath, 'img', folder), name);
        if (!found || !found.absolutePath) return null;
        const reader = typeof RREncryptedAssets !== 'undefined' && RREncryptedAssets.readAssetBytesAsync ? RREncryptedAssets.readAssetBytesAsync : null;
        const bytes = reader ? await reader(found.absolutePath) : require('fs').readFileSync(found.absolutePath);
        if (!bytes) return null;
        // Through a blob: a canvas that drew a file's own address cannot be read back.
        const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
        try {
            return await new Promise(resolve => {
                const image = new Image();
                image.onload = () => resolve(image);
                image.onerror = () => resolve(null);
                image.src = url;
            });
        } finally {
            URL.revokeObjectURL(url);
        }
    }

    /**
     * The picture a `picture` or `figure` look is drawn from, as the game
     * cuts it: a battler picture's art without its margin, its hue turned,
     * no side over LOOK_ART_MAX pixels; or the plain figure. `{ ready,
     * canvas, figure, color }`. A picture still being read has no canvas
     * yet: `onReady` is called once when it has (one that cannot be read
     * becomes the figure).
     */
    static lookArt(look, sources, onReady) {
        const rule = typeof ReactorFightLook !== 'undefined' ? ReactorFightLook : null;
        if (!rule || !look || typeof document === 'undefined') return null;
        const from = sources || EventManager.lookSources();
        const picture = look.kind === 'picture';
        const key = [from.projectPath || '', picture ? `${look.folder}/${look.name}:${look.hue || 0}` : 'figure', look.color].join('|');
        let art = EventManager._lookArts.get(key);
        if (!art) {
            art = { key, ready: false, canvas: null, figure: !picture, color: look.color, waiting: [], flats: new Map(), texture3D: null };
            EventManager._lookArts.set(key, art);
            const done = canvas => {
                art.canvas = canvas;
                art.ready = true;
                for (const call of art.waiting.splice(0)) { try { call(art); } catch (error) { console.warn('A unit\'s picture could not be drawn:', error); } }
            };
            const figure = () => {
                const wide = EventManager.LOOK_FIGURE_WIDE, tall = Math.round(wide * rule.TILES_TALL / rule.TILES_WIDE);
                const canvas = document.createElement('canvas');
                canvas.width = wide; canvas.height = tall;
                rule.drawFigure(canvas.getContext('2d'), 0, 0, wide, tall, look.color);
                art.figure = true;
                done(canvas);
            };
            if (!picture) figure();
            else {
                EventManager.readPicture(from.projectPath, look.folder, look.name).then(image => {
                    const width = image ? image.naturalWidth || image.width : 0, height = image ? image.naturalHeight || image.height : 0;
                    if (!(width > 0 && height > 0)) { figure(); return; }
                    const whole = document.createElement('canvas');
                    whole.width = width; whole.height = height;
                    const context = whole.getContext('2d', { willReadFrequently: true });
                    context.drawImage(image, 0, 0);
                    const pixels = context.getImageData(0, 0, width, height);
                    const box = rule.trim(pixels.data, width, height);
                    if (!box) { figure(); return; }
                    if (look.hue) { rule.rotateHue(pixels.data, look.hue); context.putImageData(pixels, 0, 0); }
                    // As the game cuts it: a creature drawn high over its shadow stands just over it.
                    const art = rule.art(pixels.data, width, box);
                    const scale = Math.min(1, EventManager.LOOK_ART_MAX / Math.max(art.width, art.height));
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.max(1, Math.round(art.width * scale)); canvas.height = Math.max(1, Math.round(art.height * scale));
                    const target = canvas.getContext('2d');
                    target.imageSmoothingEnabled = true;
                    target.imageSmoothingQuality = 'high';
                    rule.drawArt(target, whole, box, art, canvas.width, canvas.height);
                    done(canvas);
                }).catch(() => figure());
            }
        }
        if (!art.ready && typeof onReady === 'function' && !art.waiting.includes(onReady)) art.waiting.push(onReady);
        return art;
    }

    /** The pictures kept for the units' looks are dropped, and the one each look's billboards in the 3D view share is given back to the graphics card. */
    static forgetLookArts() {
        for (const art of EventManager._lookArts.values()) {
            const card = art.texture3D;
            if (card && card.texture && typeof card.texture.dispose === 'function') card.texture.dispose();
        }
        EventManager._lookArts.clear();
    }

    /** A look's picture at `width` by `height` pixels: what its sprite on the 2D map shows. `{ canvas, texture }`. */
    static lookArtFlat(art, width, height) {
        const key = width * 8192 + height;
        let flat = art.flats.get(key);
        if (!flat) {
            const canvas = document.createElement('canvas');
            canvas.width = width; canvas.height = height;
            const context = canvas.getContext('2d');
            if (art.figure) ReactorFightLook.drawFigure(context, 0, 0, width, height, art.color);
            else {
                context.imageSmoothingEnabled = true;
                context.imageSmoothingQuality = 'high';
                context.drawImage(art.canvas, 0, 0, art.canvas.width, art.canvas.height, 0, 0, width, height);
            }
            flat = { canvas, texture: null };
            art.flats.set(key, flat);
        }
        return flat;
    }

    /** What this map's event stands as (`EventManager.unitLook`); null when it is no unit on the page drawn. */
    unitLook(event) {
        return EventManager.unitLook(event, this.currentMap);
    }

    /** The side this map's event fights on (`EventManager.unitSide`); null when it is no unit. */
    unitSide(event) {
        return EventManager.unitSide(event, this.currentMap);
    }

    // Event mode is switched from several places (the toolbar, another map
    // tool taking the map): the units' rings follow the value itself.
    get eventMode() {
        return this._eventMode === true;
    }

    set eventMode(on) {
        const next = !!on;
        if (this._eventMode === next) return;
        this._eventMode = next;
        this.syncUnitRings();
    }

    /** Whether the units' rings are drawn: Event mode is on, or Battle Setup is open. */
    unitRingsShown() {
        if (this.eventMode) return true;
        const setup = typeof RRBattleSetup !== 'undefined' ? RRBattleSetup : null;
        return !!(setup && typeof setup.isOpen === 'function' && setup.isOpen());
    }

    /** The rings appear and go where they stand, in both map views, without anything else being drawn again. */
    syncUnitRings() {
        this.renderUnitRings();
        const view = this.projectController && this.projectController.mapEditor3D;
        if (view && typeof view.syncUnitRings === 'function') view.syncUnitRings();
    }

    /** A layer of this manager's own on the 2D map (`unitRingLayer`, `unitLookLayer`, `eventNameLayer`): made with `make` when first asked for, and again on another map view. */
    _unitLayer(field, label, make) {
        const parent = this.tilemapManager && this.tilemapManager.container;
        if (!parent || typeof PIXI === 'undefined') return null;
        let layer = this[field];
        if (layer && (layer.destroyed || layer.parent !== parent)) {
            if (!layer.destroyed) { layer.parent?.removeChild(layer); layer.destroy({ children: true }); }
            layer = this[field] = null;
        }
        if (!layer && make) {
            layer = this[field] = make();
            layer.label = label;
            layer.eventMode = 'none';
            parent.addChild(layer);
            this._placeUnitLayers();
        }
        return layer || null;
    }

    /**
     * Where the units' layers lie among the map's: the rings directly over
     * the events' squares, the units' pictures directly over the placed
     * models (over the events' squares on a map with none), so a unit that
     * stands as a picture is seen over what is built there, as one that
     * stands as a model is.
     */
    _placeUnitLayers() {
        const parent = this.tilemapManager && this.tilemapManager.container;
        if (!parent) return;
        const inParent = layer => !!layer && !layer.destroyed && layer.parent === parent;
        const after = (layer, reference) => {
            if (!inParent(layer) || !inParent(reference)) return;
            if (parent.getChildIndex(layer) === parent.getChildIndex(reference) + 1) return;
            parent.removeChild(layer);
            parent.addChildAt(layer, parent.getChildIndex(reference) + 1);
        };
        const rings = this.unitRingLayer, looks = this.unitLookLayer;
        after(rings, this.eventContainer);
        const models = parent.children.find(child => child && child.label === 'model props') || null;
        after(looks, models || (inParent(rings) ? rings : this.eventContainer));
    }

    /**
     * A ring in its side's color under every unit on the 2D map, with a
     * notch the way it faces: over the events' squares and under what
     * stands on them. Drawn while Event mode is on or Battle Setup is open.
     */
    renderUnitRings() {
        const shown = this.unitRingsShown() && !!this.currentMap;
        const layer = this._unitLayer('unitRingLayer', 'unit rings', shown ? () => new PIXI.Graphics() : null);
        if (!layer) return;
        layer.clear();
        layer.visible = shown;
        if (shown) {
            const tw = this.tilemapManager.TILE_WIDTH, th = this.tilemapManager.TILE_HEIGHT;
            for (const event of this.currentMap.events || []) {
                // A unit has its ring on whatever page of it is drawn; the notch is that page's facing.
                const side = event ? this.unitSide(event) : null;
                if (!side) continue;
                const [firstX, firstY, w, h] = this._eventRect(event);
                const page = event.pages && event.pages[this.getEventPreviewPage(event) ?? 0];
                const facing = Number(page?.image?.rrDir8 || page?.image?.direction) || 2;
                EventManager.drawUnitRing(layer, (firstX + w / 2) * tw, (firstY + h / 2) * th, tw * w * EventManager.RING_REACH, th * h * EventManager.RING_REACH,
                    EventManager.colorNumber(side.color, 0xe6d15a), facing);
            }
        }
        this.tilemapManager.requestRender?.();
    }

    /** One ring: a faint disc, its edge, and an arrowhead on the edge the way `direction` points (2 down, 4 left, 6 right, 8 up). */
    static drawUnitRing(graphics, cx, cy, rx, ry, color, direction) {
        graphics.ellipse(cx, cy, rx, ry);
        graphics.fill({ color, alpha: 0.16 });
        graphics.ellipse(cx, cy, rx, ry);
        graphics.stroke({ width: 3, color, alpha: 0.95 });
        const [dx, dy] = EventManager.facingStep(direction);
        const tipX = cx + dx * (rx + 7), tipY = cy + dy * (ry + 7), baseX = cx + dx * (rx - 2), baseY = cy + dy * (ry - 2), half = 7;
        graphics.poly([tipX, tipY, baseX - dy * half, baseY - dx * half, baseX + dy * half, baseY + dx * half]);
        graphics.fill({ color, alpha: 1 });
    }

    /** One tile the way a facing points: `[dx, dy]`, down for anything that is no facing. */
    static facingStep(direction) {
        const slant = Math.SQRT1_2;
        if ([1, 3, 7, 9].includes(direction)) return [direction === 1 || direction === 7 ? -slant : slant, direction < 5 ? slant : -slant];
        return direction === 4 ? [-1, 0] : direction === 6 ? [1, 0] : direction === 8 ? [0, -1] : [0, 1];
    }

    /** A unit's battler picture or plain figure on the 2D map: fit to the tiles a unit's picture takes, its feet where a character's stand. Null while the picture is read. */
    createUnitPictureSprite(event, look) {
        if (typeof ReactorFightLook === 'undefined' || typeof PIXI === 'undefined') return null;
        if (!this._onLookArt) this._onLookArt = () => this.renderEventPreviews();
        const art = EventManager.lookArt(look, null, this._onLookArt);
        if (!art || !art.ready) return null;
        const tw = this.tilemapManager?.TILE_WIDTH || 48, th = this.tilemapManager?.TILE_HEIGHT || tw;
        const fit = ReactorFightLook.fit(art.canvas.width, art.canvas.height, tw, th, this._eventFootprint(event.id)[0]);
        const flat = EventManager.lookArtFlat(art, fit.width, fit.height);
        if (!flat.texture || flat.texture.destroyed) flat.texture = PIXI.Texture.from(flat.canvas);
        const sprite = new PIXI.Sprite(flat.texture);
        const [offsetX, offsetY] = this._eventMarkerOffset(event.id);
        sprite.anchor.set(0.5, 1);
        sprite.x = (event.x + offsetX + 0.5) * tw;
        sprite.y = (event.y + offsetY + 1) * th - EventManager.CHARACTER_LIFT;
        return sprite;
    }

    getEventPreviewPage(event) {
        return EventManager.previewPage(this.currentMap, event);
    }

    /** Read-only vehicle placements. Their IDs cannot collide with authored events. */
    static startingVehicles(map) {
        const app = typeof window !== 'undefined' ? window.reactor : null;
        const types = app?.databaseManager?.data?.vehicles;
        if (!map || !types) return [];
        const rules = typeof DatabaseVehicleEditor !== 'undefined' && app.projectManager
            ? DatabaseVehicleEditor.rules(app.projectManager) : typeof Reactor3D !== 'undefined' ? Reactor3D.Vehicles : null;
        return (rules?.startingEvents?.(types, Number(map.id)) || []).filter(event => event.x < map.width && event.y < map.height)
            .map(event => ({...event, id:-1000000-Number(String(event._rrVehicleIdentity).split(':')[1] || event._rrDatabaseVehicle)}));
    }

    static mapPreviewEvents(map) {
        return [...(map?.events || []), ...EventManager.startingVehicles(map)];
    }

    static openVehicle(event) {
        const app = typeof window !== 'undefined' ? window.reactor : null;
        const id = event?._rrDatabaseVehicle;
        if (!id || !app?.openDatabase) return false;
        app.eventManager?.selectEvent?.(null);
        app.openDatabase('vehicles');
        app.databaseEditorUI?.navigateToDatabaseEntry?.('vehicles', id);
        return true;
    }

    /**
     * Where a Database vehicle placement (startingVehicles) comes from: its type's record, the copy's number
     * (1 for the record's own place) and the object holding its start. Null when it is gone from the Database.
     */
    static vehicleStartOf(event) {
        const app = typeof window !== 'undefined' ? window.reactor : null;
        const types = app?.databaseManager?.data?.vehicles, number = Number(String(event?._rrVehicleIdentity || '').split(':')[1]);
        const COPY = (typeof RRVehicles !== 'undefined' && RRVehicles.COPY) || 10000;
        const type = number > 0 ? number % COPY : Number(event?._rrDatabaseVehicle), copy = number > 0 ? Math.floor(number / COPY) + 1 : 1;
        const record = Array.isArray(types) ? types[type] : null;
        if (!record || typeof RRVehicles === 'undefined') return null;
        const starts = RRVehicles.startsOf(record), start = starts.find(entry => entry.copy === copy);
        return start ? { type, copy, record, source: start.source, units: starts.length, unit: starts.indexOf(start) + 1 } : null;
    }

    /** "Vehicle 1 · Motorcycle · Unit 3": the Database entry a placement belongs to, and which of its rows. */
    static vehicleLabel(event) {
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const of = EventManager.vehicleStartOf(event);
        if (!of) return event?.name || tt('Vehicle');
        return [tt('Vehicle') + ' ' + of.type, of.record.name || tt('Unnamed'), of.units > 1 ? tt('Unit¦battle') + ' ' + of.unit : ''].filter(Boolean).join(' · ');
    }

    /**
     * The tiles a Database vehicle covers, `[x0, y0, w, h]`, centred on its tile as the game stands it: a 3D vehicle
     * is its Length (the model's longest side) along the way it faces and as wide as its model is (1 until the model
     * has been read); a 2D vehicle, one tile. `at` is a tile it is about to stand on.
     */
    static vehicleFootprint(vehicle, at = null) {
        const x = at ? at.x : vehicle.x, y = at ? at.y : vehicle.y;
        const of = EventManager.vehicleStartOf(vehicle), record = of?.record;
        const spec = record && record.graphic3d !== false && record.model?.name ? record.model : null;
        if (!spec) return [x, y, 1, 1];
        const size = Number(spec.size) > 0 ? Number(spec.size) : 3.5;
        // Until the model is read: its Length, centred on its tile, touches this many tiles (4 tiles long covers
        // its own and two on each side, as the measured footprint does); one wide.
        const touched = span => span <= 1 ? 1 : 2 * Math.ceil(span / 2 - 0.5 - 0.1) + 1;
        let length = touched(size), width = 1;
        const R = typeof Reactor3D !== 'undefined' ? Reactor3D : null;
        const app = typeof window !== 'undefined' ? window.reactor : null;
        const project = app?.projectController?.currentProject || app?.projectManager?.getCurrentProject?.();
        const P = typeof RREventPreviewModels !== 'undefined' ? RREventPreviewModels : null;
        // As the views read it (`.glb` when the Database names no extension), so the cache is found under the same key.
        const full = (R?.normalizeModelSpec && R.normalizeModelSpec(spec)) || spec;
        const entry = R?._glbCache && R.modelCacheKey ? R._glbCache[R.modelCacheKey(full.name, full.ext, full.file)] : null;
        let template = (P?.peek && P.peek(project, full)) || entry?.template || null;
        // Not read yet: it is asked for, and the placements are drawn again round their real footprint when it is in.
        if (!template && P?.templateFor && project && !EventManager._footprintAsked?.has(spec.name)) {
            (EventManager._footprintAsked ||= new Set()).add(spec.name);
            // (Asked before the 3D libraries are in, it comes back empty: the next drawing asks again.)
            Promise.resolve(P.templateFor(project, full, app?.projectController?.mapEditor3D)).then(loaded => {
                if (loaded) app?.eventManager?.renderEventPreviews?.();
                else EventManager._footprintAsked.delete(spec.name);
            }).catch(() => EventManager._footprintAsked.delete(spec.name));
        }
        const extent = template?.userData?.glbSize;
        // Read, the model gives the tiles its body covers, turned so its front leads, as an event's Auto size
        // measures them and the game walks against them.
        const E = typeof RRMapElevation !== 'undefined' ? RRMapElevation : null;
        if (template && R.blockedTilesFor && R.normalizeModelSpec && E?.footprintOfTiles && typeof EventEditor !== 'undefined' && EventEditor.vehicleFront) {
            // (A copy: the normalized spec is kept and shared with the model's drawing.)
            const normal = R.normalizeModelSpec(spec), turned = normal ? { ...normal } : null, front = EventEditor.vehicleFront(template.userData.reactorSidecar, spec);
            if (turned && front) turned.faces = { front };
            const rect = turned ? E.footprintOfTiles(R.blockedTilesFor(template, template.userData.reactorSidecar, turned, Number(of.source.startDirection) || 2, x, y), x, y) : null;
            if (rect) return [x + rect[2], y + rect[3], rect[0], rect[1]];
        }
        if (extent) {
            const span = Math.max(extent.x, extent.y, extent.z, 0.0001);
            length = Math.max(1, Math.round(size * Math.max(extent.x, extent.z) / span));
            width = Math.max(1, Math.round(size * Math.min(extent.x, extent.z) / span));
        }
        const across = [4, 6].includes(Number(of.source.startDirection));
        const w = across ? length : width, h = across ? width : length;
        return [x - Math.floor((w - 1) / 2), y - Math.floor((h - 1) / 2), w, h];
    }

    getVehicleAt(x, y) {
        return EventManager.startingVehicles(this.currentMap).find(entry => {
            const [x0, y0, w, h] = EventManager.vehicleFootprint(entry);
            return x >= x0 && x < x0 + w && y >= y0 && y < y0 + h;
        }) || null;
    }

    /** Whether a vehicle placement can stand at a tile: on the map, and over no event's or other vehicle's tiles. */
    canPlaceVehicle(vehicle, x, y) {
        const [x0, y0, w, h] = EventManager.vehicleFootprint(vehicle, { x, y });
        if (!this.currentMap || x0 < 0 || y0 < 0 || x0 + w > this.currentMap.width || y0 + h > this.currentMap.height) return false;
        const overlaps = ([ox, oy, ow, oh]) => ox < x0 + w && ox + ow > x0 && oy < y0 + h && oy + oh > y0;
        if ((this.currentMap.events || []).some(other => other && overlaps(this._eventRect(other)))) return false;
        return !EventManager.startingVehicles(this.currentMap).some(other => other._rrVehicleIdentity !== vehicle._rrVehicleIdentity && overlaps(EventManager.vehicleFootprint(other)));
    }

    /** Moves a Database vehicle placement on this map: the Database's start is written, and saved by saveVehicleStarts. */
    moveVehicleStart(event, x, y) {
        const of = EventManager.vehicleStartOf(event);
        if (!of || !this.currentMap) return false;
        of.source.startX = x;
        of.source.startY = y;
        event.x = x;
        event.y = y;
        const manager = typeof window !== 'undefined' ? window.reactor?.databaseManager : null;
        if (manager) manager.mutationGeneration = (manager.mutationGeneration || 0) + 1;
        this._vehicleStartsChanged = true;
        // The undo step this drag saved is the one that puts the start back: no other step touches the Database.
        const step = this.undoStack?.[this.undoStack.length - 1];
        if (step && !Array.isArray(step)) step.vehicleStep = true;
        return true;
    }

    /** Writes the vehicles to ReactorVehicles.json after a placement moved (a drop, an undo): the Database is where they live. */
    async saveVehicleStarts() {
        if (!this._vehicleStartsChanged) return false;
        this._vehicleStartsChanged = false;
        const app = typeof window !== 'undefined' ? window.reactor : null, manager = app?.databaseManager, ui = app?.databaseEditorUI, project = app?.projectController?.currentProject || app?.projectManager?.getCurrentProject?.();
        if (!manager?.data?.vehicles || !project?.path || typeof manager.saveJSON !== 'function') return false;
        try { await manager.saveJSON(project.path, 'ReactorVehicles.json', manager.data.vehicles); }
        catch (error) { console.error('Could not save the moved vehicle:', error); this._vehicleStartsChanged = true; return false; }
        // The Database window's Cancel goes back to its snapshot: the vehicles written now are what it goes back to.
        if (ui?._dataSnapshot) {
            try { const snapshot = JSON.parse(ui._dataSnapshot); snapshot.vehicles = manager.data.vehicles; ui._dataSnapshot = JSON.stringify(snapshot); }
            catch (error) { console.warn('Could not carry the moved vehicle into the Database snapshot:', error); }
        }
        return true;
    }

    /** This map's vehicle placements for an undo step: where each one stood. */
    _vehicleStartsSnapshot() {
        return EventManager.startingVehicles(this.currentMap).map(event => {
            const of = EventManager.vehicleStartOf(event);
            return of ? { type: of.type, copy: of.copy, x: of.source.startX, y: of.source.startY } : null;
        }).filter(Boolean);
    }

    _restoreVehicleStarts(data) {
        const types = typeof window !== 'undefined' ? window.reactor?.databaseManager?.data?.vehicles : null;
        // Only a step that moved a vehicle on the map puts starts back: undoing an event's move would otherwise
        // also revert, and write to the vehicles file, a start changed in the Database since that step.
        if (!data?.vehicleStep || !Array.isArray(data.vehicles) || !Array.isArray(types) || typeof RRVehicles === 'undefined') return;
        const mapId = Number(this.currentMap?.id);
        for (const entry of data.vehicles) {
            const start = types[entry.type] ? RRVehicles.startsOf(types[entry.type]).find(row => row.copy === entry.copy) : null;
            // One moved to another map since is left where the Database has it.
            if (!start || start.mapId !== mapId || (start.source.startX === entry.x && start.source.startY === entry.y)) continue;
            start.source.startX = entry.x;
            start.source.startY = entry.y;
            this._vehicleStartsChanged = true;
        }
        if (this._vehicleStartsChanged) this.saveVehicleStarts();
    }

    /** Measures the map's Auto sizes soon after a drawing (refreshAutoSizes), one run at a time. */
    scheduleAutoSizes() {
        if (this._autoSizesQueued || typeof setTimeout !== 'function') return;
        this._autoSizesQueued = true;
        setTimeout(() => {
            this._autoSizesQueued = false;
            if (this._autoSizesRunning) { this._autoSizesAgain = true; return; }
            this._autoSizesRunning = true;
            Promise.resolve(this.refreshAutoSizes()).catch(error => console.warn('Could not measure event sizes:', error)).finally(() => {
                this._autoSizesRunning = false;
                if (this._autoSizesAgain) { this._autoSizesAgain = false; this.scheduleAutoSizes(); }
            });
        }, 0);
    }

    /**
     * Every event standing as a model with no size of its own takes the footprint Auto measures (the Event Editor's
     * rule, EventEditor.measureAutoRect), without the Event Editor being opened and applied: an event given a model,
     * a vehicle event wearing its vehicle's model, a vehicle whose model or Length changed in the Database. It is the
     * editor's picture of the event (the game measures the model itself), so on a map with no edits of its own the
     * saved state takes it too and the map does not read as changed.
     */
    async refreshAutoSizes() {
        const map = this.currentMap, E = typeof RRMapElevation !== 'undefined' ? RRMapElevation : null;
        const P = typeof RREventPreviewModels !== 'undefined' ? RREventPreviewModels : null;
        if (!map || !E?.setEventSizeAuto || !P?.templateFor || typeof EventEditor === 'undefined' || !EventEditor.measureAutoRect) return false;
        // The 3D runtime still loading (a map just opened): measured once it is in.
        if (typeof Reactor3D === 'undefined' || !Reactor3D.eventModelSpec) { this._retryAutoSizes(map); return false; }
        const app = typeof window !== 'undefined' ? window.reactor : null;
        const project = this.projectController?.currentProject || app?.projectController?.currentProject;
        const vehicles = (this.databaseManager || app?.databaseManager)?.data?.vehicles;
        const tilemap = this.tilemapManager, clean = !!tilemap?.isMapDirty && tilemap.savedMapState != null && !tilemap.isMapDirty();
        let changed = false, unread = false;
        for (const event of map.events || []) {
            if (!event || E.eventSizeEntry(map, event.id)) continue;
            const model = EventEditor.sizeModelOf(event, page => Reactor3D.eventModelSpec(map, event.id, page), vehicles);
            if (!model) continue;
            // Asked before the 3D libraries are in, a model can wait for good: it is asked only once they are, and
            // given a few seconds; one not read in time is measured on the next try.
            const ready = typeof window !== 'undefined' && window.THREE && Reactor3D.extensionsLoaded && Reactor3D.extensionsLoaded();
            const template = ready ? await Promise.race([P.templateFor(project, model.spec, this.projectController?.mapEditor3D),
                new Promise(resolve => setTimeout(() => resolve(null), 8000))]) : null;
            if (map !== this.currentMap) return false;
            if (!template) { unread = true; continue; }
            const rect = EventEditor.measureAutoRect(template, model);
            if (rect && E.setEventSizeAuto(map, event.id, rect)) changed = true;
        }
        // A model not read yet (the 3D libraries still loading when the map opens) is measured again a little later.
        if (unread) this._retryAutoSizes(map);
        else this._autoSizesRetry = 0;
        if (!changed) return false;
        if (clean && tilemap.captureSavedMapState) tilemap.captureSavedMapState();
        this.renderEvents();
        return true;
    }

    /** Tries refreshAutoSizes again on the same map after 1, 2, 4... seconds, six times at most. */
    _retryAutoSizes(map) {
        if (this._autoSizesRetryMap !== map) { this._autoSizesRetryMap = map; this._autoSizesRetry = 0; }
        if (map !== this.currentMap || (this._autoSizesRetry || 0) >= 6 || typeof setTimeout !== 'function') return;
        const wait = 1000 * 2 ** (this._autoSizesRetry || 0);
        this._autoSizesRetry = (this._autoSizesRetry || 0) + 1;
        setTimeout(() => { if (map === this.currentMap) this.scheduleAutoSizes(); }, wait);
    }

    /** The model a previewed page inherits from its database record. */
    previewModelRaw(event, pageIndex) {
        const own = this.currentMap?.reactor3d?.events?.[String(event?.id)]?.[String(pageIndex)];
        if (own?.name) return own;
        if (event?._rrDatabaseVehicle && typeof RRVehicles !== 'undefined') return RRVehicles.modelOf(event, window.reactor?.databaseManager?.data?.vehicles);
        // An event with the Vehicle field whose page shows no picture wears its vehicle's model, as in the 3D view and the game.
        const image = event?.pages?.[pageIndex]?.image;
        if (typeof RRVehicles !== 'undefined' && !image?.characterName && !(image?.tileId > 0)) {
            const vehicle = RRVehicles.modelOf(event, typeof window !== 'undefined' ? window.reactor?.databaseManager?.data?.vehicles : null);
            if (vehicle?.name) return vehicle;
        }
        const look = this.unitLook(event);
        return look && look.kind === 'model' && look.page === pageIndex && look.spec && look.spec.name ? look.spec : null;
    }

    /**
     * How far a character sheet stands above its tile's bottom edge, as the game has it (Game_CharacterBase.shiftY):
     * none for an object sheet ("!" among the name's leading "!" and "$", so "$!Door" too), else the project's
     * own lift (System.json rrCharacterShiftY, set by an import) or MZ's 6 px.
     */
    static characterShiftY(characterName, system) {
        const sign = String(characterName || '').split('/').pop().match(/^[!$]+/);
        if (sign && sign[0].includes('!')) return 0;
        return typeof system?.rrCharacterShiftY === 'number' ? system.rrCharacterShiftY : 6;
    }

    setEventPreview(event, pageIndex) {
        if (!event || !Number.isInteger(event.id) || !this.currentMap) return false;
        const map = this.currentMap;
        // A choice that changes what the map holds is an undo step; picking what is already shown is none.
        const shown = map.reactor3d?.eventPreviews?.[String(event.id)] ?? null;
        if (shown !== (pageIndex ?? null)) this.saveState();
        if (pageIndex === null || pageIndex === undefined) {
            if (map.reactor3d?.eventPreviews) delete map.reactor3d.eventPreviews[String(event.id)];
            if (map.reactor3d?.eventPreviews && !Object.keys(map.reactor3d.eventPreviews).length) delete map.reactor3d.eventPreviews;
        } else {
            map.reactor3d = map.reactor3d || {};
            map.reactor3d.eventPreviews = map.reactor3d.eventPreviews || {};
            map.reactor3d.eventPreviews[String(event.id)] = pageIndex;
        }
        this.renderEventPreviews();
        // The 3D view places the preview as a model or billboard of its own,
        // which only a rebuild adds; without it a preview chosen in 3D showed
        // up at the next project open and not before.
        this.projectController?.refreshMap3DView?.();
        return true;
    }

    /** Read-only render records: negative IDs keep event previews separate
     * from authored props while sharing their live surface-light renderer. */
    modelPreviewProps() {
        const map = this.currentMap;
        const previews = [];
        for (const event of EventManager.mapPreviewEvents(map)) {
            if (!event) continue;
            const pageIndex = this.getEventPreviewPage(event);
            if (pageIndex === null) continue;
            const spec = this.previewModelRaw(event, pageIndex);
            if (!spec?.name) continue;
            const vehicle = typeof RRVehicles !== 'undefined' ? RRVehicles.vehicleOf(event) : null;
            previews.push({ ...spec, id: event._rrDatabaseVehicle ? event.id : -event.id, x: event.x, y: event.y,
                size: Number(spec.size) > 0 ? Number(spec.size) : 2,
                scale: Number(spec.scale) > 0 ? Number(spec.scale) : 1,
                z: Number(map.reactor3d?.eventZ?.[event.id]) || 0,
                direction: event.pages[pageIndex].image?.rrDir8 || event.pages[pageIndex].image?.direction || 2,
                // A vehicle stands at its heading along its model's own front, as in the 3D view and the game.
                ...(vehicle ? { vehicle: { type: vehicle.type, yaw: vehicle.yaw } } : null) });
        }
        // Battle Setup: the unit a click would place, on the tile under the pointer.
        const setup = typeof window !== 'undefined' ? window.RRBattleSetup : null;
        const ghost = setup && typeof setup.ghostProp === 'function' ? setup.ghostProp() : null;
        if (ghost) previews.push(ghost);
        return previews;
    }

    renderEventPreviews() {
        const container = this.eventPreviewContainer;
        if (!container || !this.currentMap) return;
        EventManager.watchDatabase();
        for (const child of container.removeChildren()) child.destroy({ children: true });
        // A unit stands over its event's square, where it is seen whole; a previewed page of any other event is drawn under it.
        const units = this._unitLayer('unitLookLayer', 'unit looks', () => new PIXI.Container());
        if (units) for (const child of units.removeChildren()) child.destroy({ children: true });
        this._previewAnimations = [];
        // Each preview with where it stands from its event's tile, for a drag (`movePreviewWith`).
        this._previewSprites = new Map();
        const tw = this.tilemapManager?.TILE_WIDTH || 48, th = this.tilemapManager?.TILE_HEIGHT || tw;
        for (const event of EventManager.mapPreviewEvents(this.currentMap)) {
            if (!event) continue;
            const pageIndex = this.getEventPreviewPage(event);
            if (pageIndex === null) continue;
            try {
                const sprite = this.createEventPreviewSprite(event, event.pages[pageIndex], pageIndex);
                if (!sprite) continue;
                (units && EventManager.unitOf(event) ? units : container).addChild(sprite);
                this._previewSprites.set(event.id, { sprite, dx: sprite.x - event.x * tw, dy: sprite.y - event.y * th });
            } catch (error) {
                console.warn(`Could not preview event ${event.id}:`, error);
            }
        }
        // Keep placements visible even when no sprite or model was selected.
        // The small marker opens the database entry, never an Event Editor.
        for (const vehicle of EventManager.startingVehicles(this.currentMap)) {
            const marker = new PIXI.Graphics();
            const [fx, fy, fw, fh] = EventManager.vehicleFootprint(vehicle);
            marker.rect(fx*tw, fy*th, fw*tw, fh*th).stroke({color:0xf0a040,width:2});
            // A click takes hold of it (handleMapPointerDown) and a double-click opens its Database entry, as an event's does.
            marker.eventMode = 'static'; marker.cursor = 'grab';
            container.addChild(marker);
        }
        this._syncPreviewTicker();
        this.renderUnitRings();
        const props = this.projectController?.modelPropsManager;
        if (props?.currentMap === this.currentMap) props.render();
        // The models' layer is made by its first drawing: the units' layers take their places by it now.
        this._placeUnitLayers();
        this.renderEventOutlines();
    }

    /**
     * A dragged event's preview goes with it from tile to tile: its picture
     * or its model, its name over them, and its ring. Only what belongs to
     * that event moves; the whole map is drawn again when it is dropped.
     */
    movePreviewWith(event) {
        if (!event || !this.currentMap || !this.tilemapManager) return;
        const tw = this.tilemapManager.TILE_WIDTH, th = this.tilemapManager.TILE_HEIGHT;
        for (const kept of [this._previewSprites && this._previewSprites.get(event.id), this.eventNames && this.eventNames.get(event.id)]) {
            if (!kept || kept.sprite.destroyed) continue;
            kept.sprite.x = event.x * tw + kept.dx;
            kept.sprite.y = event.y * th + kept.dy;
        }
        // A model stands on the placed models' layer, which draws it where the event is now.
        const pageIndex = this.getEventPreviewPage(event);
        const props = this.projectController?.modelPropsManager;
        if (pageIndex !== null && props?.currentMap === this.currentMap && this.previewModelRaw(event, pageIndex)?.name) props.render();
        if (EventManager.unitOf(event)) this.renderUnitRings();
        else this.tilemapManager.requestRender?.();
    }

    /** Stepping animation runs at the game's cadence: (9 - move speed) * 3 frames per pattern. */
    static stepWaitFrames(page) {
        const speed = Number(page?.moveSpeed) || 3;
        return (9 - Math.min(6, Math.max(1, speed))) * 3;
    }

    _syncPreviewTicker() {
        const app = this.tilemapManager?.app;
        const wanted = this._previewAnimations?.length > 0;
        if (this._previewTicker && (this._previewTickerApp !== app || !wanted)) {
            try { this._previewTickerApp?.ticker?.remove(this._previewTicker); } catch (_) {}
            this._previewTicker = null;
            this._previewTickerApp = null;
        }
        if (!wanted || this._previewTicker || !app?.ticker) return;
        this._previewTicker = ticker => {
            for (const anim of this._previewAnimations || []) {
                anim.count += ticker.deltaTime;
                if (anim.count < anim.wait) continue;
                anim.count = 0;
                anim.step = (anim.step + 1) % anim.cycle.length;
                anim.sprite.texture = anim.frames[anim.cycle[anim.step]] || anim.frames[0];
            }
        };
        this._previewTickerApp = app;
        app.ticker.add(this._previewTicker);
    }

    createEventPreviewSprite(event, page, pageIndex = 0) {
        let image = page?.image;
        if (!image) return null;
        // Vehicles inherit their database sprite without changing the event page.
        if (!image.tileId && !image.characterName) {
            const row = typeof RRVehicles !== 'undefined' && RRVehicles.vehicleOf(event);
            const sheet = row && window.reactor?.databaseManager?.data?.vehicles?.[row.type]?.sheet;
            if (sheet?.characterName) image = {...image, ...sheet};
        }
        // A unit with no picture of its own on this page stands as its record gives it.
        const look = image.tileId > 0 || image.characterName ? null : this.unitLook(event);
        if (look && look.page === pageIndex) {
            if (look.kind === 'picture' || look.kind === 'figure') return this.createUnitPictureSprite(event, look);
            if (look.kind === 'character') image = Object.assign({}, image, { characterName: look.characterName, characterIndex: look.characterIndex });
        }
        const tw = this.tilemapManager?.TILE_WIDTH || 48;
        const th = this.tilemapManager?.TILE_HEIGHT || tw;
        // Live model previews are drawn with placed props above the floor
        // lighting; their textures already include ambient and surface lights.
        const props = this.projectController?.modelPropsManager;
        if (props?.currentMap === this.currentMap && this.previewModelRaw(event, pageIndex)?.name) return null;
        const modelSprite = this.createModelPreviewSprite(event, page, pageIndex);
        if (modelSprite) return modelSprite;
        if (image.tileId > 0) {
            const tile = this.createTileSprite(image.tileId);
            if (!tile) return null;
            tile.x = event.x * tw;
            tile.y = event.y * th;
            return tile;
        }
        if (!image.characterName) return null;
        const frame = this.characterFrame(image);
        if (!frame) return null;
        const sprite = new PIXI.Sprite(frame.texture);
        sprite.anchor.set(0.5, 1);
        // Sprite_Character: feet at the tile's bottom centre, lifted 6px unless
        // the sheet is an object ("!") sheet.
        const shift = EventManager.characterShiftY(image.characterName, window.reactor?.databaseManager?.data?.system);
        sprite.x = (event.x + 0.5) * tw;
        sprite.y = (event.y + 1) * th - shift;
        if (page.stepAnime) {
            // MZ's three frames play 0, 1, 2, 1; an [NF] sheet plays 0 to N-1 in turn, as the game does.
            const system = window.reactor?.databaseManager?.data?.system;
            const count = RRAssetFiles.characterFrameCount(image.characterName, system);
            const multi = RRAssetFiles.isMultiFrameCharacter(image.characterName, system);
            const frames = Array.from({ length: count }, (_, pattern) => this.characterFrame(image, pattern)?.texture || frame.texture);
            const cycle = multi ? frames.map((_, i) => i) : [0, 1, 2, 1];
            const start = Number.isInteger(image.pattern) ? image.pattern : (multi ? 0 : 1);
            this._previewAnimations.push({
                sprite, frames, cycle, step: Math.max(0, cycle.indexOf(start)),
                count: 0, wait: EventManager.stepWaitFrames(page)
            });
        }
        return sprite;
    }

    /**
     * A page bound to a 3D model previews as a front-facing render of the
     * model at its footprint size, standing on the tile.
     */
    createModelPreviewSprite(event, page, pageIndex) {
        return this.modelSpriteAt(this.previewModelRaw(event, pageIndex), page?.image?.rrDir8 || page?.image?.direction || 2, event.x, event.y);
    }

    /** A model drawn flat on the 2D map, its ground origin on the middle of tile (x, y); null while it loads. */
    modelSpriteAt(raw, direction, x, y) {
        if (typeof RREventPreviewModels === 'undefined') return null;
        if (!raw?.name) return null;
        // three.js and Reactor3D only load with the 3D view; a model preview
        // on the 2D canvas asks for them once and redraws when they arrive.
        if (typeof Reactor3D === 'undefined' || !Reactor3D.normalizeModelSpec) {
            const map3d = this.projectController?.mapEditor3D;
            if (map3d?.ensureLibraries && !this._loading3DLibraries) {
                this._loading3DLibraries = map3d.ensureLibraries().then(ready => {
                    this._loading3DLibraries = null;
                    if (ready) this.renderEventPreviews();
                }).catch(() => { this._loading3DLibraries = null; });
            }
            return null;
        }
        const spec = Reactor3D.normalizeModelSpec(raw);
        if (!spec) return null;
        const tw = this.tilemapManager?.TILE_WIDTH || 48;
        const th = this.tilemapManager?.TILE_HEIGHT || tw;
        const pixels = Math.round((spec.size > 0 ? spec.size : 2) * (spec.scale > 0 ? spec.scale : 1) * tw);
        // By the whole spec, as the thumbnail itself is drawn and kept: its turn, faces and texture change the picture.
        const key = `${JSON.stringify(spec)}@${pixels}:${direction}`;
        if (!this._modelPreviewTextures) this._modelPreviewTextures = new Map();
        // The models were read again (a re-export, a variant edited, another project): the pictures are of the old ones.
        if (this._modelPreviewRevision !== RREventPreviewModels.revision) {
            this._modelPreviewRevision = RREventPreviewModels.revision;
            this._modelPreviewTextures.clear();
        }
        let texture = this._modelPreviewTextures.get(key);
        if (texture === undefined) {
            this._modelPreviewTextures.set(key, null);
            const project = this.projectController.getCurrentProject ? this.projectController.getCurrentProject() : this.projectController.currentProject;
            RREventPreviewModels.thumbnail(project, spec, this.projectController.mapEditor3D, pixels, direction).then(result => {
                if (!result) {
                    // Textures still loading (or the file is gone): try again shortly.
                    this._modelPreviewTextures.delete(key);
                    setTimeout(() => this.renderEventPreviews(), 2000);
                    return;
                }
                const image = new Image();
                image.onload = () => {
                    this._modelPreviewTextures.set(key, { texture: PIXI.Texture.from(image), anchorX: result.anchorX, anchorY: result.anchorY });
                    this.renderEventPreviews();
                };
                image.src = result.url;
            });
        }
        if (!texture) return null;
        const sprite = new PIXI.Sprite(texture.texture);
        // Ground origin on the tile centre, as the game places it.
        sprite.anchor.set(texture.anchorX, texture.anchorY);
        sprite.x = (x + 0.5) * tw;
        sprite.y = (y + 0.5) * th;
        return sprite;
    }

    /** One character cell of a sheet at its natural size, or null while the sheet loads. */
    characterFrame(image, patternOverride) {
        const currentProject = this.projectController.getCurrentProject ? this.projectController.getCurrentProject() : this.projectController.currentProject;
        if (!currentProject || !image?.characterName) return null;
        const path = require('path');
        const imgPath = RRAssetFiles.imageUrlFor(path.join(currentProject.path, 'img', 'characters'), image.characterName);
        if (!this._characterImages) this._characterImages = new Map();
        let htmlImg = this._characterImages.get(imgPath);
        if (!htmlImg) {
            htmlImg = new Image();
            htmlImg.src = imgPath;
            this._characterImages.set(imgPath, htmlImg);
        }
        if (!htmlImg.complete || !htmlImg.width || !htmlImg.height) {
            htmlImg.onload = () => this.renderEvents();
            return null;
        }
        const source = PIXI.Texture.from(htmlImg)?.source;
        if (!source) return null;
        const big = RRAssetFiles.isBigCharacter(image.characterName);
        const frames = RRAssetFiles.characterFrameCount ? RRAssetFiles.characterFrameCount(image.characterName) : 3;
        // A [1D] sheet has one row a character, whichever way it faces.
        const rows = RRAssetFiles.characterRows ? RRAssetFiles.characterRows(image.characterName) : 4;
        const diagonal = RRAssetFiles.diagonalCell?.(image);
        const dirRow = rows === 1 ? 0 : diagonal ? diagonal.row : ({ 2: 0, 4: 1, 6: 2, 8: 3 }[image.direction || 2] || 0);
        const width = big ? source.width / frames : source.width / (frames * 4);
        const height = big ? source.height / rows : source.height / (rows * 2);
        const index = diagonal ? diagonal.index : image.characterIndex || 0;
        const baseX = big ? 0 : (index % 4) * frames * width;
        const baseY = big ? dirRow * height : (Math.floor(index / 4) * rows + dirRow) * height;
        const pattern = patternOverride !== undefined ? patternOverride : (image.pattern === undefined ? 1 : image.pattern);
        return {
            width, height,
            texture: this._frameTexture(source, baseX + pattern * width, baseY, width, height)
        };
    }

    /**
     * One rectangle of a sheet as a texture, made once per sheet and rectangle. A redraw of the map's events
     * destroys the sprites, not their textures, and each texture listens on its sheet for as long as the sheet
     * lives: a new one per event per redraw was never let go.
     */
    _frameTexture(source, x, y, width, height) {
        const make = () => new PIXI.Texture({ source, frame: new PIXI.Rectangle(x, y, width, height) });
        if (!source || typeof source !== 'object') return make();
        if (!this._frameTextures) this._frameTextures = new WeakMap();
        let frames = this._frameTextures.get(source);
        if (!frames) this._frameTextures.set(source, frames = new Map());
        const key = `${x},${y},${width},${height}`;
        let texture = frames.get(key);
        if (!texture || texture.destroyed) frames.set(key, texture = make());
        return texture;
    }

    renderEvents() {
        if (!this.eventContainer || !this.currentMap) return;
        this.scheduleAutoSizes();
        this.renderEventPreviews();
        this.updateEditingHighlight();
        // The 3D view draws the same events; without this an edited event
        // kept its old model there until the next full rebuild.
        const map3d = this.projectController?.mapEditor3D;
        if (map3d?.isEnabled?.()) map3d.refreshEvents?.();

        // Clear existing event sprites. Destroy them — removeChildren()
        // alone detaches, and each name label is a PIXI.Text that owns a
        // canvas texture which would leak per rebuild. Textures of plain
        // sprites are left alone (character sheets are shared).
        const removed = this.eventContainer.removeChildren();
        for (const child of removed) {
            child.destroy({ children: true });
        }
        this.eventSprites.clear();

        // Keep the data list available even if one malformed graphic fails to
        // construct a PIXI sprite.
        this.updateEventsList();

        // Render each event
        if (this.currentMap.events) {
            this.currentMap.events.forEach(event => {
                if (!event) return;

                try {
                    const sprite = this.createEventSprite(event);
                    this.eventContainer.addChild(sprite);
                    this.eventSprites.set(event.id, sprite);
                } catch (error) {
                    console.error(`Could not render event ${event.id}:`, error);
                }
            });
        }

        this._syncSharedTiles();

        // Update selection highlight in case event status changed
        this.updateSelectionHighlight();

        // The 3D view builds its own copy of every event — and reads each
        // one's note for `<3d panel>` and the rest — so it has to hear about a
        // change here. Tile edits announce themselves through `rr-map-edited`;
        // events had nothing, so a note edited in the event window did not
        // reach the 3D canvas until it was switched off and on.
        if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
            document.dispatchEvent(new CustomEvent('rr-events-changed'));
        }

    }

    /** Build a one-click submenu of existing map folders (plus New folder / Remove) when folders exist. */
    _buildEventFolderSubmenu(event) {
        const folders = globalThis.RREditorFolders;
        const mapKey = folders?.mapSectionKey(this.currentMap?.id);
        if (!event || !mapKey || !this.databaseManager?.getSectionFolders) return null;
        const validIds = Array.isArray(this.currentMap?.events) ? this.currentMap.events.filter(Boolean).map(e => e.id) : null;
        const existing = this.databaseManager.getSectionFolders(mapKey, validIds) || [];
        if (existing.length === 0) return null;
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const current = this.databaseManager.getEntryFolder?.(mapKey, event.id) || '';
        const submenu = existing.map(folder => ({
            label: `${folder === current ? '✓ ' : ''}${folder}`,
            action: () => this.setEventFolder(event, folder)
        }));
        submenu.push({ separator: true });
        submenu.push({
            label: `+ ${tt('New folder…')}`,
            action: () => this.promptEventFolder(event, { startNew: true })
        });
        if (current) {
            submenu.push({
                label: tt('Remove from Folder'),
                action: () => this.setEventFolder(event, '')
            });
        }
        return submenu;
    }

    /** Assign or clear an editor-only folder for a map event and persist Database.folders.json. */
    async setEventFolder(event, folderName) {
        const folders = globalThis.RREditorFolders;
        const mapKey = folders?.mapSectionKey(this.currentMap?.id);
        if (!event || !mapKey || !this.databaseManager?.setEntryFolder) return false;
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const current = this.databaseManager.getEntryFolder(mapKey, event.id);
        this.databaseManager.setEntryFolder(mapKey, event.id, folderName);
        const projectPath = this.projectController?.projectManager?.getCurrentProject?.()?.path || this.databaseManager.projectPath;
        if (projectPath) {
            const saved = this.databaseManager.saveSectionFolders
                ? await this.databaseManager.saveSectionFolders(projectPath, mapKey)
                : (this.databaseManager.saveEditorFolders ? await this.databaseManager.saveEditorFolders(projectPath) : true);
            if (saved === false) {
                this.databaseManager.setEntryFolder(mapKey, event.id, current);
                if (typeof RRDialog !== 'undefined' && typeof RRDialog.alert === 'function') {
                    RRDialog.alert(tt('Could not save folder changes.'), { title: tt('Set Folder...'), kind: 'warning' });
                }
                return false;
            }
        }
        this.updateEventsList();
        return true;
    }

    /** Prompt to assign or clear an editor-only folder for a map event (stored in Database.folders.json). */
    async promptEventFolder(event, options = {}) {
        const folders = globalThis.RREditorFolders;
        const mapKey = folders?.mapSectionKey(this.currentMap?.id);
        if (!event || !mapKey || !this.databaseManager?.setEntryFolder) return;
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const validIds = Array.isArray(this.currentMap?.events) ? this.currentMap.events.filter(Boolean).map(e => e.id) : null;
        const current = this.databaseManager.getEntryFolder(mapKey, event.id);
        const existing = this.databaseManager.getSectionFolders(mapKey, validIds);
        const next = typeof folders.pickFolder === 'function'
            ? await folders.pickFolder({ existing, current, title: 'Set Folder...', message: 'Folder', startNew: !!options.startNew })
            : await RRDialog.prompt(tt('Folder name (leave blank to remove):') + (existing.length ? `\n\n${tt('Folder')}: ${existing.join(', ')}` : ''), {
                title: tt('Set Folder...'),
                value: current
            });
        if (next === null) return;
        await this.setEventFolder(event, next);
    }

    /** Ensure the compact filter/folder/sort toolbar above #events-list exists and stays synced. */
    ensureEventsToolbar(eventsSectionEl, eventsListEl, mapKey, tt, validIds = null) {
        this._eventsListState ||= { query: '', folder: '', sort: 'id', collapsed: new Set() };
        const state = this._eventsListState;
        if (!eventsSectionEl
            || typeof eventsSectionEl.querySelector !== 'function'
            || typeof eventsSectionEl.insertBefore !== 'function'
            || typeof document === 'undefined'
            || typeof document.createElement !== 'function') {
            return state;
        }
        let bar = eventsSectionEl.querySelector('#events-list-toolbar');
        if (!bar) {
            bar = document.createElement('div');
            bar.id = 'events-list-toolbar';
            bar.style.cssText = 'display:flex;flex-direction:column;gap:4px;padding:4px 6px;border-bottom:1px solid var(--color-border);flex-shrink:0;';
            const search = document.createElement('input');
            search.type = 'search';
            search.className = 'rr-ev-search';
            search.placeholder = tt('Filter events...');
            search.style.cssText = 'width:100%;padding:3px 6px;font-size:11px;background:var(--color-bg-panel);border:1px solid var(--color-border-input);border-radius:3px;color:var(--color-text);box-sizing:border-box;';
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;gap:4px;';
            const folderSel = document.createElement('select');
            folderSel.className = 'rr-ev-folder-filter';
            if (typeof folderSel.setAttribute === 'function') folderSel.setAttribute('aria-label', tt('Folder'));
            folderSel.style.cssText = 'flex:1;min-width:0;padding:2px 4px;font-size:11px;background:var(--color-bg-panel);border:1px solid var(--color-border-input);border-radius:3px;color:var(--color-text);';
            const sortSel = document.createElement('select');
            sortSel.className = 'rr-ev-sort';
            if (typeof sortSel.setAttribute === 'function') sortSel.setAttribute('aria-label', tt('Sort:'));
            sortSel.style.cssText = 'min-width:104px;flex:0 0 auto;padding:2px 4px;font-size:11px;background:var(--color-bg-panel);border:1px solid var(--color-border-input);border-radius:3px;color:var(--color-text);';
            for (const [val, label] of [['id', 'By ID'], ['name', 'By Name'], ['folder', 'By Folder']]) {
                const opt = document.createElement('option');
                opt.value = val;
                opt.textContent = tt(label);
                sortSel.appendChild(opt);
            }
            search.addEventListener('input', () => { state.query = search.value; this.updateEventsList(); });
            folderSel.addEventListener('change', () => { state.folder = folderSel.value; this.updateEventsList(); });
            sortSel.addEventListener('change', () => { state.sort = sortSel.value; this.updateEventsList(); });
            row.appendChild(folderSel);
            row.appendChild(sortSel);
            bar.appendChild(search);
            bar.appendChild(row);
            eventsSectionEl.insertBefore(bar, eventsListEl);
        }
        const folderSel = typeof bar.querySelector === 'function' ? bar.querySelector('.rr-ev-folder-filter') : null;
        const sortSel = typeof bar.querySelector === 'function' ? bar.querySelector('.rr-ev-sort') : null;
        if (sortSel) sortSel.value = state.sort;
        if (folderSel) {
            const folders = mapKey && this.databaseManager?.getSectionFolders ? this.databaseManager.getSectionFolders(mapKey, validIds) : [];
            const unassigned = globalThis.RREditorFolders?.UNASSIGNED || '__none__';
            const prev = state.folder;
            const signature = JSON.stringify([folders, tt('All Folders'), tt('Uncategorized')]);
            if (folderSel._rrFolderSig !== signature) {
                folderSel._rrFolderSig = signature;
                folderSel.innerHTML = '';
                const allOpt = document.createElement('option');
                allOpt.value = '';
                allOpt.textContent = tt('All Folders');
                folderSel.appendChild(allOpt);
                for (const f of folders) {
                    const opt = document.createElement('option');
                    opt.value = f;
                    opt.textContent = f;
                    if (typeof opt.setAttribute === 'function') opt.setAttribute('data-rr-i18n-skip', '');
                    folderSel.appendChild(opt);
                }
                if (folders.length > 0) {
                    const noneOpt = document.createElement('option');
                    noneOpt.value = unassigned;
                    noneOpt.textContent = tt('Uncategorized');
                    folderSel.appendChild(noneOpt);
                }
            }
            const valid = new Set(['', ...folders, ...(folders.length > 0 ? [unassigned] : [])]);
            state.folder = valid.has(prev) ? prev : '';
            folderSel.value = state.folder;
        }
        return state;
    }

    // Update the events list in the sidebar
    updateEventsList() {
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const eventsListEl = document.getElementById('events-list');
        const eventsSectionEl = document.getElementById('events-section');

        if (!eventsListEl || !eventsSectionEl) return;

        // Rebinding retires the previous handlers; rows can be rebuilt after edits.
        if (typeof RRPickerIndex !== 'undefined') {
            RRPickerIndex.bindListNavigation(eventsListEl, {
                items: () => eventsListEl.querySelectorAll('.event-list-item'),
                isSelected: item => Number(item.dataset.eventId) === this.selectedEvent?.id,
                select: item => this.selectEventFromList(Number(item.dataset.eventId))
            });
        }
        eventsListEl.onkeydown = event => {
            if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
            if (event.key !== 'Enter') return;
            event.preventDefault();
            event.stopPropagation();
            const selected = this.currentMap?.events?.find(entry => entry && entry.id === this.selectedEvent?.id);
            if (selected && !event.repeat) this.editEvent(selected);
        };

        // Show the events section when a map is loaded (use 'flex' explicitly for reliable layout)
        eventsSectionEl.style.display = 'flex';

        // Reset scroll position to prevent hidden headers (NW.js overflow:hidden scroll bug)
        eventsSectionEl.scrollTop = 0;
        const sidebar = document.getElementById('sidebar');
        if (sidebar) sidebar.scrollTop = 0;

        const events = Array.isArray(this.currentMap?.events)
            ? this.currentMap.events.filter(Boolean)
            : [];
        const mapKey = globalThis.RREditorFolders?.mapSectionKey(this.currentMap?.id) || null;
        const state = this.ensureEventsToolbar(eventsSectionEl, eventsListEl, mapKey, tt, events.map(e => e.id));

        // Clear existing list, keeping the list's own scroll position so a
        // re-render doesn't jump back to the top of a long event list.
        const prevListScroll = eventsListEl.scrollTop;
        eventsListEl.innerHTML = '';

        const vehicles = EventManager.startingVehicles(this.currentMap);
        if (events.length === 0 && vehicles.length === 0) {
            eventsListEl.innerHTML = `<div class="tree-item" style="color: var(--color-text-muted); padding: 6px 8px;">${tt('No events on this map')}</div>`;
            return;
        }

        const folderOf = event => (mapKey && this.databaseManager?.getEntryFolder ? this.databaseManager.getEntryFolder(mapKey, event.id) : '');
        const query = (state.query || '').trim().toLowerCase();
        const searched = query ? events.filter(event => {
            const name = (event.name || tt('Unnamed Event')).toLowerCase();
            const folder = folderOf(event).toLowerCase();
            return name.includes(query) || folder.includes(query) || String(event.id).includes(query);
        }) : events;
        const organized = globalThis.RREditorFolders
            ? globalThis.RREditorFolders.groupAndSort(searched, {
                getId: e => e.id,
                getName: e => e.name || tt('Unnamed Event'),
                getFolder: folderOf,
                sortBy: state.sort,
                folderFilter: state.folder
            })
            : { items: searched, groups: null };

        const renderEventRow = event => {
            const item = document.createElement('div');
            item.className = 'tree-item event-list-item';
            item.dataset.eventId = event.id;
            const folder = folderOf(event);
            if (folder) item.dataset.folder = folder;
            const suffix = folder && state.sort !== 'folder' ? ` [${folder}]` : '';
            item.textContent = `${String(event.id).padStart(3, '0')}: ${event.name || tt('Unnamed Event')}${suffix}`;
            // A battle unit's row carries a dot in its side's color (the stylesheet draws it).
            const side = this.unitSide(event);
            if (side) {
                item.dataset.side = side.team;
                item.style.setProperty('--rr-unit-side', side.color);
                item.title = tt(side.team === 'ally' ? 'Ally' : side.team === 'enemy' ? 'Enemy' : 'Bystander');
            }
            item.style.padding = '6px 8px';
            item.style.cursor = 'pointer';
            item.style.fontSize = '14px';
            item.style.borderRadius = '3px';
            item.style.margin = '2px 0';

            // Click handler - Event mode, with the event selected and brought into view
            item.addEventListener('click', (e) => {
                e.stopPropagation();
                this.selectEventFromList(event.id);
            });

            // Double-click handler - open event editor
            item.addEventListener('dblclick', (e) => {
                e.stopPropagation();
                this.selectEventById(event.id);
                this.editEvent(event);
            });

            // Right-click context menu
            item.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.selectEventById(event.id);
                this.showContextMenu(e.clientX, e.clientY, event.x, event.y, event);
            });

            eventsListEl.appendChild(item);
        };

        if (organized.items.length === 0 && events.length > 0) {
            const empty = document.createElement('div');
            empty.className = 'tree-item';
            empty.style.cssText = 'color: var(--color-text-muted); padding: 6px 8px;';
            empty.textContent = tt('No matches');
            eventsListEl.appendChild(empty);
        } else if (organized.groups && !state.folder) {
            for (const group of organized.groups) {
                const gKey = `${mapKey || 'map'}:${group.folder || '__none__'}`;
                const collapsed = state.collapsed.has(gKey);
                const header = document.createElement('div');
                header.className = 'event-folder-header';
                header.dataset.folder = group.folder || '__none__';
                if (typeof header.setAttribute === 'function') header.setAttribute('data-rr-i18n-skip', '');
                header.style.cssText = 'padding:4px 8px;font-size:11px;font-weight:600;color:var(--color-text-muted);background:var(--color-bg-menubar);border-radius:3px;margin:4px 0 2px;cursor:pointer;user-select:none;';
                header.textContent = `${collapsed ? '▸' : '▾'} ${group.folder || tt('Uncategorized')} (${group.items.length})`;
                header.addEventListener('click', () => {
                    if (state.collapsed.has(gKey)) state.collapsed.delete(gKey);
                    else state.collapsed.add(gKey);
                    this.updateEventsList();
                });
                eventsListEl.appendChild(header);
                if (!collapsed) {
                    group.items.forEach(renderEventRow);
                }
            }
        } else {
            organized.items.forEach(renderEventRow);
        }

        // Below the map's own events, the Database's vehicles that start on this map: named by their entry and unit,
        // set apart, a click selects and shows one, a double-click opens its entry in Database › Vehicles.
        if (vehicles.length) {
            const head = document.createElement('div');
            head.className = 'event-list-vehicles-head';
            head.textContent = tt('Vehicles (Database)');
            eventsListEl.appendChild(head);
        }
        for (const vehicle of vehicles) {
            const item = document.createElement('div');
            item.className = 'tree-item event-list-item event-list-vehicle';
            item.dataset.vehicleIdentity = String(vehicle._rrVehicleIdentity || '');
            item.setAttribute('data-rr-i18n-skip', '');
            item.textContent = EventManager.vehicleLabel(vehicle);
            item.title = tt('From Database › Vehicles. Drag it on the map to move where it starts; double-click to open its entry.');
            item.addEventListener('click', e => {
                e.stopPropagation();
                if (this.projectController?.setEventMode && !this.eventMode) this.projectController.setEventMode(true);
                this.selectEvent(null);
                this.selectVehicle(vehicle);
                this.selectTile(vehicle.x, vehicle.y);
                this.centerOnEvent?.(vehicle);
            });
            item.addEventListener('dblclick', e => { e.stopPropagation(); EventManager.openVehicle(vehicle); });
            item.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); EventManager.openVehicle(vehicle); });
            eventsListEl.appendChild(item);
        }

        // Update selection highlight after populating list
        this.updateEventListSelection();

        eventsListEl.scrollTop = prevListScroll;

        // Update resize handles visibility
        if (this.sidebarResizer) {
            this.sidebarResizer.refresh();
        }
    }

    // Highlight the selected event in the sidebar list
    updateEventListSelection() {
        const eventsListEl = document.getElementById('events-list');
        if (!eventsListEl) return;

        // Remove previous selection (only the one that was selected, not all items)
        const previouslySelected = eventsListEl.querySelector('.event-list-item.selected');
        if (previouslySelected) {
            previouslySelected.classList.remove('selected');
            previouslySelected.style.backgroundColor = '';
        }

        // Highlight current selection with gold color
        const selectedIdentity = !this.selectedEvent && this.selectedVehicleIdentity;
        if (this.selectedEvent || selectedIdentity) {
            const selectedItem = selectedIdentity
                ? [...eventsListEl.querySelectorAll('.event-list-vehicle')].find(item => item.dataset.vehicleIdentity === selectedIdentity)
                : eventsListEl.querySelector(`[data-event-id="${this.selectedEvent.id}"]`);
            if (selectedItem) {
                selectedItem.classList.add('selected');
                selectedItem.style.backgroundColor = 'var(--color-accent-tint-35)'; // Gold highlight

                // Scroll into view if needed
                selectedItem.scrollIntoView({ block: 'nearest', behavior: 'instant' });
            }
        }
    }

    // Render starting position markers
    renderStartingPositions() {
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        if (!this.startingPositionContainer || !this.currentMap) return;

        // Clear existing markers
        this.startingPositionContainer.removeChildren();

        const systemData = this.databaseManager.getSystem();
        if (!systemData) return;

        const mapId = this.currentMap.id;
        console.debug(`Rendering starting positions for map ${mapId}`);
        console.debug(`Player start is on map ${systemData.startMapId} at (${systemData.startX}, ${systemData.startY})`);

        // Render player starting position
        if (systemData.startMapId === mapId) {
            console.debug(`Rendering player starting position marker at (${systemData.startX}, ${systemData.startY})`);
            this.createStartingPositionMarker(systemData.startX, systemData.startY, tt('Player'), 0x00ff00, this.playerStartDirection());
        }

        // Render boat starting position
        if (systemData.boat && systemData.boat.startMapId === mapId) {
            this.createStartingPositionMarker(systemData.boat.startX, systemData.boat.startY, tt('Boat'), 0x0088ff);
        }

        // Render ship starting position
        if (systemData.ship && systemData.ship.startMapId === mapId) {
            this.createStartingPositionMarker(systemData.ship.startX, systemData.ship.startY, tt('Ship'), 0xff8800);
        }

        // Render airship starting position
        if (systemData.airship && systemData.airship.startMapId === mapId) {
            this.createStartingPositionMarker(systemData.airship.startX, systemData.airship.startY, tt('Airship'), 0xff00ff);
        }

        // Make container visible
        this.startingPositionContainer.visible = true;
        // The 3D view draws the same markers.
        const map3d = this.projectController?.mapEditor3D;
        if (map3d && typeof map3d.refreshStartMarkers === 'function') map3d.refreshStartMarkers();
    }

    // Create a starting position marker
    createStartingPositionMarker(x, y, label, color, direction) {
        const container = new PIXI.Container();
        container.x = x * this.tilemapManager.TILE_WIDTH;
        container.y = y * this.tilemapManager.TILE_HEIGHT;

        // Draw marker background - PIXI v8 API
        const graphics = new PIXI.Graphics();
        graphics.rect(0, 0, this.tilemapManager.TILE_WIDTH, this.tilemapManager.TILE_HEIGHT);
        graphics.fill({ color: color, alpha: 0.5 });

        // Draw marker border - PIXI v8 API
        graphics.rect(0, 0, this.tilemapManager.TILE_WIDTH, this.tilemapManager.TILE_HEIGHT);
        graphics.stroke({ color: color, width: 3, alpha: 1.0 });

        // The player's marker carries an arrow at the edge it faces.
        if (direction) {
            const w = this.tilemapManager.TILE_WIDTH, h = this.tilemapManager.TILE_HEIGHT;
            graphics.poly(EventManager.arrowPoints(direction, w, h));
            graphics.fill({ color: 0xffffff, alpha: 0.95 });
            graphics.poly(EventManager.arrowPoints(direction, w, h));
            graphics.stroke({ color: 0x000000, width: 1, alpha: 0.8 });
        }

        container.addChild(graphics);

        // Add label text
        const text = new PIXI.Text({
            text: label,
            resolution: this.labelResolution(),
            style: {
                fontSize: 9,
                fill: 0xffffff,
                align: 'center',
                fontWeight: 'bold',
                stroke: { color: 0x000000, width: 2 }
            }
        });
        text.x = this.tilemapManager.TILE_WIDTH / 2;
        text.y = this.tilemapManager.TILE_HEIGHT / 2;
        text.anchor.set(0.5);
        container.addChild(text);

        this.startingPositionContainer.addChild(container);
    }

    /**
     * The raster resolution a label needs to stay sharp at the current zoom:
     * a label is world-sized (8 px on a 16 px tile), so at 4× zoom it must be
     * drawn at 4× the pixels, or it is an 8 px raster magnified into a blur.
     */
    labelResolution() {
        const zoom = this.tilemapManager?.container?.scale?.x || 1;
        const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
        return Math.max(1, Math.min(8, Math.ceil(zoom * dpr)));
    }

    /** Re-rasterize every label for the zoom in effect; called when the zoom changes. */
    updateLabelResolution() {
        const resolution = this.labelResolution();
        const visit = (node) => {
            if (!node) return;
            if (node instanceof PIXI.Text && node.resolution !== resolution) node.resolution = resolution;
            for (const child of node.children || []) visit(child);
        };
        visit(this.eventContainer);
        visit(this.startingPositionContainer);
        visit(this.eventNameLayer);
    }

    // Create sprite for an event
    createEventSprite(event) {
        const container = new PIXI.Container();
        container.x = event.x * this.tilemapManager.TILE_WIDTH;
        container.y = event.y * this.tilemapManager.TILE_HEIGHT;

        const isDragging = this.isDragging && this.draggedEvent && this.draggedEvent.id === event.id;
        const isSelected = this.selectedEvent && this.selectedEvent.id === event.id;

        // A sized event: its whole footprint, faint, behind its own square.
        const footprint = this._eventFootprint(event.id);
        if (footprint[0] > 1 || footprint[1] > 1) {
            const area = new PIXI.Graphics();
            // Centred on the event's tile: it starts left of and above it.
            const [firstX, firstY] = this._eventRect(event);
            area.x = (firstX - event.x) * this.tilemapManager.TILE_WIDTH;
            area.y = (firstY - event.y) * this.tilemapManager.TILE_HEIGHT;
            this._drawEventFootprint(area, footprint, isSelected);
            container.addChild(area);
            container._rrArea = area;
        }

        // The event's own square (graphic, name) stands in the middle of its footprint.
        const marker = new PIXI.Container();
        const [offsetX, offsetY] = this._eventMarkerOffset(event.id);
        marker.x = offsetX * this.tilemapManager.TILE_WIDTH;
        marker.y = offsetY * this.tilemapManager.TILE_HEIGHT;
        container.addChild(marker);
        container._rrMarker = marker;

        // The black background box with white border (RPG Maker style). An event that stands as its
        // model is drawn under this box (with the placed models): there the box is faint, so the model shows.
        const graphics = new PIXI.Graphics();
        const previewPage = this.getEventPreviewPage(event);
        const asModel = previewPage !== null && !!this.previewModelRaw(event, previewPage)?.name;
        container._rrSquareAlpha = asModel ? 0.15 : (isDragging ? 0.9 : 0.75);
        this._drawEventSquare(graphics, isSelected, container._rrSquareAlpha);
        marker.addChild(graphics);
        container._rrSquare = graphics;

        // Check if event has a tileset graphic
        const tileId = event.pages && event.pages[0] && event.pages[0].image ? event.pages[0].image.tileId : 0;
        let hasGraphic = false;

        if (tileId > 0 && this.tilesetPaletteViewer && this.tilesetPaletteViewer.tilesetTextures) {
            // Render tileset graphic on top of the background
            const tileSprite = this.createTileSprite(tileId);
            if (tileSprite) {
                // Make sprite fit within the border (inset by 2px for the border)
                tileSprite.x = 2;
                tileSprite.y = 2;
                const maxSize = this.tilemapManager.TILE_WIDTH - 4;
                // The sprite is one tile of the sheet, so it is already the
                // project's tile size; only the inset has to be taken off.
                const scale = maxSize / this.tilemapManager.TILE_WIDTH;
                tileSprite.scale.set(scale);
                marker.addChild(tileSprite);
                hasGraphic = true;
            }
        }

        // If no tileset graphic, check for character sprite
        if (!hasGraphic) {
            const image = event.pages && event.pages[0] && event.pages[0].image;
            if (image && image.characterName) {
                const characterSprite = this.createCharacterSprite(image);
                if (characterSprite) {
                    // Character sprite is already positioned and scaled, just add inset
                    characterSprite.x += 2;
                    characterSprite.y += 2;
                    marker.addChild(characterSprite);
                    hasGraphic = true;
                }
            }
        }

        // The event's name along the bottom of its tile, fitted to it (eventNameText).
        const text = this.eventNameText(event.name);
        text.x = this.tilemapManager.TILE_WIDTH / 2;
        text.y = this.tilemapManager.TILE_HEIGHT - EventManager.NAME_BOTTOM;
        marker.addChild(text);

        return container;
    }

    /** An event name's largest size as a share of the tile's width, its smallest as a share of that, the room left at each side and below. */
    static NAME_SIZE = 0.23;
    static NAME_SMALLEST = 0.4;
    static NAME_MARGIN = 2;
    static NAME_BOTTOM = 1;

    /** The colour an event is drawn in: the theme's accent when it is the selected one, white otherwise. */
    _eventTone(isSelected) {
        return isSelected ? EventManager.selectedTone() : 0xffffff;
    }

    /**
     * The selected event's colour in both map views: the theme's accent, lightened when it is a dark
     * one (a light theme's), since it is drawn over the map, which is as dark as its scene.
     */
    static selectedTone() {
        const css = typeof ThemeColors !== 'undefined' && ThemeColors.resolve ? ThemeColors.resolve('--color-accent') : null;
        return EventManager.readableTone(EventManager.colorNumber(css, 0xFFD700));
    }

    /** A colour bright enough to read over a dark picture: mixed toward white until it is. */
    static readableTone(color) {
        let r = (color >> 16) & 255, g = (color >> 8) & 255, b = color & 255;
        const luminance = () => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        for (let i = 0; i < 6 && luminance() < 0.4; i++) { r = Math.round(r + (255 - r) * 0.3); g = Math.round(g + (255 - g) * 0.3); b = Math.round(b + (255 - b) * 0.3); }
        return (r << 16) | (g << 8) | b;
    }

    /** A CSS colour (`#rgb`, `#rrggbb`, `rgb(r, g, b)`) as a number, or the fallback. */
    static colorNumber(css, fallback) {
        const text = String(css || '').trim();
        let match = /^#([0-9a-f]{6})$/i.exec(text);
        if (match) return parseInt(match[1], 16);
        match = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(text);
        if (match) return parseInt(match[1] + match[1] + match[2] + match[2] + match[3] + match[3], 16);
        match = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(text);
        if (match) return (Math.min(255, Number(match[1])) << 16) | (Math.min(255, Number(match[2])) << 8) | Math.min(255, Number(match[3]));
        return fallback;
    }

    /** A sized event's footprint: every tile it triggers and blocks on (the caller stands it round the event's tile). */
    _drawEventFootprint(area, footprint, isSelected) {
        const fw = footprint[0] * this.tilemapManager.TILE_WIDTH, fh = footprint[1] * this.tilemapManager.TILE_HEIGHT;
        const tone = this._eventTone(isSelected);
        area.clear();
        area.rect(0, 0, fw, fh);
        area.fill({ color: tone, alpha: 0.12 });
        area.rect(0.5, 0.5, fw - 1, fh - 1);
        area.stroke({ width: 1, color: tone, alpha: 0.7, pixelLine: true });
    }

    /** An event's own square: dark behind its graphic, bordered in its tone. */
    _drawEventSquare(graphics, isSelected, alpha = 0.75) {
        const tileWidth = this.tilemapManager.TILE_WIDTH, tileHeight = this.tilemapManager.TILE_HEIGHT;
        graphics.clear();
        graphics.rect(0, 0, tileWidth, tileHeight);
        graphics.fill({ color: 0x000000, alpha });
        // One screen pixel at every zoom (pixelLine), as the grid: a width-1 line in map space went under a pixel
        // zoomed out, and which of its sides still drew depended on where they fell between pixels.
        graphics.rect(0.5, 0.5, tileWidth - 1, tileHeight - 1);
        graphics.stroke({ width: 1, color: this._eventTone(isSelected), pixelLine: true });
    }

    /**
     * An event's outline over whatever is drawn on it: its footprint and its own square, edges only,
     * dark under light so they read on any picture. Returned at the event's own tile.
     */
    createEventOutline(event) {
        const tw = this.tilemapManager.TILE_WIDTH, th = this.tilemapManager.TILE_HEIGHT;
        const isSelected = !!(this.selectedEvent && this.selectedEvent.id === event.id);
        const [w, h] = this._eventFootprint(event.id);
        const [offsetX, offsetY] = this._eventMarkerOffset(event.id);
        // A unit's outline is its side's color (the selected one keeps the accent).
        const side = isSelected ? null : this.unitSide(event);
        const tone = side ? EventManager.colorNumber(side.color, 0xffffff) : this._eventTone(isSelected);
        const outline = new PIXI.Graphics();
        const edge = (x, y, width, height) => {
            outline.rect(x + 0.5, y + 0.5, width - 1, height - 1);
            outline.stroke({ width: 3, color: 0x000000, alpha: 0.55 });
            outline.rect(x + 0.5, y + 0.5, width - 1, height - 1);
            outline.stroke({ width: 1, color: tone, alpha: 1, pixelLine: true });
        };
        const [firstX, firstY] = this._eventRect(event);
        if (w > 1 || h > 1) edge((firstX - event.x) * tw, (firstY - event.y) * th, w * tw, h * th);
        edge(offsetX * tw, offsetY * th, tw, th);
        outline.x = event.x * tw;
        outline.y = event.y * th;
        outline.eventMode = 'none';
        return outline;
    }

    /**
     * Outlines for the events whose preview is drawn (a page's graphic or its model at real size can
     * cover the event's square entirely), kept above the model layer so what is selected stays seen.
     */
    renderEventOutlines() {
        const parent = this.tilemapManager?.container;
        if (!parent || !this.currentMap || typeof PIXI === 'undefined') return;
        if (this.eventOutlineContainer && this.eventOutlineContainer.parent !== parent) {
            this.eventOutlineContainer.parent?.removeChild(this.eventOutlineContainer);
            if (!this.eventOutlineContainer.destroyed) this.eventOutlineContainer.destroy({ children: true });
            this.eventOutlineContainer = null;
        }
        if (!this.eventOutlineContainer) {
            this.eventOutlineContainer = new PIXI.Container();
            this.eventOutlineContainer.label = 'event outlines';
            this.eventOutlineContainer.eventMode = 'none';
        }
        const container = this.eventOutlineContainer;
        for (const child of container.removeChildren()) child.destroy();
        this.eventOutlines = new Map();
        // What is drawn on an outlined event (a unit's picture and ring, a model) covers the name in its square: the name is written again over it.
        const names = this._unitLayer('eventNameLayer', 'event names', () => new PIXI.Container());
        if (names) for (const child of names.removeChildren()) child.destroy();
        this.eventNames = new Map();
        const tw = this.tilemapManager.TILE_WIDTH, th = this.tilemapManager.TILE_HEIGHT;
        for (const event of this.currentMap.events || []) {
            if (!event || this.getEventPreviewPage(event) === null) continue;
            const outline = this.createEventOutline(event);
            container.addChild(outline);
            this.eventOutlines.set(event.id, outline);
            if (!names || !event.name) continue;
            const name = this.createEventName(event);
            names.addChild(name);
            this.eventNames.set(event.id, { sprite: name, dx: name.x - event.x * tw, dy: name.y - event.y * th });
        }
        // Above the placed models, the previewed ones drawn with them and the units' pictures; under the editor's own overlays.
        if (container.parent === parent) parent.removeChild(container);
        const models = parent.children.find(child => child && child.label === 'model props');
        const looks = this.unitLookLayer && !this.unitLookLayer.destroyed && this.unitLookLayer.parent === parent ? this.unitLookLayer : null;
        const under = looks && (!models || parent.getChildIndex(looks) > parent.getChildIndex(models)) ? looks : models || this.eventContainer;
        const index = under && under.parent === parent ? parent.getChildIndex(under) + 1 : parent.children.length;
        parent.addChildAt(container, Math.min(index, parent.children.length));
        // The names directly over the outlines.
        if (names && names.parent === parent) {
            parent.removeChild(names);
            parent.addChildAt(names, parent.getChildIndex(container) + 1);
        }
    }

    /**
     * An event's name as a label fitted to the width of its tile, centred, its foot `NAME_BOTTOM` above the tile's
     * lower edge. It is drawn as large as reads well on the tile (NAME_SIZE of its width, a 48-pixel tile's 11),
     * smaller for a longer name down to NAME_SMALLEST of that, and only past that shortened with an ellipsis.
     * Map space, like the tile: it grows and shrinks with the zoom, so a name that fits fits at every zoom.
     * (It was 8 units whatever the name: short ones sat small in an empty strip and long ones were cut off by
     * the tile's edge however far the view was zoomed in. Owner, 2026-11-17.)
     */
    eventNameText(name) {
        const tw = this.tilemapManager.TILE_WIDTH;
        // Measured as PIXI lays text out; where it cannot (a stand-in PIXI), estimated from the characters.
        const exact = typeof PIXI.TextStyle === 'function' && PIXI.CanvasTextMetrics && typeof PIXI.CanvasTextMetrics.measureText === 'function';
        const layout = EventManager.fitName(String(name ?? ''), tw, (text, size) => exact
            ? PIXI.CanvasTextMetrics.measureText(text, new PIXI.TextStyle(EventManager.nameStyle(size))).width
            : Array.from(text).length * size * 0.55 + size * 0.25);
        const text = new PIXI.Text({ text: layout.text, resolution: this.labelResolution(), style: EventManager.nameStyle(layout.size) });
        text.anchor.set(0.5, 1);
        text.eventMode = 'none';
        return text;
    }

    /** The style of an event's name at `size`. */
    static nameStyle(size) {
        // The dark edge round the letters goes with their size (2 at the old 8): a fixed 2 took a small name's room.
        return { fontSize: size, fill: 0xffffff, align: 'center', stroke: { color: 0x000000, width: Math.max(1, Math.round(size * 2.5) / 10) } };
    }

    /**
     * The size and text an event's name is drawn at on a tile `tileWidth` wide; `measure(text, size)` its width.
     * Leaves NAME_MARGIN on each side; the stroke is part of what is measured.
     */
    static fitName(name, tileWidth, measure) {
        const room = Math.max(4, tileWidth - EventManager.NAME_MARGIN * 2);
        const largest = Math.max(5, Math.min(14, Math.round(tileWidth * EventManager.NAME_SIZE)));
        const smallest = Math.max(4, Math.round(largest * EventManager.NAME_SMALLEST * 10) / 10);
        if (!name) return { text: '', size: largest };
        const wide = measure(name, largest);
        if (wide <= room) return { text: name, size: largest };
        // Text width goes nearly with its size (the outline round the letters does not), so the size that fits is
        // first guessed from the width and then stepped down a little at a time until it does.
        for (let size = Math.max(smallest, Math.floor(largest * room / wide * 10) / 10); size >= smallest; size = Math.round((size - 0.2) * 10) / 10) {
            if (measure(name, size) <= room) return { text: name, size };
        }
        // Too long even at the smallest size: as many characters as fit, then an ellipsis.
        const chars = Array.from(name);
        let low = 0, high = chars.length;
        while (low < high) {
            const mid = Math.ceil((low + high) / 2);
            if (measure(chars.slice(0, mid).join('').trimEnd() + '…', smallest) <= room) low = mid; else high = mid - 1;
        }
        return { text: chars.slice(0, low).join('').trimEnd() + '…', size: smallest };
    }

    /** An event's name where and as its square writes it (`createEventSprite`: the middle of the lower edge of its own tile), for the layer over what stands on the event. */
    createEventName(event) {
        const tw = this.tilemapManager.TILE_WIDTH, th = this.tilemapManager.TILE_HEIGHT;
        const [offsetX, offsetY] = this._eventMarkerOffset(event.id);
        const text = this.eventNameText(event.name);
        text.x = (event.x + offsetX) * tw + tw / 2;
        text.y = (event.y + offsetY) * th + th - EventManager.NAME_BOTTOM;
        text.eventMode = 'none';
        return text;
    }

    // Create a PIXI sprite from a tileId
    createTileSprite(tileId) {
        if (!this.tilesetPaletteViewer || !this.tilesetPaletteViewer.tilesetTextures) {
            return null;
        }

        const textures = this.tilesetPaletteViewer.tilesetTextures;
        // A sheet is sampled in the project's own tile size. The 48s that
        // remain below are the format's shapes-per-autotile-kind.
        const TILE_SIZE = this.tilemapManager?.TILE_WIDTH || 48;

        // Determine which tileset image to use based on tileId
        let layer = null;
        let tileX = 0;
        let tileY = 0;

        if (tileId >= 2048) {
            // Autotiles A1-A4
            const kind = Math.floor((tileId - 2048) / 48);

            if (kind < 16) {
                // A1 (0-15)
                layer = 'A1';
                tileX = kind % 8;
                tileY = Math.floor(kind / 8);
            } else if (kind < 48) {
                // A2 (16-47)
                layer = 'A2';
                const localKind = kind - 16;
                tileX = localKind % 8;
                tileY = Math.floor(localKind / 8);
            } else if (kind < 80) {
                // A3 (48-79)
                layer = 'A3';
                const localKind = kind - 48;
                tileX = localKind % 8;
                tileY = Math.floor(localKind / 8);
            } else if (kind < 128) {
                // A4 (80-127)
                layer = 'A4';
                const localKind = kind - 80;
                tileX = localKind % 8;
                tileY = Math.floor(localKind / 8);
            }

            // For autotiles, extract the top-left preview tile (first 48x48 from the 2x3 or 2x2 block)
            const img = textures[layer];
            if (!img) return null;

            // Calculate source position in the original tileset image
            let srcX = tileX * TILE_SIZE * 2; // Each autotile block is 2 tiles (96px) wide
            let srcY;

            if (layer === 'A1') {
                // A1 has special layout
                srcY = tileY * TILE_SIZE * 3; // 3 tiles tall per row
            } else if (layer === 'A2') {
                srcY = tileY * TILE_SIZE * 3; // 3 tiles tall
            } else if (layer === 'A3') {
                srcY = tileY * TILE_SIZE * 2; // 2 tiles tall
            } else if (layer === 'A4') {
                // A4 alternates between floor (3 tall) and wall (2 tall)
                srcY = 0;
                for (let r = 0; r < tileY; r++) {
                    if (r % 2 === 0) {
                        srcY += TILE_SIZE * 3; // Floor type
                    } else {
                        srcY += TILE_SIZE * 2; // Wall type
                    }
                }
            }

            // Create sprite from texture (from the loaded image element —
            // Texture.from(url) would kick off a second async load and
            // render blank until it finished)
            const texture = PIXI.Texture.from(img);
            return new PIXI.Sprite(this._frameTexture(texture.source, srcX, srcY, TILE_SIZE, TILE_SIZE));

        } else if (tileId >= 1536) {
            // A5 tiles
            layer = 'A5';
            const localTileId = tileId - 1536;
            tileX = localTileId % 8;
            tileY = Math.floor(localTileId / 8);
        } else {
            // B-E and the extended F-G sheets. The sheet a tile id belongs to
            // is one definition shared with the map canvas, so an event's
            // graphic and the same tile painted on the map cannot disagree.
            layer = RRTilesetSheets.keyFromIndex(
                RRTilesetSheets.setNumberForNormalTileId(tileId));

            // Each sheet is 256 tiles split into two halves of 128, the right
            // half drawn beside the left. Reading it as a plain 8-wide grid
            // put every tile past the 128th off the bottom of the sheet.
            const localTileId = tileId % 256;
            tileX = (Math.floor(localTileId / 128) % 2) * 8 + (localTileId % 8);
            tileY = Math.floor((localTileId % 256) / 8) % 16;
        }

        // Get the tileset image for this layer
        const img = textures[layer];
        if (!img) {
            return null;
        }

        // Calculate source position in the tileset image
        const srcX = tileX * TILE_SIZE;
        const srcY = tileY * TILE_SIZE;

        // Convert Image to PIXI.Texture first, then create cropped texture
        // The tilesetTextures are stored as HTMLImageElement, not PIXI.Texture
        const baseTexture = PIXI.Texture.from(img);
        return new PIXI.Sprite(this._frameTexture(baseTexture.source, srcX, srcY, TILE_SIZE, TILE_SIZE));
    }

    // Create a PIXI sprite from character image data
    createCharacterSprite(image) {
        try {
            const frame = this.characterFrame(image);
            if (!frame) return null;
            const { width: characterWidth, height: characterHeight } = frame;
            const sprite = new PIXI.Sprite(frame.texture);

            // Scale to fit tile size (will be inset in createEventSprite).
            // The box this lands in is drawn at the project's tile size, so a
            // fixed 48 here overflowed it by half on a 32-pixel project.
            const TILE_SIZE = this.tilemapManager?.TILE_WIDTH || 48;
            const maxSize = TILE_SIZE - 4; // Leave room for border
            const scale = Math.min(maxSize / characterWidth, maxSize / characterHeight);
            sprite.scale.set(scale);

            // Center in the available space (not including border)
            const scaledWidth = characterWidth * scale;
            const scaledHeight = characterHeight * scale;
            sprite.x = (maxSize - scaledWidth) / 2;
            sprite.y = (maxSize - scaledHeight) / 2;

            return sprite;
        } catch (error) {
            console.error('Error creating character sprite:', error);
            return null;
        }
    }

    // Clean up
    destroy() {
        this.removeEventInteraction();
        this.hideContextMenu();
        this._previewAnimations = [];
        this._syncPreviewTicker();
        if (this.findDialog) {
            this.findDialog.remove();
        }
        if (this.eventContainer) {
            this.eventContainer.destroy({ children: true });
            this.eventContainer = null;
        }
        if (this.hoverHighlight) {
            this.hoverHighlight.destroy();
            this.hoverHighlight = null;
        }
        if (this.selectionHighlight) {
            this.selectionHighlight.destroy();
            this.selectionHighlight = null;
        }
        if (this.startingPositionContainer) {
            this.startingPositionContainer.destroy({ children: true });
            this.startingPositionContainer = null;
        }
        this.eventSprites.clear();
    }
}

/**
 * Shift a just-opened submenu back inside the viewport: up by however much
 * it overhangs the bottom, and to the item's left side when it overhangs the
 * right. Positions are relative to the item, which is the submenu's offset
 * parent. Returns the offsets applied, for tests.
 */
EventManager.keepSubmenuOnScreen = function(submenu, itemRect, viewport) {
    submenu.style.top = '0px';
    submenu.style.left = '100%';
    submenu.style.right = 'auto';
    const rect = submenu.getBoundingClientRect();
    const margin = 8;
    const applied = { top: 0, flipped: false };
    const overhang = rect.bottom - (viewport.height - margin);
    if (overhang > 0) {
        // No higher than the top of the window.
        applied.top = -Math.min(overhang, Math.max(0, itemRect.top - margin)) || 0;
        submenu.style.top = `${applied.top}px`;
    }
    if (rect.right > viewport.width - margin) {
        submenu.style.left = 'auto';
        submenu.style.right = '100%';
        applied.flipped = true;
    }
    return applied;
};

/** The four facings a player can start with, and the words the picker uses for them. */
EventManager.DIRECTIONS = [[2, 'Down'], [4, 'Left'], [6, 'Right'], [8, 'Up']];

/**
 * A small arrow at the edge of a tile-sized marker, pointing the way a
 * facing says: a down arrow at the bottom edge, turned about the centre for
 * the other three.
 */
EventManager.arrowPoints = function(direction, width, height) {
    const cx = width / 2, cy = height / 2;
    const base = [[-6, cy - 13], [6, cy - 13], [0, cy - 3]];
    const angle = { 2: 0, 4: Math.PI / 2, 6: -Math.PI / 2, 8: Math.PI }[direction] || 0;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const points = [];
    for (const [x, y] of base) points.push(cx + x * cos - y * sin, cy + x * sin + y * cos);
    return points;
};

if (typeof module !== 'undefined' && module.exports) {
    module.exports = EventManager;
}
