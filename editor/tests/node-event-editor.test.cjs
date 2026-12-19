const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { createDocument } = require('./helpers/card-dom.cjs');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const Graph = require('../src/event/EventNodeGraph.js');
const NodeView = require('../src/event/EventNodeEditorView.js');

const cmd = (code, indent = 0, parameters = []) => ({ code, indent, parameters });

function makeMemoryStorage() {
    const map = new Map();
    return {
        getItem: k => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => { map.set(k, String(v)); },
        removeItem: k => { map.delete(k); }
    };
}

test('empty command list renders Start -> End', () => {
    const graph = Graph.buildGraph([cmd(0, 0, [])]);
    assert.equal(graph.nodes.length, 2);
    assert.equal(graph.nodes[0].kind, 'start');
    assert.equal(graph.nodes[1].kind, 'end');
    assert.equal(graph.edges.length, 1);
    assert.deepEqual({ from: graph.edges[0].from, to: graph.edges[0].to }, { from: 'start', to: 'end' });
});

test('multi-line continuations (Show Text 101/401 and Script 355/655) group into single nodes', () => {
    const list = [
        cmd(101, 0, ['', 0, 0, 2, 'Hero']),
        cmd(401, 0, ['Hello there,']),
        cmd(401, 0, ['traveler!']),
        cmd(355, 0, ['const x = 1;']),
        cmd(655, 0, ['console.log(x);']),
        cmd(0, 0, [])
    ];
    const graph = Graph.buildGraph(list);
    const cmdNodes = graph.nodes.filter(n => n.kind === 'command' || n.kind === 'branch');
    assert.equal(cmdNodes.length, 2);
    assert.equal(cmdNodes[0].index, 0);
    assert.equal(cmdNodes[0].contEndIndex, 2);
    assert.match(cmdNodes[0].detail, /Hello there, traveler!/);
    assert.equal(cmdNodes[1].index, 3);
    assert.equal(cmdNodes[1].contEndIndex, 4);
    assert.match(cmdNodes[1].detail, /console\.log\(x\);/);
    assert.ok(graph.edges.some(e => e.from === 'start' && e.to === 'n_0'));
    assert.ok(graph.edges.some(e => e.from === 'n_0' && e.to === 'n_3'));
    assert.ok(graph.edges.some(e => e.from === 'n_3' && e.to === 'end'));
});

test('Conditional Branch (111/411/412) splits into True and Else branches and re-merges', () => {
    const list = [
        cmd(111, 0, [0, 1, 0]),
        cmd(125, 1, [0, 0, 100]),
        cmd(411, 0, []),
        cmd(125, 1, [1, 0, 50]),
        cmd(412, 0, []),
        cmd(230, 0, [30]),
        cmd(0, 0, [])
    ];
    const graph = Graph.buildGraph(list);
    assert.ok(graph.edges.some(e => e.from === 'n_0' && e.to === 'n_1' && e.label === 'True'));
    assert.ok(graph.edges.some(e => e.from === 'n_0' && e.to === 'n_3' && e.label === 'Else'));
    assert.ok(graph.edges.some(e => e.from === 'n_1' && e.to === 'n_5'));
    assert.ok(graph.edges.some(e => e.from === 'n_3' && e.to === 'n_5'));
    assert.ok(graph.edges.some(e => e.from === 'n_5' && e.to === 'end'));
});

test('Conditional Branch without Else creates True branch and False passthrough', () => {
    const list = [
        cmd(111, 0, [0, 2, 0]),
        cmd(121, 1, [1, 1, 0]),
        cmd(412, 0, []),
        cmd(230, 0, [15]),
        cmd(0, 0, [])
    ];
    const graph = Graph.buildGraph(list);
    assert.ok(graph.edges.some(e => e.from === 'n_0' && e.to === 'n_1' && e.label === 'True'));
    assert.ok(graph.edges.some(e => e.from === 'n_0' && e.to === 'n_3' && e.label === 'False'));
    assert.ok(graph.edges.some(e => e.from === 'n_1' && e.to === 'n_3'));
});

