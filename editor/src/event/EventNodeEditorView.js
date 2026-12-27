/**
 * EventNodeEditorView - Interactive SVG + HTML node graph canvas for viewing
 * and editing RPG Maker event command lists visually (like RPG Maker Unite).
 *
 * Mounted inside EventCommandList when the user switches the Contents view to
 * "Nodes". Every edit, insert, delete, and context menu action routes straight
 * through EventCommandList's existing single-door handlers so all 100+ command
 * dialogs and Undo/Redo work identically in List and Nodes mode.
 */
(function(root) {
    'use strict';

    const VIEW_MODE_KEY = 'rr-event-view-mode';

    function loadViewMode(storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
        try {
            return storage?.getItem(VIEW_MODE_KEY) === 'nodes' ? 'nodes' : 'list';
        } catch (_) {
            return 'list';
        }
    }

    function saveViewMode(mode, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
        const clean = mode === 'nodes' ? 'nodes' : 'list';
        try { storage?.setItem(VIEW_MODE_KEY, clean); } catch (_) { /* ignore */ }
        return clean;
    }

    /** Compute a smooth cubic Bezier SVG path between two nodes. */
    function edgePath(fromNode, toNode, kind, pairIndex = 0, pairCount = 1) {
        if (!fromNode || !toNode) return '';
        const x1 = fromNode.x + fromNode.width;
        const y1 = fromNode.y + fromNode.height / 2;
        const x2 = toNode.x;
        const y2 = toNode.y + toNode.height / 2;

        if (kind === 'loop' || kind === 'jump' || x2 <= x1 + 8) {
            const arcY = Math.min(fromNode.y, toNode.y) - 34 - pairIndex * 18;
            const sx = fromNode.x + fromNode.width / 2;
            const ex = toNode.x + toNode.width / 2;
            return `M ${sx} ${fromNode.y} C ${sx} ${arcY}, ${ex} ${arcY}, ${ex} ${toNode.y}`;
        }
        const cp = Math.max(32, Math.abs(x2 - x1) * 0.45);
        const spread = pairCount > 1 ? (pairIndex - (pairCount - 1) / 2) * 28 : 0;
        return `M ${x1} ${y1} C ${x1 + cp} ${y1 + spread}, ${x2 - cp} ${y2 + spread}, ${x2} ${y2}`;
    }

    function edgeLabelPoint(fromNode, toNode, kind, pairIndex = 0, pairCount = 1) {
        if (!fromNode || !toNode) return { x: 0, y: 0 };
        if (kind === 'loop' || kind === 'jump' || toNode.x <= fromNode.x + fromNode.width + 8) {
            return {
                x: Math.round((fromNode.x + fromNode.width / 2 + toNode.x + toNode.width / 2) / 2),
                y: Math.round(Math.min(fromNode.y, toNode.y) - 24 - pairIndex * 18)
            };
        }
        const spread = pairCount > 1 ? (pairIndex - (pairCount - 1) / 2) * 28 : 0;
        return {
            x: Math.round((fromNode.x + fromNode.width + toNode.x) / 2),
            y: Math.round((fromNode.y + fromNode.height / 2 + toNode.y + toNode.height / 2) / 2 + spread * 0.75) - 6
        };
    }

    function render(host, commandList, page, pageIndex, options = {}) {
        const Graph = root.RREventNodeGraph;
        if (!host || !Graph || !commandList || !page) return null;
        const doc = options.doc || host.ownerDocument || (typeof document !== 'undefined' ? document : null);
        if (!doc) return null;
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

        commandList._nodeOverrides ||= new WeakMap();
        let overrides = commandList._nodeOverrides.get(page);
        if (!overrides) {
            overrides = {};
            commandList._nodeOverrides.set(page, overrides);
        }
        if (typeof commandList._nodeZoom !== 'number') commandList._nodeZoom = 1;

        const describe = (cmd, list, startIndex, contEnd) => {
            if (typeof commandList.getCommandInfo === 'function') {
                const info = commandList.getCommandInfo(cmd, page, startIndex);
                if (info && info.name) {
                    let detail = info.description || info.details || '';
                    if (!detail && (contEnd > startIndex || cmd.code === 108 || cmd.code === 355)) {
                        const lines = [];
                        if ((cmd.code === 108 || cmd.code === 355) && cmd.parameters?.[0]) {
                            lines.push(String(cmd.parameters[0]));
                        }
                        for (let i = startIndex + 1; i <= contEnd; i++) {
                            if (list[i]?.parameters?.[0]) lines.push(String(list[i].parameters[0]));
                        }
                        detail = lines.join(' ');
                    }
                    return { title: info.name, detail: String(detail).slice(0, 80) };
                }
            }
            return null;
        };

        const graph = Graph.buildGraph(page.list || [], { describe, overrides });
        const nodeById = new Map(graph.nodes.map(n => [n.id, n]));

        const wrap = doc.createElement('div');
        wrap.className = 'rr-node-editor';
        wrap.style.cssText = 'display:flex;flex-direction:column;height:100%;min-height:360px;background:var(--color-bg-deep);border:1px solid var(--color-border);border-radius:4px;overflow:hidden;';

        // Node canvas toolbar
        const toolbar = doc.createElement('div');
        toolbar.className = 'rr-node-toolbar';
        toolbar.style.cssText = 'display:flex;align-items:center;gap:6px;padding:6px 8px;background:var(--color-bg-menubar);border-bottom:1px solid var(--color-border);flex-wrap:wrap;';
        toolbar.innerHTML = `
            <button type="button" class="rr-button-primary rr-node-add-btn" style="padding:3px 10px;font-size:11px;">+ ${esc(tt('Add Node'))}</button>
            <button type="button" class="rr-btn-secondary rr-node-layout-btn" style="padding:3px 8px;font-size:11px;">${esc(tt('Auto Layout'))}</button>
            <button type="button" class="rr-btn-secondary rr-node-zoom-out" style="padding:3px 7px;font-size:11px;">-</button>
            <span class="rr-node-zoom-label" style="font-size:11px;min-width:38px;text-align:center;">${Math.round(commandList._nodeZoom * 100)}%</span>
            <button type="button" class="rr-btn-secondary rr-node-zoom-in" style="padding:3px 7px;font-size:11px;">+</button>
            <button type="button" class="rr-btn-secondary rr-node-zoom-reset" style="padding:3px 8px;font-size:11px;">100%</button>
            <span style="margin-left:auto;font-size:11px;color:var(--color-text-muted);">${graph.nodes.length - 2} ${esc(tt('Nodes'))} · ${esc(tt('Double-click a node to edit'))}</span>
        `;

        const viewport = doc.createElement('div');
        viewport.className = 'rr-node-viewport rr-accent-scrollbar';
        viewport.style.cssText = 'position:relative;flex:1;overflow:auto;background-image:radial-gradient(var(--color-border) 1px, transparent 1px);background-size:20px 20px;';

        const stage = doc.createElement('div');
        stage.className = 'rr-node-stage';
        stage.style.cssText = `position:relative;width:${graph.width}px;height:${graph.height}px;transform-origin:0 0;transform:scale(${commandList._nodeZoom});`;

        // SVG wires layer (parallel edges between the same pair are separated cleanly)
        const renderEdgesMarkup = () => {
            const pairTotals = new Map();
            for (const edge of graph.edges) {
                const key = `${edge.from}->${edge.to}`;
                pairTotals.set(key, (pairTotals.get(key) || 0) + 1);
            }
            const pairSeen = new Map();
            const paths = [];
            for (const edge of graph.edges) {
                const from = nodeById.get(edge.from);
                const to = nodeById.get(edge.to);
                const key = `${edge.from}->${edge.to}`;
                const pairIndex = pairSeen.get(key) || 0;
                pairSeen.set(key, pairIndex + 1);
                const pairCount = pairTotals.get(key) || 1;
                const d = edgePath(from, to, edge.kind, pairIndex, pairCount);
                const stroke = edge.kind === 'jump' ? 'var(--color-warning, #d97706)'
                    : (edge.kind === 'loop' ? '#9333ea'
                        : (edge.kind === 'branch' ? 'var(--color-accent-bright, #0284c7)' : 'var(--color-text-muted)'));
                const dash = edge.kind === 'jump' || edge.kind === 'loop' ? ' stroke-dasharray="5,4"' : '';
                paths.push(`<path class="rr-node-edge" data-kind="${esc(edge.kind)}" d="${d}" fill="none" stroke="${stroke}" stroke-width="2"${dash}></path>`);
                if (edge.label) {
                    const pt = edgeLabelPoint(from, to, edge.kind, pairIndex, pairCount);
                    paths.push(`<text x="${pt.x}" y="${pt.y}" text-anchor="middle" fill="${stroke}" font-size="10" font-family="sans-serif" font-weight="600">${esc(edge.label)}</text>`);
                }
            }
            return paths.join('');
        };

        const svgHost = doc.createElement('div');
        svgHost.className = 'rr-node-svg-host';
        svgHost.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
        const syncSvg = () => {
            svgHost.innerHTML = `<svg width="${graph.width}" height="${graph.height}" viewBox="0 0 ${graph.width} ${graph.height}" style="display:block;overflow:visible;">${renderEdgesMarkup()}</svg>`;
        };
        syncSvg();
        stage.appendChild(svgHost);

        // Render draggable node cards
        const selectedSet = new Set(commandList.selectedIndices || []);
        const syncSelection = activeIndex => {
            stage.querySelectorAll('.rr-event-node').forEach(el => {
                if (el.dataset.nodeId === 'start' || el.dataset.nodeId === 'end') return;
                const active = Number(el.dataset.index) === activeIndex;
                el.classList.toggle('is-selected', active);
                el.style.border = active ? '2px solid var(--color-accent-bright)' : '1px solid var(--color-border)';
            });
        };
        for (const node of graph.nodes) {
            const card = doc.createElement('div');
            const isSelected = node.kind !== 'start' && node.kind !== 'end' && node.index >= 0 && selectedSet.has(node.index);
            card.className = `rr-event-node rr-node-kind-${node.kind}${isSelected ? ' is-selected' : ''}`;
            card.dataset.nodeId = node.id;
            card.dataset.index = String(node.index);
            card.style.cssText = [
                `position:absolute;left:${node.x}px;top:${node.y}px;width:${node.width}px;min-height:${node.height}px;`,
                'box-sizing:border-box;border-radius:6px;background:var(--color-bg-panel);',
                `border:${isSelected ? '2px solid var(--color-accent-bright)' : '1px solid var(--color-border)'};`,
                'box-shadow:0 2px 8px rgba(0,0,0,0.32);cursor:grab;user-select:none;overflow:hidden;display:flex;flex-direction:column;'
            ].join('');

            if (node.kind === 'start' || node.kind === 'end') {
                card.style.justifyContent = 'center';
                card.style.alignItems = 'center';
                card.style.borderLeft = `4px solid ${node.color}`;
                card.innerHTML = `<span style="font-size:12px;font-weight:700;color:var(--color-text);">${esc(tt(node.title))}</span>`;
                if (node.kind === 'end') {
                    card.addEventListener('dblclick', () => {
                        commandList.selectedIndices = [Math.max(0, (page.list?.length || 1) - 1)];
                        commandList.newCommand?.(page, pageIndex);
                    });
                }
            } else {
                const lineNum = String(node.index + 1).padStart(3, '0');
                const emptyBranches = Array.isArray(node.branches) ? node.branches.filter(b => b.empty) : [];
                const branchFooter = emptyBranches.length
                    ? `<div class="rr-node-branch-actions" style="display:flex;flex-wrap:wrap;gap:4px;padding:0 8px 6px;">${emptyBranches.map(b =>
                        `<button type="button" class="rr-btn-secondary rr-node-branch-add" data-insert-index="${b.insertIndex}" title="${esc(tt('Add Node'))}" style="padding:1px 6px;font-size:10px;line-height:1.3;">+ ${esc(tt(b.label))}</button>`
                    ).join('')}</div>`
                    : '';
                card.innerHTML = `
                    <div class="rr-node-header" style="display:flex;align-items:center;gap:6px;padding:4px 7px;background:${node.color};color:#fff;font-size:11px;font-weight:600;">
                        <span style="opacity:0.85;font-family:monospace;font-size:10px;">#${lineNum}</span>
                        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(node.title)}</span>
                        <button type="button" class="rr-node-insert-after" title="${esc(tt('Add Node'))}" style="border:none;background:rgba(0,0,0,0.22);color:#fff;border-radius:3px;padding:0 5px;cursor:pointer;font-size:11px;">+</button>
                        <button type="button" class="rr-node-delete-btn" title="${esc(tt('Delete'))}" style="border:none;background:rgba(0,0,0,0.22);color:#fff;border-radius:3px;padding:0 5px;cursor:pointer;font-size:11px;">&times;</button>
                    </div>
                    <div class="rr-node-body" style="padding:6px 8px;font-size:11px;color:var(--color-text-muted);overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;line-height:1.35;">${esc(node.detail || '')}</div>
                    ${branchFooter}
                `;

                card.addEventListener('click', e => {
                    if (e.target.closest('button')) return;
                    commandList.selectedIndices = [node.index];
                    syncSelection(node.index);
                });
                card.addEventListener('dblclick', e => {
                    if (e.target.closest('button')) return;
                    commandList.selectedIndices = [node.index];
                    commandList.editCommand?.(node.index, page, pageIndex);
                });
                card.addEventListener('contextmenu', e => {
                    e.preventDefault();
                    commandList.selectedIndices = [node.index];
                    syncSelection(node.index);
                    commandList.showContextMenu?.(e.clientX, e.clientY, page, pageIndex);
                });
                card.querySelector('.rr-node-insert-after')?.addEventListener('click', e => {
                    e.stopPropagation();
                    const insertAt = Math.min(node.endIndex + 1, Math.max(0, (page.list?.length || 1) - 1));
                    commandList.selectedIndices = [insertAt];
                    commandList.newCommand?.(page, pageIndex);
                });
                card.querySelectorAll('.rr-node-branch-add').forEach(btn => {
                    btn.addEventListener('click', e => {
                        e.stopPropagation();
                        const insertAt = Math.min(Number(btn.dataset.insertIndex), Math.max(0, (page.list?.length || 1) - 1));
                        commandList.selectedIndices = [insertAt];
                        commandList.newCommand?.(page, pageIndex);
                    });
                });
                card.querySelector('.rr-node-delete-btn')?.addEventListener('click', e => {
                    e.stopPropagation();
                    commandList.selectedIndices = [node.index];
                    commandList.deleteCommands?.(page, pageIndex);
                });
            }

            // Drag node to reposition freely with live SVG wire updates
            card.addEventListener('mousedown', e => {
                if (e.button !== 0 || e.target.closest('button')) return;
                const startX = e.clientX;
                const startY = e.clientY;
                const origX = node.x;
                const origY = node.y;
                const zoom = commandList._nodeZoom || 1;
                const win = doc.defaultView || (typeof window !== 'undefined' ? window : null);
                card.style.cursor = 'grabbing';
                const onMove = ev => {
                    const nx = Math.max(8, Math.round(origX + (ev.clientX - startX) / zoom));
                    const ny = Math.max(8, Math.round(origY + (ev.clientY - startY) / zoom));
                    node.x = nx;
                    node.y = ny;
                    overrides[node.id] = { x: nx, y: ny };
                    card.style.left = `${nx}px`;
                    card.style.top = `${ny}px`;
                    const needW = nx + node.width + 28;
                    const needH = ny + node.height + 28;
                    if (needW > graph.width) {
                        graph.width = needW;
                        stage.style.width = `${graph.width}px`;
                    }
                    if (needH > graph.height) {
                        graph.height = needH;
                        stage.style.height = `${graph.height}px`;
                    }
                    syncSvg();
                };
                const onUp = () => {
                    card.style.cursor = 'grab';
                    doc.removeEventListener('mousemove', onMove);
                    doc.removeEventListener('mouseup', onUp);
                    win?.removeEventListener?.('blur', onUp);
                };
                doc.addEventListener('mousemove', onMove);
                doc.addEventListener('mouseup', onUp);
                win?.addEventListener?.('blur', onUp);
            });

            stage.appendChild(card);
        }

        // Toolbar button wiring
        const setZoom = next => {
            commandList._nodeZoom = Math.max(0.4, Math.min(2, Math.round(next * 10) / 10));
            stage.style.transform = `scale(${commandList._nodeZoom})`;
            const lbl = toolbar.querySelector('.rr-node-zoom-label');
            if (lbl) lbl.textContent = `${Math.round(commandList._nodeZoom * 100)}%`;
        };
        toolbar.querySelector('.rr-node-add-btn')?.addEventListener('click', () => {
            const target = commandList.selectedIndices?.length
                ? commandList.selectedIndices[0]
                : Math.max(0, (page.list?.length || 1) - 1);
            commandList.selectedIndices = [target];
            commandList.newCommand?.(page, pageIndex);
        });
        toolbar.querySelector('.rr-node-layout-btn')?.addEventListener('click', () => {
            commandList._nodeOverrides.set(page, {});
            commandList.refreshCommandList?.(page, pageIndex);
        });
        toolbar.querySelector('.rr-node-zoom-out')?.addEventListener('click', () => setZoom(commandList._nodeZoom - 0.1));
        toolbar.querySelector('.rr-node-zoom-in')?.addEventListener('click', () => setZoom(commandList._nodeZoom + 0.1));
        toolbar.querySelector('.rr-node-zoom-reset')?.addEventListener('click', () => setZoom(1));

        viewport.appendChild(stage);
        wrap.appendChild(toolbar);
        wrap.appendChild(viewport);
        host.appendChild(wrap);
        return { graph, wrap };
    }

    const api = {
        VIEW_MODE_KEY,
        loadViewMode,
        saveViewMode,
        edgePath,
        edgeLabelPoint,
        render
    };
    root.RREventNodeEditorView = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
