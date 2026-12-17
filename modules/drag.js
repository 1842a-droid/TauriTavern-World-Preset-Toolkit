let activeDrag = null;

export function mountDrag(list, rowSelector, preferences, canDrag = () => true, options = {}) {
    list.addEventListener('pointerdown', event => {
        const settings = preferences();
        if (settings.mode !== 'line' || !canDrag() || activeDrag || !event.isPrimary || event.button !== 0) return;
        const row = event.target.closest(rowSelector);
        const handle = event.target.closest('.drag-handle');
        if (!row || row.parentElement !== list) return;
        if (!handle && (settings.handleOnly || (event.pointerType === 'touch' && !settings.wholeRow))) return;
        if (!handle && event.target.closest('button, input, textarea, select, a:not(.prompt-manager-inspect-action), summary, [contenteditable], [role="button"], .prompt_manager_prompt_controls')) return;

        const context = options.context?.();
        if (options.context && !context) return;
        const $list = options.commit ? null : globalThis.jQuery?.(list);
        const sortable = $list?.sortable?.('instance');
        if (!options.commit && (!sortable || sortable.options.disabled)) return;
        const callbacks = sortable?.options;
        const source = event.pointerId;
        let rows, targets;
        const firstY = event.clientY;
        const listViewport = scrollableAncestor(list);
        const listeners = new AbortController();
        const capture = { capture: true, signal: listeners.signal };
        const ghost = document.createElement('div');
        const line = document.createElement('div');
        ghost.className = 'wpt-drag-ghost';
        line.className = 'wpt-drag-line';
        ghost.textContent = row.querySelector('[name="comment"]')?.value
            || row.querySelector('.wpt-group-title strong, [data-pm-name], .world_entry_name, .prompt-manager-name')?.textContent.trim()
            || '移动条目';
        let frame = 0;
        let started = false;
        let y = firstY;
        let next = null;
        let previous = null;
        const touchDrag = event.pointerType === 'touch';
        const hold = touchDrag && !handle ? setTimeout(begin, 300) : 0;
        activeDrag = list;

        function begin() {
            if (!list.isConnected || !row.isConnected) return end();
            const eligible = Array.from(list.children).filter(item => item.matches(rowSelector) &&
                (options.acceptRow?.(item, row) ?? true) && !item.classList.contains('wpt-hidden') && item.getClientRects().length);
            rows = options.rows?.(eligible, row) ?? eligible;
            if (rows.length < 2 || !rows.includes(row)) return end();
            targets = rows.filter(item => item !== row);
            started = true;
            row.classList.add('wpt-drag-source');
            list.classList.add('wpt-dragging');
            (row.closest('dialog[open]') ?? document.body).append(ghost, line);
            draw();
        }

        function draw(final = false) {
            if (!row.isConnected || !list.isConnected) return end();
            const bounds = listViewport?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
            const edge = settings.edge ?? 64;
            const top = Math.max(0, bounds.top);
            const bottom = Math.min(innerHeight, bounds.bottom);
            const pull = y < top + edge ? -Math.min(edge, top + edge - y) : Math.min(edge, Math.max(0, y - bottom + edge));
            if (!final && pull && settings.autoScroll !== false) {
                const speed = Math.sign(pull) * Math.max(settings.minSpeed ?? 3, Math.abs(pull) / edge * (settings.speed ?? 18));
                if (listViewport) listViewport.scrollTop += speed;
                else window.scrollBy(0, speed);
            }
            let low = 0;
            let high = targets.length;
            while (low < high) {
                const middle = (low + high) >>> 1;
                const rect = targets[middle].getBoundingClientRect();
                if (y < rect.top + rect.height / 2) high = middle;
                else low = middle + 1;
            }
            next = targets[low] ?? null;
            previous = targets[low - 1] ?? null;
            const anchor = (next ?? previous).getBoundingClientRect();
            ghost.style.transform = `translate(${Math.max(8, anchor.left)}px, ${Math.max(8, y - 24)}px)`;
            line.style.left = `${anchor.left}px`;
            line.style.width = `${anchor.width}px`;
            line.style.top = `${Math.min(bottom, Math.max(top, next ? anchor.top : anchor.bottom))}px`;
            if (!final) frame = requestAnimationFrame(() => draw());
        }

        function end() {
            clearTimeout(hold);
            cancelAnimationFrame(frame);
            listeners.abort();
            row.classList.remove('wpt-drag-source');
            list.classList.remove('wpt-dragging');
            ghost.remove();
            line.remove();
            activeDrag = null;
        }

        document.addEventListener('pointermove', move => {
            if (move.pointerId !== source) return;
            y = move.clientY;
            if (!started && Math.abs(y - firstY) > 7) {
                if (hold) return end();
                begin();
            }
            if (started) move.preventDefault();
        }, { ...capture, passive: false });
        document.addEventListener('pointerup', up => {
            if (up.pointerId !== source) return;
            y = up.clientY;
            if (started && row.isConnected) draw(true);
            const valid = started && row.parentElement === list && list.isConnected && canDrag()
                && (next ? next.parentElement === list : previous?.parentElement === list)
                && (options.commit || sortable === $list.sortable('instance'));
            end();
            if (!valid) return;
            up.preventDefault();
            const blockClick = click => {
                if (!list.contains(click.target)) return;
                click.preventDefault();
                click.stopImmediatePropagation();
            };
            document.addEventListener('click', blockClick, { once: true, capture: true });
            setTimeout(() => document.removeEventListener('click', blockClick, true), 350);
            if (options.commit) {
                const index = rows.indexOf(row);
                if ((next && rows[index + 1] === next) || (!next && index === rows.length - 1)) return;
                void options.commit(rows, row, next, previous, context).catch(error => {
                    console.error('[世界书与预设工具箱] 拖拽保存失败', error);
                    globalThis.toastr?.error?.(error.message || '条目排序保存失败', undefined, { escapeHtml: true });
                });
                return;
            }
            const old = row.nextElementSibling;
            if (next) list.insertBefore(row, next);
            else previous.after(row);
            if (row.nextElementSibling === old) return;
            const callback = callbacks.update ?? callbacks.stop;
            Promise.resolve().then(() => {
                return callback?.call(list, up, { item: globalThis.jQuery(row) });
            }).catch(error => {
                console.error('[世界书与预设工具箱] 拖拽保存失败', error);
                globalThis.toastr?.error?.('条目排序保存失败，请重新打开列表');
            });
        }, capture);
        document.addEventListener('pointercancel', cancel => {
            if (cancel.pointerId === source) end();
        }, capture);
        if (touchDrag) {
            document.addEventListener('touchmove', move => {
                if (started && move.cancelable) move.preventDefault();
            }, { ...capture, passive: false });
            document.addEventListener('contextmenu', menu => {
                if (row.contains(menu.target)) menu.preventDefault();
            }, capture);
        }
        window.addEventListener('blur', end, capture);
        document.addEventListener('keydown', key => {
            if (key.key === 'Escape') end();
        }, capture);
        if (handle || event.pointerType !== 'touch') event.preventDefault();
        event.stopImmediatePropagation();
        list.addEventListener('mousedown', mouse => mouse.stopImmediatePropagation(), { once: true, ...capture });
        list.addEventListener('touchstart', touch => touch.stopImmediatePropagation(), { once: true, ...capture });
    }, true);
}

function scrollableAncestor(node) {
    for (let parent = node; parent && parent !== document.body; parent = parent.parentElement) {
        if (['auto', 'scroll'].includes(getComputedStyle(parent).overflowY) && parent.scrollHeight > parent.clientHeight) return parent;
    }
    return null;
}

const originalOptions = new WeakMap();

export function styleSortable(list, mode, clone = false, append = false) {
    const sortable = globalThis.jQuery?.(list)?.sortable?.('instance');
    if (!sortable) return;
    if (mode === 'off' || mode === 'line') {
        const original = originalOptions.get(sortable);
        if (original) {
            sortable.option(original);
            originalOptions.delete(sortable);
        }
        return;
    }
    if (!originalOptions.has(sortable)) {
        originalOptions.set(sortable, { helper: sortable.options.helper, appendTo: sortable.options.appendTo });
    }
    const original = originalOptions.get(sortable);
    sortable.option({
        helper: clone ? 'clone' : (_event, item) => {
            const helper = document.createElement('div');
            helper.className = 'wpt-native-helper';
            helper.textContent = item[0].querySelector('input[name="comment"]')?.value || '移动条目';
            return globalThis.jQuery(helper);
        },
        appendTo: append ? document.body : original.appendTo,
    });
}