test('Show Choices (102/402/403/404) fans out into labeled choice and Cancel branches', () => {
    const list = [
        cmd(102, 0, [['Yes', 'No'], 1, 0, 2, 0]),
        cmd(402, 0, [0, 'Yes']),
        cmd(121, 1, [1, 1, 0]),
        cmd(402, 0, [1, 'No']),
        cmd(121, 1, [2, 2, 0]),
        cmd(403, 0, [6, null]),
        cmd(230, 1, [10]),
        cmd(404, 0, []),
        cmd(230, 0, [20]),
        cmd(0, 0, [])
    ];
    const graph = Graph.buildGraph(list);
    assert.ok(graph.edges.some(e => e.from === 'n_0' && e.to === 'n_2' && e.label === 'Yes'));
    assert.ok(graph.edges.some(e => e.from === 'n_0' && e.to === 'n_4' && e.label === 'No'));
    assert.ok(graph.edges.some(e => e.from === 'n_0' && e.to === 'n_6' && e.label === 'Cancel'));
    assert.ok(graph.edges.some(e => e.from === 'n_2' && e.to === 'n_8'));
    assert.ok(graph.edges.some(e => e.from === 'n_4' && e.to === 'n_8'));
    assert.ok(graph.edges.some(e => e.from === 'n_6' && e.to === 'n_8'));
});

test('Loop (112/113/413) produces a Repeat back-edge and a Break exit edge', () => {
    const list = [
        cmd(112, 0, []),
        cmd(111, 1, [0, 1, 0]),
        cmd(113, 2, []),
        cmd(412, 1, []),
        cmd(230, 1, [5]),
        cmd(413, 0, []),
        cmd(121, 0, [3, 3, 0]),
        cmd(0, 0, [])
    ];
    const graph = Graph.buildGraph(list);
    assert.ok(graph.edges.some(e => e.from === 'n_0' && e.to === 'n_1' && e.label === 'Loop'));
    assert.ok(graph.edges.some(e => e.from === 'n_4' && e.to === 'n_0' && e.kind === 'loop' && e.label === 'Repeat'));
    assert.ok(graph.edges.some(e => e.from === 'n_2' && e.to === 'n_6' && e.label === 'Break'));
});

test('Battle Processing distinguishes branchless 301 from branched 301/601/602/603/604', () => {
    const list = [
        cmd(301, 0, [0, 1, false, false]),
        cmd(230, 0, [10]),
        cmd(301, 0, [0, 2, true, true]),
        cmd(601, 0, []),
        cmd(125, 1, [0, 0, 50]),
        cmd(602, 0, []),
        cmd(230, 1, [5]),
        cmd(603, 0, []),
        cmd(121, 1, [9, 9, 0]),
        cmd(604, 0, []),
        cmd(0, 0, [])
    ];
    const graph = Graph.buildGraph(list);
    const firstBattle = graph.nodes.find(n => n.id === 'n_0');
    const secondBattle = graph.nodes.find(n => n.id === 'n_2');
    assert.equal(firstBattle.kind, 'command');
    assert.equal(firstBattle.endIndex, 0);
    assert.equal(secondBattle.kind, 'branch');
    assert.equal(secondBattle.endIndex, 9);
    assert.ok(graph.edges.some(e => e.from === 'n_0' && e.to === 'n_1'));
    assert.ok(graph.edges.some(e => e.from === 'n_2' && e.to === 'n_4' && e.label === 'Win'));
    assert.ok(graph.edges.some(e => e.from === 'n_2' && e.to === 'n_6' && e.label === 'Escape'));
    assert.ok(graph.edges.some(e => e.from === 'n_2' && e.to === 'n_8' && e.label === 'Lose'));
});

test('Once (1110/4110), Label/Jump (118/119), Exit Event (115), and position overrides work', () => {
    const list = [
        cmd(118, 0, ['top']),
        cmd(1110, 0, []),
        cmd(115, 1, []),
        cmd(4110, 0, []),
        cmd(119, 0, ['top']),
        cmd(0, 0, [])
    ];
    const graph = Graph.buildGraph(list, { overrides: { n_0: { x: 420, y: 180 } } });
    const labelNode = graph.nodes.find(n => n.id === 'n_0');
    assert.equal(labelNode.x, 420);
    assert.equal(labelNode.y, 180);
    assert.ok(graph.edges.some(e => e.from === 'n_1' && e.to === 'n_2' && e.label === 'Once'));
    assert.ok(graph.edges.some(e => e.from === 'n_1' && e.to === 'n_4' && e.label === 'Skip'));
    // Exit Event (115) is terminal: no outgoing edge from n_2
    assert.equal(graph.edges.filter(e => e.from === 'n_2').length, 0);
    // Jump to Label (119) connects via dashed 'jump' edge to Label 'top' and does not fall through to End
    assert.ok(graph.edges.some(e => e.from === 'n_4' && e.to === 'n_0' && e.kind === 'jump' && e.label === 'top'));
    assert.equal(graph.edges.filter(e => e.from === 'n_4' && e.to === 'end').length, 0);
});

