/**
 * RREnemyItems - the items an enemy carries: the shared model, and the window
 * Database > Enemies > Items... opens.
 *
 * An enemy's stock is its optional `rrItems` list of rows `{ itemId, count }`.
 * A row may also say how its item is used up, `consume: 'always' | 'never'`
 * (absent: the item's own Consumable box), and `dropsLeft: true`, which drops
 * what the enemy still holds when it dies (Game_Enemy.rrItemSettings).
 * An action pattern row may use one of them instead of a skill: it then has
 * `skillId: 0` and an `rrItemId`. The game reads both through Game_Enemy
 * (runtime/reactor_objects_battlers.js, rrItemStock and rrPatternItem) while
 * Database > Reactor Features has Enemy Items on. Using an item takes one from
 * the enemy that used it, never from the party, and only when its Used Up
 * setting says so.
 *
 * The window edits a draft. Nothing reaches the enemy until OK, and opening it
 * and pressing OK without changing anything writes nothing.
 */
(function(root) {
    'use strict';

    const MAX_COUNT = 9999;
    const tt = text => (root.I18n ? root.I18n.tText(text) : text);
    const rrEscapeHtml = root.rrEscapeHtml || require('../utils/HtmlEscape.js');

    /** Whether Database > Reactor Features has Enemy Items on. */
    function on(databaseManager) {
        const features = root.ReactorFeatures;
        return !!features && features.on('enemyItems', databaseManager?.getSystem?.() || {});
    }

    const CONSUME = ['always', 'never'];

    function normalizedRow(row) {
        const itemId = Math.max(0, Math.floor(Number(row?.itemId)) || 0);
        const count = Math.min(MAX_COUNT, Math.max(0, Math.floor(Number(row?.count)) || 0));
        const normal = { itemId, count };
        // Only what differs from the item's own rule is written.
        if (CONSUME.includes(row?.consume)) normal.consume = row.consume;
        if (row?.dropsLeft === true) normal.dropsLeft = true;
        return normal;
    }

    /** The enemy's rows, as a copy that can be edited freely. */
    function rows(enemy) {
        return (Array.isArray(enemy?.rrItems) ? enemy.rrItems : []).filter(Boolean).map(normalizedRow);
    }

    /** Item id -> how many the enemy starts with; rows naming one item add up (Game_Enemy.rrItemStock). */
    function stock(enemy) {
        const counts = new Map();
        for (const row of rows(enemy)) {
            if (row.itemId > 0 && row.count > 0) counts.set(row.itemId, Math.min(MAX_COUNT, (counts.get(row.itemId) || 0) + row.count));
        }
        return counts;
    }

    /**
     * Writes rows to the enemy. Rows that hold nothing are dropped, and rows
     * naming one item become one row: their counts add up, the first Used Up
     * setting is kept, and any Drops Left makes it drop (the order the game
     * reads them in). An enemy left with none loses the field.
     */
    function store(enemy, list) {
        const kept = [];
        const byItem = new Map();
        for (const row of (list || []).map(normalizedRow)) {
            if (!(row.itemId > 0 && row.count > 0)) continue;
            const first = byItem.get(row.itemId);
            if (!first) { byItem.set(row.itemId, row); kept.push(row); continue; }
            first.count = Math.min(MAX_COUNT, first.count + row.count);
            if (!first.consume && row.consume) first.consume = row.consume;
            if (row.dropsLeft) first.dropsLeft = true;
        }
        // Keys in a fixed order, so a stored row reads the same however it was built.
        const stored = kept.map(row => normalizedRow(row));
        if (stored.length) enemy.rrItems = stored;
        else delete enemy.rrItems;
    }

    /** The database items an enemy can be given: the named ones. A nameless entry is a list separator. */
    function choices(databaseManager) {
        return (databaseManager?.getItems?.() || []).filter(item => item && item.id > 0 && String(item.name || '').trim());
    }

    function item(itemId, databaseManager) {
        return (databaseManager?.getItems?.() || []).find(entry => entry && entry.id === itemId) || null;
    }

    function itemName(itemId, databaseManager) {
        const found = item(itemId, databaseManager);
        return found && String(found.name || '').trim() ? found.name : `${tt('Item')} #${itemId}`;
    }

    /** The item an action pattern row uses, or 0 for a skill row (Game_Enemy.rrPatternItem). */
    function patternItemId(action) {
        return action && !(Number(action.skillId) > 0) && Number(action.rrItemId) > 0 ? Number(action.rrItemId) : 0;
    }

    /** "Potion ×3, Ether ×1", or the empty text. */
    function summary(enemy, databaseManager) {
        const parts = [];
        for (const [itemId, count] of stock(enemy)) parts.push(`${itemName(itemId, databaseManager)} ×${count}`);
        return parts.length ? parts.join(', ') : tt('No items carried');
    }

    /**
     * Opens the window for an enemy. `onSave()` runs after OK has stored a
     * changed stock. Returns the overlay element.
     */
    function open({ enemy, databaseManager, onSave }) {
        const state = { rows: rows(enemy), dirty: false };
        const available = choices(databaseManager);
        const title = `${tt('Items')} — ${enemy.name || `#${enemy.id}`}`;

        const overlay = document.createElement('div');
        overlay.className = 'rr-modal-overlay rr-enemy-items-overlay';
        overlay.style.zIndex = '21000';
        overlay.innerHTML = `
            <div class="rr-modal rr-enemy-items" role="dialog" aria-label="${rrEscapeHtml(title)}">
                <div class="rr-modal-header">
                    <div class="rr-modal-title">${rrEscapeHtml(title)}</div>
                    <button type="button" class="rr-modal-close ei-cancel">&times;</button>
                </div>
                <div class="rr-modal-body rr-enemy-items-body">
                    <table class="traits-table ei-table">
                        <thead><tr>
                            <th>${rrEscapeHtml(tt('Item'))}</th>
                            <th class="ei-count-head">${rrEscapeHtml(tt('Amount'))}</th>
                            <th class="ei-consume-head">${rrEscapeHtml(tt('Used Up'))}</th>
                            <th class="ei-drops-head">${rrEscapeHtml(tt('Drops Left'))}</th>
                            <th class="ei-remove-head"></th>
                        </tr></thead>
                        <tbody></tbody>
                    </table>
                    <div class="ei-tools">
                        <button type="button" class="rr-btn-chip ei-add">${rrEscapeHtml(tt('Add Item'))}</button>
                    </div>
                    <div class="ei-note">${rrEscapeHtml(tt('An enemy uses items from its own stock, never from the party. Used Up: Item setting follows the Consumable box on the item; Never used up keeps the item however often it is used. Drops Left: what the enemy still holds when it dies drops with its loot.'))}</div>
                </div>
                <div class="rr-modal-footer">
                    <button type="button" class="rr-btn-secondary ei-cancel">${rrEscapeHtml(tt('Cancel'))}</button>
                    <button type="button" class="rr-button-primary ei-ok">${rrEscapeHtml(tt('OK'))}</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);

        const q = selector => overlay.querySelector(selector);
        const body = q('.ei-table tbody');
        const close = () => { keys?.leave?.(); overlay.remove(); };
        const keys = typeof RRKeyboardNavigation !== 'undefined' && RRKeyboardNavigation.modal
            ? RRKeyboardNavigation.modal(overlay, { onEscape: () => close() }) : null;

        function optionsFor(row) {
            const listed = available.map(entry =>
                `<option value="${entry.id}"${entry.id === row.itemId ? ' selected' : ''}>#${entry.id} ${rrEscapeHtml(entry.name)}</option>`);
            // A saved item that is gone or has lost its name stays listed and kept.
            if (row.itemId > 0 && !available.some(entry => entry.id === row.itemId)) {
                listed.unshift(`<option value="${row.itemId}" selected>#${row.itemId} ${rrEscapeHtml(tt('Missing'))}</option>`);
            }
            return listed.join('');
        }

        function consumeOptions(row) {
            return [['', tt('Item setting')], ['always', tt('Always used up')], ['never', tt('Never used up')]]
                .map(([value, label]) => `<option value="${value}"${(row.consume || '') === value ? ' selected' : ''}>${rrEscapeHtml(label)}</option>`)
                .join('');
        }

        function render() {
            if (!state.rows.length) {
                body.innerHTML = `<tr><td colspan="5" class="ei-empty">${rrEscapeHtml(tt('No items carried'))}</td></tr>`;
            } else {
                body.innerHTML = state.rows.map((row, index) => `
                    <tr data-index="${index}">
                        <td><select class="ei-item" aria-label="${rrEscapeHtml(tt('Item'))}">${optionsFor(row)}</select></td>
                        <td><input type="number" class="ei-count" min="1" max="${MAX_COUNT}" step="1" value="${row.count}" aria-label="${rrEscapeHtml(tt('Amount'))}"></td>
                        <td><select class="ei-consume" aria-label="${rrEscapeHtml(tt('Used Up'))}">${consumeOptions(row)}</select></td>
                        <td class="ei-drops-cell"><input type="checkbox" class="ei-drops"${row.dropsLeft ? ' checked' : ''} aria-label="${rrEscapeHtml(tt('Drops Left'))}"></td>
                        <td><button type="button" class="rr-btn-chip ei-remove">${rrEscapeHtml(tt('Remove'))}</button></td>
                    </tr>`).join('');
            }
            q('.ei-add').disabled = available.length === 0;
        }

        const indexOf = element => Number(element.closest('tr')?.dataset.index);
        body.addEventListener('change', event => {
            const row = state.rows[indexOf(event.target)];
            if (!row) return;
            if (event.target.classList.contains('ei-item')) {
                row.itemId = Number(event.target.value) || 0;
                state.dirty = true;
            } else if (event.target.classList.contains('ei-count')) {
                row.count = Math.min(MAX_COUNT, Math.max(1, Math.floor(Number(event.target.value)) || 1));
                event.target.value = String(row.count);
                state.dirty = true;
            } else if (event.target.classList.contains('ei-consume')) {
                if (CONSUME.includes(event.target.value)) row.consume = event.target.value;
                else delete row.consume;
                state.dirty = true;
            } else if (event.target.classList.contains('ei-drops')) {
                if (event.target.checked) row.dropsLeft = true;
                else delete row.dropsLeft;
                state.dirty = true;
            }
        });
        body.addEventListener('click', event => {
            if (!event.target.closest('.ei-remove')) return;
            state.rows.splice(indexOf(event.target), 1);
            state.dirty = true;
            render();
        });
        q('.ei-add').addEventListener('click', () => {
            // The first item not listed yet, so Add twice gives two different rows.
            const taken = new Set(state.rows.map(row => row.itemId));
            const next = available.find(entry => !taken.has(entry.id)) || available[0];
            if (!next) return;
            state.rows.push({ itemId: next.id, count: 1 });
            state.dirty = true;
            render();
            body.querySelector('tr:last-child .ei-item')?.focus();
        });
        overlay.querySelectorAll('.ei-cancel').forEach(button => button.addEventListener('click', close));
        q('.ei-ok').addEventListener('click', () => {
            if (state.dirty) {
                store(enemy, state.rows);
                databaseManager.updateEnemy?.(enemy.id, enemy);
            }
            const saved = state.dirty;
            close();
            if (saved) onSave?.();
        });

        render();
        q('.ei-add').focus();
        return overlay;
    }

    const api = { MAX_COUNT, on, rows, stock, store, choices, item, itemName, patternItemId, summary, open };
    root.RREnemyItems = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
