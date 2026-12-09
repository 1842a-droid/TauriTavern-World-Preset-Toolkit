import { element } from './ui.js';

export function planWorldReplacement(entries, find, replacement, caseSensitive, includeNames) {
    const edits = [];
    let matches = 0;
    let matchedEntries = 0;
    if (find.length) {
        const escaped = find.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
        const pattern = new RegExp(escaped, caseSensitive ? 'g' : 'gi');
        for (const [id, entry] of Object.entries(entries)) {
            const previous = matches;
            for (const key of includeNames ? ['content', 'comment'] : ['content']) {
                const before = entry?.[key];
                if (typeof before !== 'string') continue;
                const after = before.replace(pattern, () => {
                    matches++;
                    return replacement;
                });
                if (before !== after) edits.push({ id, key, before, after });
            }
            if (matches > previous) matchedEntries++;
        }
    }
    return { edits, matches, matchedEntries };
}

function selectedBook(api) {
    const select = document.getElementById('world_editor_select');
    if (!select?.value) return '';
    const label = select.selectedOptions[0]?.textContent.trim();
    if (api.world_names.includes(label)) return label;
    return api.world_names[select.value] || '';
}

export function sameWorldReplacement(a, b) {
    return a.matches === b.matches && a.edits.length === b.edits.length && a.edits.every((edit, index) => {
        const other = b.edits[index];
        return edit.id === other.id && edit.key === other.key && edit.before === other.before && edit.after === other.after;
    });
}

export function mountWorldReplace(list) {
    if (list.previousElementSibling?.classList.contains('wpt-world-replace')) return;
    const find = element('input', { className: 'text_pole', placeholder: '查找正文内容', ariaLabel: '查找正文内容' });
    const replacement = element('input', { className: 'text_pole', placeholder: '替换为', ariaLabel: '替换为' });
    const caseSensitive = element('input', { type: 'checkbox' });
    const includeNames = element('input', { type: 'checkbox' });
    const action = textContent => element('button', { type: 'button', className: 'menu_button', textContent });
    const count = action('统计命中');
    const replace = action('全部替换');
    const status = element('output', { ariaLive: 'polite' });
    const grid = element('div', { className: 'wpt-world-replace-grid' }, find, replacement,
        element('label', {}, caseSensitive, '区分大小写'), element('label', {}, includeNames, '包含条目名称'),
        count, replace, status);
    const panel = element('div', { className: 'inline-drawer wpt-world-replace' },
        element('button', { type: 'button', className: 'inline-drawer-toggle inline-drawer-header' },
            element('b', { textContent: '查找替换' }), element('i', { className: 'inline-drawer-icon fa-solid fa-circle-chevron-down down' })),
        element('div', { className: 'inline-drawer-content' }, grid));
    list.before(panel);
    let busy = false;
    function sync() {
        count.disabled = replace.disabled = busy || !find.value || !document.getElementById('world_editor_select')?.value;
        for (const input of [find, replacement, caseSensitive, includeNames]) input.disabled = busy;
    }
    function reset() {
        status.textContent = '';
        sync();
    }
    grid.addEventListener('input', reset);
    const $ = globalThis.jQuery ?? globalThis.$;
    $(document).off('change.wptWorldReplace', '#world_editor_select')
        .on('change.wptWorldReplace', '#world_editor_select', reset);
    sync();

    async function run(write) {
        if (busy || !find.value) return;
        busy = true;
        sync();
        try {
            const api = await import('/scripts/world-info.js');
            const name = selectedBook(api);
            if (!name) return;
            const data = await api.loadWorldInfo(name);
            if (selectedBook(api) !== name) return;
            if (!data?.entries) throw new Error('无法读取世界书');
            const plan = planWorldReplacement(data.entries, find.value, replacement.value, caseSensitive.checked, includeNames.checked);
            const stats = plan.matchedEntries + ' 个条目，共 ' + plan.matches + ' 处';
            status.textContent = '命中 ' + stats;
            if (!write || !plan.edits.length) return;
            const { Popup, POPUP_RESULT } = await import('/scripts/popup.js');
            const message = element('span', { textContent: '替换《' + name + '》中匹配的文本？命中 ' + stats + '。' });
            if (await Popup.show.confirm('全部替换', message.innerHTML) !== POPUP_RESULT.AFFIRMATIVE) return;
            const current = await api.loadWorldInfo(name);
            if (selectedBook(api) !== name) return;
            // TT returns a fresh clone on every load. Apply only to the latest book,
            // retaining unrelated edits made while the confirmation was open.
            const latest = current?.entries && planWorldReplacement(current.entries, find.value, replacement.value, caseSensitive.checked, includeNames.checked);
            if (!latest || !sameWorldReplacement(plan, latest)) {
                throw new Error('条目已变更，请重新统计后替换');
            }
            function setField(edit, value) {
                const entry = current.entries[edit.id];
                entry[edit.key] = value;
                api.setWIOriginalDataValue(current, entry.uid, edit.key, value);
            }
            const applied = [];
            try {
                for (const edit of plan.edits) {
                    applied.push(edit);
                    setField(edit, edit.after);
                }
                await api.saveWorldInfo(name, current, true);
            } catch (error) {
                for (const edit of applied) {
                    if (current.entries[edit.id]?.[edit.key] === edit.after) setField(edit, edit.before);
                }
                throw error;
            }
            if (selectedBook(api) === name) {
                await api.showWorldEditor(name);
                status.textContent = '已完成替换，命中 ' + stats;
            }
        } catch (error) {
            status.textContent = error.message || '世界书操作失败';
        } finally {
            busy = false;
            sync();
        }
    }
    count.addEventListener('click', () => void run(false));
    replace.addEventListener('click', () => void run(true));
}