test('moveNodeBefore relocates multi-line commands and blocks while keeping trailing code 0 intact', () => {
    const list = [
        cmd(230, 0, [10]),
        cmd(101, 0, ['', 0, 0, 2, '']),
        cmd(401, 0, ['Line 1']),
        cmd(401, 0, ['Line 2']),
        cmd(111, 0, [0, 1, 0]),
        cmd(121, 1, [1, 1, 0]),
        cmd(412, 0, []),
        cmd(0, 0, [])
    ];
    // Move Show Text (indices 1..3) before Wait (index 0)
    assert.equal(Graph.moveNodeBefore(list, 1, 0), true);
    assert.deepEqual(list.map(c => c.code), [101, 401, 401, 230, 111, 121, 412, 0]);

    // Move Conditional Branch block (indices 4..6) before Show Text (index 0)
    assert.equal(Graph.moveNodeBefore(list, 4, 0), true);
    assert.deepEqual(list.map(c => c.code), [111, 121, 412, 101, 401, 401, 230, 0]);

    // Moving onto self or terminator returns false without mutating
    assert.equal(Graph.moveNodeBefore(list, 0, 1), false);
    assert.equal(Graph.moveNodeBefore(list, 7, 0), false);
    assert.equal(list[list.length - 1].code, 0);
});

test('EventNodeEditorView renders cards/SVG edges and routes edit, insert, delete, zoom, drag, and Auto Layout', () => {
    const { document } = createDocument();
    const host = document.createElement('div');
    document.body.appendChild(host);

    const calls = { edit: [], add: [], del: [], refresh: 0, menu: [] };
    const page = {
        list: [
            cmd(101, 0, ['', 0, 0, 2, '']),
            cmd(401, 0, ['Welcome!']),
            cmd(111, 0, [0, 1, 0]),
            cmd(125, 1, [0, 0, 25]),
            cmd(412, 0, []),
            cmd(0, 0, [])
        ]
    };
    const commandList = {
        selectedIndices: [0],
        getCommandInfo: c => ({ name: `Code ${c.code}`, details: c.code === 125 ? '+25G' : '' }),
        editCommand: (idx, p, pi) => calls.edit.push([idx, pi]),
        newCommand: (p, pi) => calls.add.push([commandList.selectedIndices[0], pi]),
        deleteCommands: (p, pi) => calls.del.push([commandList.selectedIndices[0], pi]),
        showContextMenu: (x, y) => calls.menu.push([x, y]),
        refreshCommandList: () => { calls.refresh++; }
    };

    const prevGraph = globalThis.RREventNodeGraph;
    globalThis.RREventNodeGraph = Graph;
    try {
        const rendered = NodeView.render(host, commandList, page, 0, { doc: document });
        assert.ok(rendered && rendered.wrap);

        const cards = host.querySelectorAll('.rr-event-node');
        assert.equal(cards.length, 5); // start, 101, 111, 125, end
        const edges = host.querySelectorAll('.rr-node-edge');
        assert.ok(edges.length >= 4);

        const firstCmdCard = host.querySelector('.rr-event-node[data-node-id="n_0"]');
        assert.ok(firstCmdCard);
        assert.match(firstCmdCard.textContent, /Welcome!/);

        // Double-click edits the command
        firstCmdCard.dispatchEvent({ type: 'dblclick' });
        assert.deepEqual(calls.edit, [[0, 0]]);

        // Insert-after button targets index after continuation (2)
        firstCmdCard.querySelector('.rr-node-insert-after').dispatchEvent({ type: 'click' });
        assert.deepEqual(calls.add, [[2, 0]]);

        // Delete button deletes the node's command
        firstCmdCard.querySelector('.rr-node-delete-btn').dispatchEvent({ type: 'click' });
        assert.deepEqual(calls.del, [[0, 0]]);

        // Context menu delegates to EventCommandList.showContextMenu
        firstCmdCard.dispatchEvent({ type: 'contextmenu', clientX: 120, clientY: 85 });
        assert.deepEqual(calls.menu, [[120, 85]]);

        // Zoom controls update zoom factor and label
        host.querySelector('.rr-node-zoom-in').dispatchEvent({ type: 'click' });
        assert.equal(commandList._nodeZoom, 1.1);
        assert.equal(host.querySelector('.rr-node-zoom-label').textContent, '110%');
        host.querySelector('.rr-node-zoom-reset').dispatchEvent({ type: 'click' });
        assert.equal(commandList._nodeZoom, 1);
        assert.equal(host.querySelector('.rr-node-zoom-label').textContent, '100%');

        // Dragging a node updates position override and live SVG
        const origX = rendered.graph.nodes.find(n => n.id === 'n_0').x;
        firstCmdCard.dispatchEvent({ type: 'mousedown', button: 0, clientX: 50, clientY: 50 });
        document.listeners.filter(l => l.type === 'mousemove').forEach(l => l.handler({ clientX: 150, clientY: 90 }));
        document.listeners.filter(l => l.type === 'mouseup').forEach(l => l.handler({}));
        assert.equal(commandList._nodeOverrides.get(page).n_0.x, origX + 100);

        // Auto Layout resets overrides and refreshes
        host.querySelector('.rr-node-layout-btn').dispatchEvent({ type: 'click' });
        assert.deepEqual(commandList._nodeOverrides.get(page), {});
        assert.equal(calls.refresh, 1);
    } finally {
        if (prevGraph === undefined) delete globalThis.RREventNodeGraph;
        else globalThis.RREventNodeGraph = prevGraph;
    }
});

