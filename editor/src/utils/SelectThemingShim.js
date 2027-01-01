/**
 * SelectThemingShim - global custom-dropdown shim for every <select>.
 *
 * Why this exists
 * ---------------
 * On Linux desktops (KDE Plasma, GNOME, etc.) Chromium's native <select>
 * popup inherits the system's Qt/GTK color scheme, which we cannot fully
 * override via `color-scheme: dark` + `accent-color: gold` — those settings
 * style the trigger and the focus ring but not the actual option-row
 * highlight. The OS paints the highlight blue (or whatever the system accent
 * is) regardless of our CSS, which clashes with the gold theme.
 *
 * Rather than per-instance convert all 75 selects in the editor to custom
 * popups, this shim transparently replaces every <select>'s popup with a
 * div-based gold-themed dropdown. The original <select> element stays in the
 * DOM and remains the source of truth — change events dispatch normally, so
 * existing `.addEventListener('change', ...)` handlers keep working.
 *
 * How it works
 * ------------
 *  1. On DOMContentLoaded, walk the page for every <select> and wrap it.
 *  2. A MutationObserver watches for any future <select> elements added by
 *     editor code (dynamic option population is also covered — we re-read
 *     the options from the <select> each time the popup opens).
 *  3. For each wrapped <select>:
 *      - The <select> is positioned absolutely with opacity:0 (kept clickable
 *        in case some plugin programmatically calls .focus(), and so form
 *        data / aria roles still work) but visually hidden.
 *      - A sibling div (.rr-shim-trigger) is rendered on top with the gold
 *        theme: dark background, gold border, gold caret. It displays the
 *        currently-selected option's label.
 *      - Clicking the trigger opens .rr-shim-popup — a fixed-position div
 *        with one row per <option>. Hovering a row highlights gold; clicking
 *        sets select.value, dispatches a 'change' event, closes the popup,
 *        and updates the trigger label.
 *      - Escape / outside-click / scroll closes the popup.
 *
 * Opt-out
 * -------
 * Some places (e.g. the custom .anim-gold-dropdown div-based dropdown) don't
 * use <select> at all and are unaffected. To exclude a specific <select> from
 * the shim (e.g. for some reason it must remain native), add the attribute
 * `data-no-shim="1"` and it will be skipped.
 *
 * Theming
 * -------
 * All visual rules use CSS custom properties from theme.css. Switching themes
 * automatically repaints every shimmed dropdown.
 */
