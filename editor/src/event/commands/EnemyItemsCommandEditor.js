/**
 * EnemyItemsCommandEditor - Change Enemy Items.
 *
 * Saved as a stock plugin command (code 357, plugin "RPGReactor") so the data
 * stays loadable everywhere:
 *
 *   ChangeEnemyItems { enemyIndex, itemId, amount }
 *
 * `enemyIndex` is stored from zero and shown from one. `amount` is added to
 * what that troop member carries, or taken away when negative; the party's
 * inventory is not involved. The game ignores a member or an item that turns
 * out not to exist (Game_Enemy.gainItem).
 */
class EnemyItemsCommandEditor {
    static NAME = 'ChangeEnemyItems';
    static LABEL = 'Change Enemy Items';
    static MAX = 9999;

    constructor(databaseManager) {
        this.databaseManager = databaseManager;
    }

    static supports(name) {
        return String(name || '') === EnemyItemsCommandEditor.NAME;
    }

    static _amount(value) {
        const amount = Math.trunc(Number(value)) || 0;
        return Math.min(EnemyItemsCommandEditor.MAX, Math.max(-EnemyItemsCommandEditor.MAX, amount));
    }

    /** The command an argument object builds, for saving and for tests. */
    static build(args, indent = 0) {
        const input = args || {};
        const saved = {
            enemyIndex: String(Math.max(0, Math.floor(Number(input.enemyIndex)) || 0)),
            itemId: String(Math.max(0, Math.floor(Number(input.itemId)) || 0)),
            amount: String(EnemyItemsCommandEditor._amount(input.amount))
        };
        return { code: 357, indent: indent || 0, parameters: ['RPGReactor', EnemyItemsCommandEditor.NAME, EnemyItemsCommandEditor.LABEL, saved] };
    }

    static _text(text) {
        return typeof window !== 'undefined' && window.I18n ? window.I18n.tText(text) : text;
    }

    static _item(id, databaseManager) {
        return (databaseManager?.getItems?.() || []).find(entry => entry && entry.id === Number(id)) || null;
    }

    /** One readable line for the command list: "#1, Potion +2". */
    static summary(args, databaseManager) {
        const a = args || {};
        const itemId = Number(a.itemId) || 0;
        const item = EnemyItemsCommandEditor._item(itemId, databaseManager);
        const amount = EnemyItemsCommandEditor._amount(a.amount);
        return `#${(Number(a.enemyIndex) || 0) + 1}, ${item && item.name ? item.name : `#${itemId}`} ${amount > 0 ? '+' : ''}${amount}`;
    }

    /**
     * `command` is the saved command when editing, or null for a new one.
     * `context.troop` names the enemy slots on a troop page.
     */
    show(command, callback, nameHint, context) {
        const tt = EnemyItemsCommandEditor._text;
        const args = (command && command.parameters && command.parameters[3]) || {};
        const startEnemy = Math.max(0, Math.floor(Number(args.enemyIndex)) || 0);
        const startItem = Math.max(0, Math.floor(Number(args.itemId)) || 0);
        const startAmount = command ? EnemyItemsCommandEditor._amount(args.amount) : 1;

        const escape = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
        const labelStyle = 'display:flex;align-items:center;gap:8px;font-size:12px;color:var(--color-text);';
        const title = window.I18n && window.I18n.tEventCommandName
            ? window.I18n.tEventCommandName(EnemyItemsCommandEditor.LABEL) : EnemyItemsCommandEditor.LABEL;

        const items = (this.databaseManager?.getItems?.() || [])
            .filter(entry => entry && entry.id > 0 && String(entry.name || '').trim());
        const options = items.map(entry => `<option value="${entry.id}"${entry.id === startItem ? ' selected' : ''}>#${entry.id} ${escape(entry.name)}</option>`);
        // A saved item that is gone stays listed and kept: opening the command and pressing OK must not change it.
        if (startItem > 0 && !items.some(entry => entry.id === startItem)) {
            options.unshift(`<option value="${startItem}" selected>#${startItem} ${escape(tt('Missing'))}</option>`);
        }

        const modal = document.createElement('div');
        modal.className = 'rr-modal-overlay rr-command-editor-modal';
        modal.style.zIndex = '21000';
        modal.innerHTML = `
            <div class="rr-modal" style="width:min(460px,92vw);display:flex;flex-direction:column;overflow:visible;">
                <div class="rr-modal-header">
                    <div class="rr-modal-title">${escape(title)}</div>
                    <button type="button" class="rr-modal-close eic-cancel">&times;</button>
                </div>
                <div class="rr-modal-body" style="display:flex;flex-direction:column;gap:8px;overflow:visible;">
                    <label style="${labelStyle}"><span style="flex:0 0 90px;">${escape(tt('Enemy'))}</span><select class="eic-enemy" style="flex:1;min-width:0;"></select></label>
                    <label style="${labelStyle}"><span style="flex:0 0 90px;">${escape(tt('Item'))}</span><select class="eic-item" style="flex:1;min-width:0;">${options.join('')}</select></label>
                    <label style="${labelStyle}"><span style="flex:0 0 90px;">${escape(tt('Amount'))}</span><input type="number" class="eic-amount" min="${-EnemyItemsCommandEditor.MAX}" max="${EnemyItemsCommandEditor.MAX}" step="1" value="${startAmount}" style="width:96px;"></label>
                    <div style="font-size:11px;color:var(--color-text-muted);">${escape(tt('A negative amount takes items away. The party inventory is not involved.'))}</div>
                </div>
                <div class="rr-modal-footer">
                    <button type="button" class="rr-btn-secondary eic-cancel">${escape(tt('Cancel'))}</button>
                    <button type="button" class="rr-button-primary eic-ok">${escape(tt('OK'))}</button>
                </div>
            </div>`;
        document.body.appendChild(modal);

        const q = selector => modal.querySelector(selector);
        const enemySelect = q('.eic-enemy');
        RREnemySlotOptions.fill(enemySelect, startEnemy, context || {}, this.databaseManager);

        const keys = typeof RRKeyboardNavigation !== 'undefined' && RRKeyboardNavigation.modal
            ? RRKeyboardNavigation.modal(modal, { onEscape: () => { close(); callback(null); } }) : null;
        const close = () => { keys?.leave?.(); if (modal.parentNode) modal.parentNode.removeChild(modal); };
        modal.querySelectorAll('.eic-cancel').forEach(button => button.addEventListener('click', () => { close(); callback(null); }));
        q('.eic-ok').addEventListener('click', () => {
            const result = EnemyItemsCommandEditor.build({
                enemyIndex: enemySelect.value, itemId: q('.eic-item').value, amount: q('.eic-amount').value
            }, (command && command.indent) || 0);
            close();
            callback(result);
        });
        enemySelect.focus();
    }
}

if (typeof window !== 'undefined') window.EnemyItemsCommandEditor = EnemyItemsCommandEditor;
if (typeof module !== 'undefined' && module.exports) {
    module.exports = EnemyItemsCommandEditor;
}