test('EventNodeEditorView persists view mode cleanly and defaults to list', () => {
    const storage = makeMemoryStorage();
    assert.equal(NodeView.loadViewMode(storage), 'list');
    assert.equal(NodeView.saveViewMode('nodes', storage), 'nodes');
    assert.equal(NodeView.loadViewMode(storage), 'nodes');
    assert.equal(NodeView.saveViewMode('anything-else', storage), 'list');
    assert.equal(NodeView.loadViewMode(storage), 'list');
});

test('EventCommandList renders List / Node Editor switcher and toggles between modes', () => {
    const { document, window } = createDocument();
    const storage = makeMemoryStorage();
    const ctx = vm.createContext({
        console,
        document,
        window,
        localStorage: storage,
        setTimeout,
        clearTimeout
    });
    ctx.globalThis = ctx;
    for (const rel of [
        'editor/src/event/EventNodeGraph.js',
        'editor/src/event/EventNodeEditorView.js',
        'editor/src/event/EventCommandList.js'
    ]) {
        vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'), ctx);
    }
    vm.runInContext('globalThis.EventCommandList = EventCommandList;', ctx);

    const cl = Object.create(ctx.EventCommandList.prototype);
    cl.selectedIndices = [];
    cl.collapsedBlocks = new Set();
    cl.expandedPluginCommands = new Set();
    cl.hydrateCollapsedBlocks = () => {};
    cl.collapsedHiddenIndices = () => new Set();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const page = {
        list: [cmd(230, 0, [30]), cmd(0, 0, [])]
    };

    // Stub refreshCommandList to re-render into our container (just like in the editor)
    cl.refreshCommandList = (p, pi) => cl.renderCommandList(container, p, pi);
    cl.createCommandItem = (c, idx) => {
        const div = document.createElement('div');
        div.className = 'command-item';
        div.dataset.index = String(idx);
        return div;
    };

    cl.renderCommandList(container, page, 0);
    assert.ok(container.querySelector('.rr-event-view-toggle'));
    assert.ok(container.querySelector('.command-list-container'));
    assert.equal(container.querySelector('.rr-node-editor'), null);

    // Click "Node Editor" button -> renders visual node graph
    const nodesBtn = container.querySelector('.rr-event-view-btn[data-view-mode="nodes"]');
    assert.ok(nodesBtn);
    nodesBtn.dispatchEvent({ type: 'click' });
    assert.ok(container.querySelector('.rr-node-editor'));
    assert.equal(container.querySelector('.command-list-container'), null);
    assert.equal(storage.getItem(NodeView.VIEW_MODE_KEY), 'nodes');

    // Click "List View" button -> returns to classic list view
    const listBtn = container.querySelector('.rr-event-view-btn[data-view-mode="list"]');
    listBtn.dispatchEvent({ type: 'click' });
    assert.ok(container.querySelector('.command-list-container'));
    assert.equal(container.querySelector('.rr-node-editor'), null);
    assert.equal(storage.getItem(NodeView.VIEW_MODE_KEY), 'list');
});

test('editor/index.html loads EventNodeGraph and EventNodeEditorView before EventCommandList', () => {
    const html = fs.readFileSync(path.join(REPO_ROOT, 'editor/index.html'), 'utf8');
    const graphIdx = html.indexOf('src/event/EventNodeGraph.js');
    const viewIdx = html.indexOf('src/event/EventNodeEditorView.js');
    const listIdx = html.indexOf('src/event/EventCommandList.js');
    assert.ok(graphIdx > 0, 'EventNodeGraph.js must be loaded');
    assert.ok(viewIdx > graphIdx, 'EventNodeEditorView.js must load after EventNodeGraph.js');
    assert.ok(listIdx > viewIdx, 'EventCommandList.js must load after EventNodeEditorView.js');
});