(function() {
    'use strict';

    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (window.__rrSelectShimInstalled) return;
    window.__rrSelectShimInstalled = true;

    const WRAPPED = new WeakSet();
    let openPopup = null;
    let openPopupCleanup = null;

    const closeOpenPopup = () => {
        if (openPopupCleanup) {
            openPopupCleanup();
            openPopupCleanup = null;
        }
        if (openPopup) {
            openPopup.remove();
            openPopup = null;
        }
    };

    const getCurrentLabel = (selectEl) => {
        const opt = selectEl.options[selectEl.selectedIndex];
        return opt ? opt.textContent : '';
    };

    // An <option> may carry a title: a sentence saying what choosing it means.
    // The native control could only ever surface that as an OS tooltip on a row
    // nobody hovers, so this popup renders it under the label instead, and the
    // closed trigger keeps it as a tooltip for whatever is currently selected.
    // An <option> with no title renders exactly as it did.
    const getCurrentHint = (selectEl) => {
        const opt = selectEl.options[selectEl.selectedIndex];
        return opt ? (opt.title || '') : '';
    };

    // Element and skill-type names are stored with their icon in the name
    // (`\I[78]Special`), because the System type lists have no icon field and
    // `drawTextEx` expands the code where it is drawn. A native <select> could only
    // ever show the markup; this popup is div-based, so it can show what the
    // name means. Any <option> whose text carries no code renders exactly as
    // it did - one textContent assignment.
    const paintLabel = (target, text, symbol) => {
        if (!target) return;
        // A panel that sets `select.value` on every frame repaints this label
        // on every frame; a repaint that changes nothing still replaces the
        // text node, and every replaced node is a mutation. Paint on change.
        const key=text+'|'+(symbol||'');
        if (target.dataset.rrShimLabel === key) return;
        target.dataset.rrShimLabel = key;
        if(symbol&&window.RRCharacterMarks?.icon){
            target.textContent='';const preview=document.createElement('span');preview.className='rr-symbol-preview';preview.innerHTML=window.RRCharacterMarks.icon(symbol);target.append(preview,document.createTextNode(text));return;
        }
        const codes = window.RRIconCodes;
        if (codes && codes.hasCode(text)) {
            codes.paint(target, text);
        } else {
            target.textContent = text;
        }
    };

    // What type-to-filter matches against: the name as shown, so typing the
    // name an author can see finds the row, and the code's digits do not
    // compete with it.
    const searchText = (text) => {
        const codes = window.RRIconCodes;
        return String((codes ? codes.strip(text) : text) || '').toLowerCase();
    };

    const openPopupFor = (selectEl, triggerEl) => {
        closeOpenPopup();
        if (selectEl.disabled) return;
        const rect = triggerEl.getBoundingClientRect();
        // The window the trigger is in: the editor's, or one of its own (the event editor popped out).
        const view = (triggerEl.ownerDocument && triggerEl.ownerDocument.defaultView) || window;
        const popup = document.createElement('div');
        popup.className = 'rr-shim-popup';
        const poseGroups = selectEl.dataset.rrGroupHeaders === 'accent';
        if (poseGroups) popup.classList.add('rr-pose-popup');
        // Fixed positioning, anchored to the trigger; open upward when the
        // space below is tight, and clamp the height to the viewport.
        const spaceBelow = view.innerHeight - rect.bottom - 10;
        const spaceAbove = rect.top - 10;
        const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
        const maxH = Math.min(360, Math.max(140, openUp ? spaceAbove : spaceBelow));
        popup.style.cssText = `
            position: fixed;
            left: ${rect.left}px;
            ${openUp ? `bottom: ${view.innerHeight - rect.top + 2}px;` : `top: ${rect.bottom + 2}px;`}
            min-width: ${rect.width}px;
            max-height: ${maxH}px;
            display: flex;
            flex-direction: column;
            background: var(--color-bg-panel);
            border: 1px solid var(--color-accent-border-strong);
            border-radius: var(--radius-md);
            z-index: 100090;
            box-shadow: var(--shadow-popup);
            font-family: inherit;
        `;

        // Scrollable list container (header/search stays pinned above it).
        const list = document.createElement('div');
        if (poseGroups) list.className = 'rr-pose-option-list rr-accent-scrollbar';
        popup.tabIndex = -1;
        list.setAttribute('role', 'listbox');
        list.style.cssText = 'overflow-y: auto; flex: 1 1 auto; min-height: 0;';
        list.addEventListener('wheel', (ev) => ev.stopPropagation());

        // Render one row per option group/option.
        const renderOption = (opt) => {
            if (opt.hidden) return;
            const item = document.createElement('div');
            item.dataset.optionIndex = String(Array.from(selectEl.options).indexOf(opt));
            item.setAttribute('role', 'option');
            item.setAttribute('aria-disabled', String(opt.disabled || opt.parentElement?.disabled || false));
            const isActive = opt.value === selectEl.value;
            const rowBackground = poseGroups ? 'var(--rr-pose-row-bg)' : 'transparent';
            const hint = opt.title || '';
            item.style.cssText = `
                padding: 6px 12px;
                cursor: ${opt.disabled ? 'not-allowed' : 'pointer'};
                font-size: var(--font-size-base);
                font-weight: 600;
                color: ${opt.disabled ? 'var(--color-text-dim)' : 'var(--color-text-strong)'};
                background: ${isActive ? (poseGroups ? 'var(--rr-pose-row-selected)' : 'var(--color-accent-tint-25)') : rowBackground};
                transition: background var(--ease-fast);
                white-space: ${hint ? 'normal' : 'nowrap'};
                ${hint ? 'max-width: 460px;' : ''}
            `;
            if (hint) {
                // The label keeps its own line and its nowrap, so an icon code
                // still paints the way it does everywhere else; the sentence
                // wraps beneath it.
                const labelLine = document.createElement('div');
                labelLine.style.whiteSpace = 'nowrap';
                paintLabel(labelLine, opt.textContent, opt.dataset.rrSymbol);
                item.appendChild(labelLine);
                // A hint may carry further lines after a newline - a trait's
                // says what the option does, then names the plugins that have
                // replaced the engine behind it. Rendering them as one run of
                // text loses the break (HTML folds it to a space) and the
                // second thought reads as a continuation of the first, so each
                // line gets its own div and the ones after the first are dimmer.
                const [lead, ...notes] = String(hint).split('\n');
                const hintLine = document.createElement('div');
                hintLine.textContent = lead;
                hintLine.style.cssText = `
                    margin-top: 2px;
                    font-size: var(--font-size-sm);
                    font-weight: 400;
                    line-height: 1.35;
                    color: ${opt.disabled ? 'var(--color-text-dim)' : 'var(--color-text-muted)'};
                `;
                item.appendChild(hintLine);
                for (const note of notes) {
                    if (!note) continue;
                    const noteLine = document.createElement('div');
                    noteLine.textContent = note;
                    noteLine.style.cssText = `
                        margin-top: 1px;
                        font-size: var(--font-size-xs);
                        font-weight: 400;
                        line-height: 1.3;
                        color: var(--color-text-dim);
                    `;
                    item.appendChild(noteLine);
                }
                item.title = hint;
            } else {
                paintLabel(item, opt.textContent, opt.dataset.rrSymbol);
            }
            // Typing part of an explanation finds the row too, which is the
            // point of writing them: an author who knows what they want but not
            // what it is called can search for "dead" or "random".
            const category = poseGroups && opt.parentElement?.tagName === 'OPTGROUP' ? opt.parentElement.label : '';
            item.dataset.optText = searchText(`${opt.textContent} ${hint} ${category}`);
            if (item.getAttribute('aria-disabled') !== 'true') {
                item.addEventListener('mouseenter', () => {
                    if (!isActive) item.style.background = poseGroups ? 'var(--rr-pose-row-hover)' : 'var(--color-accent-tint-15)';
                });
                item.addEventListener('mouseleave', () => {
                    if (!isActive) item.style.background = rowBackground;
                });
                item.addEventListener('click', () => {
                    selectEl.focus({ preventScroll: true });
                    selectEl.value = opt.value;
                    // Synthesize change + input events so existing listeners fire.
                    selectEl.dispatchEvent(new Event('change', { bubbles: true }));
                    selectEl.dispatchEvent(new Event('input', { bubbles: true }));
                    paintLabel(triggerEl.querySelector('.rr-shim-label'), opt.textContent, opt.dataset.rrSymbol);
                    triggerEl.title = hint;
                    closeOpenPopup();
                });
            }
            return item;
        };

        // Type-to-filter search for long lists.
        const optionCount = selectEl.querySelectorAll('option').length;
        // (A list that asks for it has the search box whatever its length: data-rr-search="always".)
        if (optionCount > 15 || selectEl.dataset.rrSearch === 'always') {
            const search = document.createElement('input');
            search.type = 'text';
            search.placeholder = (window.I18n ? window.I18n.tText('Search...') : 'Search...');
            search.style.cssText = `
                margin: 6px;
                padding: 5px 8px;
                background: var(--color-bg-deep);
                border: 1px solid var(--color-border-input);
                border-radius: 3px;
                color: var(--color-text-strong);
                font-size: var(--font-size-base);
                font-family: inherit;
                outline: none;
                flex: 0 0 auto;
            `;
            search.addEventListener('input', () => {
                const term = search.value.toLowerCase();
                Array.from(list.children).forEach(row => {
                    row.style.display = !term || (row.dataset.optText || '').includes(term) ? '' : 'none';
                });
                // Pose categories stay above their matching rows while filtering.
                for (const heading of list.querySelectorAll('.rr-pose-group-header')) {
                    let visible = false;
                    for (let row = heading.nextElementSibling; row && !row.classList.contains('rr-pose-group-header'); row = row.nextElementSibling) {
                        if (row.dataset.optionIndex !== undefined && row.style.display !== 'none') visible = true;
                    }
                    heading.style.display = visible ? '' : 'none';
                }
            });
            // Keep focus interactions inside the popup from closing it.
            search.addEventListener('mousedown', (ev) => ev.stopPropagation());
            popup.appendChild(search);
            setTimeout(() => { if (openPopup === popup && search.isConnected) search.focus({ preventScroll: true }); }, 0);
        }

        // Walk children: support <optgroup> too.
        Array.from(selectEl.children).forEach(child => {
            if (child.tagName === 'OPTGROUP') {
                const header = document.createElement('div');
                header.style.cssText = `
                    padding: 4px 12px;
                    font-size: var(--font-size-xs);
                    color: var(--color-text-muted);
                    background-color: var(--color-bg-base);
                    border-bottom: 1px solid var(--color-border);
                    font-weight: 600;
                    text-transform: uppercase;
                    letter-spacing: 0.5px;
                `;
                if (poseGroups) {
                    header.className = 'database-section-header rr-pose-group-header';
                    header.classList.toggle('is-active', child.contains(selectEl.options[selectEl.selectedIndex]));
                    header.style.color = 'var(--rr-pose-header-text)';
                    header.style.backgroundColor = 'var(--rr-pose-header-bg)';
                }
                header.textContent = child.label;
                list.appendChild(header);
                Array.from(child.children).forEach(opt => list.appendChild(renderOption(opt)));
            } else if (child.tagName === 'OPTION') {
                list.appendChild(renderOption(child));
            }
        });

        popup.appendChild(list);
        (triggerEl.ownerDocument || document).body.appendChild(popup);
        // Anchored at the trigger's left, a popup wider than the room to its right
        // ran off the window -- a dropdown at the right edge of a form, whose
        // options carry hints. Slide it back in, never past the left margin.
        const margin = 8;
        const overflow = popup.getBoundingClientRect().right - (view.innerWidth - margin);
        if (overflow > 0) popup.style.left = `${Math.max(margin, rect.left - overflow)}px`;
        openPopup = popup;
        popup.focus({ preventScroll: true });
        let keyboardIndex = selectEl.selectedIndex;
        const highlight = () => {
            list.querySelectorAll('[data-option-index]').forEach(row => {
                const active = Number(row.dataset.optionIndex) === keyboardIndex;
                row.setAttribute('aria-selected', String(active));
                row.style.boxShadow = active ? 'inset 0 0 0 2px var(--color-accent-border-strong)' : '';
            });
        };
        highlight();

        // Auto-scroll to the currently-selected option so the user lands on it.
        const activeItem = list.querySelector('[data-option-index][aria-selected="true"]');
        if (activeItem && activeItem.scrollIntoView) {
            activeItem.scrollIntoView({ block: 'nearest' });
        }

        const closeOnOutside = (ev) => {
            if (!popup.contains(ev.target) && ev.target !== triggerEl && !triggerEl.contains(ev.target)) {
                closeOpenPopup();
            }
        };
        const escClose = (ev) => {
            if (openPopup !== popup) return;
            if (ev.key === 'Escape') {
                ev.preventDefault(); ev.stopPropagation();
                closeOpenPopup();
                if (selectEl.isConnected) selectEl.focus({ preventScroll: true });
                return;
            }
            if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
            const editing = ev.target.tagName === 'INPUT';
            const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1, Home: -Infinity, End: Infinity }[ev.key];
            if (editing && !['ArrowDown', 'ArrowUp', 'Enter'].includes(ev.key)) return;
            if (step === undefined && ev.key !== 'Enter' && (ev.key !== ' ' || editing)) return;
            ev.preventDefault(); ev.stopPropagation();
            const rows = Array.from(list.querySelectorAll('[data-option-index]'))
                .filter(row => row.style.display !== 'none' && row.getAttribute('aria-disabled') !== 'true');
            if (!rows.length) return;
            let at = rows.findIndex(row => Number(row.dataset.optionIndex) === keyboardIndex);
            if (step !== undefined) {
                at = step === -Infinity ? 0 : step === Infinity ? rows.length - 1
                    : at < 0 ? (step > 0 ? 0 : rows.length - 1)
                    : Math.max(0, Math.min(rows.length - 1, at + step));
                keyboardIndex = Number(rows[at].dataset.optionIndex);
                highlight();
                rows[at].scrollIntoView({ block: 'nearest' });
            } else rows[Math.max(0, at)].click();
        };
        const scrollClose = (ev) => {
            // Popup is fixed-positioned; if the page scrolls, the popup would
            // detach from the trigger. Easier to just close. But the popup's
            // OWN list scrolling also fires scroll events (this listener is
            // capture-phase on window) — closing on those made long lists
            // impossible to scroll.
            if (ev && ev.target && popup.contains(ev.target)) return;
            closeOpenPopup();
        };
        // Single source of truth for tearing down the document-level listeners.
        // closeOpenPopup() invokes this whether the popup is dismissed by an
        // option click, outside click, escape, or scroll — preventing the stale
        // listeners that previously stayed attached after an option click and
        // immediately closed the NEXT popup that opened.
        openPopupCleanup = () => {
            document.removeEventListener('mousedown', closeOnOutside, true);
            document.removeEventListener('keydown', escClose, true);
            window.removeEventListener('scroll', scrollClose, true);
        };
        setTimeout(() => {
            if (openPopup !== popup) return;
            document.addEventListener('mousedown', closeOnOutside, true);
            document.addEventListener('keydown', escClose, true);
            window.addEventListener('scroll', scrollClose, true);
        }, 0);
    };

    const wantsWrap = (selectEl) => {
        // Mutation records can outlive a select removed by an inspector redraw.
        // Leave detached nodes unmarked so reattaching them can still wrap them.
        if (!selectEl.isConnected || !selectEl.parentNode) return false;
        if (WRAPPED.has(selectEl)) return false;
        if (selectEl.dataset.noShim === '1') return false;
        return true;
    };

    // `flex` is the select's computed flex when the caller measured it ahead
    // of time (see wrapAll); read live otherwise.
    const wrap = (selectEl, flex) => {
        if (!wantsWrap(selectEl)) return;
        WRAPPED.add(selectEl);

        // Wrap the <select> in a relative-positioned container so the
        // overlaid trigger is anchored to the original select's place in the
        // layout (preserves flex/grid sizing of the editor).
        const wrapper = document.createElement('div');
        wrapper.className = 'rr-shim-wrapper';
        wrapper.style.cssText = `
            position: relative;
            display: inline-block;
            min-width: 0;
        `;
        // If the select had width/flex set, mirror it to the wrapper.
        const computedFlex = flex !== undefined ? flex : window.getComputedStyle(selectEl).flex;
        if (computedFlex && computedFlex !== '0 1 auto') wrapper.style.flex = computedFlex;
        if (selectEl.style.width) wrapper.style.width = selectEl.style.width;
        if (selectEl.style.maxWidth) wrapper.style.maxWidth = selectEl.style.maxWidth;
        if (selectEl.style.minWidth) wrapper.style.minWidth = selectEl.style.minWidth;

        selectEl.parentNode.insertBefore(wrapper, selectEl);
        wrapper.appendChild(selectEl);

        // Hide the native <select> visually but keep it in the layout.
        selectEl.style.position = 'absolute';
        selectEl.style.left = '0';
        selectEl.style.top = '0';
        selectEl.style.width = '100%';
        selectEl.style.height = '100%';
        selectEl.style.opacity = '0';
        selectEl.style.pointerEvents = 'none';

        // Build the overlay trigger.
        const trigger = document.createElement('div');
        trigger.className = 'rr-shim-trigger';
        if (selectEl.dataset.rrGroupHeaders === 'accent') trigger.classList.add('rr-pose-picker-trigger');
        trigger.style.cssText = `
            position: relative;
            background: var(--color-bg-panel);
            border: 1px solid var(--color-accent-border);
            color: var(--color-text-strong);
            border-radius: var(--radius-md);
            padding: 4px 24px 4px 10px;
            font-size: var(--font-size-base);
            font-weight: 600;
            cursor: pointer;
            user-select: none;
            white-space: normal;
            overflow-wrap: break-word;
            overflow: hidden;
            transition: border-color var(--ease-base);
            min-width: 60px;
            box-sizing: border-box;
            min-height: calc(1lh + 10px);
        `;
        // Empty selections still need one line plus the vertical padding and
        // borders. Otherwise a blank label collapses the control to 10px.
        // The label is a span rather than a bare text node so it can hold an
        // icon alongside the text; the caret stays a sibling of it.
        const label = document.createElement('span');
        label.className = 'rr-shim-label';
        paintLabel(label, getCurrentLabel(selectEl), selectEl.options[selectEl.selectedIndex]?.dataset.rrSymbol);
        trigger.title = getCurrentHint(selectEl);
        trigger.appendChild(label);

        // Gold caret
        const caret = document.createElement('span');
        caret.style.cssText = `
            position: absolute;
            right: 8px;
            top: 50%;
            transform: translateY(-50%);
            font-size: 9px;
            color: var(--color-accent-bright);
            pointer-events: none;
        `;
        caret.textContent = '▼';
        trigger.appendChild(caret);

        trigger.addEventListener('mouseenter', () => {
            trigger.style.borderColor = 'var(--color-accent-border-strong)';
        });
        trigger.addEventListener('mouseleave', () => {
            trigger.style.borderColor = 'var(--color-accent-border)';
        });
        trigger.addEventListener('click', (e) => {
            if (e && e.preventDefault) e.preventDefault();
            if (e && e.stopPropagation) e.stopPropagation();
            if (openPopup) {
                closeOpenPopup();
            } else {
                openPopupFor(selectEl, trigger);
            }
        });
        // Prevent an enclosing <label> from forwarding clicks to the hidden native <select>
        // and popping up the OS/browser dropdown on top of the themed popup.
        selectEl.addEventListener('mousedown', (e) => {
            if (e && e.preventDefault) e.preventDefault();
        });
        selectEl.addEventListener('click', (e) => {
            if (e && e.preventDefault) e.preventDefault();
            if (e && e.stopPropagation) e.stopPropagation();
        });
        selectEl.addEventListener('keydown', event => {
            if (event.defaultPrevented || selectEl.disabled || event.altKey || event.ctrlKey || event.metaKey) return;
            if (!['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) return;
            event.preventDefault(); event.stopPropagation();
            if (!openPopup) openPopupFor(selectEl, trigger);
        });

        wrapper.appendChild(trigger);

        // If editor code programmatically updates the <select>'s value or
        // re-populates options (e.g. project switch), refresh the trigger
        // label and re-open popup data on next open.
        const refreshLabel = () => {
            paintLabel(label, getCurrentLabel(selectEl), selectEl.options[selectEl.selectedIndex]?.dataset.rrSymbol);
            trigger.title = getCurrentHint(selectEl);
        };
        selectEl.addEventListener('change', refreshLabel);
        // A programmatic `select.value = x` (a panel showing the selected
        // thing's settings) fires no change event, and the trigger kept
        // its old label: the 3D-M Facing read "Down" for a prop facing
        // right. Own accessors over the native setters keep the label true.
        const proto = Object.getPrototypeOf(selectEl);
        for (const name of ['value', 'selectedIndex']) {
            const native = Object.getOwnPropertyDescriptor(proto, name)
                || Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, name);
            if (!native || !native.set || !native.get) continue;
            Object.defineProperty(selectEl, name, {
                configurable: true,
                get() { return native.get.call(this); },
                set(next) { native.set.call(this, next); refreshLabel(); }
            });
        }
        // Also observe direct .innerHTML changes to options.
        const obs = new MutationObserver(refreshLabel);
        obs.observe(selectEl, { childList: true, subtree: true });
    };

    // Every select's computed flex is read before the first wrapper is
    // inserted. Each insertion dirties layout and the next getComputedStyle
    // forces a recalculation of the whole page, so wrapping one select at a
    // time cost one full recalculation per select: on a database page with a
    // 250-row list beside it, a quarter of a second per click.
    const wrapAll = (selects) => {
        const pending = [];
        for (const selectEl of selects) {
            if (wantsWrap(selectEl)) pending.push([selectEl, window.getComputedStyle(selectEl).flex]);
        }
        for (const [selectEl, flex] of pending) wrap(selectEl, flex);
    };

    const scan = (root) => {
        if (!root || !root.querySelectorAll) return;
        wrapAll(root.querySelectorAll('select'));
    };

    // Initial scan after DOM ready.
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => scan(document));
    } else {
        scan(document);
    }

    // Watch a document for any future <select>s: this one, and each window of its own the editor
    // opens (the event editor's), where its redraws add selects the page here never sees.
    const watch = (doc) => {
        scan(doc);
        const observer = new MutationObserver(wrapAdded);
        observer.observe(doc.documentElement, { childList: true, subtree: true });
        return () => observer.disconnect();
    };
    const wrapAdded = (mutations) => {
        const found = [];
        for (const m of mutations) {
            for (const n of m.addedNodes) {
                if (n.nodeType !== 1) continue;
                if (n.tagName === 'SELECT') found.push(n);
                else if (n.querySelectorAll) for (const selectEl of n.querySelectorAll('select')) found.push(selectEl);
            }
        }
        if (found.length) wrapAll(found);
    };
    watch(document);
    if (window.RRPopoutBridge && window.RRPopoutBridge.onAttach) {
        window.RRPopoutBridge.onAttach(childWindow => watch(childWindow.document));
    }
})();
