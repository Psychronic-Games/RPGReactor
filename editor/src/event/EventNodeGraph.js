/**
 * EventNodeGraph - Lossless converter between RPG Maker MZ event command lists
 * and a visual node graph (nodes, branch edges, jump/loop links, and auto-layout).
 *
 * The underlying RPG Maker `page.list` array remains the single source of truth:
 * nothing proprietary is written into Map###.json or CommonEvents.json.
 */
(function(root) {
    'use strict';

    const CONTINUATION_PARENT = Object.freeze({
        401: 101, // Show Text line
        405: 105, // Scrolling Text line
        408: 108, // Comment line
        505: 205, // Move Route step
        605: 302, // Shop Goods row
        655: 355, // Script line
        657: 357  // Plugin Command arg
    });

    const STRUCTURAL_CLOSERS = new Set([0, 404, 412, 413, 604, 4110]);
    const BRANCH_MARKERS = new Set([402, 403, 411, 601, 602, 603]);

    const NODE_WIDTH = 224;
    const NODE_HEIGHT = 68;
    const H_GAP = 64;
    const V_GAP = 28;

    /** Category & accent color for a command code (WCAG AA contrast with white header text). */
    function classifyCode(code) {
        if (code === 101 || code === 102 || code === 103 || code === 104 || code === 105) {
            return { category: 'message', color: '#1d4ed8' };
        }
        if (code === 111 || code === 112 || code === 113 || code === 115 || code === 117 ||
            code === 118 || code === 119 || code === 1110) {
            return { category: 'flow', color: '#7e22ce' };
        }
        if (code === 121 || code === 122 || code === 123 || code === 124) {
            return { category: 'gameState', color: '#b45309' };
        }
        if ((code >= 125 && code <= 129) || (code >= 311 && code <= 326)) {
            return { category: 'party', color: '#047857' };
        }
        if (code >= 201 && code <= 217) {
            return { category: 'movement', color: '#0e7490' };
        }
        if ((code >= 221 && code <= 251) || (code >= 281 && code <= 285)) {
            return { category: 'media', color: '#be185d' };
        }
        if ((code >= 301 && code <= 303) || (code >= 331 && code <= 342)) {
            return { category: 'battle', color: '#b91c1c' };
        }
        if (code === 355 || code === 356 || code === 357) {
            return { category: 'script', color: '#4338ca' };
        }
        if (code === 108) {
            return { category: 'comment', color: '#475569' };
        }
        return { category: 'system', color: '#475569' };
    }

    function isMapBattleStart(cmd) {
        return !!cmd && cmd.code === 357 && Array.isArray(cmd.parameters)
            && cmd.parameters[0] === 'RPGReactor' && cmd.parameters[1] === 'StartMapBattle';
    }

    /** Find the inclusive end index of a multi-line command (e.g. 101 + 401s). */
    function continuationEndIndex(list, startIndex) {
        const cmd = list[startIndex];
        if (!cmd) return startIndex;
        let end = startIndex;
        while (end + 1 < list.length) {
            const next = list[end + 1];
            if (next && CONTINUATION_PARENT[next.code] === cmd.code && next.indent === cmd.indent) {
                end++;
            } else {
                break;
            }
        }
        return end;
    }

    /** Find the closing index (412/404/413/604/4110) of a control-flow opener at `startIndex`. */
    function findBlockEnd(list, startIndex) {
        const cmd = list[startIndex];
        if (!cmd) return -1;
        const mapBattle = isMapBattleStart(cmd);
        const closerMap = { 102: 404, 111: 412, 112: 413, 301: 604, 1110: 4110 };
        const closer = mapBattle ? 604 : closerMap[cmd.code];
        if (!closer) return -1;
        const searchStart = mapBattle ? continuationEndIndex(list, startIndex) + 1 : startIndex + 1;
        // Battle Processing (301) and StartMapBattle (357) only open a branch block when immediately followed by 601 (If Win).
        if (cmd.code === 301 || mapBattle) {
            const next = list[searchStart];
            if (!next || next.indent !== cmd.indent || next.code !== 601) return -1;
        }
        for (let i = searchStart; i < list.length; i++) {
            const cur = list[i];
            if (!cur) continue;
            if (cur.indent < cmd.indent) return -1;
            if (cur.indent === cmd.indent && cur.code === closer) {
                return i;
            }
        }
        return -1;
    }

    /** Collect branch sub-ranges `[ { label, start, end } ]` inside a block opener. */
    function splitBlockBranches(list, openerIndex, blockEnd) {
        const opener = list[openerIndex];
        const indent = opener.indent;
        const branches = [];

        if (opener.code === 111) {
            let elseIdx = -1;
            for (let i = openerIndex + 1; i < blockEnd; i++) {
                if (list[i]?.indent === indent && list[i].code === 411) { elseIdx = i; break; }
            }
            if (elseIdx >= 0) {
                branches.push({ label: 'True', start: openerIndex + 1, end: elseIdx - 1 });
                branches.push({ label: 'Else', start: elseIdx + 1, end: blockEnd - 1 });
            } else {
                branches.push({ label: 'True', start: openerIndex + 1, end: blockEnd - 1 });
                branches.push({ label: 'False', start: -1, end: -2, passthrough: true });
            }
            return branches;
        }

        if (opener.code === 102) {
            const markers = [];
            for (let i = openerIndex + 1; i < blockEnd; i++) {
                const c = list[i];
                if (c && c.indent === indent && (c.code === 402 || c.code === 403)) {
                    markers.push({ index: i, label: c.code === 403 ? 'Cancel' : String(c.parameters?.[1] || `Choice ${(c.parameters?.[0] || 0) + 1}`) });
                }
            }
            for (let m = 0; m < markers.length; m++) {
                const start = markers[m].index + 1;
                const end = (m + 1 < markers.length ? markers[m + 1].index : blockEnd) - 1;
                branches.push({ label: markers[m].label, start, end });
            }
            return branches;
        }

        if (opener.code === 301 || isMapBattleStart(opener)) {
            const markers = [];
            const labels = { 601: 'Win', 602: 'Escape', 603: 'Lose' };
            const scanStart = isMapBattleStart(opener) ? continuationEndIndex(list, openerIndex) + 1 : openerIndex + 1;
            for (let i = scanStart; i < blockEnd; i++) {
                const c = list[i];
                if (c && c.indent === indent && labels[c.code]) {
                    markers.push({ index: i, label: labels[c.code] });
                }
            }
            if (markers.length === 0) return [];
            for (let m = 0; m < markers.length; m++) {
                const start = markers[m].index + 1;
                const end = (m + 1 < markers.length ? markers[m + 1].index : blockEnd) - 1;
                branches.push({ label: markers[m].label, start, end });
            }
            return branches;
        }

        if (opener.code === 112) {
            branches.push({ label: 'Loop', start: openerIndex + 1, end: blockEnd - 1, isLoop: true });
            return branches;
        }

        if (opener.code === 1110) {
            branches.push({ label: 'Once', start: openerIndex + 1, end: blockEnd - 1 });
            branches.push({ label: 'Skip', start: -1, end: -2, passthrough: true });
            return branches;
        }

        return branches;
    }

    function defaultDescribe(cmd, list, startIndex, endIndex) {
        const names = {
            101: 'Show Text', 102: 'Show Choices', 105: 'Show Scrolling Text', 108: 'Comment',
            111: 'Conditional Branch', 112: 'Loop', 113: 'Break Loop', 115: 'Exit Event',
            117: 'Common Event', 118: 'Label', 119: 'Jump to Label', 121: 'Control Switches',
            122: 'Control Variables', 123: 'Control Self Switch', 125: 'Change Gold',
            126: 'Change Items', 201: 'Transfer Player', 205: 'Set Movement Route',
            230: 'Wait', 301: 'Battle Processing', 302: 'Shop Processing', 355: 'Script',
            357: 'Plugin Command', 1110: 'Once'
        };
        const title = names[cmd.code] || `Command #${cmd.code}`;
        let detail = '';
        if (cmd.code === 101 || cmd.code === 105 || cmd.code === 108 || cmd.code === 355) {
            const lines = [];
            if ((cmd.code === 108 || cmd.code === 355) && cmd.parameters?.[0]) {
                lines.push(String(cmd.parameters[0]));
            }
            for (let i = startIndex + 1; i <= endIndex; i++) {
                if (list[i]?.parameters?.[0]) lines.push(String(list[i].parameters[0]));
            }
            detail = lines.join(' ').slice(0, 72);
        } else if (cmd.code === 118 || cmd.code === 119) {
            detail = String(cmd.parameters?.[0] || '');
        } else if (cmd.code === 117) {
            detail = `#${String(cmd.parameters?.[0] || 0).padStart(4, '0')}`;
        } else if (cmd.code === 230) {
            detail = `${cmd.parameters?.[0] || 0}f`;
        } else if (cmd.code === 102 && Array.isArray(cmd.parameters?.[0])) {
            detail = cmd.parameters[0].join(' / ').slice(0, 72);
        } else if (cmd.code === 357) {
            detail = `${cmd.parameters?.[0] || ''}: ${cmd.parameters?.[1] || ''}`.trim();
        }
        return { title, detail };
    }

    /**
     * Build a complete visual node graph and deterministic left-to-right auto-layout
     * from an RPG Maker event command list.
     */
    function buildGraph(list, options = {}) {
        const commands = Array.isArray(list) ? list : [];
        const describe = typeof options.describe === 'function' ? options.describe : defaultDescribe;
        const overrides = options.overrides && typeof options.overrides === 'object' ? options.overrides : {};

        const nodes = [];
        const edges = [];
        const labelNodeByName = new Map();
        const jumpRequests = [];
        let edgeSeq = 1;

        const addEdge = (from, to, label = '', kind = 'flow') => {
            if (!from || !to) return;
            edges.push({ id: `e${edgeSeq++}`, from, to, label, kind });
        };

        const startNode = {
            id: 'start',
            kind: 'start',
            index: -1,
            endIndex: -1,
            code: -1,
            title: 'Start',
            detail: '',
            category: 'anchor',
            color: '#22c55e',
            x: 0,
            y: 0,
            width: 112,
            height: 44
        };
        nodes.push(startNode);

        /**
         * Recursively parse commands in `[start, end]` at indent `expectedIndent`.
         * Returns `{ firstId, exits: [{ id, label }], breaks: [id], colSpan, rowSpan }`.
         */
        const parseRange = (start, end, expectedIndent, baseCol, baseRow) => {
            let curCol = baseCol;
            let maxRowSpan = 1;
            let firstId = null;
            let prevExits = [];
            const breaks = [];

            let i = start;
            while (i <= end && i < commands.length) {
                const cmd = commands[i];
                if (!cmd || STRUCTURAL_CLOSERS.has(cmd.code) || BRANCH_MARKERS.has(cmd.code) || CONTINUATION_PARENT[cmd.code]) {
                    i++;
                    continue;
                }
                if (cmd.indent < expectedIndent) break;

                const contEnd = continuationEndIndex(commands, i);
                const blockEnd = findBlockEnd(commands, i);
                const spanEnd = blockEnd >= 0 ? blockEnd : contEnd;
                const meta = classifyCode(cmd.code);
                const desc = describe(cmd, commands, i, contEnd) || defaultDescribe(cmd, commands, i, contEnd);

                const node = {
                    id: `n_${i}`,
                    kind: blockEnd >= 0 ? 'branch' : 'command',
                    index: i,
                    endIndex: spanEnd,
                    contEndIndex: contEnd,
                    code: cmd.code,
                    indent: cmd.indent,
                    title: desc.title || `Command #${cmd.code}`,
                    detail: desc.detail || '',
                    category: meta.category,
                    color: meta.color,
                    col: curCol,
                    row: baseRow,
                    width: NODE_WIDTH,
                    height: NODE_HEIGHT
                };
                nodes.push(node);

                if (cmd.code === 118 && cmd.parameters?.[0]) {
                    const labelName = String(cmd.parameters[0]);
                    if (!labelNodeByName.has(labelName)) labelNodeByName.set(labelName, node.id);
                }
                if (cmd.code === 119 && cmd.parameters?.[0]) {
                    jumpRequests.push({ from: node.id, labelName: String(cmd.parameters[0]) });
                }

                if (!firstId) firstId = node.id;
                for (const ex of prevExits) addEdge(ex.id, node.id, ex.label, ex.kind || 'flow');

                if (blockEnd >= 0) {
                    const branches = splitBlockBranches(commands, i, blockEnd);
                    if (branches.length > 0) {
                        let branchRow = baseRow;
                        let maxBranchColSpan = 0;
                        const mergedExits = [];
                        const loopBreaks = [];
                        const branchMeta = [];
                        for (const br of branches) {
                            if (br.passthrough) {
                                mergedExits.push({ id: node.id, label: br.label, kind: 'branch' });
                                branchRow += 1;
                                continue;
                            }
                            const sub = parseRange(br.start, br.end, cmd.indent + 1, curCol + 1, branchRow);
                            const insertIndex = (br.end >= br.start && commands[br.end]?.code === 0) ? br.end : br.start;
                            branchMeta.push({ label: br.label, insertIndex, empty: !sub.firstId });
                            if (sub.firstId) {
                                addEdge(node.id, sub.firstId, br.label, 'branch');
                                if (br.isLoop) {
                                    for (const ex of sub.exits) {
                                        addEdge(ex.id, node.id, 'Repeat', 'loop');
                                    }
                                    for (const bId of sub.breaks) loopBreaks.push({ id: bId, label: 'Break', kind: 'branch' });
                                    if (loopBreaks.length === 0) {
                                        mergedExits.push({ id: node.id, label: 'After', kind: 'flow' });
                                    } else {
                                        mergedExits.push(...loopBreaks);
                                    }
                                } else {
                                    mergedExits.push(...sub.exits);
                                    breaks.push(...sub.breaks);
                                }
                                maxBranchColSpan = Math.max(maxBranchColSpan, sub.colSpan);
                                branchRow += Math.max(1, sub.rowSpan);
                            } else {
                                if (!br.isLoop) mergedExits.push({ id: node.id, label: br.label, kind: 'branch' });
                                else mergedExits.push({ id: node.id, label: 'After', kind: 'flow' });
                                branchRow += 1;
                            }
                        }
                        node.branches = branchMeta;
                        if (branchMeta.some(b => b.empty)) {
                            node.height = NODE_HEIGHT + 24;
                        }
                        maxRowSpan = Math.max(maxRowSpan, Math.max(1, branchRow - baseRow));
                        curCol += 1 + maxBranchColSpan;
                        prevExits = mergedExits;
                        i = blockEnd + 1;
                        continue;
                    }
                }

                // Terminal commands: Break Loop (113) or Exit Event (115) or Jump to Label (119)
                if (cmd.code === 113) {
                    breaks.push(node.id);
                    prevExits = [];
                } else if (cmd.code === 115 || cmd.code === 119) {
                    prevExits = [];
                } else {
                    prevExits = [{ id: node.id, label: '' }];
                }
                curCol += 1;
                i = spanEnd + 1;
            }

            return { firstId, exits: prevExits, breaks, colSpan: curCol - baseCol, rowSpan: maxRowSpan };
        };

        const body = parseRange(0, commands.length - 1, 0, 1, 0);
        const endCol = Math.max(1, 1 + body.colSpan);
        const endNode = {
            id: 'end',
            kind: 'end',
            index: Math.max(0, commands.length - 1),
            endIndex: Math.max(0, commands.length - 1),
            code: 0,
            title: 'End',
            detail: '',
            category: 'anchor',
            color: '#64748b',
            col: endCol,
            row: 0,
            width: 112,
            height: 44
        };
        nodes.push(endNode);

        if (body.firstId) {
            addEdge(startNode.id, body.firstId, '', 'flow');
            for (const ex of body.exits) addEdge(ex.id, endNode.id, ex.label, ex.kind || 'flow');
        } else {
            addEdge(startNode.id, endNode.id, '', 'flow');
        }

        // Resolve Jump to Label dashed edges
        for (const req of jumpRequests) {
            const targetId = labelNodeByName.get(req.labelName);
            if (targetId) addEdge(req.from, targetId, req.labelName, 'jump');
        }

        // Convert (col, row) grid positions into pixel coordinates with manual override support
        const padX = 28;
        const padY = 56;
        let maxX = 0;
        let maxY = 0;
        for (const node of nodes) {
            const col = node.col || 0;
            const row = node.row || 0;
            const baseX = col === 0 ? padX : padX + 112 + H_GAP + (col - 1) * (NODE_WIDTH + H_GAP);
            const baseY = padY + row * (NODE_HEIGHT + V_GAP) + (node.kind === 'start' || node.kind === 'end' ? 12 : 0);
            const ov = overrides[node.id];
            node.x = ov && Number.isFinite(ov.x) ? Math.round(ov.x) : baseX;
            node.y = ov && Number.isFinite(ov.y) ? Math.round(ov.y) : baseY;
            maxX = Math.max(maxX, node.x + node.width + padX);
            maxY = Math.max(maxY, node.y + node.height + padY);
        }

        return {
            nodes,
            edges,
            width: Math.max(480, maxX),
            height: Math.max(240, maxY)
        };
    }

    /**
     * Move a logical command (including its continuation lines or entire block)
     * from `sourceIndex` to before `targetIndex` in place, keeping the trailing
     * `{ code: 0, indent: 0, parameters: [] }` terminator intact.
     */
    function moveNodeBefore(list, sourceIndex, targetIndex) {
        if (!Array.isArray(list) || sourceIndex < 0 || sourceIndex >= list.length) return false;
        const src = list[sourceIndex];
        if (!src || src.code === 0) return false;
        const blockEnd = findBlockEnd(list, sourceIndex);
        const spanEnd = blockEnd >= 0 ? blockEnd : continuationEndIndex(list, sourceIndex);
        const count = spanEnd - sourceIndex + 1;
        if (targetIndex >= sourceIndex && targetIndex <= spanEnd + 1) return false;
        const maxTarget = list.length > 0 && list[list.length - 1]?.code === 0 ? list.length - 1 : list.length;
        const clampedTarget = Math.max(0, Math.min(maxTarget, targetIndex));
        const slice = list.splice(sourceIndex, count);
        const adjusted = clampedTarget > sourceIndex ? clampedTarget - count : clampedTarget;
        list.splice(adjusted, 0, ...slice);
        return true;
    }

    const api = {
        NODE_WIDTH,
        NODE_HEIGHT,
        classifyCode,
        continuationEndIndex,
        findBlockEnd,
        buildGraph,
        moveNodeBefore
    };
    root.RREventNodeGraph = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