test('StartMapBattle (357/601/603/604), duplicate Labels, and Comment/Script line 1 are handled accurately', () => {
    const list = [
        cmd(118, 0, ['dup']),
        cmd(108, 0, ['First comment line']),
        cmd(408, 0, ['Second comment line']),
        cmd(355, 0, ['const firstLine = 42;']),
        cmd(357, 0, ['RPGReactor', 'StartMapBattle', 'Start Map Battle', {}]),
        cmd(657, 0, ['Troop = 1']),
        cmd(601, 0, []),
        cmd(125, 1, [0, 0, 10]),
        cmd(603, 0, []),
        cmd(121, 1, [1, 1, 0]),
        cmd(604, 0, []),
        cmd(118, 0, ['dup']),
        cmd(119, 0, ['dup']),
        cmd(0, 0, [])
    ];
    const graph = Graph.buildGraph(list);
    const commentNode = graph.nodes.find(n => n.id === 'n_1');
    const scriptNode = graph.nodes.find(n => n.id === 'n_3');
    const battleNode = graph.nodes.find(n => n.id === 'n_4');
    assert.match(commentNode.detail, /First comment line Second comment line/);
    assert.match(scriptNode.detail, /const firstLine = 42;/);
    assert.equal(battleNode.kind, 'branch');
    assert.equal(battleNode.endIndex, 10);
    assert.ok(graph.edges.some(e => e.from === 'n_4' && e.to === 'n_7' && e.label === 'Win'));
    assert.ok(graph.edges.some(e => e.from === 'n_4' && e.to === 'n_9' && e.label === 'Lose'));
    // Jump to duplicate label targets the FIRST matching 118 (n_0), matching MZ Game_Interpreter.command119
    assert.ok(graph.edges.some(e => e.from === 'n_12' && e.to === 'n_0' && e.kind === 'jump'));
});

test('EventNodeEditorView reads info.description, offers empty-branch insert buttons, separates parallel edges, and preserves Start/End borderLeft', () => {
    const { document } = createDocument();
    const host = document.createElement('div');
    document.body.appendChild(host);

    const addedAt = [];
    const page = {
        list: [
            cmd(111, 0, [0, 1, 0]),
            cmd(0, 1, []),
            cmd(411, 0, []),
            cmd(0, 1, []),
            cmd(412, 0, []),
            cmd(0, 0, [])
        ]
    };
    const commandList = {
        selectedIndices: [],
        getCommandInfo: c => ({ name: `Code ${c.code}`, description: c.code === 111 ? 'Switch #0001 is ON' : '' }),
        newCommand: () => addedAt.push(commandList.selectedIndices[0])
    };
    const prevGraph = globalThis.RREventNodeGraph;
    globalThis.RREventNodeGraph = Graph;
    try {
        NodeView.render(host, commandList, page, 0, { doc: document });
        const branchCard = host.querySelector('.rr-event-node[data-node-id="n_0"]');
        assert.ok(branchCard);
        assert.match(branchCard.textContent, /Switch #0001 is ON/);
        assert.ok(host.querySelector('.rr-button-primary.rr-node-add-btn'));

        // Empty True and Else branches expose insert buttons pointing to indices 1 and 3
        const branchButtons = branchCard.querySelectorAll('.rr-node-branch-add');
        assert.equal(branchButtons.length, 2);
        branchButtons[0].dispatchEvent({ type: 'click' });
        branchButtons[1].dispatchEvent({ type: 'click' });
        assert.deepEqual(addedAt, [1, 3]);

        // Parallel empty branch edges to End have distinct curved paths
        const paths = [...host.querySelectorAll('.rr-node-edge[data-kind="branch"]')].map(el => el.getAttribute('d'));
        assert.equal(paths.length, 2);
        assert.notEqual(paths[0], paths[1]);

        // Clicking a command node keeps Start/End borderLeft intact
        const startCard = host.querySelector('.rr-event-node[data-node-id="start"]');
        const beforeBorderLeft = startCard.style.borderLeft;
        branchCard.dispatchEvent({ type: 'click' });
        assert.equal(startCard.style.borderLeft, beforeBorderLeft);
    } finally {
        if (prevGraph === undefined) delete globalThis.RREventNodeGraph;
        else globalThis.RREventNodeGraph = prevGraph;
    }
});
